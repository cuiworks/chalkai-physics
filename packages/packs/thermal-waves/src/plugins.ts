import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type StyleColor, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  bboxFromPoints,
  degToRad,
  lerpVec,
  scale,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
} from "@chalkai-physics/board-engine";
import { buildArrowParts, buildHatchParts } from "@chalkai-physics/pack-core";

export const cylinderPistonPlugin: FigurePlugin = {
  type: "tw.cylinderPiston",
  pack: "thermal-waves",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 1.5, y: 0.4 }),
    width: z.number().positive().default(2.6),
    height: z.number().positive().default(4.0),
    pistonAt: z.number().min(0.2).max(0.85).default(0.55).describe("活塞相对高度 0~1"),
    gasLabel: z.string().default("p, V, T"),
    pistonLabel: z.string().optional().describe("活塞质量标注，如 m, S"),
    externalLabel: z.string().default("p_0"),
    showHeat: z.boolean().default(false).describe("是否在底部画加热箭头 Q"),
  }),
  doc: {
    summary: "封闭气缸与可移动活塞（理想气体状态方程与热力学第一定律）",
    example: { op: "create", id: "cyl", type: "tw.cylinderPiston", params: { pistonAt: 0.55, gasLabel: "p_1, V_1, T_1", pistonLabel: "m, S", showHeat: true } },
    anchors: { gasCenter: "封闭气体中心", pistonCenter: "活塞中心", pistonTop: "活塞上表面中点" },
  },
  resolve(p) {
    const o = (p.origin as Vec2) ?? { x: 1.5, y: 0.4 };
    const w = Number(p.width ?? 2.6);
    const h = Number(p.height ?? 4.0);
    const pistonAt = Number(p.pistonAt ?? 0.55);
    const pistonThick = 0.34;
    const pistonY = o.y + h * pistonAt;

    return {
      bbox: bboxFromPoints(
        [
          { x: o.x - 0.5, y: o.y - (p.showHeat ? 0.9 : 0.4) },
          { x: o.x + w + 0.6, y: o.y + h + 0.7 },
        ],
        0.2
      ),
      data: {
        o,
        w,
        h,
        pistonY,
        pistonThick,
        gasCenter: { x: o.x + w / 2, y: (o.y + pistonY) / 2 },
        pistonCenter: { x: o.x + w / 2, y: pistonY + pistonThick / 2 },
        pistonTop: { x: o.x + w / 2, y: pistonY + pistonThick },
        gasLabel: p.gasLabel ?? "p, V, T",
        pistonLabel: p.pistonLabel,
        externalLabel: p.externalLabel ?? "p_0",
        showHeat: Boolean(p.showHeat),
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    return {
      gasCenter: { kind: "point", pos: d.gasCenter as Vec2 },
      pistonCenter: { kind: "point", pos: d.pistonCenter as Vec2 },
      pistonTop: { kind: "point", pos: d.pistonTop as Vec2 },
      center: { kind: "point", pos: d.gasCenter as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    const w = d.w as number;
    const h = d.h as number;
    const py = d.pistonY as number;
    const pt = d.pistonThick as number;
    const gasCenter = d.gasCenter as Vec2;
    const pistonTop = d.pistonTop as Vec2;

    const parts: DrawPart[] = [
      // Gas tinted volume
      {
        name: "gas_vol",
        geometry: {
          kind: "polyline",
          points: [o, { x: o.x + w, y: o.y }, { x: o.x + w, y: py }, { x: o.x, y: py }],
          closed: true,
          fill: true,
          fillOpacity: 0.1,
        },
        color: "applied",
        strokeWidth: 0,
        rough: false,
      },
      // U-shaped cylinder walls
      {
        name: "walls",
        geometry: {
          kind: "polyline",
          points: [
            { x: o.x, y: o.y + h },
            o,
            { x: o.x + w, y: o.y },
            { x: o.x + w, y: o.y + h },
          ],
          closed: false,
        },
        color: "ink",
        strokeWidth: 3.4,
      },
      // Piston block
      {
        name: "piston",
        geometry: {
          kind: "polyline",
          points: [
            { x: o.x + 0.04, y: py },
            { x: o.x + w - 0.04, y: py },
            { x: o.x + w - 0.04, y: py + pt },
            { x: o.x + 0.04, y: py + pt },
          ],
          closed: true,
          fill: true,
          fillOpacity: 0.28,
        },
        color: "ink",
        strokeWidth: 2.6,
      },
      // Gas label
      {
        name: "gas_lbl",
        geometry: { kind: "latex", pos: gasCenter, latex: String(d.gasLabel), scale: 0.92 },
        color: "applied",
      },
      // Atmospheric pressure arrow
      ...buildArrowParts(add(pistonTop, { x: 0, y: 0.95 }), add(pistonTop, { x: 0, y: 0.12 }), {
        prefix: "atm",
        color: "normal",
        strokeWidth: 2.4,
        headLength: 0.24,
      }),
      {
        name: "atm_lbl",
        geometry: { kind: "latex", pos: add(pistonTop, { x: 0.48, y: 0.65 }), latex: String(d.externalLabel), scale: 0.88, avoidOverlap: true },
        color: "normal",
      },
    ];

    if (d.pistonLabel) {
      parts.push({
        name: "piston_lbl",
        geometry: { kind: "latex", pos: { x: o.x + w + 0.55, y: py + pt / 2 }, latex: String(d.pistonLabel), scale: 0.85, avoidOverlap: true },
        color: "ink",
      });
    }

    if (d.showHeat) {
      parts.push(
        ...buildArrowParts({ x: o.x + w * 0.35, y: o.y - 0.72 }, { x: o.x + w * 0.35, y: o.y - 0.1 }, { prefix: "q1", color: "gravity", strokeWidth: 2.4, headLength: 0.2 }),
        ...buildArrowParts({ x: o.x + w * 0.65, y: o.y - 0.72 }, { x: o.x + w * 0.65, y: o.y - 0.1 }, { prefix: "q2", color: "gravity", strokeWidth: 2.4, headLength: 0.2 }),
        {
          name: "q_lbl",
          geometry: { kind: "latex", pos: { x: o.x + w / 2, y: o.y - 0.9 }, latex: "Q", scale: 0.9, avoidOverlap: true },
          color: "gravity",
        }
      );
    }

    return parts;
  },
};

const PvStateSchema = z.object({
  id: z.string(),
  v: z.number().positive(),
  p: z.number().positive(),
  label: z.string().optional(),
});

const PvProcessSchema = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.enum(["linear", "isothermal"]).default("linear"),
  label: z.string().optional(),
  color: StyleColorSchema.default("normal"),
});

export const pvDiagramPlugin: FigurePlugin = {
  type: "tw.pvDiagram",
  pack: "thermal-waves",
  grade: ["senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 0 }),
    width: z.number().positive().default(5.8),
    height: z.number().positive().default(4.2),
    vMax: z.number().positive().default(4),
    pMax: z.number().positive().default(4),
    states: z.array(PvStateSchema).min(2),
    processes: z.array(PvProcessSchema).min(1),
  }),
  doc: {
    summary: "热力学 p-V 状态变化图（支持等压/等容直线与等温双曲线，自动标出过程方向箭头）",
    example: {
      op: "create",
      id: "pv",
      type: "tw.pvDiagram",
      params: {
        vMax: 4,
        pMax: 4,
        states: [
          { id: "A", v: 1, p: 3, label: "A" },
          { id: "B", v: 3, p: 1, label: "B" },
        ],
        processes: [{ from: "A", to: "B", kind: "isothermal", label: "T=\\text{const}" }],
      },
    },
    anchors: { origin: "原点", center: "中心" },
  },
  resolve(p) {
    const o = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const w = Number(p.width ?? 5.8);
    const h = Number(p.height ?? 4.2);
    const vMax = Number(p.vMax ?? 4);
    const pMax = Number(p.pMax ?? 4);
    return {
      bbox: bboxFromPoints([{ x: o.x - 0.7, y: o.y - 0.6 }, { x: o.x + w + 0.7, y: o.y + h + 0.7 }], 0.2),
      data: { o, w, h, vMax, pMax, states: p.states, processes: p.processes },
    };
  },
  anchors(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    return {
      origin: { kind: "point", pos: o },
      center: { kind: "point", pos: { x: o.x + (d.w as number) / 2, y: o.y + (d.h as number) / 2 } },
    };
  },
  parts(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    const w = d.w as number;
    const h = d.h as number;
    const vMax = d.vMax as number;
    const pMax = d.pMax as number;
    const states = d.states as z.infer<typeof PvStateSchema>[];
    const processes = d.processes as z.infer<typeof PvProcessSchema>[];
    const stateMap = new Map(states.map((s) => [s.id, s]));

    const mapPt = (v: number, pVal: number): Vec2 => ({
      x: o.x + (v / vMax) * w,
      y: o.y + (pVal / pMax) * h,
    });

    const parts: DrawPart[] = [
      ...buildArrowParts({ x: o.x - 0.2, y: o.y }, { x: o.x + w + 0.4, y: o.y }, { prefix: "ax_v", color: "ink", strokeWidth: 2.3, headLength: 0.25 }),
      ...buildArrowParts({ x: o.x, y: o.y - 0.2 }, { x: o.x, y: o.y + h + 0.4 }, { prefix: "ax_p", color: "ink", strokeWidth: 2.3, headLength: 0.25 }),
      { name: "v_lbl", geometry: { kind: "latex", pos: { x: o.x + w + 0.3, y: o.y - 0.35 }, latex: "V", scale: 0.9 }, color: "ink" },
      { name: "p_lbl", geometry: { kind: "latex", pos: { x: o.x - 0.38, y: o.y + h + 0.28 }, latex: "p", scale: 0.9 }, color: "ink" },
    ];

    processes.forEach((proc, idx) => {
      const sA = stateMap.get(proc.from);
      const sB = stateMap.get(proc.to);
      if (!sA || !sB) return;
      const pts: Vec2[] = [];
      const steps = proc.kind === "isothermal" ? 28 : 4;
      const c = sA.p * sA.v;
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const v = sA.v + (sB.v - sA.v) * u;
        const pVal = proc.kind === "isothermal" ? c / Math.max(0.05, v) : sA.p + (sB.p - sA.p) * u;
        pts.push(mapPt(v, pVal));
      }
      const color = (proc.color as StyleColor) ?? "normal";
      parts.push({ name: `proc_${idx}`, geometry: { kind: "polyline", points: pts, closed: false }, color, strokeWidth: 2.9 });
      const midIdx = Math.floor(pts.length / 2);
      if (midIdx > 0 && midIdx < pts.length) {
        parts.push(...buildArrowParts(pts[midIdx - 1], pts[midIdx], { prefix: `pa_${idx}`, color, strokeWidth: 2.9, headLength: 0.22 }));
      }
      if (proc.label) {
        parts.push({
          name: `pl_${idx}`,
          geometry: { kind: "latex", pos: add(pts[midIdx], { x: 0.35, y: 0.32 }), latex: proc.label, scale: 0.84, avoidOverlap: true },
          color,
        });
      }
    });

    states.forEach((st, idx) => {
      const pt = mapPt(st.v, st.p);
      parts.push(
        { name: `sd_v_${idx}`, geometry: { kind: "line", from: pt, to: { x: pt.x, y: o.y }, dashed: true }, color: "aux", strokeWidth: 1.4 },
        { name: `sd_p_${idx}`, geometry: { kind: "line", from: pt, to: { x: o.x, y: pt.y }, dashed: true }, color: "aux", strokeWidth: 1.4 },
        { name: `st_${idx}`, geometry: { kind: "circle", center: pt, r: 0.09, fill: true, fillOpacity: 1 }, color: "gravity", rough: false },
        { name: `sl_${idx}`, geometry: { kind: "latex", pos: add(pt, { x: 0.28, y: 0.28 }), latex: st.label ?? st.id, scale: 0.9, avoidOverlap: true }, color: "ink" }
      );
    });

    return parts;
  },
};

