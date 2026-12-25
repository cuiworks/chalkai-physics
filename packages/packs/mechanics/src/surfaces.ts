import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  bboxFromPoints,
  degToRad,
  lerpVec,
  norm,
  perpCCW,
  perpCW,
  scale,
  sub,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
} from "@chalkai-physics/board-engine";
import { buildHatchParts, buildRightAnglePart } from "@chalkai-physics/pack-core";

export const groundPlugin: FigurePlugin = {
  type: "mech.ground",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 0 }).describe("左端点坐标"),
    length: z.number().positive().default(7).describe("地面长度（米）"),
    label: z.string().optional().describe("表面标注，如 光滑水平面"),
  }),
  doc: {
    summary: "带阴影线的水平地面",
    example: { op: "create", id: "ground", type: "mech.ground", params: { origin: { x: 0, y: 0 }, length: 7 } },
    anchors: { surface: "水平地面线", normal: "竖直向上法线", center: "中点", left: "左端", right: "右端" },
  },
  resolve(p) {
    const origin = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const length = Number(p.length ?? 7);
    const right = { x: origin.x + length, y: origin.y };
    return {
      bbox: bboxFromPoints([origin, right, { x: origin.x, y: origin.y - 0.45 }], 0.2),
      data: { from: origin, to: right, label: p.label },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    return {
      surface: { kind: "line", from, to, dir: { x: 1, y: 0 }, normal: { x: 0, y: 1 } },
      normal: { kind: "direction", vec: { x: 0, y: 1 } },
      center: { kind: "point", pos: lerpVec(from, to, 0.5), dir: { x: 1, y: 0 }, normal: { x: 0, y: 1 } },
      left: { kind: "point", pos: from },
      right: { kind: "point", pos: to },
    };
  },
  parts(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    const parts: DrawPart[] = [
      { name: "surface", geometry: { kind: "line", from, to }, color: "ink", strokeWidth: 3 },
      ...buildHatchParts(from, to, { x: 0, y: -1 }, { prefix: "hatch", spacing: 0.42, depth: 0.28 }),
    ];
    if (geo.data.label) {
      parts.push({
        name: "label",
        geometry: {
          kind: "text",
          pos: add(lerpVec(from, to, 0.5), { x: 0, y: -0.62 }),
          text: String(geo.data.label),
          size: 18,
          avoidOverlap: true,
        },
        color: "aux",
      });
    }
    return parts;
  },
};

export const wallPlugin: FigurePlugin = {
  type: "mech.wall",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 0 }).describe("底端点坐标"),
    height: z.number().positive().default(4).describe("墙高"),
    side: z.enum(["left", "right"]).default("left").describe("墙在左侧还是右侧"),
  }),
  doc: {
    summary: "带阴影线的竖直墙面",
    example: { op: "create", id: "wall", type: "mech.wall", params: { origin: { x: 0, y: 0 }, height: 4, side: "left" } },
    anchors: { surface: "墙面线", normal: "指向空间内部的法线", center: "中点", top: "顶端", bottom: "底端" },
  },
  resolve(p) {
    const origin = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const height = Number(p.height ?? 4);
    const side = (p.side as "left" | "right") ?? "left";
    const top = { x: origin.x, y: origin.y + height };
    const normal = side === "left" ? { x: 1, y: 0 } : { x: -1, y: 0 };
    return {
      bbox: bboxFromPoints([origin, top, { x: origin.x - normal.x * 0.4, y: origin.y }], 0.2),
      data: { from: origin, to: top, normal, side },
    };
  },
  anchors(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    const normal = geo.data.normal as Vec2;
    return {
      surface: { kind: "line", from, to, dir: { x: 0, y: 1 }, normal },
      normal: { kind: "direction", vec: normal },
      center: { kind: "point", pos: lerpVec(from, to, 0.5), dir: { x: 0, y: 1 }, normal },
      bottom: { kind: "point", pos: from },
      top: { kind: "point", pos: to },
    };
  },
  parts(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    const normal = geo.data.normal as Vec2;
    const inward = scale(normal, -1);
    return [
      { name: "surface", geometry: { kind: "line", from, to }, color: "ink", strokeWidth: 3 },
      ...buildHatchParts(from, to, inward, { prefix: "hatch", spacing: 0.4, depth: 0.26 }),
    ];
  },
};

