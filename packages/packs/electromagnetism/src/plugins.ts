import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type StyleColor, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  angleOf,
  bboxFromPoints,
  degToRad,
  lerpVec,
  norm,
  perpCCW,
  perpCW,
  rot,
  scale,
  sub,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
  type SceneCtx,
} from "@chalkai-physics/board-engine";
import { buildArrowParts, buildRightAnglePart } from "@chalkai-physics/pack-core";

export const uniformFieldPlugin: FigurePlugin = {
  type: "em.uniformField",
  pack: "electromagnetism",
  grade: ["senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 0 }).describe("场区左下角坐标"),
    width: z.number().positive().default(5.2),
    height: z.number().positive().default(4.0),
    kind: z.enum(["B_in", "B_out", "E_right", "E_down", "E_up"]).default("B_in").describe("B_in(×垂直纸面向里)、B_out(·向外)、E_right/down/up(匀强电场)"),
    label: z.string().default("B"),
    showBorder: z.boolean().default(true),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "匀强磁场（× / · 阵列）或匀强电场（平行电场线）区域",
    example: { op: "create", id: "Bfield", type: "em.uniformField", params: { origin: { x: 0, y: 0 }, width: 5, height: 4, kind: "B_in", label: "B" } },
    anchors: { center: "场区中心", leftMid: "左边界中点", rightMid: "右边界中点", topMid: "上边界中点", bottomMid: "下边界中点" },
  },
  resolve(p) {
    const o = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const w = Number(p.width ?? 5.2);
    const h = Number(p.height ?? 4.0);
    const kind = (p.kind as string) ?? "B_in";
    const color: StyleColor =
      (p.color as StyleColor | undefined) ?? (kind.startsWith("B") ? "magnetic" : "electric");
    return {
      bbox: bboxFromPoints([o, { x: o.x + w, y: o.y + h }], 0.35),
      data: { o, w, h, kind, label: p.label ?? (kind.startsWith("B") ? "B" : "E"), showBorder: p.showBorder !== false, color },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const o = geo.data.o as Vec2;
    const w = geo.data.w as number;
    const h = geo.data.h as number;
    return {
      center: { kind: "point", pos: { x: o.x + w / 2, y: o.y + h / 2 } },
      leftMid: { kind: "point", pos: { x: o.x, y: o.y + h / 2 } },
      rightMid: { kind: "point", pos: { x: o.x + w, y: o.y + h / 2 } },
      topMid: { kind: "point", pos: { x: o.x + w / 2, y: o.y + h } },
      bottomMid: { kind: "point", pos: { x: o.x + w / 2, y: o.y } },
    };
  },
  parts(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    const w = d.w as number;
    const h = d.h as number;
    const kind = d.kind as string;
    const color = d.color as StyleColor;
    const parts: DrawPart[] = [];

    if (d.showBorder) {
      parts.push({
        name: "border",
        geometry: {
          kind: "polyline",
          points: [o, { x: o.x + w, y: o.y }, { x: o.x + w, y: o.y + h }, { x: o.x, y: o.y + h }],
          closed: true,
          dashed: true,
          fill: true,
          fillOpacity: 0.04,
        },
        color,
        strokeWidth: 1.8,
      });
    }

    if (kind === "B_in" || kind === "B_out") {
      const cols = Math.max(2, Math.round(w / 1.15));
      const rows = Math.max(2, Math.round(h / 1.1));
      const dx = w / (cols + 0.4);
      const dy = h / (rows + 0.4);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cx = o.x + (c + 0.7) * dx;
          const cy = o.y + (r + 0.7) * dy;
          if (kind === "B_in") {
            const s = 0.12;
            parts.push(
              { name: `x1_${r}_${c}`, geometry: { kind: "line", from: { x: cx - s, y: cy - s }, to: { x: cx + s, y: cy + s } }, color, strokeWidth: 1.7, opacity: 0.55 },
              { name: `x2_${r}_${c}`, geometry: { kind: "line", from: { x: cx - s, y: cy + s }, to: { x: cx + s, y: cy - s } }, color, strokeWidth: 1.7, opacity: 0.55 }
            );
          } else {
            parts.push({
              name: `dot_${r}_${c}`,
              geometry: { kind: "circle", center: { x: cx, y: cy }, r: 0.07, fill: true, fillOpacity: 0.75 },
              color,
              rough: false,
            });
          }
        }
      }
    } else {
      const count = 4;
      for (let i = 0; i < count; i++) {
        const frac = (i + 0.5) / count;
        let from: Vec2;
        let to: Vec2;
        if (kind === "E_right") {
          from = { x: o.x + 0.25, y: o.y + h * frac };
          to = { x: o.x + w - 0.25, y: o.y + h * frac };
        } else if (kind === "E_down") {
          from = { x: o.x + w * frac, y: o.y + h - 0.25 };
          to = { x: o.x + w * frac, y: o.y + 0.25 };
        } else {
          from = { x: o.x + w * frac, y: o.y + 0.25 };
          to = { x: o.x + w * frac, y: o.y + h - 0.25 };
        }
        parts.push(...buildArrowParts(from, to, { prefix: `ef_${i}`, color, strokeWidth: 1.8, headLength: 0.22 }));
      }
    }

    parts.push({
      name: "label",
      geometry: { kind: "latex", pos: { x: o.x + w - 0.35, y: o.y + h + 0.32 }, latex: String(d.label), scale: 0.95, avoidOverlap: true },
      color,
    });
    return parts;
  },
};

