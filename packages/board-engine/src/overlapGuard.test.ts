import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Step } from "@chalkai-physics/dsl";
import { FigureRegistry } from "./registry.js";
import {
  bboxOverlapRatio,
  detectStepFigureOverlaps,
  extractObjectSpecs,
  solveSpecs,
} from "./scene.js";
import type { FigurePlugin } from "./types.js";

const stubCircuit: FigurePlugin<{ origin?: { x: number; y: number } }, { x: number; y: number }> = {
  type: "elec.circuit",
  pack: "electricity",
  grade: ["junior", "senior"],
  params: z.object({ origin: z.object({ x: z.number(), y: z.number() }).optional() }),
  doc: { summary: "stub circuit", example: {}, anchors: {} },
  resolve(p) {
    const x = p.origin?.x ?? 0;
    const y = p.origin?.y ?? 0;
    return {
      bbox: { minX: x - 0.5, minY: y - 0.75, maxX: x + 6.5, maxY: y + 4.8 },
      data: { x, y },
    };
  },
  anchors(geo) {
    return { center: { kind: "point", pos: { x: geo.data.x + 3, y: geo.data.y + 2 } } };
  },
  parts() {
    return [];
  },
};

const stubRect: FigurePlugin<{ x: number; y: number; w: number; h: number }, { x: number; y: number }> = {
  type: "core.rect",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  doc: { summary: "stub rect", example: {}, anchors: {} },
  resolve(p) {
    return {
      bbox: { minX: p.x, minY: p.y, maxX: p.x + p.w, maxY: p.y + p.h },
      data: { x: p.x, y: p.y },
    };
  },
  anchors() {
    return {};
  },
  parts() {
    return [];
  },
};

describe("Figure overlap detection & clearRegion guard", () => {
  const registry = new FigureRegistry().register([stubCircuit, stubRect]);

  it("computes bboxOverlapRatio accurately", () => {
    const a = { minX: 0, minY: 0, maxX: 4, maxY: 4 };
    const b = { minX: 2, minY: 0, maxX: 6, maxY: 4 };
    const c = { minX: 5, minY: 0, maxX: 8, maxY: 4 };
    expect(bboxOverlapRatio(a, b)).toBeCloseTo(0.5, 4);
    expect(bboxOverlapRatio(a, c)).toBe(0);
  });

  it("detects two overlapping standalone circuits created without erasing or clearing figure", () => {
    const steps: Step[] = [
      {
        id: "s1",
        phase: "read",
        say: "画灯泡电路",
        actions: [{ op: "create", id: "lampCircuit", type: "elec.circuit", params: {} }],
      },
      {
        id: "s2",
        phase: "model",
        say: "画实验电路",
        actions: [{ op: "create", id: "testCircuit", type: "elec.circuit", params: { origin: { x: 0, y: 0 } } }],
      },
    ];
    const solved = solveSpecs(extractObjectSpecs(steps), registry);
    const conflicts = detectStepFigureOverlaps(steps, solved);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].newId).toBe("testCircuit");
    expect(conflicts[0].existingId).toBe("lampCircuit");
    expect(conflicts[0].overlapRatio).toBeCloseTo(1, 2);
  });

  it("allows second circuit when preceded by clearRegion(figure), erase, or offset origin", () => {
    const withClear: Step[] = [
      {
        id: "s1",
        phase: "read",
        say: "画灯泡电路",
        actions: [{ op: "create", id: "lampCircuit", type: "elec.circuit", params: {} }],
      },
      {
        id: "s2",
        phase: "model",
        say: "清空后画实验电路",
        actions: [
          { op: "clearRegion", region: "figure" },
          { op: "create", id: "testCircuit", type: "elec.circuit", params: { origin: { x: 0, y: 0 } } },
        ],
      },
    ];
    expect(
      detectStepFigureOverlaps(withClear, solveSpecs(extractObjectSpecs(withClear), registry))
    ).toEqual([]);

    const withErase: Step[] = [
      withClear[0],
      {
        id: "s2",
        phase: "model",
        say: "擦除后画实验电路",
        actions: [
          { op: "erase", target: "lampCircuit" },
          { op: "create", id: "testCircuit", type: "elec.circuit", params: {} },
        ],
      },
    ];
    expect(
      detectStepFigureOverlaps(withErase, solveSpecs(extractObjectSpecs(withErase), registry))
    ).toEqual([]);

    const sideBySide: Step[] = [
      withClear[0],
      {
        id: "s2",
        phase: "model",
        say: "右侧画第二张电路",
        actions: [
          { op: "create", id: "testCircuit", type: "elec.circuit", params: { origin: { x: 8, y: 0 } } },
        ],
      },
    ];
    expect(
      detectStepFigureOverlaps(sideBySide, solveSpecs(extractObjectSpecs(sideBySide), registry))
    ).toEqual([]);
  });

  it("flags an earlier-step analogy diagram overlapped by a later standalone circuit", () => {
    const steps: Step[] = [
      {
        id: "s1",
        phase: "read",
        say: "画水管类比",
        actions: [{ op: "create", id: "pipe", type: "core.rect", params: { x: 0, y: 1, w: 5, h: 1.5 } }],
      },
      {
        id: "s2",
        phase: "model",
        say: "画电路图",
        actions: [{ op: "create", id: "ckt", type: "elec.circuit", params: { origin: { x: 0, y: 0 } } }],
      },
    ];
    const solved = solveSpecs(extractObjectSpecs(steps), registry);
    const conflicts = detectStepFigureOverlaps(steps, solved);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].existingId).toBe("pipe");
  });
});