export const ceilingPlugin: FigurePlugin = {
  type: "mech.ceiling",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 5 }).describe("左端点坐标"),
    length: z.number().positive().default(5).describe("天花板宽度"),
  }),
  doc: {
    summary: "带阴影线的水平天花板（常用于悬挂弹簧、滑轮、单摆）",
    example: { op: "create", id: "ceil", type: "mech.ceiling", params: { origin: { x: 0, y: 5 }, length: 5 } },
    anchors: { surface: "底面线", normal: "竖直向下法线", center: "中点", left: "左端", right: "右端" },
  },
  resolve(p) {
    const origin = (p.origin as Vec2) ?? { x: 0, y: 5 };
    const length = Number(p.length ?? 5);
    const right = { x: origin.x + length, y: origin.y };
    return {
      bbox: bboxFromPoints([origin, right, { x: origin.x, y: origin.y + 0.4 }], 0.2),
      data: { from: origin, to: right },
    };
  },
  anchors(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    return {
      surface: { kind: "line", from, to, dir: { x: 1, y: 0 }, normal: { x: 0, y: -1 } },
      normal: { kind: "direction", vec: { x: 0, y: -1 } },
      center: { kind: "point", pos: lerpVec(from, to, 0.5), dir: { x: 1, y: 0 }, normal: { x: 0, y: -1 } },
      left: { kind: "point", pos: from },
      right: { kind: "point", pos: to },
    };
  },
  parts(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    return [
      { name: "surface", geometry: { kind: "line", from, to }, color: "ink", strokeWidth: 3 },
      ...buildHatchParts(from, to, { x: 0, y: 1 }, { prefix: "hatch", spacing: 0.4, depth: 0.26 }),
    ];
  },
};

