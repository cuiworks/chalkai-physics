import type { Vec2 } from "@chalkai-physics/dsl";

export interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const degToRad = (deg: number): number => (deg * Math.PI) / 180;
export const radToDeg = (rad: number): number => (rad * 180) / Math.PI;

export const vec = (x: number, y: number): Vec2 => ({ x, y });
export const add = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
export const scale = (v: Vec2, s: number): Vec2 => ({ x: v.x * s, y: v.y * s });
export const len = (v: Vec2): number => Math.hypot(v.x, v.y);
export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const dot = (a: Vec2, b: Vec2): number => a.x * b.x + a.y * b.y;
export const cross = (a: Vec2, b: Vec2): number => a.x * b.y - a.y * b.x;

export const norm = (v: Vec2): Vec2 => {
  const l = len(v);
  if (l < 1e-9) return { x: 1, y: 0 };
  return { x: v.x / l, y: v.y / l };
};

/** Rotate vector counter-clockwise by rad in y-up world coordinates */
export const rot = (v: Vec2, rad: number): Vec2 => {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
};

/** Left-hand perpendicular (90 deg CCW) */
export const perpCCW = (v: Vec2): Vec2 => ({ x: -v.y, y: v.x });

/** Right-hand perpendicular (90 deg CW) */
export const perpCW = (v: Vec2): Vec2 => ({ x: v.y, y: -v.x });

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const lerpVec = (a: Vec2, b: Vec2, t: number): Vec2 => ({
  x: lerp(a.x, b.x, t),
  y: lerp(a.y, b.y, t),
});

export const angleOf = (v: Vec2): number => Math.atan2(v.y, v.x);

export const emptyBBox = (): BBox => ({
  minX: Infinity,
  minY: Infinity,
  maxX: -Infinity,
  maxY: -Infinity,
});

export const isEmptyBBox = (b: BBox): boolean =>
  !Number.isFinite(b.minX) || !Number.isFinite(b.maxX);

export const expandBBox = (b: BBox, p: Vec2, pad = 0): BBox => ({
  minX: Math.min(b.minX, p.x - pad),
  minY: Math.min(b.minY, p.y - pad),
  maxX: Math.max(b.maxX, p.x + pad),
  maxY: Math.max(b.maxY, p.y + pad),
});

export const mergeBBox = (a: BBox, b: BBox): BBox => {
  if (isEmptyBBox(a)) return { ...b };
  if (isEmptyBBox(b)) return { ...a };
  return {
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  };
};

export const bboxFromPoints = (pts: Vec2[], pad = 0): BBox =>
  pts.reduce((acc, p) => expandBBox(acc, p, pad), emptyBBox());

export const bboxCenter = (b: BBox): Vec2 => ({
  x: (b.minX + b.maxX) / 2,
  y: (b.minY + b.maxY) / 2,
});

export const bboxSize = (b: BBox): Vec2 => ({
  x: Math.max(0, b.maxX - b.minX),
  y: Math.max(0, b.maxY - b.minY),
});

export const bboxOverlaps = (a: BBox, b: BBox, margin = 0): boolean =>
  !(
    a.maxX + margin < b.minX ||
    b.maxX + margin < a.minX ||
    a.maxY + margin < b.minY ||
    b.maxY + margin < a.minY
  );

export const pointToSegmentDist = (p: Vec2, a: Vec2, b: Vec2): number => {
  const ab = sub(b, a);
  const l2 = ab.x * ab.x + ab.y * ab.y;
  if (l2 < 1e-9) return dist(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / l2));
  return dist(p, add(a, scale(ab, t)));
};

export const pointToBBoxDist = (p: Vec2, box: BBox): number => {
  const cx = Math.max(box.minX, Math.min(p.x, box.maxX));
  const cy = Math.max(box.minY, Math.min(p.y, box.maxY));
  return Math.hypot(p.x - cx, p.y - cy);
};

/** Exact Liang-Barsky slab intersection between segment [a, b] and axis-aligned box */
export const segmentIntersectsBBox = (a: Vec2, b: Vec2, box: BBox): boolean => {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  let tMin = 0;
  let tMax = 1;

  const clipAxis = (p0: number, d: number, minB: number, maxB: number): boolean => {
    if (Math.abs(d) < 1e-9) {
      return p0 >= minB && p0 <= maxB;
    }
    let t1 = (minB - p0) / d;
    let t2 = (maxB - p0) / d;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    return tMin <= tMax;
  };

  return (
    clipAxis(a.x, dx, box.minX, box.maxX) &&
    clipAxis(a.y, dy, box.minY, box.maxY)
  );
};

/** Exact minimum Euclidean distance between segment [a, b] and axis-aligned box */
export const segmentToBBoxDist = (a: Vec2, b: Vec2, box: BBox): number => {
  if (segmentIntersectsBBox(a, b, box)) return 0;
  const c1 = { x: box.minX, y: box.minY };
  const c2 = { x: box.maxX, y: box.minY };
  const c3 = { x: box.maxX, y: box.maxY };
  const c4 = { x: box.minX, y: box.maxY };
  return Math.min(
    pointToBBoxDist(a, box),
    pointToBBoxDist(b, box),
    pointToSegmentDist(c1, a, b),
    pointToSegmentDist(c2, a, b),
    pointToSegmentDist(c3, a, b),
    pointToSegmentDist(c4, a, b)
  );
};

export const hashString = (str: string): number => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) || 1;
};
