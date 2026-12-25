import type { Lesson, Step, Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  degToRad,
  emptyBBox,
  lerpVec,
  mergeBBox,
  norm,
  scale,
  sub,
  type BBox,
} from "./math.js";
import type { Anchor, ResolvedObject, SceneCtx } from "./types.js";
import type { FigureRegistry } from "./registry.js";

export interface SceneError {
  objectId?: string;
  message: string;
}

export interface SolvedScene {
  objects: Map<string, ResolvedObject>;
  order: string[];
  worldBBox: BBox;
  errors: SceneError[];
}

interface RawObjectSpec {
  id: string;
  type: string;
  params: Record<string, unknown>;
  hiddenInitially: boolean;
}

function collectRefsFromValue(val: unknown, knownIds: Set<string>, out: Set<string>): void {
  if (typeof val === "string") {
    const cleaned = val.startsWith("-") ? val.slice(1) : val;
    const root = cleaned.split(".")[0];
    if (knownIds.has(root)) {
      out.add(root);
    }
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) collectRefsFromValue(item, knownIds, out);
    return;
  }
  if (val && typeof val === "object") {
    for (const v of Object.values(val)) collectRefsFromValue(v, knownIds, out);
  }
}

export function createSceneCtx(objects: Map<string, ResolvedObject>): SceneCtx {
  const ctx: SceneCtx = {
    getObject(id: string) {
      return objects.get(id);
    },
    getAnchor(ref: string): Anchor | undefined {
      const [id, anchorName] = ref.split(".");
      const obj = objects.get(id);
      if (!obj) return undefined;
      if (!anchorName) {
        return obj.anchors.center ?? Object.values(obj.anchors)[0];
      }
      return obj.anchors[anchorName];
    },
    resolvePoint(refOrPos: string | Vec2): Vec2 {
      if (typeof refOrPos !== "string") return refOrPos;
      const anchor = ctx.getAnchor(refOrPos);
      if (!anchor) {
        throw new Error(`Anchor "${refOrPos}" not found`);
      }
      if (anchor.kind === "point") return anchor.pos;
      if (anchor.kind === "line") return lerpVec(anchor.from, anchor.to, 0.5);
      if (anchor.kind === "angle") return anchor.vertex;
      throw new Error(`Anchor "${refOrPos}" is a direction, not a point`);
    },
    resolveLineAt(ref: string, t: number): { pos: Vec2; dir: Vec2; normal: Vec2 } {
      const anchor = ctx.getAnchor(ref) ?? ctx.getAnchor(`${ref}.surface`);
      if (!anchor) {
        throw new Error(`Line anchor "${ref}" not found`);
      }
      if (anchor.kind === "line") {
        return {
          pos: lerpVec(anchor.from, anchor.to, t),
          dir: anchor.dir,
          normal: anchor.normal,
        };
      }
      if (anchor.kind === "point") {
        return {
          pos: anchor.pos,
          dir: anchor.dir ?? { x: 1, y: 0 },
          normal: anchor.normal ?? { x: 0, y: 1 },
        };
      }
      throw new Error(`Anchor "${ref}" cannot be interpolated as a line`);
    },
    resolveDirection(dirExpr: string): Vec2 {
      const trimmed = dirExpr.trim();
      if (trimmed.startsWith("-")) {
        return scale(ctx.resolveDirection(trimmed.slice(1)), -1);
      }
      switch (trimmed) {
        case "down":
          return { x: 0, y: -1 };
        case "up":
          return { x: 0, y: 1 };
        case "left":
          return { x: -1, y: 0 };
        case "right":
          return { x: 1, y: 0 };
      }
      const angleMatch = trimmed.match(/^angle\(\s*(-?\d+(?:\.\d+)?)\s*\)$/);
      if (angleMatch) {
        const rad = degToRad(Number(angleMatch[1]));
        return { x: Math.cos(rad), y: Math.sin(rad) };
      }
      const anchor = ctx.getAnchor(trimmed);
      if (anchor) {
        if (anchor.kind === "direction") return norm(anchor.vec);
        if (anchor.kind === "line") return norm(anchor.dir);
        if (anchor.kind === "point" && anchor.dir) return norm(anchor.dir);
      }
      // Handle `obj.normal` or `obj.surface` when obj has a `surface` line anchor
      const [id, prop] = trimmed.split(".");
      const obj = objects.get(id);
      if (obj) {
        if (prop === "normal") {
          const surf = obj.anchors.surface;
          if (surf?.kind === "line") return norm(surf.normal);
        }
        if (prop === "surface") {
          const surf = obj.anchors.surface;
          if (surf?.kind === "line") return norm(surf.dir);
        }
      }
      throw new Error(`Cannot resolve direction "${dirExpr}"`);
    },
  };
  return ctx;
}