export const chargePlugin: FigurePlugin = {
  type: "em.charge",
  pack: "electromagnetism",
  grade: ["junior", "senior"],
  params: z.object({
    pos: Vec2Schema.default({ x: 3, y: 2.5 }),
    sign: z.enum(["+", "-"]).default("+"),
    label: z.string().optional(),
    showFieldLines: z.boolean().default(true),
  }),
  doc: {
    summary: "点电荷及径向电场线（正电荷向外，负电荷向内）",
    example: { op: "create", id: "q1", type: "em.charge", params: { pos: { x: 3, y: 2.5 }, sign: "+", label: "+Q", showFieldLines: true } },
    anchors: { center: "电荷中心" },
  },
  resolve(p) {
    const pos = (p.pos as Vec2) ?? { x: 3, y: 2.5 };
    const sign = (p.sign as "+" | "-") ?? "+";
    const rField = p.showFieldLines !== false ? 1.8 : 0.45;
    return {
      bbox: bboxFromPoints([pos], rField + 0.25),
      data: { pos, sign, label: p.label ?? `${sign}q`, showFieldLines: p.showFieldLines !== false },
    };
  },
  anchors(geo) {
    return { center: { kind: "point", pos: geo.data.pos as Vec2 } };
  },
  parts(geo) {
    const pos = geo.data.pos as Vec2;
    const sign = geo.data.sign as "+" | "-";
    const color: StyleColor = sign === "+" ? "gravity" : "normal";
    const parts: DrawPart[] = [
      { name: "body", geometry: { kind: "circle", center: pos, r: 0.34, fill: true, fillOpacity: 0.16 }, color, strokeWidth: 2.6 },
      { name: "sign", geometry: { kind: "latex", pos, latex: sign, scale: 0.95 }, color },
    ];
    if (geo.data.showFieldLines) {
      const rays = 8;
      for (let i = 0; i < rays; i++) {
        const ang = (Math.PI * 2 * i) / rays;
        const dir = { x: Math.cos(ang), y: Math.sin(ang) };
        const pIn = add(pos, scale(dir, 0.48));
        const pOut = add(pos, scale(dir, 1.75));
        const from = sign === "+" ? pIn : pOut;
        const to = sign === "+" ? pOut : pIn;
        parts.push(...buildArrowParts(from, to, { prefix: `fl_${i}`, color: "electric", strokeWidth: 1.7, headLength: 0.2 }));
      }
    }
    if (geo.data.label) {
      parts.push({
        name: "label",
        geometry: { kind: "latex", pos: add(pos, { x: 0.65, y: 0.55 }), latex: String(geo.data.label), scale: 0.9, avoidOverlap: true },
        color,
      });
    }
    return parts;
  },
};