export const waveformPlugin: FigurePlugin = {
  type: "tw.waveform",
  pack: "thermal-waves",
  grade: ["senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 2.2 }),
    width: z.number().positive().default(6.2),
    amplitude: z.number().positive().default(1.25).describe("振幅 A（视觉单位）"),
    wavelength: z.number().positive().default(3.2).describe("波长 λ（视觉单位）"),
    phaseDeg: z.number().default(0).describe("初相位（度）"),
    direction: z.enum(["right", "left"]).default("right").describe("波的传播方向"),
    aLabel: z.string().default("A"),
    lambdaLabel: z.string().default("\\lambda"),
    shiftedWave: z
      .object({
        phaseShiftDeg: z.number().describe("虚线波形相对实线的相移（度，向右传播为负）"),
        label: z.string().optional(),
      })
      .optional(),
    highlightPoint: z
      .object({
        xFrac: z.number().min(0.05).max(0.95).describe("质点沿 x 轴相对位置 0~1"),
        label: z.string().default("P"),
      })
      .optional()
      .describe("高亮一个质点并自动按“同侧法”画出其此刻振动方向箭头"),
  }),
  doc: {
    summary: "横波波形图（支持实线/虚线两时刻波形对比、波长振幅标注及自动同侧法质点振动箭头）",
    example: {
      op: "create",
      id: "wave",
      type: "tw.waveform",
      params: { amplitude: 1.2, wavelength: 3.0, direction: "right", highlightPoint: { xFrac: 0.35, label: "P" } },
    },
    anchors: { origin: "原点", center: "中心", pointP: "高亮质点 P" },
  },
  resolve(p) {
    const o = (p.origin as Vec2) ?? { x: 0, y: 2.2 };
    const w = Number(p.width ?? 6.2);
    const A = Number(p.amplitude ?? 1.25);
    const lam = Number(p.wavelength ?? 3.2);
    const phase = degToRad(Number(p.phaseDeg ?? 0));
    const dir = (p.direction as "right" | "left") ?? "right";

    const evalY = (x: number, extraPhase = 0): number =>
      o.y + A * Math.sin((2 * Math.PI * x) / lam + phase + extraPhase);

    const evalSlope = (x: number): number =>
      A * ((2 * Math.PI) / lam) * Math.cos((2 * Math.PI * x) / lam + phase);

    const pts: Vec2[] = [];
    for (let i = 0; i <= 72; i++) {
      const x = (w * i) / 72;
      pts.push({ x: o.x + x, y: evalY(x) });
    }

    const shifted = p.shiftedWave as { phaseShiftDeg: number; label?: string } | undefined;
    const shiftedPts: Vec2[] = [];
    if (shifted) {
      const sp = degToRad(shifted.phaseShiftDeg);
      for (let i = 0; i <= 72; i++) {
        const x = (w * i) / 72;
        shiftedPts.push({ x: o.x + x, y: evalY(x, sp) });
      }
    }

    const hp = p.highlightPoint as { xFrac: number; label?: string } | undefined;
    let pointP: Vec2 | undefined;
    let vibDirSign: 1 | -1 = 1;
    if (hp) {
      const px = w * hp.xFrac;
      pointP = { x: o.x + px, y: evalY(px) };
      // Wave traveling right: v_y = -v * (dy/dx); traveling left: v_y = +v * (dy/dx)
      const slope = evalSlope(px);
      const vySign = dir === "right" ? -slope : slope;
      vibDirSign = vySign >= 0 ? 1 : -1;
    }

    return {
      bbox: bboxFromPoints(
        [{ x: o.x - 0.7, y: o.y - A - 0.85 }, { x: o.x + w + 0.7, y: o.y + A + 0.9 }],
        0.2
      ),
      data: {
        o,
        w,
        A,
        lam,
        dir,
        pts,
        shiftedPts,
        shiftedLabel: shifted?.label,
        pointP,
        pointPLabel: hp?.label ?? "P",
        vibDirSign,
        aLabel: p.aLabel ?? "A",
        lambdaLabel: p.lambdaLabel ?? "\\lambda",
      },
    };
  },
  anchors(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    const res: Record<string, Anchor> = {
      origin: { kind: "point", pos: o },
      center: { kind: "point", pos: { x: o.x + (d.w as number) / 2, y: o.y } },
    };
    if (d.pointP) res.pointP = { kind: "point", pos: d.pointP as Vec2 };
    return res;
  },
  parts(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    const w = d.w as number;
    const A = d.A as number;
    const lam = d.lam as number;
    const dir = d.dir as "right" | "left";

    const parts: DrawPart[] = [
      ...buildArrowParts({ x: o.x - 0.25, y: o.y }, { x: o.x + w + 0.45, y: o.y }, { prefix: "ax_x", color: "ink", strokeWidth: 2.2, headLength: 0.24 }),
      ...buildArrowParts({ x: o.x, y: o.y - A - 0.45 }, { x: o.x, y: o.y + A + 0.5 }, { prefix: "ax_y", color: "ink", strokeWidth: 2.2, headLength: 0.24 }),
      { name: "x_lbl", geometry: { kind: "latex", pos: { x: o.x + w + 0.35, y: o.y - 0.32 }, latex: "x", scale: 0.88 }, color: "ink" },
      { name: "y_lbl", geometry: { kind: "latex", pos: { x: o.x - 0.32, y: o.y + A + 0.42 }, latex: "y", scale: 0.88 }, color: "ink" },
      // Amplitude & wavelength guides
      { name: "a_lbl", geometry: { kind: "latex", pos: { x: o.x - 0.35, y: o.y + A }, latex: String(d.aLabel), scale: 0.82 }, color: "aux" },
      { name: "wave", geometry: { kind: "polyline", points: d.pts as Vec2[], closed: false }, color: "normal", strokeWidth: 3.1, defaultDuration: 0.85 },
      // Wave propagation arrow
      ...buildArrowParts(
        { x: o.x + w * (dir === "right" ? 0.68 : 0.92), y: o.y + A + 0.5 },
        { x: o.x + w * (dir === "right" ? 0.92 : 0.68), y: o.y + A + 0.5 },
        { prefix: "prop", color: "applied", strokeWidth: 2.4, headLength: 0.22 }
      ),
      { name: "prop_lbl", geometry: { kind: "latex", pos: { x: o.x + w * 0.8, y: o.y + A + 0.78 }, latex: "v", scale: 0.85 }, color: "applied" },
    ];

    if (lam <= w * 0.95) {
      const yLam = o.y - A - 0.42;
      const midLam = o.x + lam / 2;
      parts.push(
        ...buildArrowParts({ x: midLam, y: yLam }, { x: o.x, y: yLam }, { prefix: "lam1", color: "aux", strokeWidth: 1.6, headLength: 0.18 }),
        ...buildArrowParts({ x: midLam, y: yLam }, { x: o.x + lam, y: yLam }, { prefix: "lam2", color: "aux", strokeWidth: 1.6, headLength: 0.18 }),
        { name: "lam_lbl", geometry: { kind: "latex", pos: { x: midLam, y: yLam - 0.3 }, latex: String(d.lambdaLabel), scale: 0.85 }, color: "aux" }
      );
    }

    const shiftedPts = d.shiftedPts as Vec2[];
    if (shiftedPts.length > 0) {
      parts.push({
        name: "wave_shifted",
        geometry: { kind: "polyline", points: shiftedPts, closed: false, dashed: true },
        color: "velocity",
        strokeWidth: 2.3,
      });
    }

    if (d.pointP) {
      const pt = d.pointP as Vec2;
      const sign = d.vibDirSign as 1 | -1;
      const tip: Vec2 = { x: pt.x, y: pt.y + sign * 0.85 };
      parts.push(
        { name: "p_dot", geometry: { kind: "circle", center: pt, r: 0.11, fill: true, fillOpacity: 1 }, color: "gravity", rough: false },
        ...buildArrowParts(pt, tip, { prefix: "p_vib", color: "gravity", strokeWidth: 2.8, headLength: 0.24 }),
        { name: "p_lbl", geometry: { kind: "latex", pos: add(tip, { x: 0.34, y: 0 }), latex: String(d.pointPLabel), scale: 0.9, avoidOverlap: true }, color: "gravity" }
      );
    }

    return parts;
  },
};

