import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  angleOf,
  bboxFromPoints,
  degToRad,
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
import { buildArrowParts } from "./helpers.js";

const PointOrRefSchema = z.union([z.string(), Vec2Schema]);

export const pointPlugin: FigurePlugin = {
  type: "core.point",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    pos: Vec2Schema.describe("世界坐标位置 {x, y}"),
    label: z.string().optional().describe("点的标签"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "标记一个几何点",
    example: { op: "create", id: "O", type: "core.point", params: { pos: { x: 0, y: 0 }, label: "O" } },
    anchors: { center: "点位置" },
  },
  resolve(p) {
    const pos = p.pos as Vec2;
    return { bbox: bboxFromPoints([pos], 0.3), data: { pos, label: p.label, color: p.color } };
  },
  anchors(geo) {
    return { center: { kind: "point", pos: geo.data.pos as Vec2 } };
  },
  parts(geo) {
    const pos = geo.data.pos as Vec2;
    const parts: DrawPart[] = [
      {
        name: "dot",
        geometry: { kind: "circle", center: pos, r: 0.08, fill: true, fillOpacity: 1 },
        color: (geo.data.color as never) ?? "ink",
        rough: false,
      },
    ];
    if (geo.data.label) {
      parts.push({
        name: "label",
        geometry: {
          kind: "latex",
          pos: add(pos, { x: 0.25, y: 0.25 }),
          latex: String(geo.data.label),
          avoidOverlap: true,
        },
        color: (geo.data.color as never) ?? "ink",
      });
    }
    return parts;
  },
};

export const linePlugin: FigurePlugin = {
  type: "core.line",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    from: PointOrRefSchema.describe("起点坐标或锚点"),
    to: PointOrRefSchema.describe("终点坐标或锚点"),
    dashed: z.boolean().optional().describe("是否虚线"),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "线段或辅助虚线",
    example: { op: "create", id: "l1", type: "core.line", params: { from: { x: 0, y: 0 }, to: { x: 4, y: 0 }, dashed: true } },
    anchors: { start: "起点", end: "终点", center: "中点", line: "线段方向" },
  },
  resolve(p, ctx: SceneCtx) {
    const from = ctx.resolvePoint(p.from as string | Vec2);
    const to = ctx.resolvePoint(p.to as string | Vec2);
    return {
      bbox: bboxFromPoints([from, to], 0.2),
      data: { from, to, dashed: p.dashed, label: p.label, color: p.color },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    const dir = norm(sub(to, from));
    return {
      start: { kind: "point", pos: from, dir },
      end: { kind: "point", pos: to, dir },
      center: { kind: "point", pos: lerpVec(from, to, 0.5), dir },
      line: { kind: "line", from, to, dir, normal: perpCCW(dir) },
    };
  },
  parts(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    const parts: DrawPart[] = [
      {
        name: "stroke",
        geometry: { kind: "line", from, to, dashed: Boolean(geo.data.dashed) },
        color: (geo.data.color as never) ?? "ink",
      },
    ];
    if (geo.data.label) {
      const dir = norm(sub(to, from));
      parts.push({
        name: "label",
        geometry: {
          kind: "latex",
          pos: add(lerpVec(from, to, 0.5), scale(perpCCW(dir), 0.35)),
          latex: String(geo.data.label),
          avoidOverlap: true,
        },
        color: (geo.data.color as never) ?? "ink",
      });
    }
    return parts;
  },
};

