import { z } from "zod";
import { StyleColorSchema, type StyleColor, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  angleOf,
  bboxFromPoints,
  dot,
  len,
  lerpVec,
  norm,
  perpCCW,
  scale,
  sub,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
  type SceneCtx,
} from "@chalkai-physics/board-engine";
import { buildArrowParts, buildRightAnglePart } from "@chalkai-physics/pack-core";

const ForceKindSchema = z.enum([
  "gravity",
  "normal",
  "friction",
  "tension",
  "elastic",
  "applied",
  "electric",
  "magnetic",
  "other",
]);

function colorForForceKind(kind: string): StyleColor {
  if (kind === "other") return "ink";
  return kind as StyleColor;
}

export const forcePlugin: FigurePlugin = {
  type: "mech.force",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    on: z.string().describe("受力物体 id 或锚点（如 box 或 lever.leftEnd）"),
    at: z.string().optional().describe("显式作用点锚点，默认取物体重心"),
    dir: z.string().describe("方向：down/up/left/right/slope.normal/slope.up/slope.down/angle(deg)/-<dir>"),
    label: z.string().describe("力的 LaTeX 标签，如 mg、F_N、f、T"),
    kind: ForceKindSchema.default("applied").describe("力的种类，决定语义颜色"),
    length: z.number().positive().default(1.75).describe("箭头长度（世界单位）"),
    magnitude: z.number().positive().optional().describe("可选相对大小（用于比例缩放）"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "受力分析的力箭头（按力的种类自动着色，自动防标签重叠）",
    example: { op: "create", id: "mg", type: "mech.force", params: { on: "box", dir: "down", label: "mg", kind: "gravity" } },
    anchors: { tail: "作用点", tip: "箭头尖端", mid: "中点", dir: "力的方向" },
    notes: "支持力方向用 <斜面>.normal；沿斜面向上用 <斜面>.up；沿斜面向下用 <斜面>.down",
  },
  resolve(p, ctx: SceneCtx) {
    const tail = ctx.resolvePoint(String(p.at ?? p.on));
    const dir = norm(ctx.resolveDirection(String(p.dir)));
    const length = p.magnitude
      ? Math.max(1.0, Math.min(2.6, 1.5 * Number(p.magnitude)))
      : Number(p.length ?? 1.75);
    const tip = add(tail, scale(dir, length));
    const color = (p.color as StyleColor | undefined) ?? colorForForceKind(String(p.kind ?? "applied"));
    const labelPos = add(tip, scale(dir, 0.36));

    return {
      bbox: bboxFromPoints([tail, tip, labelPos], 0.25),
      data: {
        tail,
        tip,
        dir,
        length,
        vec: scale(dir, length),
        label: p.label,
        kind: p.kind,
        color,
        labelPos,
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const tail = geo.data.tail as Vec2;
    const tip = geo.data.tip as Vec2;
    const dir = geo.data.dir as Vec2;
    return {
      tail: { kind: "point", pos: tail, dir },
      tip: { kind: "point", pos: tip, dir },
      mid: { kind: "point", pos: lerpVec(tail, tip, 0.5), dir },
      center: { kind: "point", pos: lerpVec(tail, tip, 0.5), dir },
      dir: { kind: "direction", vec: dir },
    };
  },
  parts(geo) {
    const tail = geo.data.tail as Vec2;
    const tip = geo.data.tip as Vec2;
    const color = geo.data.color as StyleColor;
    const parts: DrawPart[] = [
      {
        name: "origin_dot",
        geometry: { kind: "circle", center: tail, r: 0.06, fill: true, fillOpacity: 1 },
        color,
        rough: false,
        defaultDuration: 0.08,
      },
      ...buildArrowParts(tail, tip, { prefix: "vec", color, strokeWidth: 3.1, headLength: 0.34 }),
      {
        name: "label",
        geometry: {
          kind: "latex",
          pos: geo.data.labelPos as Vec2,
          latex: String(geo.data.label),
          scale: 0.96,
          avoidOverlap: true,
        },
        color,
      },
    ];
    return parts;
  },
};

export const forceDecomposePlugin: FigurePlugin = {
  type: "mech.forceDecompose",
  pack: "mechanics",
  grade: ["senior"],
  params: z.object({
    force: z.string().describe("要分解的力 id（如 mg）"),
    axes: z.string().describe("参考轴线对象（如 slope，则沿斜面与垂直斜面分解）"),
    labels: z.tuple([z.string(), z.string()]).describe("[沿轴1分力标签, 沿轴2分力标签]，如 [\"mg\\\\sin\\\\theta\", \"mg\\\\cos\\\\theta\"]"),
    angleLabel: z.string().optional().describe("分力与原力的夹角标注，如 \\theta"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "力的正交分解（高中：自动计算精确投影分力、虚线投影矩形与直角符号）",
    example: {
      op: "create",
      id: "mgD",
      type: "mech.forceDecompose",
      params: { force: "mg", axes: "slope", labels: ["mg\\sin\\theta", "mg\\cos\\theta"], angleLabel: "\\theta" },
    },
    anchors: { comp1Tip: "第一分力尖端", comp2Tip: "第二分力尖端" },
    notes: "仅适用于高中；初中禁止使用三角函数分解",
  },
  resolve(p, ctx: SceneCtx) {
    const forceObj = ctx.getObject(String(p.force));
    if (!forceObj) throw new Error(`Force "${p.force}" not found`);
    const tail = forceObj.geo.data.tail as Vec2;
    const tip = forceObj.geo.data.tip as Vec2;
    const F = sub(tip, tail);

    const u1 = norm(ctx.resolveDirection(`${p.axes}.surface`));
    const u2 = norm(ctx.resolveDirection(`${p.axes}.normal`));

    const proj1 = dot(F, u1);
    const proj2 = dot(F, u2);
    const tip1 = add(tail, scale(u1, proj1));
    const tip2 = add(tail, scale(u2, proj2));

    const color = (p.color as StyleColor | undefined) ?? (forceObj.geo.data.color as StyleColor) ?? "gravity";
    const labels = p.labels as [string, string];

    return {
      bbox: bboxFromPoints([tail, tip, tip1, tip2], 0.4),
      data: {
        tail,
        tip,
        tip1,
        tip2,
        proj1,
        proj2,
        u1,
        u2,
        labels,
        angleLabel: p.angleLabel,
        color,
      },
    };
  },
  anchors(geo) {
    return {
      comp1Tip: { kind: "point", pos: geo.data.tip1 as Vec2 },
      comp2Tip: { kind: "point", pos: geo.data.tip2 as Vec2 },
      center: { kind: "point", pos: geo.data.tail as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const tail = d.tail as Vec2;
    const tip = d.tip as Vec2;
    const tip1 = d.tip1 as Vec2;
    const tip2 = d.tip2 as Vec2;
    const color = d.color as StyleColor;
    const [l1, l2] = d.labels as [string, string];

    const dir1 = norm(sub(tip1, tail));
    const dir2 = norm(sub(tip2, tail));

    const parts: DrawPart[] = [
      // Dashed projection lines from tip to both component tips
      { name: "proj_1", geometry: { kind: "line", from: tip, to: tip1, dashed: true }, color: "aux", strokeWidth: 1.7 },
      { name: "proj_2", geometry: { kind: "line", from: tip, to: tip2, dashed: true }, color: "aux", strokeWidth: 1.7 },
      buildRightAnglePart(tip1, norm(sub(tail, tip1)), norm(sub(tip, tip1)), 0.2, { name: "ra_1", color: "aux" }),
      ...buildArrowParts(tail, tip1, { prefix: "c1", color, dashed: true, strokeWidth: 2.5, headLength: 0.28 }),
      ...buildArrowParts(tail, tip2, { prefix: "c2", color, dashed: true, strokeWidth: 2.5, headLength: 0.28 }),
      {
        name: "label_1",
        geometry: { kind: "latex", pos: add(tip1, scale(dir1, 0.45)), latex: l1, scale: 0.88, avoidOverlap: true },
        color,
      },
      {
        name: "label_2",
        geometry: { kind: "latex", pos: add(tip2, scale(dir2, 0.45)), latex: l2, scale: 0.88, avoidOverlap: true },
        color,
      },
    ];

    if (d.angleLabel && len(sub(tip2, tail)) > 0.3) {
      const aF = angleOf(sub(tip, tail));
      const a2 = angleOf(sub(tip2, tail));
      let diff = a2 - aF;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const startAngle = aF;
      const endAngle = aF + diff;
      const r = 0.65;
      const mid = (startAngle + endAngle) / 2;
      parts.push(
        { name: "angle_arc", geometry: { kind: "arc", center: tail, r, startAngle, endAngle }, color: "aux", strokeWidth: 1.7 },
        {
          name: "angle_label",
          geometry: {
            kind: "latex",
            pos: { x: tail.x + Math.cos(mid) * (r + 0.32), y: tail.y + Math.sin(mid) * (r + 0.32) },
            latex: String(d.angleLabel),
            scale: 0.8,
            avoidOverlap: true,
          },
          color: "aux",
        }
      );
    }

    return parts;
  },
};

export const forceComposePlugin: FigurePlugin = {
  type: "mech.forceCompose",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    forceA: z.string().describe("第一个力 id"),
    forceB: z.string().describe("第二个力 id"),
    label: z.string().default("F_{\\text{合}}").describe("合力标签"),
    color: StyleColorSchema.default("applied"),
  }),
  doc: {
    summary: "平行四边形定则求合力",
    example: { op: "create", id: "Fnet", type: "mech.forceCompose", params: { forceA: "F1", forceB: "F2", label: "F" } },
    anchors: { tip: "合力尖端", tail: "起点" },
  },
  resolve(p, ctx) {
    const a = ctx.getObject(String(p.forceA));
    const b = ctx.getObject(String(p.forceB));
    if (!a || !b) throw new Error(`Forces "${p.forceA}" or "${p.forceB}" not found`);
    const tail = a.geo.data.tail as Vec2;
    const va = sub(a.geo.data.tip as Vec2, a.geo.data.tail as Vec2);
    const vb = sub(b.geo.data.tip as Vec2, b.geo.data.tail as Vec2);
    const tipA = add(tail, va);
    const tipB = add(tail, vb);
    const tipSum = add(tail, add(va, vb));
    return {
      bbox: bboxFromPoints([tail, tipA, tipB, tipSum], 0.35),
      data: { tail, tipA, tipB, tipSum, label: p.label ?? "F", color: p.color ?? "applied" },
    };
  },
  anchors(geo) {
    return {
      tail: { kind: "point", pos: geo.data.tail as Vec2 },
      tip: { kind: "point", pos: geo.data.tipSum as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const tail = d.tail as Vec2;
    const tipA = d.tipA as Vec2;
    const tipB = d.tipB as Vec2;
    const tipSum = d.tipSum as Vec2;
    const color = d.color as StyleColor;
    const dir = norm(sub(tipSum, tail));
    return [
      { name: "para_1", geometry: { kind: "line", from: tipA, to: tipSum, dashed: true }, color: "aux", strokeWidth: 1.7 },
      { name: "para_2", geometry: { kind: "line", from: tipB, to: tipSum, dashed: true }, color: "aux", strokeWidth: 1.7 },
      ...buildArrowParts(tail, tipSum, { prefix: "sum", color, strokeWidth: 3.2 }),
      {
        name: "label",
        geometry: { kind: "latex", pos: add(tipSum, scale(dir, 0.38)), latex: String(d.label), avoidOverlap: true },
        color,
      },
    ];
  },
};

export const motionArrowPlugin: FigurePlugin = {
  type: "mech.motionArrow",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    near: z.string().describe("参考物体 id"),
    offset: z.number().default(1.05).describe("向法线/侧方偏移的距离"),
    dir: z.string().describe("运动或加速度方向"),
    label: z.string().describe("标注，如 a 或 v_0"),
    kind: z.enum(["velocity", "acceleration"]).default("acceleration"),
    length: z.number().positive().default(1.3),
  }),
  doc: {
    summary: "在物体旁标注速度或加速度方向箭头",
    example: { op: "create", id: "acc", type: "mech.motionArrow", params: { near: "box", dir: "slope.down", label: "a", kind: "acceleration" } },
    anchors: { tail: "起点", tip: "终点" },
  },
  resolve(p, ctx) {
    const base = ctx.resolvePoint(String(p.near));
    const dir = norm(ctx.resolveDirection(String(p.dir)));
    const side = perpCCW(dir);
    // Keep indicator above the object (prefer positive y)
    const offsetDir = side.y >= 0 ? side : scale(side, -1);
    const mid = add(base, scale(offsetDir, Number(p.offset ?? 1.05)));
    const half = Number(p.length ?? 1.3) / 2;
    const tail = add(mid, scale(dir, -half));
    const tip = add(mid, scale(dir, half));
    const color: StyleColor = p.kind === "velocity" ? "velocity" : "acceleration";
    return {
      bbox: bboxFromPoints([tail, tip], 0.35),
      data: { tail, tip, mid, dir, offsetDir, label: p.label, color },
    };
  },
  anchors(geo) {
    return {
      tail: { kind: "point", pos: geo.data.tail as Vec2 },
      tip: { kind: "point", pos: geo.data.tip as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const color = d.color as StyleColor;
    const mid = d.mid as Vec2;
    const offsetDir = d.offsetDir as Vec2;
    return [
      ...buildArrowParts(d.tail as Vec2, d.tip as Vec2, { prefix: "m", color, strokeWidth: 2.8, headLength: 0.3 }),
      {
        name: "label",
        geometry: { kind: "latex", pos: add(mid, scale(offsetDir, 0.36)), latex: String(d.label), scale: 0.95, avoidOverlap: true },
        color,
      },
    ];
  },
};