export function extractObjectSpecs(
  steps: Step[],
  paramOverrides?: Map<string, Record<string, unknown>>
): RawObjectSpec[] {
  const specs = new Map<string, RawObjectSpec>();
  for (const step of steps) {
    for (const action of step.actions) {
      if (action.op === "create") {
        const override = paramOverrides?.get(action.id);
        specs.set(action.id, {
          id: action.id,
          type: action.type,
          params: override ? { ...action.params, ...override } : { ...action.params },
          hiddenInitially: action.hidden ?? false,
        });
      }
    }
  }
  return Array.from(specs.values());
}

export function solveSpecs(
  specs: RawObjectSpec[],
  registry: FigureRegistry
): SolvedScene {
  const specMap = new Map(specs.map((s) => [s.id, s]));
  const knownIds = new Set(specMap.keys());
  const deps = new Map<string, Set<string>>();

  for (const spec of specs) {
    const d = new Set<string>();
    collectRefsFromValue(spec.params, knownIds, d);
    d.delete(spec.id);
    deps.set(spec.id, d);
  }

  // Kahn's topological sort preserving declaration order where possible
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const spec of specs) {
    const d = deps.get(spec.id)!;
    inDegree.set(spec.id, d.size);
    for (const depId of d) {
      const list = dependents.get(depId) ?? [];
      list.push(spec.id);
      dependents.set(depId, list);
    }
  }

  const queue: string[] = specs.filter((s) => (inDegree.get(s.id) ?? 0) === 0).map((s) => s.id);
  const order: string[] = [];
  const errors: SceneError[] = [];

  while (queue.length > 0) {
    const id = queue.shift()!;
    order.push(id);
    for (const next of dependents.get(id) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }

  if (order.length < specs.length) {
    const remaining = specs.filter((s) => !order.includes(s.id)).map((s) => s.id);
    errors.push({
      objectId: remaining[0],
      message: `Circular dependency detected among objects: ${remaining.join(", ")}`,
    });
  }

  const objects = new Map<string, ResolvedObject>();
  const ctx = createSceneCtx(objects);
  let worldBBox: BBox = emptyBBox();

  for (const id of order) {
    const spec = specMap.get(id)!;
    const plugin = registry.get(spec.type);
    if (!plugin) {
      errors.push({ objectId: id, message: `Unknown figure plugin "${spec.type}"` });
      continue;
    }
    const parsed = plugin.params.safeParse(spec.params);
    if (!parsed.success) {
      errors.push({
        objectId: id,
        message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
      });
      continue;
    }
    try {
      const geo = plugin.resolve(parsed.data, ctx);
      const anchors = plugin.anchors(geo);
      const parts = plugin.parts(geo);
      const resolved: ResolvedObject = {
        id,
        type: spec.type,
        params: parsed.data as Record<string, unknown>,
        geo,
        anchors,
        parts,
        hiddenInitially: spec.hiddenInitially,
      };
      objects.set(id, resolved);
      worldBBox = mergeBBox(worldBBox, geo.bbox);
    } catch (err) {
      errors.push({
        objectId: id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { objects, order, worldBBox, errors };
}

export function solveScene(
  lesson: Lesson,
  registry: FigureRegistry,
  paramOverrides?: Map<string, Record<string, unknown>>
): SolvedScene {
  const specs = extractObjectSpecs(lesson.steps, paramOverrides);
  return solveSpecs(specs, registry);
}

/** Recompute an object's descendants given new parameter values */
export function resolveSinglePlugin(
  type: string,
  params: Record<string, unknown>,
  registry: FigureRegistry
): SolvedScene {
  return solveSpecs([{ id: "preview", type, params, hiddenInitially: false }], registry);
}

export function vecFromTo(from: Vec2, to: Vec2): Vec2 {
  return norm(sub(to, from));
}

export function offsetPoint(p: Vec2, dir: Vec2, amount: number): Vec2 {
  return add(p, scale(dir, amount));
}

/**
 * Self-contained composite diagram plugins that occupy their own full scene block.
 * Two unrelated instances (or earlier un-erased elements overlapped by one) should
 * never pile on top of each other without clearing/erasing or offsetting coordinates.
 */
export const STANDALONE_DIAGRAM_TYPES = new Set([
  "elec.circuit",
  "opt.rayDiagram",
  "opt.lens",
  "opt.planeMirror",
  "kin.graph",
  "kin.circularMotion",
  "kin.orbit",
  "tw.cylinderPiston",
  "tw.pvDiagram",
  "tw.waveform",
  "tw.pendulum",
  "em.railsRod",
  "mech.lever",
]);

/** Fraction of the smaller bounding box overlapped by the intersection (0..1). */
export function bboxOverlapRatio(a: BBox, b: BBox): number {
  const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
  const iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
  if (ix <= 0 || iy <= 0) return 0;
  const interArea = ix * iy;
  const areaA = Math.max(1e-6, (a.maxX - a.minX) * (a.maxY - a.minY));
  const areaB = Math.max(1e-6, (b.maxX - b.minX) * (b.maxY - b.minY));
  return interArea / Math.min(areaA, areaB);
}

export function buildObjectDependencyMap(steps: Step[]): Map<string, Set<string>> {
  const specs = extractObjectSpecs(steps);
  const knownIds = new Set(specs.map((s) => s.id));
  const deps = new Map<string, Set<string>>();
  for (const spec of specs) {
    const d = new Set<string>();
    collectRefsFromValue(spec.params, knownIds, d);
    d.delete(spec.id);
    deps.set(spec.id, d);
  }
  return deps;
}

export function hasDependencyPath(
  fromId: string,
  targetId: string,
  deps: Map<string, Set<string>>
): boolean {
  const visited = new Set<string>();
  const stack = [fromId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const nexts = deps.get(cur);
    if (!nexts) continue;
    for (const n of nexts) {
      if (n === targetId) return true;
      if (!visited.has(n)) {
        visited.add(n);
        stack.push(n);
      }
    }
  }
  return false;
}

export function areObjectsRelated(
  aId: string,
  bId: string,
  deps: Map<string, Set<string>>
): boolean {
  if (aId === bId) return true;
  return hasDependencyPath(aId, bId, deps) || hasDependencyPath(bId, aId, deps);
}

export interface FigureOverlapConflict {
  newId: string;
  existingId: string;
  overlapRatio: number;
}

/**
 * Finds currently active (visible, un-erased) unrelated objects that severely collide
 * with a newly revealed standalone diagram (or free-floating coordinate axes).
 */
export function findOverlappingActiveObjects(params: {
  newObj: ResolvedObject;
  newStepIndex: number;
  activeObjects: Array<{ obj: ResolvedObject; stepIndex: number }>;
  deps: Map<string, Set<string>>;
}): FigureOverlapConflict[] {
  const { newObj, newStepIndex, activeObjects, deps } = params;
  const newIsStandalone = STANDALONE_DIAGRAM_TYPES.has(newObj.type);
  const newIsFreeAxes =
    newObj.type === "core.axes" && (deps.get(newObj.id)?.size ?? 0) === 0;

  if (!newIsStandalone && !newIsFreeAxes) return [];

  const conflicts: FigureOverlapConflict[] = [];
  for (const { obj: oldObj, stepIndex: oldStepIndex } of activeObjects) {
    if (oldObj.id === newObj.id) continue;
    if (areObjectsRelated(newObj.id, oldObj.id, deps)) continue;

    const oldIsStandalone = STANDALONE_DIAGRAM_TYPES.has(oldObj.type);
    const ratio = bboxOverlapRatio(newObj.geo.bbox, oldObj.geo.bbox);

    if (newIsStandalone && oldIsStandalone && ratio > 0.25) {
      conflicts.push({ newId: newObj.id, existingId: oldObj.id, overlapRatio: ratio });
    } else if (newIsStandalone && oldStepIndex < newStepIndex && ratio > 0.35) {
      conflicts.push({ newId: newObj.id, existingId: oldObj.id, overlapRatio: ratio });
    } else if (newIsFreeAxes && oldIsStandalone && oldStepIndex < newStepIndex && ratio > 0.35) {
      conflicts.push({ newId: newObj.id, existingId: oldObj.id, overlapRatio: ratio });
    }
  }
  return conflicts;
}

/**
 * Simulates step-by-step figure visibility through `steps` and returns any severe
 * un-erased standalone figure overlaps introduced in the final step.
 */
export function detectStepFigureOverlaps(
  steps: Step[],
  solved: SolvedScene
): FigureOverlapConflict[] {
  if (steps.length === 0) return [];
  const deps = buildObjectDependencyMap(steps);
  const active = new Map<string, number>();
  const lastStepIdx = steps.length - 1;
  const lastStepConflicts: FigureOverlapConflict[] = [];

  for (let sIdx = 0; sIdx < steps.length; sIdx++) {
    const step = steps[sIdx];
    for (const action of step.actions) {
      if (action.op === "clearRegion" && action.region === "figure") {
        active.clear();
      } else if (action.op === "erase") {
        const rootId = action.target.split(".")[0];
        active.delete(rootId);
      } else if (
        (action.op === "create" && !action.hidden) ||
        action.op === "draw"
      ) {
        const rootId = action.op === "create" ? action.id : action.target.split(".")[0];
        if (active.has(rootId)) continue;
        const obj = solved.objects.get(rootId);
        if (!obj) continue;

        if (sIdx === lastStepIdx) {
          const activeList = Array.from(active.entries())
            .map(([id, stepIndex]) => ({ obj: solved.objects.get(id)!, stepIndex }))
            .filter((x) => Boolean(x.obj));
          lastStepConflicts.push(
            ...findOverlappingActiveObjects({
              newObj: obj,
              newStepIndex: sIdx,
              activeObjects: activeList,
              deps,
            })
          );
        }
        active.set(rootId, sIdx);
      }
    }
  }

  return lastStepConflicts;
}
