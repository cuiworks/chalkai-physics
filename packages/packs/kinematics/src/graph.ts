import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type StyleColor, type Vec2 } from "@chalkai-physics/dsl";
import {
  bboxFromPoints,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
} from "@chalkai-physics/board-engine";
import { buildArrowParts } from "@chalkai-physics/pack-core";

const GraphSegmentSchema = z.object({
  t0: z.number(),
  y0: z.number(),
  t1: z.number(),
  y1: z.number(),
  curve: z.enum(["linear", "quadratic"]).default("linear"),
  ctrlY: z.number().optional().describe("quadratic 曲线中点控制 y 值"),
  label: z.string().optional(),
  color: StyleColorSchema.default("normal"),
  dashed: z.boolean().optional(),
});

const ShadeAreaSchema = z.object({
  t0: z.number(),
  t1: z.number(),
  label: z.string().optional(),
  color: StyleColorSchema.default("applied"),
});

const GraphAnnotationSchema = z.object({
  t: z.number(),
  y: z.number(),
  tLabel: z.string().optional(),
  yLabel: z.string().optional(),
  pointLabel: z.string().optional(),
  dropLines: z.boolean().default(true),
  color: StyleColorSchema.default("ink"),
});

function evalSegmentY(
  seg: z.infer<typeof GraphSegmentSchema>,
  t: number
): number {
  const span = Math.max(1e-6, seg.t1 - seg.t0);
  const u = Math.max(0, Math.min(1, (t - seg.t0) / span));
  if (seg.curve === "quadratic") {
    const cy = seg.ctrlY ?? (seg.y0 + seg.y1) * 0.5;
    return (1 - u) * (1 - u) * seg.y0 + 2 * (1 - u) * u * cy + u * u * seg.y1;
  }
  return seg.y0 + (seg.y1 - seg.y0) * u;
}