export const arrowPlugin: FigurePlugin = {
  type: "core.arrow",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    from: PointOrRefSchema.describe("起点"),
    to: PointOrRefSchema.describe("终点"),
    dashed: z.boolean().optional(),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "带箭头的有向线段",
    example: { op: "create", id: "v", type: "core.arrow", params: { from: { x: 0, y: 0 }, to: { x: 2, y: 0 }, label: "v" } },
    anchors: { tail: "起点", tip: "箭头尖", center: "中点" },
  },
  resolve(p, ctx) {
    const from = ctx.resolvePoint(p.from as string | Vec2);
    const to = ctx.resolvePoint(p.to as string | Vec2);
    return { bbox: bboxFromPoints([from, to], 0.3), data: { from, to, dashed: p.dashed, label: p.label, color: p.color } };
  },
  anchors(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    const dir = norm(sub(to, from));
    return {
      tail: { kind: "point", pos: from, dir },
      tip: { kind: "point", pos: to, dir },
      center: { kind: "point", pos: lerpVec(from, to, 0.5), dir },
      dir: { kind: "direction", vec: dir },
    };
  },
  parts(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    const color = (geo.data.color as never) ?? "ink";
    const parts = buildArrowParts(from, to, { color, dashed: Boolean(geo.data.dashed) });
    if (geo.data.label) {
      const dir = norm(sub(to, from));
      parts.push({
        name: "label",
        geometry: {
          kind: "latex",
          pos: add(to, scale(dir, 0.38)),
          latex: String(geo.data.label),
          avoidOverlap: true,
        },
        color,
      });
    }
    return parts;
  },
};

export const angleMarkPlugin: FigurePlugin = {
  type: "core.angleMark",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    vertex: PointOrRefSchema.describe("角顶点"),
    startDeg: z.number().describe("起始角度（度，从+x逆时针）"),
    endDeg: z.number().describe("结束角度（度）"),
    r: z.number().positive().default(0.75).describe("弧半径"),
    label: z.string().optional().describe("角标注，如 \\theta"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "角度弧与角度标签",
    example: { op: "create", id: "ang", type: "core.angleMark", params: { vertex: { x: 0, y: 0 }, startDeg: 0, endDeg: 30, label: "\\theta" } },
    anchors: { vertex: "角顶点" },
  },
  resolve(p, ctx) {
    const vertex = ctx.resolvePoint(p.vertex as string | Vec2);
    const r = Number(p.r ?? 0.75);
    return {
      bbox: bboxFromPoints([vertex], r + 0.3),
      data: {
        vertex,
        startAngle: degToRad(Number(p.startDeg)),
        endAngle: degToRad(Number(p.endDeg)),
        r,
        label: p.label,
        color: p.color,
      },
    };
  },
  anchors(geo) {
    const d = geo.data;
    return {
      vertex: { kind: "point", pos: d.vertex as Vec2 },
      angle: {
        kind: "angle",
        vertex: d.vertex as Vec2,
        startAngle: d.startAngle as number,
        endAngle: d.endAngle as number,
        radius: d.r as number,
      },
    };
  },
  parts(geo) {
    const vertex = geo.data.vertex as Vec2;
    const startAngle = geo.data.startAngle as number;
    const endAngle = geo.data.endAngle as number;
    const r = geo.data.r as number;
    const color = (geo.data.color as never) ?? "aux";
    const parts: DrawPart[] = [
      {
        name: "arc",
        geometry: { kind: "arc", center: vertex, r, startAngle, endAngle },
        color,
        strokeWidth: 2,
      },
    ];
    if (geo.data.label) {
      const mid = (startAngle + endAngle) / 2;
      const lp = { x: vertex.x + Math.cos(mid) * (r + 0.35), y: vertex.y + Math.sin(mid) * (r + 0.35) };
      parts.push({
        name: "label",
        geometry: { kind: "latex", pos: lp, latex: String(geo.data.label), avoidOverlap: true },
        color,
      });
    }
    return parts;
  },
};