export const pendulumPlugin: FigurePlugin = {
  type: "tw.pendulum",
  pack: "thermal-waves",
  grade: ["junior", "senior"],
  params: z.object({
    pivot: Vec2Schema.default({ x: 3.0, y: 4.5 }),
    length: z.number().positive().default(3.2).describe("摆长 L"),
    angleDeg: z.number().min(-60).max(60).default(24).describe("偏角（度，正为向右偏）"),
    lLabel: z.string().default("L"),
    bobLabel: z.string().default("m"),
    angleLabel: z.string().default("\\theta"),
  }),
  doc: {
    summary: "单摆示意图（含天花板悬点、竖直平衡虚线、摆角弧与摆球）",
    example: { op: "create", id: "pend", type: "tw.pendulum", params: { length: 3.2, angleDeg: 25, lLabel: "L", bobLabel: "m", angleLabel: "\\theta" } },
    anchors: { pivot: "悬点 O", bob: "摆球中心", equilibrium: "最低点平衡位置" },
  },
  resolve(p) {
    const pivot = (p.pivot as Vec2) ?? { x: 3.0, y: 4.5 };
    const L = Number(p.length ?? 3.2);
    const rad = degToRad(Number(p.angleDeg ?? 24));
    const bob: Vec2 = { x: pivot.x + Math.sin(rad) * L, y: pivot.y - Math.cos(rad) * L };
    const eq: Vec2 = { x: pivot.x, y: pivot.y - L };
    const ceilL: Vec2 = { x: pivot.x - 1.2, y: pivot.y };
    const ceilR: Vec2 = { x: pivot.x + 1.2, y: pivot.y };

    return {
      bbox: bboxFromPoints([pivot, bob, eq, ceilL, ceilR], 0.45),
      data: { pivot, L, rad, bob, eq, ceilL, ceilR, lLabel: p.lLabel ?? "L", bobLabel: p.bobLabel ?? "m", angleLabel: p.angleLabel ?? "\\theta" },
    };
  },
  anchors(geo) {
    const d = geo.data;
    return {
      pivot: { kind: "point", pos: d.pivot as Vec2 },
      bob: { kind: "point", pos: d.bob as Vec2 },
      center: { kind: "point", pos: d.bob as Vec2 },
      equilibrium: { kind: "point", pos: d.eq as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const pivot = d.pivot as Vec2;
    const bob = d.bob as Vec2;
    const eq = d.eq as Vec2;
    const rad = d.rad as number;
    const ceilL = d.ceilL as Vec2;
    const ceilR = d.ceilR as Vec2;

    const startA = -Math.PI / 2;
    const endA = -Math.PI / 2 + rad;
    const midA = (startA + endA) / 2;

    return [
      { name: "ceil", geometry: { kind: "line", from: ceilL, to: ceilR }, color: "ink", strokeWidth: 2.6 },
      ...buildHatchParts(ceilL, ceilR, { x: 0, y: 1 }, { prefix: "ch", spacing: 0.35, depth: 0.22 }),
      { name: "eq_line", geometry: { kind: "line", from: pivot, to: eq, dashed: true }, color: "aux", strokeWidth: 1.6 },
      { name: "string", geometry: { kind: "line", from: pivot, to: bob }, color: "ink", strokeWidth: 2.3 },
      { name: "l_lbl", geometry: { kind: "latex", pos: add(lerpVec(pivot, bob, 0.5), { x: 0.35, y: 0.1 }), latex: String(d.lLabel), scale: 0.88, avoidOverlap: true }, color: "ink" },
      { name: "ang_arc", geometry: { kind: "arc", center: pivot, r: 0.9, startAngle: startA, endAngle: endA }, color: "aux", strokeWidth: 1.7 },
      { name: "ang_lbl", geometry: { kind: "latex", pos: { x: pivot.x + Math.cos(midA) * 1.25, y: pivot.y + Math.sin(midA) * 1.25 }, latex: String(d.angleLabel), scale: 0.82, avoidOverlap: true }, color: "aux" },
      { name: "bob", geometry: { kind: "circle", center: bob, r: 0.3, fill: true, fillOpacity: 0.16 }, color: "normal", strokeWidth: 2.6 },
      { name: "bob_lbl", geometry: { kind: "latex", pos: bob, latex: String(d.bobLabel), scale: 0.88 }, color: "normal" },
    ];
  },
};

export const thermalWavesPack: FigurePlugin[] = [
  cylinderPistonPlugin,
  pvDiagramPlugin,
  waveformPlugin,
  pendulumPlugin,
];
export { scale };