export const inclinePlugin: FigurePlugin = {
  type: "mech.incline",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 0 }).describe("斜面底角顶点坐标"),
    angleDeg: z.number().min(10).max(75).default(30).describe("斜面倾角（度）"),
    length: z.number().positive().default(6).describe("斜面斜边长度（米）"),
    facing: z.enum(["right", "left"]).default("right").describe("斜面上升方向：right=左低右高，left=右低左高"),
    angleLabel: z.string().optional().describe("倾角标注，如 \\theta 或 30^\\circ"),
    showGroundHatch: z.boolean().default(true).describe("是否画底部地面阴影线"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "直角三角形斜面（自动计算几何与法线）",
    example: { op: "create", id: "slope", type: "mech.incline", params: { angleDeg: 30, length: 6, angleLabel: "\\theta" } },
    anchors: {
      surface: "斜面表面线（at=0 为底端，at=1 为顶端）",
      up: "沿斜面向上方向",
      down: "沿斜面向下方向",
      normal: "垂直斜面向上法线方向",
      bottom: "斜面底端顶点",
      top: "斜面顶端顶点",
      rightCorner: "直角顶点",
      angle: "倾角位置",
    },
    notes: "支持力方向填 slope.normal，沿斜面向上填 slope.up，沿斜面向下填 slope.down",
  },
  resolve(p) {
    const origin = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const angleDeg = Number(p.angleDeg ?? 30);
    const rad = degToRad(angleDeg);
    const length = Number(p.length ?? 6);
    const facing = (p.facing as "right" | "left") ?? "right";

    const base = length * Math.cos(rad);
    const height = length * Math.sin(rad);

    let bottom: Vec2;
    let rightCorner: Vec2;
    let top: Vec2;
    let upDir: Vec2;
    let normalDir: Vec2;
    let arcStart: number;
    let arcEnd: number;

    if (facing === "right") {
      bottom = { x: origin.x, y: origin.y };
      rightCorner = { x: origin.x + base, y: origin.y };
      top = { x: origin.x + base, y: origin.y + height };
      upDir = norm(sub(top, bottom));
      normalDir = perpCCW(upDir);
      arcStart = 0;
      arcEnd = rad;
    } else {
      bottom = { x: origin.x + base, y: origin.y };
      rightCorner = { x: origin.x, y: origin.y };
      top = { x: origin.x, y: origin.y + height };
      upDir = norm(sub(top, bottom));
      normalDir = perpCW(upDir);
      arcStart = Math.PI - rad;
      arcEnd = Math.PI;
    }

    const groundLeft = { x: Math.min(bottom.x, rightCorner.x) - 0.6, y: origin.y };
    const groundRight = { x: Math.max(bottom.x, rightCorner.x) + 0.6, y: origin.y };

    return {
      bbox: bboxFromPoints([bottom, rightCorner, top, groundLeft, groundRight, { x: bottom.x, y: origin.y - 0.45 }], 0.2),
      data: {
        bottom,
        rightCorner,
        top,
        upDir,
        downDir: scale(upDir, -1),
        normalDir,
        angleDeg,
        rad,
        arcStart,
        arcEnd,
        facing,
        angleLabel: p.angleLabel,
        showGroundHatch: p.showGroundHatch !== false,
        groundLeft,
        groundRight,
        color: p.color ?? "ink",
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    const bottom = d.bottom as Vec2;
    const top = d.top as Vec2;
    const upDir = d.upDir as Vec2;
    const normalDir = d.normalDir as Vec2;
    return {
      surface: { kind: "line", from: bottom, to: top, dir: upDir, normal: normalDir },
      up: { kind: "direction", vec: upDir },
      down: { kind: "direction", vec: d.downDir as Vec2 },
      normal: { kind: "direction", vec: normalDir },
      bottom: { kind: "point", pos: bottom },
      top: { kind: "point", pos: top },
      rightCorner: { kind: "point", pos: d.rightCorner as Vec2 },
      center: { kind: "point", pos: lerpVec(bottom, top, 0.5), dir: upDir, normal: normalDir },
      angle: {
        kind: "angle",
        vertex: bottom,
        startAngle: d.arcStart as number,
        endAngle: d.arcEnd as number,
        radius: 0.95,
      },
    };
  },
  parts(geo) {
    const d = geo.data;
    const bottom = d.bottom as Vec2;
    const rightCorner = d.rightCorner as Vec2;
    const top = d.top as Vec2;
    const color = (d.color as never) ?? "ink";
    const parts: DrawPart[] = [
      {
        name: "triangle",
        geometry: { kind: "polyline", points: [bottom, rightCorner, top], closed: true, fill: true, fillOpacity: 0.06 },
        color,
        strokeWidth: 2.8,
        defaultDuration: 0.65,
      },
      buildRightAnglePart(
        rightCorner,
        norm(sub(bottom, rightCorner)),
        norm(sub(top, rightCorner)),
        0.28,
        { name: "right_angle", color: "aux" }
      ),
    ];

    if (d.showGroundHatch) {
      const gl = d.groundLeft as Vec2;
      const gr = d.groundRight as Vec2;
      parts.push(
        { name: "ground_line", geometry: { kind: "line", from: gl, to: gr }, color: "ink", strokeWidth: 2.4 },
        ...buildHatchParts(gl, gr, { x: 0, y: -1 }, { prefix: "hatch", spacing: 0.45, depth: 0.25 })
      );
    }

    const r = 0.95;
    const arcStart = d.arcStart as number;
    const arcEnd = d.arcEnd as number;
    parts.push({
      name: "angle",
      geometry: { kind: "arc", center: bottom, r, startAngle: arcStart, endAngle: arcEnd },
      color: "aux",
      strokeWidth: 2,
    });

    if (d.angleLabel) {
      const mid = (arcStart + arcEnd) / 2;
      parts.push({
        name: "angle_label",
        geometry: {
          kind: "latex",
          pos: { x: bottom.x + Math.cos(mid) * (r + 0.44), y: bottom.y + Math.sin(mid) * (r + 0.44) },
          latex: String(d.angleLabel),
          scale: 0.92,
          avoidOverlap: true,
        },
        color: "ink",
      });
    }

    return parts;
  },
};