export const circlePlugin: FigurePlugin = {
  type: "core.circle",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    center: PointOrRefSchema.describe("圆心"),
    r: z.number().positive().describe("半径"),
    dashed: z.boolean().optional(),
    fill: z.boolean().optional(),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "圆形（或虚线圆轨道）",
    example: { op: "create", id: "c1", type: "core.circle", params: { center: { x: 0, y: 0 }, r: 1.5 } },
    anchors: { center: "圆心", top: "顶点", bottom: "底点", left: "左点", right: "右点" },
  },
  resolve(p, ctx) {
    const center = ctx.resolvePoint(p.center as string | Vec2);
    const r = Number(p.r);
    return {
      bbox: bboxFromPoints([center], r + 0.2),
      data: { center, r, dashed: p.dashed, fill: p.fill, label: p.label, color: p.color },
    };
  },
  anchors(geo) {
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
    const color = (geo.data.color as never) ?? "ink";
    const parts: DrawPart[] = [
      {
        name: "outline",
        geometry: {
          kind: "circle",
          center: c,
          r,
          dashed: Boolean(geo.data.dashed),
          fill: Boolean(geo.data.fill),
        },
        color,
      },
    ];
    if (geo.data.label) {
      parts.push({
        name: "label",
        geometry: { kind: "latex", pos: c, latex: String(geo.data.label) },
        color,
      });
    }
    return parts;
  },
};

export const rectPlugin: FigurePlugin = {
  type: "core.rect",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    center: PointOrRefSchema.describe("中心"),
    width: z.number().positive(),
    height: z.number().positive(),
    fill: z.boolean().optional(),
    dashed: z.boolean().optional(),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "矩形",
    example: { op: "create", id: "r1", type: "core.rect", params: { center: { x: 0, y: 0 }, width: 2, height: 1 } },
    anchors: { center: "中心", top: "上边中点", bottom: "下边中点", left: "左边中点", right: "右边中点" },
  },
  resolve(p, ctx) {
    const center = ctx.resolvePoint(p.center as string | Vec2);
    const w = Number(p.width);
    const h = Number(p.height);
    const pts: Vec2[] = [
      { x: center.x - w / 2, y: center.y - h / 2 },
      { x: center.x + w / 2, y: center.y - h / 2 },
      { x: center.x + w / 2, y: center.y + h / 2 },
      { x: center.x - w / 2, y: center.y + h / 2 },
    ];
    return {
      bbox: bboxFromPoints(pts, 0.2),
      data: { center, w, h, pts, fill: p.fill, dashed: p.dashed, label: p.label, color: p.color },
    };
  },
  anchors(geo) {
    const c = geo.data.center as Vec2;
    const w = geo.data.w as number;
    const h = geo.data.h as number;
    return {
      center: { kind: "point", pos: c },
      top: { kind: "point", pos: { x: c.x, y: c.y + h / 2 } },
      bottom: { kind: "point", pos: { x: c.x, y: c.y - h / 2 } },
      left: { kind: "point", pos: { x: c.x - w / 2, y: c.y } },
      right: { kind: "point", pos: { x: c.x + w / 2, y: c.y } },
    };
  },
  parts(geo) {
    const color = (geo.data.color as never) ?? "ink";
    const parts: DrawPart[] = [
      {
        name: "outline",
        geometry: {
          kind: "polyline",
          points: geo.data.pts as Vec2[],
          closed: true,
          fill: Boolean(geo.data.fill),
          dashed: Boolean(geo.data.dashed),
        },
        color,
      },
    ];
    if (geo.data.label) {
      parts.push({
        name: "label",
        geometry: { kind: "latex", pos: geo.data.center as Vec2, latex: String(geo.data.label) },
        color,
      });
    }
    return parts;
  },
};

export const polylinePlugin: FigurePlugin = {
  type: "core.polyline",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    points: z.array(PointOrRefSchema).min(2).describe("折线顶点列表"),
    closed: z.boolean().optional(),
    dashed: z.boolean().optional(),
    fill: z.boolean().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "折线或多边形（兜底原语）",
    example: { op: "create", id: "pl", type: "core.polyline", params: { points: [{ x: 0, y: 0 }, { x: 2, y: 1 }, { x: 4, y: 0 }] } },
    anchors: { start: "起点", end: "终点" },
  },
  resolve(p, ctx) {
    const pts = (p.points as (string | Vec2)[]).map((pt) => ctx.resolvePoint(pt));
    return {
      bbox: bboxFromPoints(pts, 0.2),
      data: { pts, closed: p.closed, dashed: p.dashed, fill: p.fill, color: p.color },
    };
  },
  anchors(geo) {
    const pts = geo.data.pts as Vec2[];
    return {
      start: { kind: "point", pos: pts[0] },
      end: { kind: "point", pos: pts[pts.length - 1] },
    };
  },
  parts(geo) {
    return [
      {
        name: "stroke",
        geometry: {
          kind: "polyline",
          points: geo.data.pts as Vec2[],
          closed: Boolean(geo.data.closed),
          dashed: Boolean(geo.data.dashed),
          fill: Boolean(geo.data.fill),
        },
        color: (geo.data.color as never) ?? "ink",
      },
    ];
  },
};

