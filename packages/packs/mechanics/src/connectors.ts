import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  angleOf,
  bboxFromPoints,
  dist,
  lerpVec,
  norm,
  perpCCW,
  rot,
  scale,
  sub,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
  type SceneCtx,
} from "@chalkai-physics/board-engine";

const PointOrRefSchema = z.union([z.string(), Vec2Schema]);

export const pulleyPlugin: FigurePlugin = {
  type: "mech.pulley",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    pos: PointOrRefSchema.optional().describe("滑轮圆心位置（或锚点）"),
    offset: Vec2Schema.optional().describe("相对锚点的偏移 {x, y}"),
    r: z.number().positive().default(0.45).describe("滑轮半径"),
    mountTo: PointOrRefSchema.optional().describe("支架固定点（如斜面顶点或天花板中点）"),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "定滑轮 / 动滑轮（支持绳索相切绕过）",
    example: { op: "create", id: "pulley", type: "mech.pulley", params: { pos: "slope.top", offset: { x: 0.32, y: 0.32 }, r: 0.38, mountTo: "slope.top" } },
    anchors: { center: "圆心", top: "轮顶", bottom: "轮底", left: "轮左", right: "轮右" },
  },
  resolve(p, ctx: SceneCtx) {
    const base = p.pos ? ctx.resolvePoint(p.pos as string | Vec2) : { x: 3, y: 3.5 };
    const off = (p.offset as Vec2) ?? { x: 0, y: 0 };
    const center = add(base, off);
    const r = Number(p.r ?? 0.45);
    const mount = p.mountTo ? ctx.resolvePoint(p.mountTo as string | Vec2) : undefined;
    const pts = mount ? [center, mount] : [center];
    return {
      bbox: bboxFromPoints(pts, r + 0.2),
      data: { center, r, mount, label: p.label, color: p.color ?? "ink" },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const c = geo.data.center as Vec2;
    const r = geo.data.r as number;
    return {
      center: { kind: "point", pos: c },
      top: { kind: "point", pos: { x: c.x, y: c.y + r } },
      bottom: { kind: "point", pos: { x: c.x, y: c.y - r } },
      left: { kind: "point", pos: { x: c.x - r, y: c.y } },
      right: { kind: "point", pos: { x: c.x + r, y: c.y } },
    };
  },
  parts(geo) {
    const c = geo.data.center as Vec2;
    const r = geo.data.r as number;
    const mount = geo.data.mount as Vec2 | undefined;
    const color = (geo.data.color as never) ?? "ink";
    const parts: DrawPart[] = [];
    if (mount) {
      parts.push({
        name: "bracket",
        geometry: { kind: "line", from: mount, to: c },
        color: "aux",
        strokeWidth: 2.8,
      });
    }
    parts.push(
      { name: "wheel", geometry: { kind: "circle", center: c, r, fill: true, fillOpacity: 0.08 }, color, strokeWidth: 2.6 },
      { name: "axle", geometry: { kind: "circle", center: c, r: r * 0.22, fill: true, fillOpacity: 0.6 }, color, rough: false }
    );
    if (geo.data.label) {
      parts.push({
        name: "label",
        geometry: { kind: "latex", pos: add(c, { x: 0, y: r + 0.35 }), latex: String(geo.data.label), scale: 0.85, avoidOverlap: true },
        color,
      });
    }
    return parts;
  },
};

/** Compute the two tangent points from external point P to circle (C, r) */
function circleTangents(p: Vec2, c: Vec2, r: number): [Vec2, Vec2] {
  const v = sub(p, c);
  const d = Math.hypot(v.x, v.y);
  if (d <= r * 1.01) {
    const dir = norm(v);
    const t = add(c, scale(dir, r));
    return [t, t];
  }
  const baseAngle = Math.atan2(v.y, v.x);
  const alpha = Math.acos(Math.min(1, r / d));
  const t1: Vec2 = { x: c.x + r * Math.cos(baseAngle + alpha), y: c.y + r * Math.sin(baseAngle + alpha) };
  const t2: Vec2 = { x: c.x + r * Math.cos(baseAngle - alpha), y: c.y + r * Math.sin(baseAngle - alpha) };
  return [t1, t2];
}

