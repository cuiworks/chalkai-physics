import type { StyleColor, Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  dist,
  lerpVec,
  norm,
  perpCCW,
  rot,
  scale,
  sub,
  type DrawPart,
} from "@chalkai-physics/board-engine";

export function buildArrowParts(
  from: Vec2,
  to: Vec2,
  opts: {
    prefix?: string;
    color?: StyleColor;
    strokeWidth?: number;
    dashed?: boolean;
    headLength?: number;
    headAngleRad?: number;
  } = {}
): DrawPart[] {
  const prefix = opts.prefix ?? "arrow";
  const dir = norm(sub(to, from));
  const length = dist(from, to);
  const headLen = Math.min(opts.headLength ?? 0.34, length * 0.38);
  const headAngle = opts.headAngleRad ?? 0.44; // ~25 deg

  const back = scale(dir, -headLen);
  const wingLeft = add(to, rot(back, headAngle));
  const wingRight = add(to, rot(back, -headAngle));

  return [
    {
      name: `${prefix}_shaft`,
      geometry: { kind: "line", from, to, dashed: opts.dashed },
      color: opts.color,
      strokeWidth: opts.strokeWidth,
      defaultDuration: 0.4,
    },
    {
      name: `${prefix}_head`,
      geometry: { kind: "polyline", points: [wingLeft, to, wingRight], closed: false },
      color: opts.color,
      strokeWidth: opts.strokeWidth,
      defaultDuration: 0.2,
    },
  ];
}

/**
 * Diagonal hatch strokes on the underside of a line segment (e.g. ground, wall, ceiling).
 * `inwardNormal` points into the solid side where hatch lines go.
 */
export function buildHatchParts(
  from: Vec2,
  to: Vec2,
  inwardNormal: Vec2,
  opts: {
    prefix?: string;
    spacing?: number;
    depth?: number;
    color?: StyleColor;
  } = {}
): DrawPart[] {
  const prefix = opts.prefix ?? "hatch";
  const length = dist(from, to);
  const spacing = opts.spacing ?? 0.38;
  const depth = opts.depth ?? 0.28;
  const tangent = norm(sub(to, from));
  const count = Math.max(2, Math.floor(length / spacing));
  const slant = norm(add(scale(inwardNormal, 1), scale(tangent, -0.65)));

  const parts: DrawPart[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const p0 = lerpVec(from, to, t);
    const p1 = add(p0, scale(slant, depth));
    parts.push({
      name: `${prefix}_${i}`,
      geometry: { kind: "line", from: p0, to: p1 },
      color: opts.color ?? "aux",
      strokeWidth: 1.5,
      defaultDuration: 0.05,
    });
  }
  return parts;
}

/** Right-angle square marker at `vertex` along unit directions `dirA` and `dirB` */
export function buildRightAnglePart(
  vertex: Vec2,
  dirA: Vec2,
  dirB: Vec2,
  size = 0.26,
  opts: { name?: string; color?: StyleColor } = {}
): DrawPart {
  const p1 = add(vertex, scale(norm(dirA), size));
  const p3 = add(vertex, scale(norm(dirB), size));
  const p2 = add(p1, scale(norm(dirB), size));
  return {
    name: opts.name ?? "right_angle",
    geometry: { kind: "polyline", points: [p1, p2, p3], closed: false },
    color: opts.color ?? "aux",
    strokeWidth: 1.8,
    defaultDuration: 0.2,
  };
}

/** Label point slightly outside a vector's midpoint or tip */
export function labelOffsetFromLine(from: Vec2, to: Vec2, sideOffset = 0.42): Vec2 {
  const mid = lerpVec(from, to, 0.55);
  const n = perpCCW(norm(sub(to, from)));
  return add(mid, scale(n, sideOffset));
}