export const pathPlugin: FigurePlugin = {
  type: "core.path",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    d: z.string().describe("世界坐标系 SVG 路径"),
    dashed: z.boolean().optional(),
    fill: z.boolean().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "任意曲线路径（兜底原语）",
    example: { op: "create", id: "curve", type: "core.path", params: { d: "M 0 0 Q 2 3 4 0" } },
    anchors: { center: "原点" },
  },
  resolve(p) {
    return {
      bbox: { minX: -1, minY: -1, maxX: 5, maxY: 4 },
      data: { d: p.d, dashed: p.dashed, fill: p.fill, color: p.color },
    };
  },
  anchors() {
    return { center: { kind: "point", pos: { x: 0, y: 0 } } };
  },
  parts(geo) {
    return [
      {
        name: "path",
        geometry: {
          kind: "path",
          d: String(geo.data.d),
          dashed: Boolean(geo.data.dashed),
          fill: Boolean(geo.data.fill),
        },
        color: (geo.data.color as never) ?? "ink",
      },
    ];
  },
};

export const axesPlugin: FigurePlugin = {
  type: "core.axes",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    origin: PointOrRefSchema.default({ x: 0, y: 0 }).describe("坐标原点"),
    angleDeg: z.number().default(0).describe("x 轴旋转角（度），也可由 align 指定"),
    align: z.string().optional().describe("将 x 轴对齐到某条线（如 slope.surface）"),
    length: z.number().positive().default(2.4).describe("半轴长"),
    xLabel: z.string().default("x"),
    yLabel: z.string().default("y"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "直角坐标系（支持沿斜面旋转建立正交分解坐标系）",
    example: { op: "create", id: "xy", type: "core.axes", params: { origin: "box.center", align: "slope.surface", xLabel: "x", yLabel: "y" } },
    anchors: { origin: "原点", xDir: "x轴方向", yDir: "y轴方向" },
  },
  resolve(p, ctx) {
    const origin = ctx.resolvePoint(p.origin as string | Vec2);
    const length = Number(p.length ?? 2.4);
    const xDir = p.align
      ? ctx.resolveDirection(String(p.align))
      : { x: Math.cos(degToRad(Number(p.angleDeg ?? 0))), y: Math.sin(degToRad(Number(p.angleDeg ?? 0))) };
    const yDir = perpCCW(xDir);
    const xEnd = add(origin, scale(xDir, length));
    const yEnd = add(origin, scale(yDir, length));
    const xNeg = add(origin, scale(xDir, -length * 0.45));
    const yNeg = add(origin, scale(yDir, -length * 0.45));
    return {
      bbox: bboxFromPoints([xEnd, yEnd, xNeg, yNeg], 0.35),
      data: {
        origin,
        xDir,
        yDir,
        xNeg,
        xEnd,
        yNeg,
        yEnd,
        xLabel: p.xLabel ?? "x",
        yLabel: p.yLabel ?? "y",
        color: p.color ?? "aux",
      },
    };
  },
  anchors(geo) {
    return {
      origin: { kind: "point", pos: geo.data.origin as Vec2 },
      xDir: { kind: "direction", vec: geo.data.xDir as Vec2 },
      yDir: { kind: "direction", vec: geo.data.yDir as Vec2 },
    };
  },
  parts(geo) {
    const color = (geo.data.color as never) ?? "aux";
    const xEnd = geo.data.xEnd as Vec2;
    const yEnd = geo.data.yEnd as Vec2;
    const xDir = geo.data.xDir as Vec2;
    const yDir = geo.data.yDir as Vec2;
    return [
      ...buildArrowParts(geo.data.xNeg as Vec2, xEnd, { prefix: "x", color, dashed: true, strokeWidth: 1.8, headLength: 0.24 }),
      ...buildArrowParts(geo.data.yNeg as Vec2, yEnd, { prefix: "y", color, dashed: true, strokeWidth: 1.8, headLength: 0.24 }),
      {
        name: "x_label",
        geometry: { kind: "latex", pos: add(xEnd, scale(xDir, 0.32)), latex: String(geo.data.xLabel), scale: 0.85, avoidOverlap: true },
        color,
      },
      {
        name: "y_label",
        geometry: { kind: "latex", pos: add(yEnd, scale(yDir, 0.32)), latex: String(geo.data.yLabel), scale: 0.85, avoidOverlap: true },
        color,
      },
    ];
  },
};