export const graphPlugin: FigurePlugin = {
  type: "kin.graph",
  pack: "kinematics",
  grade: ["junior", "senior"],
  params: z.object({
    kind: z.enum(["vt", "xt", "at"]).default("vt").describe("图像类型：vt / xt / at"),
    origin: Vec2Schema.default({ x: 0, y: 0 }),
    width: z.number().positive().default(6.2).describe("横轴世界宽度"),
    height: z.number().positive().default(4.2).describe("纵轴世界高度"),
    tMax: z.number().positive().default(6).describe("时间轴最大值（秒）"),
    yMin: z.number().default(0).describe("纵轴最小值（可为负，表示反向运动）"),
    yMax: z.number().positive().default(12).describe("纵轴最大值"),
    xLabel: z.string().optional(),
    yLabel: z.string().optional(),
    segments: z.array(GraphSegmentSchema).min(1).describe("分段图线"),
    shadeAreas: z.array(ShadeAreaSchema).default([]).describe("面积阴影（如 v-t 图面积表示位移）"),
    annotations: z.array(GraphAnnotationSchema).default([]).describe("关键坐标点与虚线垂线"),
  }),
  doc: {
    summary: "运动学图像（v-t / x-t / a-t，支持分段线、抛物线、面积阴影和坐标虚线标注）",
    example: {
      op: "create",
      id: "vt",
      type: "kin.graph",
      params: {
        kind: "vt",
        tMax: 5,
        yMax: 15,
        segments: [{ t0: 0, y0: 12, t1: 4, y1: 0, color: "normal" }],
        shadeAreas: [{ t0: 0, t1: 4, label: "x=24\\,\\text{m}", color: "applied" }],
        annotations: [
          { t: 0, y: 12, yLabel: "12" },
          { t: 4, y: 0, tLabel: "4" },
        ],
      },
    },
    anchors: { origin: "坐标原点 (0,0)", center: "图区中心", tEnd: "横轴末端", yTop: "纵轴顶端" },
  },
  resolve(p) {
    const kind = (p.kind as "vt" | "xt" | "at") ?? "vt";
    const origin = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const w = Number(p.width ?? 6.2);
    const h = Number(p.height ?? 4.2);
    const tMax = Number(p.tMax ?? 6);
    const yMin = Number(p.yMin ?? 0);
    const yMax = Number(p.yMax ?? 12);
    const ySpan = Math.max(1e-3, yMax - yMin);

    const mapPt = (t: number, y: number): Vec2 => ({
      x: origin.x + (t / tMax) * w,
      y: origin.y + ((y - yMin) / ySpan) * h,
    });

    const axisOrigin = mapPt(0, 0);
    const xStart = mapPt(-tMax * 0.04, 0);
    const xEnd = { x: origin.x + w + 0.45, y: axisOrigin.y };
    const yStart = { x: origin.x, y: origin.y - 0.35 };
    const yEnd = { x: origin.x, y: origin.y + h + 0.45 };

    const defaultYLabel =
      kind === "vt" ? "v/(\\text{m}\\cdot\\text{s}^{-1})" : kind === "xt" ? "x/\\text{m}" : "a/(\\text{m}\\cdot\\text{s}^{-2})";

    const segments = p.segments as z.infer<typeof GraphSegmentSchema>[];
    const shadeAreas = (p.shadeAreas as z.infer<typeof ShadeAreaSchema>[]) ?? [];
    const annotations = (p.annotations as z.infer<typeof GraphAnnotationSchema>[]) ?? [];

    return {
      bbox: bboxFromPoints(
        [
          xStart,
          xEnd,
          yStart,
          yEnd,
          { x: origin.x - 0.85, y: origin.y - 0.7 },
          { x: origin.x + w + 0.7, y: origin.y + h + 0.7 },
        ],
        0.25
      ),
      data: {
        kind,
        origin,
        axisOrigin,
        xStart,
        xEnd,
        yStart,
        yEnd,
        w,
        h,
        tMax,
        yMin,
        yMax,
        ySpan,
        xLabel: p.xLabel ?? "t/\\text{s}",
        yLabel: p.yLabel ?? defaultYLabel,
        segments,
        shadeAreas,
        annotations,
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    const o = d.origin as Vec2;
    const w = d.w as number;
    const h = d.h as number;
    return {
      origin: { kind: "point", pos: d.axisOrigin as Vec2 },
      center: { kind: "point", pos: { x: o.x + w / 2, y: o.y + h / 2 } },
      tEnd: { kind: "point", pos: d.xEnd as Vec2 },
      yTop: { kind: "point", pos: d.yEnd as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const o = d.origin as Vec2;
    const w = d.w as number;
    const h = d.h as number;
    const tMax = d.tMax as number;
    const yMin = d.yMin as number;
    const ySpan = d.ySpan as number;
    const axisOrigin = d.axisOrigin as Vec2;
    const xStart = d.xStart as Vec2;
    const xEnd = d.xEnd as Vec2;
    const yStart = d.yStart as Vec2;
    const yEnd = d.yEnd as Vec2;

    const mapPt = (t: number, y: number): Vec2 => ({
      x: o.x + (t / tMax) * w,
      y: o.y + ((y - yMin) / ySpan) * h,
    });

    const segments = d.segments as z.infer<typeof GraphSegmentSchema>[];
    const shadeAreas = d.shadeAreas as z.infer<typeof ShadeAreaSchema>[];
    const annotations = d.annotations as z.infer<typeof GraphAnnotationSchema>[];

    const parts: DrawPart[] = [
      ...buildArrowParts(xStart, xEnd, { prefix: "ax_t", color: "ink", strokeWidth: 2.3, headLength: 0.26 }),
      ...buildArrowParts(yStart, yEnd, { prefix: "ax_y", color: "ink", strokeWidth: 2.3, headLength: 0.26 }),
      {
        name: "origin_0",
        geometry: { kind: "latex", pos: { x: axisOrigin.x - 0.28, y: axisOrigin.y - 0.3 }, latex: "0", scale: 0.8 },
        color: "ink",
      },
      {
        name: "x_label",
        geometry: { kind: "latex", pos: { x: xEnd.x + 0.15, y: xEnd.y - 0.38 }, latex: String(d.xLabel), scale: 0.85, avoidOverlap: true },
        color: "ink",
      },
      {
        name: "y_label",
        geometry: { kind: "latex", pos: { x: yEnd.x + 0.55, y: yEnd.y + 0.2 }, latex: String(d.yLabel), scale: 0.85, avoidOverlap: true },
        color: "ink",
      },
    ];

    // Shaded area polygons
    shadeAreas.forEach((area, idx) => {
      const samplePts: Vec2[] = [mapPt(area.t0, 0)];
      const steps = 16;
      let sumX = 0;
      let sumY = 0;
      for (let i = 0; i <= steps; i++) {
        const t = area.t0 + ((area.t1 - area.t0) * i) / steps;
        const seg = segments.find((s) => t >= s.t0 - 1e-6 && t <= s.t1 + 1e-6) ?? segments[0];
        const yVal = evalSegmentY(seg, t);
        const pt = mapPt(t, yVal);
        samplePts.push(pt);
        sumX += pt.x;
        sumY += (pt.y + axisOrigin.y) / 2;
      }
      samplePts.push(mapPt(area.t1, 0));
      parts.push({
        name: `shade_${idx}`,
        geometry: { kind: "polyline", points: samplePts, closed: true, fill: true, fillOpacity: 0.18 },
        color: area.color as StyleColor,
        strokeWidth: 0.5,
        rough: false,
      });
      if (area.label) {
        parts.push({
          name: `shade_label_${idx}`,
          geometry: {
            kind: "latex",
            pos: { x: sumX / (steps + 1), y: sumY / (steps + 1) },
            latex: area.label,
            scale: 0.88,
            avoidOverlap: true,
          },
          color: area.color as StyleColor,
        });
      }
    });

    // Graph segments
    segments.forEach((seg, idx) => {
      const steps = seg.curve === "quadratic" ? 24 : 2;
      const pts: Vec2[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = seg.t0 + ((seg.t1 - seg.t0) * i) / steps;
        pts.push(mapPt(t, evalSegmentY(seg, t)));
      }
      parts.push({
        name: `seg_${idx}`,
        geometry: { kind: "polyline", points: pts, closed: false, dashed: Boolean(seg.dashed) },
        color: seg.color as StyleColor,
        strokeWidth: 3.1,
        defaultDuration: 0.65,
      });
      if (seg.label) {
        const mid = pts[Math.floor(pts.length / 2)];
        parts.push({
          name: `seg_label_${idx}`,
          geometry: { kind: "latex", pos: { x: mid.x + 0.35, y: mid.y + 0.35 }, latex: seg.label, scale: 0.85, avoidOverlap: true },
          color: seg.color as StyleColor,
        });
      }
    });

    // Annotations (drop lines + ticks)
    annotations.forEach((ann, idx) => {
      const pt = mapPt(ann.t, ann.y);
      const tAxis = mapPt(ann.t, 0);
      const yAxis = mapPt(0, ann.y);
      if (ann.dropLines) {
        if (Math.abs(pt.y - tAxis.y) > 0.12) {
          parts.push({
            name: `drop_t_${idx}`,
            geometry: { kind: "line", from: pt, to: tAxis, dashed: true },
            color: "aux",
            strokeWidth: 1.5,
          });
        }
        if (Math.abs(pt.x - yAxis.x) > 0.12) {
          parts.push({
            name: `drop_y_${idx}`,
            geometry: { kind: "line", from: pt, to: yAxis, dashed: true },
            color: "aux",
            strokeWidth: 1.5,
          });
        }
      }
      parts.push({
        name: `pt_${idx}`,
        geometry: { kind: "circle", center: pt, r: 0.08, fill: true, fillOpacity: 1 },
        color: ann.color as StyleColor,
        rough: false,
      });
      if (ann.tLabel) {
        parts.push({
          name: `t_tick_${idx}`,
          geometry: { kind: "latex", pos: { x: tAxis.x, y: tAxis.y - 0.36 }, latex: ann.tLabel, scale: 0.82, avoidOverlap: true },
          color: "ink",
        });
      }
      if (ann.yLabel) {
        parts.push({
          name: `y_tick_${idx}`,
          geometry: { kind: "latex", pos: { x: yAxis.x - 0.42, y: yAxis.y }, latex: ann.yLabel, scale: 0.82, avoidOverlap: true },
          color: "ink",
        });
      }
      if (ann.pointLabel) {
        parts.push({
          name: `p_lbl_${idx}`,
          geometry: { kind: "latex", pos: { x: pt.x + 0.32, y: pt.y + 0.32 }, latex: ann.pointLabel, scale: 0.85, avoidOverlap: true },
          color: ann.color as StyleColor,
        });
      }
    });

    return parts;
  },
};