export const ropePlugin: FigurePlugin = {
  type: "mech.rope",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    from: PointOrRefSchema.describe("绳起点（锚点或坐标）"),
    to: PointOrRefSchema.describe("绳终点（锚点或坐标）"),
    over: z.string().optional().describe("绕过的滑轮 id（自动计算相切点与绕弧）"),
    wrapSide: z.enum(["top", "bottom"]).default("top").describe("绕过滑轮的上侧还是下侧"),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "轻绳（支持直线连接或精确相切绕过滑轮）",
    example: { op: "create", id: "rope", type: "mech.rope", params: { from: "boxA.right", to: "boxB.top", over: "pulley" } },
    anchors: { start: "起点", end: "终点", tangent1: "第一切点", tangent2: "第二切点", center: "中点" },
  },
  resolve(p, ctx: SceneCtx) {
    const start = ctx.resolvePoint(p.from as string | Vec2);
    const end = ctx.resolvePoint(p.to as string | Vec2);
    const color = p.color ?? "ink";

    if (p.over) {
      const pulleyObj = ctx.getObject(String(p.over));
      if (!pulleyObj) throw new Error(`Pulley "${p.over}" not found`);
      const c = pulleyObj.geo.data.center as Vec2;
      const r = pulleyObj.geo.data.r as number;
      const wrapTop = (p.wrapSide ?? "top") === "top";

      const [a1, a2] = circleTangents(start, c, r);
      const [b1, b2] = circleTangents(end, c, r);

      // Pick the tangent point on the requested side (top = larger y; bottom = smaller y)
      const t1 = wrapTop ? (a1.y >= a2.y ? a1 : a2) : (a1.y <= a2.y ? a1 : a2);
      const t2 = wrapTop ? (b1.y >= b2.y ? b1 : b2) : (b1.y <= b2.y ? b1 : b2);

      let ang1 = angleOf(sub(t1, c));
      let ang2 = angleOf(sub(t2, c));
      // Normalize sweep to take the shorter arc across the wrap side
      let diff = ang2 - ang1;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      ang2 = ang1 + diff;

      return {
        bbox: bboxFromPoints([start, end, t1, t2, c], r + 0.15),
        data: { start, end, overPulley: true, pulleyCenter: c, pulleyR: r, t1, t2, ang1, ang2, label: p.label, color },
      };
    }

    return {
      bbox: bboxFromPoints([start, end], 0.15),
      data: { start, end, overPulley: false, label: p.label, color },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    const start = d.start as Vec2;
    const end = d.end as Vec2;
    const res: Record<string, Anchor> = {
      start: { kind: "point", pos: start },
      end: { kind: "point", pos: end },
      center: { kind: "point", pos: lerpVec(start, end, 0.5) },
    };
    if (d.overPulley) {
      const t1 = d.t1 as Vec2;
      const t2 = d.t2 as Vec2;
      res.tangent1 = { kind: "point", pos: t1, dir: norm(sub(t1, start)) };
      res.tangent2 = { kind: "point", pos: t2, dir: norm(sub(end, t2)) };
      res.seg1Dir = { kind: "direction", vec: norm(sub(t1, start)) };
      res.seg2Dir = { kind: "direction", vec: norm(sub(t2, end)) };
    } else {
      res.dir = { kind: "direction", vec: norm(sub(end, start)) };
    }
    return res;
  },
  parts(geo) {
    const d = geo.data;
    const start = d.start as Vec2;
    const end = d.end as Vec2;
    const color = (d.color as never) ?? "ink";
    const parts: DrawPart[] = [];

    if (d.overPulley) {
      const t1 = d.t1 as Vec2;
      const t2 = d.t2 as Vec2;
      parts.push(
        { name: "seg1", geometry: { kind: "line", from: start, to: t1 }, color, strokeWidth: 2.3 },
        {
          name: "wrap",
          geometry: {
            kind: "arc",
            center: d.pulleyCenter as Vec2,
            r: d.pulleyR as number,
            startAngle: d.ang1 as number,
            endAngle: d.ang2 as number,
          },
          color,
          strokeWidth: 2.3,
        },
        { name: "seg2", geometry: { kind: "line", from: t2, to: end }, color, strokeWidth: 2.3 }
      );
    } else {
      parts.push({ name: "seg", geometry: { kind: "line", from: start, to: end }, color, strokeWidth: 2.3 });
    }

    if (d.label) {
      const mid = d.overPulley ? lerpVec(start, d.t1 as Vec2, 0.5) : lerpVec(start, end, 0.5);
      parts.push({
        name: "label",
        geometry: { kind: "latex", pos: add(mid, { x: 0, y: 0.35 }), latex: String(d.label), scale: 0.85, avoidOverlap: true },
        color,
      });
    }
    return parts;
  },
};