export const dimensionPlugin: FigurePlugin = {
  type: "core.dimension",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    from: PointOrRefSchema.describe("起点"),
    to: PointOrRefSchema.describe("终点"),
    offset: z.number().default(0.55).describe("向法线偏移距离"),
    label: z.string().describe("尺寸标注，如 L 或 h"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "双箭头尺寸线（标注长度、高度、力臂）",
    example: { op: "create", id: "dimL", type: "core.dimension", params: { from: "lever.pivot", to: "lever.leftEnd", offset: -0.6, label: "L_1" } },
    anchors: { center: "中点" },
  },
  resolve(p, ctx) {
    const a = ctx.resolvePoint(p.from as string | Vec2);
    const b = ctx.resolvePoint(p.to as string | Vec2);
    const offset = Number(p.offset ?? 0.55);
    const dir = norm(sub(b, a));
    const n = perpCCW(dir);
    const pa = add(a, scale(n, offset));
    const pb = add(b, scale(n, offset));
    return {
      bbox: bboxFromPoints([a, b, pa, pb], 0.35),
      data: { a, b, pa, pb, n, offset, label: p.label, color: p.color ?? "aux" },
    };
  },
  anchors(geo) {
    return { center: { kind: "point", pos: lerpVec(geo.data.pa as Vec2, geo.data.pb as Vec2, 0.5) } };
  },
  parts(geo) {
    const a = geo.data.a as Vec2;
    const b = geo.data.b as Vec2;
    const pa = geo.data.pa as Vec2;
    const pb = geo.data.pb as Vec2;
    const n = geo.data.n as Vec2;
    const offset = geo.data.offset as number;
    const color = (geo.data.color as never) ?? "aux";
    const mid = lerpVec(pa, pb, 0.5);
    const labelPos = add(mid, scale(n, offset >= 0 ? 0.36 : -0.36));
    return [
      { name: "ext_a", geometry: { kind: "line", from: a, to: pa, dashed: true }, color, strokeWidth: 1.4 },
      { name: "ext_b", geometry: { kind: "line", from: b, to: pb, dashed: true }, color, strokeWidth: 1.4 },
      ...buildArrowParts(mid, pa, { prefix: "dim_a", color, strokeWidth: 1.8, headLength: 0.22 }),
      ...buildArrowParts(mid, pb, { prefix: "dim_b", color, strokeWidth: 1.8, headLength: 0.22 }),
      {
        name: "label",
        geometry: { kind: "latex", pos: labelPos, latex: String(geo.data.label), scale: 0.9, avoidOverlap: true },
        color,
      },
    ];
  },
};