export const particlePathPlugin: FigurePlugin = {
  type: "em.particlePath",
  pack: "electromagnetism",
  grade: ["senior"],
  params: z.object({
    entry: z.union([z.string(), Vec2Schema]).default({ x: 0, y: 2 }).describe("粒子入射点（可引用 Bfield.leftMid）"),
    v0Dir: z.string().default("right").describe("入射速度方向：right / up / angle(deg)"),
    radius: z.number().positive().default(2.0).describe("圆周轨迹半径 R"),
    turn: z.enum(["ccw", "cw"]).default("ccw").describe("偏转方向：ccw 逆时针（如正电荷入×磁场向右射入向上偏） / cw 顺时针"),
    sweepDeg: z.number().min(15).max(300).default(90).describe("圆心偏转角（度）"),
    qLabel: z.string().default("+q"),
    vLabel: z.string().default("v_0"),
    rLabel: z.string().default("R"),
    angleLabel: z.string().default("\\theta"),
    showLorentz: z.boolean().default(true).describe("是否画出入射点的洛伦兹力 F_洛"),
    showExitVelocity: z.boolean().default(true).describe("是否画出出射切向速度"),
  }),
  doc: {
    summary: "带电粒子在匀强磁场中的圆弧偏转轨迹（自动求圆心 O、半径 R、偏转角与洛伦兹力）",
    example: {
      op: "create",
      id: "path",
      type: "em.particlePath",
      params: { entry: "Bfield.leftMid", v0Dir: "right", radius: 2.0, turn: "ccw", sweepDeg: 90, qLabel: "+q", rLabel: "R" },
    },
    anchors: { entry: "入射点", exit: "出射点", center: "轨迹圆心 O" },
  },
  resolve(p, ctx: SceneCtx) {
    const entry = ctx.resolvePoint(p.entry as string | Vec2);
    const vDir = norm(ctx.resolveDirection(String(p.v0Dir ?? "right")));
    const R = Number(p.radius ?? 2.0);
    const turn = (p.turn as "ccw" | "cw") ?? "ccw";
    const sweepRad = degToRad(Number(p.sweepDeg ?? 90));

    // Normal pointing from entry toward circle center O (also initial Lorentz force direction!)
    const toCenterDir = turn === "ccw" ? perpCCW(vDir) : perpCW(vDir);
    const center = add(entry, scale(toCenterDir, R));

    const startAng = angleOf(sub(entry, center));
    const endAng = turn === "ccw" ? startAng + sweepRad : startAng - sweepRad;
    const exit: Vec2 = { x: center.x + Math.cos(endAng) * R, y: center.y + Math.sin(endAng) * R };
    const exitRadiusDir = norm(sub(exit, center));
    const exitVelDir = turn === "ccw" ? perpCCW(exitRadiusDir) : perpCW(exitRadiusDir);

    const v0Tip = add(entry, scale(vDir, 1.35));
    const lorentzTip = add(entry, scale(toCenterDir, Math.min(1.25, R * 0.6)));
    const exitVTip = add(exit, scale(exitVelDir, 1.35));

    const arcPts: Vec2[] = [];
    for (let i = 0; i <= 32; i++) {
      const a = startAng + ((endAng - startAng) * i) / 32;
      arcPts.push({ x: center.x + Math.cos(a) * R, y: center.y + Math.sin(a) * R });
    }

    return {
      bbox: bboxFromPoints([...arcPts, center, v0Tip, lorentzTip, exitVTip], 0.35),
      data: {
        entry,
        exit,
        center,
        R,
        turn,
        startAng,
        endAng,
        vDir,
        toCenterDir,
        exitRadiusDir,
        exitVelDir,
        v0Tip,
        lorentzTip,
        exitVTip,
        qLabel: p.qLabel ?? "+q",
        vLabel: p.vLabel ?? "v_0",
        rLabel: p.rLabel ?? "R",
        angleLabel: p.angleLabel ?? "\\theta",
        showLorentz: p.showLorentz !== false,
        showExitVelocity: p.showExitVelocity !== false,
      },
    };
  },
  anchors(geo) {
    const d = geo.data;
    return {
      entry: { kind: "point", pos: d.entry as Vec2, dir: d.vDir as Vec2 },
      exit: { kind: "point", pos: d.exit as Vec2, dir: d.exitVelDir as Vec2 },
      center: { kind: "point", pos: d.center as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const entry = d.entry as Vec2;
    const exit = d.exit as Vec2;
    const center = d.center as Vec2;
    const R = d.R as number;
    const startAng = d.startAng as number;
    const endAng = d.endAng as number;
    const vDir = d.vDir as Vec2;
    const toCenterDir = d.toCenterDir as Vec2;

    const parts: DrawPart[] = [
      { name: "center_dot", geometry: { kind: "circle", center, r: 0.08, fill: true, fillOpacity: 1 }, color: "aux", rough: false },
      { name: "center_lbl", geometry: { kind: "latex", pos: add(center, { x: -0.32, y: 0.28 }), latex: "O", scale: 0.85, avoidOverlap: true }, color: "aux" },
      { name: "rad_1", geometry: { kind: "line", from: center, to: entry, dashed: true }, color: "aux", strokeWidth: 1.7 },
      { name: "rad_2", geometry: { kind: "line", from: center, to: exit, dashed: true }, color: "aux", strokeWidth: 1.7 },
      {
        name: "r_lbl",
        geometry: { kind: "latex", pos: add(lerpVec(center, exit, 0.52), { x: 0.35, y: 0.2 }), latex: String(d.rLabel), scale: 0.88, avoidOverlap: true },
        color: "aux",
      },
      {
        name: "sweep_arc",
        geometry: { kind: "arc", center, r: Math.min(0.65, R * 0.35), startAngle: startAng, endAngle: endAng },
        color: "aux",
        strokeWidth: 1.6,
      },
      {
        name: "arc",
        geometry: { kind: "arc", center, r: R, startAngle: startAng, endAngle: endAng },
        color: "velocity",
        strokeWidth: 3.1,
        defaultDuration: 0.85,
      },
      { name: "particle", geometry: { kind: "circle", center: entry, r: 0.14, fill: true, fillOpacity: 0.85 }, color: "gravity", rough: false },
      ...buildArrowParts(entry, d.v0Tip as Vec2, { prefix: "v0", color: "velocity", strokeWidth: 2.7, headLength: 0.28 }),
      { name: "v0_lbl", geometry: { kind: "latex", pos: add(d.v0Tip as Vec2, { x: 0.15, y: -0.35 }), latex: String(d.vLabel), scale: 0.88, avoidOverlap: true }, color: "velocity" },
    ];

    if (d.angleLabel) {
      const midAng = (startAng + endAng) / 2;
      const ar = Math.min(0.65, R * 0.35) + 0.32;
      parts.push({
        name: "ang_lbl",
        geometry: { kind: "latex", pos: { x: center.x + Math.cos(midAng) * ar, y: center.y + Math.sin(midAng) * ar }, latex: String(d.angleLabel), scale: 0.8, avoidOverlap: true },
        color: "aux",
      });
    }

    if (d.showLorentz) {
      parts.push(
        buildRightAnglePart(entry, vDir, toCenterDir, 0.22, { name: "ra_in", color: "aux" }),
        ...buildArrowParts(entry, d.lorentzTip as Vec2, { prefix: "f_lor", color: "magnetic", strokeWidth: 2.8, headLength: 0.28 }),
        {
          name: "f_lor_lbl",
          geometry: { kind: "latex", pos: add(d.lorentzTip as Vec2, scale(vDir, -0.45)), latex: "F_{\\text{洛}}", scale: 0.85, avoidOverlap: true },
          color: "magnetic",
        }
      );
    }

    if (d.showExitVelocity) {
      parts.push(
        ...buildArrowParts(exit, d.exitVTip as Vec2, { prefix: "v_out", color: "velocity", strokeWidth: 2.7, headLength: 0.28 }),
        { name: "v_out_lbl", geometry: { kind: "latex", pos: add(d.exitVTip as Vec2, { x: 0.3, y: 0.2 }), latex: "v", scale: 0.88, avoidOverlap: true }, color: "velocity" }
      );
    }

    return parts;
  },
};

export const railsRodPlugin: FigurePlugin = {
  type: "em.railsRod",
  pack: "electromagnetism",
  grade: ["senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 0 }),
    length: z.number().positive().default(5.6),
    spacing: z.number().positive().default(2.6).describe("两平行导轨间距 L"),
    rodAt: z.number().min(0.2).max(0.9).default(0.58).describe("导体棒位置 0~1"),
    fieldDir: z.enum(["in", "out"]).default("in"),
    leftLabel: z.string().default("R"),
    rodLabel: z.string().default("ab"),
    vLabel: z.string().default("v"),
    showAmpereForce: z.boolean().default(true),
  }),
  doc: {
    summary: "电磁感应双导轨 + 滑动导体棒切割磁感线（含电阻 R、匀强磁场 B、速度 v 与安培力 F_安）",
    example: { op: "create", id: "rails", type: "em.railsRod", params: { rodAt: 0.6, leftLabel: "R", rodLabel: "ab", vLabel: "v" } },
    anchors: { rodCenter: "导体棒中点", leftCenter: "左侧电阻中心" },
  },
  resolve(p) {
    const o = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const length = Number(p.length ?? 5.6);
    const spacing = Number(p.spacing ?? 2.6);
    const rodX = o.x + length * Number(p.rodAt ?? 0.58);
    return {
      bbox: bboxFromPoints([o, { x: o.x + length + 0.5, y: o.y + spacing + 0.5 }], 0.4),
      data: {
        o,
        length,
        spacing,
        rodX,
        fieldDir: p.fieldDir ?? "in",
        leftLabel: p.leftLabel ?? "R",
        rodLabel: p.rodLabel ?? "ab",
        vLabel: p.vLabel ?? "v",
        showAmpereForce: p.showAmpereForce !== false,
      },
    };
  },
  anchors(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    const spacing = d.spacing as number;
    const rodX = d.rodX as number;
    return {
      rodCenter: { kind: "point", pos: { x: rodX, y: o.y + spacing / 2 } },
      leftCenter: { kind: "point", pos: { x: o.x, y: o.y + spacing / 2 } },
      center: { kind: "point", pos: { x: o.x + (d.length as number) / 2, y: o.y + spacing / 2 } },
    };
  },
  parts(geo) {
    const d = geo.data;
    const o = d.o as Vec2;
    const len = d.length as number;
    const sp = d.spacing as number;
    const rodX = d.rodX as number;
    const midY = o.y + sp / 2;

    const parts: DrawPart[] = [
      // Top & bottom rails
      { name: "rail_top", geometry: { kind: "line", from: { x: o.x, y: o.y + sp }, to: { x: o.x + len, y: o.y + sp } }, color: "ink", strokeWidth: 2.8 },
      { name: "rail_bot", geometry: { kind: "line", from: o, to: { x: o.x + len, y: o.y } }, color: "ink", strokeWidth: 2.8 },
      // Left resistor box
      { name: "res_top", geometry: { kind: "line", from: { x: o.x, y: o.y + sp }, to: { x: o.x, y: midY + 0.5 } }, color: "ink", strokeWidth: 2.4 },
      { name: "res_bot", geometry: { kind: "line", from: o, to: { x: o.x, y: midY - 0.5 } }, color: "ink", strokeWidth: 2.4 },
      {
        name: "res_box",
        geometry: {
          kind: "polyline",
          points: [
            { x: o.x - 0.22, y: midY - 0.5 },
            { x: o.x + 0.22, y: midY - 0.5 },
            { x: o.x + 0.22, y: midY + 0.5 },
            { x: o.x - 0.22, y: midY + 0.5 },
          ],
          closed: true,
          fill: true,
          fillOpacity: 0.08,
        },
        color: "ink",
        strokeWidth: 2.5,
      },
      { name: "res_lbl", geometry: { kind: "latex", pos: { x: o.x - 0.55, y: midY }, latex: String(d.leftLabel), scale: 0.9, avoidOverlap: true }, color: "ink" },
      // Magnetic field × markers
      ...[0.28, 0.5, 0.78].flatMap((fx, i): DrawPart[] =>
        [0.3, 0.7].flatMap((fy, j): DrawPart[] => {
          const cx = o.x + len * fx;
          const cy = o.y + sp * fy;
          const s = 0.1;
          return d.fieldDir === "in"
            ? [
                { name: `bx1_${i}_${j}`, geometry: { kind: "line", from: { x: cx - s, y: cy - s }, to: { x: cx + s, y: cy + s } }, color: "magnetic", strokeWidth: 1.6, opacity: 0.5 },
                { name: `bx2_${i}_${j}`, geometry: { kind: "line", from: { x: cx - s, y: cy + s }, to: { x: cx + s, y: cy - s } }, color: "magnetic", strokeWidth: 1.6, opacity: 0.5 },
              ]
            : [
                { name: `bd_${i}_${j}`, geometry: { kind: "circle", center: { x: cx, y: cy }, r: 0.06, fill: true, fillOpacity: 0.7 }, color: "magnetic", rough: false },
              ];
        })
      ),
      { name: "b_lbl", geometry: { kind: "latex", pos: { x: o.x + len - 0.3, y: o.y + sp + 0.36 }, latex: "B", scale: 0.9, avoidOverlap: true }, color: "magnetic" },
      // Conducting rod
      { name: "rod", geometry: { kind: "line", from: { x: rodX, y: o.y - 0.18 }, to: { x: rodX, y: o.y + sp + 0.18 } }, color: "applied", strokeWidth: 4.5 },
      { name: "rod_lbl", geometry: { kind: "latex", pos: { x: rodX, y: o.y + sp + 0.45 }, latex: String(d.rodLabel), scale: 0.9, avoidOverlap: true }, color: "applied" },
      // Velocity arrow to the right
      ...buildArrowParts({ x: rodX + 0.15, y: midY }, { x: rodX + 1.35, y: midY }, { prefix: "v", color: "velocity", strokeWidth: 2.8, headLength: 0.26 }),
      { name: "v_lbl", geometry: { kind: "latex", pos: { x: rodX + 1.0, y: midY + 0.36 }, latex: String(d.vLabel), scale: 0.9, avoidOverlap: true }, color: "velocity" },
    ];

    if (d.showAmpereForce) {
      parts.push(
        ...buildArrowParts({ x: rodX - 0.15, y: midY }, { x: rodX - 1.3, y: midY }, { prefix: "fa", color: "gravity", strokeWidth: 2.8, headLength: 0.26 }),
        { name: "fa_lbl", geometry: { kind: "latex", pos: { x: rodX - 0.9, y: midY + 0.38 }, latex: "F_{\\text{安}}", scale: 0.88, avoidOverlap: true }, color: "gravity" }
      );
    }

    return parts;
  },
};

export const electromagnetismPack: FigurePlugin[] = [
  uniformFieldPlugin,
  chargePlugin,
  particlePathPlugin,
  railsRodPlugin,
];

export { rot };