export const springPlugin: FigurePlugin = {
  type: "mech.spring",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    from: PointOrRefSchema.describe("弹簧起点（如天花板中点或墙面）"),
    to: PointOrRefSchema.describe("弹簧终点（坐标或物体锚点）"),
    coils: z.number().int().min(3).max(16).default(7).describe("匝数"),
    amplitude: z.number().positive().default(0.24).describe("半宽"),
    label: z.string().optional().describe("标注，如 k"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "轻质弹簧（锯齿螺旋形状）",
    example: { op: "create", id: "spring", type: "mech.spring", params: { from: "ceil.center", to: { x: 2.5, y: 2.6 }, coils: 7, label: "k" } },
    anchors: { start: "起点", end: "终点", center: "中点", dir: "轴线方向" },
  },
  resolve(p, ctx: SceneCtx) {
    const start = ctx.resolvePoint(p.from as string | Vec2);
    const end = ctx.resolvePoint(p.to as string | Vec2);
    const coils = Number(p.coils ?? 7);
    const amp = Number(p.amplitude ?? 0.24);
    const totalLen = dist(start, end);
    const dir = norm(sub(end, start));
    const n = perpCCW(dir);

    const lead = Math.min(0.35, totalLen * 0.15);
    const pStart = add(start, scale(dir, lead));
    const pEnd = add(end, scale(dir, -lead));
    const pts: Vec2[] = [start, pStart];
    const segs = coils * 2;
    for (let i = 1; i < segs; i++) {
      const base = lerpVec(pStart, pEnd, i / segs);
      const sign = i % 2 === 1 ? 1 : -1;
      pts.push(add(base, scale(n, sign * amp)));
    }
    pts.push(pEnd, end);

    return {
      bbox: bboxFromPoints(pts, 0.2),
      data: { start, end, dir, n, pts, amp, label: p.label, color: p.color ?? "ink" },
    };
  },
  anchors(geo) {
    const start = geo.data.start as Vec2;
    const end = geo.data.end as Vec2;
    const dir = geo.data.dir as Vec2;
    return {
      start: { kind: "point", pos: start, dir },
      end: { kind: "point", pos: end, dir },
      center: { kind: "point", pos: lerpVec(start, end, 0.5), dir },
      dir: { kind: "direction", vec: dir },
    };
  },
  parts(geo) {
    const pts = geo.data.pts as Vec2[];
    const color = (geo.data.color as never) ?? "ink";
    const parts: DrawPart[] = [
      { name: "coils", geometry: { kind: "polyline", points: pts, closed: false }, color, strokeWidth: 2.3, defaultDuration: 0.65 },
    ];
    if (geo.data.label) {
      const mid = lerpVec(geo.data.start as Vec2, geo.data.end as Vec2, 0.5);
      const n = geo.data.n as Vec2;
      const amp = geo.data.amp as number;
      parts.push({
        name: "label",
        geometry: {
          kind: "latex",
          pos: add(mid, scale(n, amp + 0.42)),
          latex: String(geo.data.label),
          scale: 0.9,
          avoidOverlap: true,
        },
        color,
      });
    }
    return parts;
  },
};

export { rot };