export const textPlugin: FigurePlugin = {
  type: "core.text",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    pos: PointOrRefSchema.describe("文字位置"),
    text: z.string().describe("文字内容"),
    size: z.number().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "在图区放置中文标注文字",
    example: { op: "create", id: "t1", type: "core.text", params: { pos: { x: 2, y: 3 }, text: "光滑斜面" } },
    anchors: { center: "文字中心" },
  },
  resolve(p, ctx) {
    const pos = ctx.resolvePoint(p.pos as string | Vec2);
    const text = String(p.text ?? "");
    const size = Number(p.size ?? 22);
    let visualChars = 0;
    for (const ch of text) {
      visualChars += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1.04 : 0.6;
    }
    const halfW = Math.min(3.5, Math.max(0.5, visualChars * (size / 22) * 0.16));
    const halfH = Math.max(0.45, (size / 22) * 0.45);
    return {
      bbox: {
        minX: pos.x - halfW,
        maxX: pos.x + halfW,
        minY: pos.y - halfH,
        maxY: pos.y + halfH,
      },
      data: { pos, text, size: p.size, color: p.color },
    };
  },
  anchors(geo) {
    return { center: { kind: "point", pos: geo.data.pos as Vec2 } };
  },
  parts(geo) {
    return [
      {
        name: "text",
        geometry: {
          kind: "text",
          pos: geo.data.pos as Vec2,
          text: String(geo.data.text),
          size: geo.data.size as number | undefined,
          avoidOverlap: true,
        },
        color: (geo.data.color as never) ?? "ink",
      },
    ];
  },
};

export const latexPlugin: FigurePlugin = {
  type: "core.latex",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    pos: PointOrRefSchema.describe("公式位置"),
    latex: z.string().describe("LaTeX 公式"),
    scale: z.number().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "在图区放置 LaTeX 公式标注",
    example: { op: "create", id: "l1", type: "core.latex", params: { pos: { x: 2, y: 2 }, latex: "\\mu = 0.2" } },
    anchors: { center: "公式中心" },
  },
  resolve(p, ctx) {
    const pos = ctx.resolvePoint(p.pos as string | Vec2);
    return { bbox: bboxFromPoints([pos], 0.5), data: { pos, latex: p.latex, scale: p.scale, color: p.color } };
  },
  anchors(geo) {
    return { center: { kind: "point", pos: geo.data.pos as Vec2 } };
  },
  parts(geo) {
    return [
      {
        name: "latex",
        geometry: {
          kind: "latex",
          pos: geo.data.pos as Vec2,
          latex: String(geo.data.latex),
          scale: geo.data.scale as number | undefined,
          avoidOverlap: true,
        },
        color: (geo.data.color as never) ?? "ink",
      },
    ];
  },
};

export const arcPlugin: FigurePlugin = {
  type: "core.arc",
  pack: "core",
  grade: ["junior", "senior"],
  params: z.object({
    center: PointOrRefSchema,
    r: z.number().positive(),
    startDeg: z.number(),
    endDeg: z.number(),
    dashed: z.boolean().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "圆弧",
    example: { op: "create", id: "a1", type: "core.arc", params: { center: { x: 0, y: 0 }, r: 2, startDeg: 0, endDeg: 90 } },
    anchors: { center: "圆心" },
  },
  resolve(p, ctx) {
    const center = ctx.resolvePoint(p.center as string | Vec2);
    const r = Number(p.r);
    return {
      bbox: bboxFromPoints([center], r + 0.2),
      data: {
        center,
        r,
        startAngle: degToRad(Number(p.startDeg)),
        endAngle: degToRad(Number(p.endDeg)),
        dashed: p.dashed,
        color: p.color,
      },
    };
  },
  anchors(geo) {
    const c = geo.data.center as Vec2;
    return { center: { kind: "point", pos: c } };
  },
  parts(geo) {
    return [
      {
        name: "arc",
        geometry: {
          kind: "arc",
          center: geo.data.center as Vec2,
          r: geo.data.r as number,
          startAngle: geo.data.startAngle as number,
          endAngle: geo.data.endAngle as number,
          dashed: Boolean(geo.data.dashed),
        },
        color: (geo.data.color as never) ?? "ink",
      },
    ];
  },
};

export const corePack: FigurePlugin[] = [
  pointPlugin,
  linePlugin,
  arrowPlugin,
  arcPlugin,
  angleMarkPlugin,
  circlePlugin,
  rectPlugin,
  polylinePlugin,
  pathPlugin,
  axesPlugin,
  dimensionPlugin,
  textPlugin,
  latexPlugin,
];

export { angleOf };
