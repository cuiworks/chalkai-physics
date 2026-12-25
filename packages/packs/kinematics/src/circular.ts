import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type StyleColor, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  bboxFromPoints,
  degToRad,
  lerpVec,
  norm,
  perpCCW,
  perpCW,
  scale,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
} from "@chalkai-physics/board-engine";
import { buildArrowParts, buildRightAnglePart } from "@chalkai-physics/pack-core";

export const circularMotionPlugin: FigurePlugin = {
  type: "kin.circularMotion",
  pack: "kinematics",
  grade: ["senior"],
  params: z.object({
    center: Vec2Schema.default({ x: 3, y: 3 }).describe("圆心 O 坐标"),
    r: z.number().positive().default(2.1).describe("轨道半径"),
    angleDeg: z.number().default(35).describe("质点当前位置角（度，从 +x 逆时针）"),
    omegaDir: z.enum(["ccw", "cw"]).default("ccw").describe("旋转方向：ccw 逆时针 / cw 顺时针"),
    centerLabel: z.string().default("O"),
    rLabel: z.string().default("R"),
    ballLabel: z.string().default("m"),
    showVelocity: z.boolean().default(true),
    vLabel: z.string().default("v"),
    showCentripetal: z.boolean().default(true),
    centripetalLabel: z.string().default("F_n"),
    color: StyleColorSchema.default("ink"),
  }),
  doc: {
    summary: "匀速圆周运动示意图（严格保证线速度切向垂直半径、向心力指向圆心）",
    example: {
      op: "create",
      id: "cm",
      type: "kin.circularMotion",
      params: { r: 2.1, angleDeg: 40, vLabel: "v", centripetalLabel: "F_n" },
    },
    anchors: { center: "圆心 O", ball: "质点位置", radialIn: "指向圆心方向", tangent: "切线速度方向" },
  },
  resolve(p) {
    const center = (p.center as Vec2) ?? { x: 3, y: 3 };
    const r = Number(p.r ?? 2.1);
    const rad = degToRad(Number(p.angleDeg ?? 35));
    const radialOut: Vec2 = { x: Math.cos(rad), y: Math.sin(rad) };
    const radialIn = scale(radialOut, -1);
    const tangent = (p.omegaDir ?? "ccw") === "ccw" ? perpCCW(radialOut) : perpCW(radialOut);

    const ball = add(center, scale(radialOut, r));
    const vTip = add(ball, scale(tangent, 1.55));
    const fnTip = add(ball, scale(radialIn, Math.min(1.4, r * 0.65)));

    return {
      bbox: bboxFromPoints([center, ball, vTip, fnTip, { x: center.x - r, y: center.y - r }, { x: center.x + r, y: center.y + r }], 0.4),
      data: {
        center,
        r,
        rad,
        radialOut,
        radialIn,
        tangent,
        ball,
        vTip,
        fnTip,
        centerLabel: p.centerLabel ?? "O",
        rLabel: p.rLabel ?? "R",
        ballLabel: p.ballLabel ?? "m",
        showVelocity: p.showVelocity !== false,
        vLabel: p.vLabel ?? "v",
        showCentripetal: p.showCentripetal !== false,
        centripetalLabel: p.centripetalLabel ?? "F_n",
        color: p.color ?? "ink",
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    return {
      center: { kind: "point", pos: d.center as Vec2 },
      ball: { kind: "point", pos: d.ball as Vec2, dir: d.tangent as Vec2, normal: d.radialIn as Vec2 },
      radialIn: { kind: "direction", vec: d.radialIn as Vec2 },
      tangent: { kind: "direction", vec: d.tangent as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const center = d.center as Vec2;
    const r = d.r as number;
    const ball = d.ball as Vec2;
    const radialIn = d.radialIn as Vec2;
    const tangent = d.tangent as Vec2;
    const vTip = d.vTip as Vec2;
    const fnTip = d.fnTip as Vec2;
    const color = (d.color as StyleColor) ?? "ink";

    const parts: DrawPart[] = [
      { name: "orbit", geometry: { kind: "circle", center, r, dashed: true }, color: "aux", strokeWidth: 2.1 },
      { name: "center_dot", geometry: { kind: "circle", center, r: 0.08, fill: true, fillOpacity: 1 }, color, rough: false },
      { name: "center_label", geometry: { kind: "latex", pos: add(center, { x: -0.32, y: -0.28 }), latex: String(d.centerLabel), scale: 0.9, avoidOverlap: true }, color },
      { name: "radius", geometry: { kind: "line", from: center, to: ball }, color: "aux", strokeWidth: 2.0 },
      {
        name: "r_label",
        geometry: {
          kind: "latex",
          pos: add(lerpVec(center, ball, 0.48), scale(tangent, -0.34)),
          latex: String(d.rLabel),
          scale: 0.88,
          avoidOverlap: true,
        },
        color: "aux",
      },
      { name: "ball", geometry: { kind: "circle", center: ball, r: 0.22, fill: true, fillOpacity: 0.2 }, color, strokeWidth: 2.6 },
      { name: "ball_label", geometry: { kind: "latex", pos: add(ball, scale(d.radialOut as Vec2, 0.45)), latex: String(d.ballLabel), scale: 0.88, avoidOverlap: true }, color },
    ];

    if (d.showVelocity) {
      parts.push(
        buildRightAnglePart(ball, radialIn, tangent, 0.22, { name: "ra", color: "aux" }),
        ...buildArrowParts(ball, vTip, { prefix: "vel", color: "velocity", strokeWidth: 2.9, headLength: 0.3 }),
        {
          name: "v_label",
          geometry: { kind: "latex", pos: add(vTip, scale(tangent, 0.35)), latex: String(d.vLabel), scale: 0.94, avoidOverlap: true },
          color: "velocity",
        }
      );
    }

    if (d.showCentripetal) {
      parts.push(
        ...buildArrowParts(ball, fnTip, { prefix: "fn", color: "acceleration", strokeWidth: 2.9, headLength: 0.3 }),
        {
          name: "fn_label",
          geometry: { kind: "latex", pos: add(fnTip, scale(tangent, 0.36)), latex: String(d.centripetalLabel), scale: 0.92, avoidOverlap: true },
          color: "acceleration",
        }
      );
    }

    return parts;
  },
};

export const orbitPlugin: FigurePlugin = {
  type: "kin.orbit",
  pack: "kinematics",
  grade: ["senior"],
  params: z.object({
    center: Vec2Schema.default({ x: 3, y: 2.6 }).describe("椭圆几何中心"),
    a: z.number().positive().default(2.9).describe("半长轴"),
    e: z.number().min(0).max(0.75).default(0.5).describe("离心率（0 为圆轨道）"),
    bodyAngleDeg: z.number().default(55).describe("行星位置角（度）"),
    centralLabel: z.string().default("M"),
    planetLabel: z.string().default("m"),
    showApsides: z.boolean().default(true).describe("是否标出近日点 A 与远日点 B"),
  }),
  doc: {
    summary: "天体椭圆/圆形轨道（开普勒定律与万有引力，自动将中心天体置于焦点）",
    example: { op: "create", id: "orb", type: "kin.orbit", params: { a: 2.8, e: 0.5, centralLabel: "M", planetLabel: "m" } },
    anchors: { focus: "中心天体（焦点）", planet: "行星位置", perihelion: "近日点", aphelion: "远日点" },
  },
  resolve(p) {
    const center = (p.center as Vec2) ?? { x: 3, y: 2.6 };
    const a = Number(p.a ?? 2.9);
    const e = Number(p.e ?? 0.5);
    const c = a * e;
    const b = a * Math.sqrt(Math.max(0.05, 1 - e * e));
    const focus: Vec2 = { x: center.x - c, y: center.y };
    const perihelion: Vec2 = { x: center.x - a, y: center.y };
    const aphelion: Vec2 = { x: center.x + a, y: center.y };

    const rad = degToRad(Number(p.bodyAngleDeg ?? 55));
    const planet: Vec2 = { x: center.x + a * Math.cos(rad), y: center.y + b * Math.sin(rad) };
    const tangent = norm({ x: -a * Math.sin(rad), y: b * Math.cos(rad) });
    const vTip = add(planet, scale(tangent, 1.35));

    const pts: Vec2[] = [];
    for (let i = 0; i <= 60; i++) {
      const ang = (Math.PI * 2 * i) / 60;
      pts.push({ x: center.x + a * Math.cos(ang), y: center.y + b * Math.sin(ang) });
    }

    return {
      bbox: bboxFromPoints([...pts, vTip], 0.45),
      data: {
        center,
        a,
        b,
        focus,
        perihelion,
        aphelion,
        planet,
        tangent,
        vTip,
        pts,
        centralLabel: p.centralLabel ?? "M",
        planetLabel: p.planetLabel ?? "m",
        showApsides: p.showApsides !== false,
      },
    };
  },
  anchors(geo) {
    const d = geo.data;
    return {
      center: { kind: "point", pos: d.center as Vec2 },
      focus: { kind: "point", pos: d.focus as Vec2 },
      planet: { kind: "point", pos: d.planet as Vec2, dir: d.tangent as Vec2 },
      perihelion: { kind: "point", pos: d.perihelion as Vec2 },
      aphelion: { kind: "point", pos: d.aphelion as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const focus = d.focus as Vec2;
    const planet = d.planet as Vec2;
    const vTip = d.vTip as Vec2;
    const tangent = d.tangent as Vec2;
    const parts: DrawPart[] = [
      { name: "ellipse", geometry: { kind: "polyline", points: d.pts as Vec2[], closed: true, dashed: true }, color: "aux", strokeWidth: 2.1 },
      { name: "central_body", geometry: { kind: "circle", center: focus, r: 0.34, fill: true, fillOpacity: 0.25 }, color: "elastic", strokeWidth: 2.6 },
      { name: "central_label", geometry: { kind: "latex", pos: focus, latex: String(d.centralLabel), scale: 0.9 }, color: "ink" },
      { name: "radius_vec", geometry: { kind: "line", from: focus, to: planet, dashed: true }, color: "aux", strokeWidth: 1.7 },
      { name: "planet", geometry: { kind: "circle", center: planet, r: 0.18, fill: true, fillOpacity: 0.35 }, color: "normal", strokeWidth: 2.4 },
      { name: "planet_label", geometry: { kind: "latex", pos: add(planet, { x: 0.32, y: 0.32 }), latex: String(d.planetLabel), scale: 0.88, avoidOverlap: true }, color: "normal" },
      ...buildArrowParts(planet, vTip, { prefix: "v", color: "velocity", strokeWidth: 2.6, headLength: 0.28 }),
      { name: "v_label", geometry: { kind: "latex", pos: add(vTip, scale(tangent, 0.3)), latex: "v", scale: 0.9, avoidOverlap: true }, color: "velocity" },
    ];
    if (d.showApsides) {
      parts.push(
        { name: "dot_a", geometry: { kind: "circle", center: d.perihelion as Vec2, r: 0.08, fill: true, fillOpacity: 1 }, color: "ink", rough: false },
        { name: "lbl_a", geometry: { kind: "latex", pos: add(d.perihelion as Vec2, { x: -0.35, y: 0 }), latex: "A", scale: 0.88, avoidOverlap: true }, color: "ink" },
        { name: "dot_b", geometry: { kind: "circle", center: d.aphelion as Vec2, r: 0.08, fill: true, fillOpacity: 1 }, color: "ink", rough: false },
        { name: "lbl_b", geometry: { kind: "latex", pos: add(d.aphelion as Vec2, { x: 0.35, y: 0 }), latex: "B", scale: 0.88, avoidOverlap: true }, color: "ink" }
      );
    }
    return parts;
  },
};
