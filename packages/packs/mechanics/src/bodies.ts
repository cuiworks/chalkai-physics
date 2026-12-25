import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type StyleColor, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  bboxFromPoints,
  degToRad,
  lerpVec,
  norm,
  perpCCW,
  scale,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
  type SceneCtx,
} from "@chalkai-physics/board-engine";

function hasCjk(text: string): boolean {
  return /[\u2e80-\u9fff\uff00-\uffef]/.test(text);
}

/**
 * Place short math symbols (e.g. `m`, `A`, `m_1`) centered inside the body;
 * move CJK or overly wide captions outside with `avoidOverlap: true` so they
 * never overflow the box or get struck through by center-origin force arrows.
 */
function buildBodyLabelPart(
  rawLabel: string,
  center: Vec2,
  outsidePos: Vec2,
  bodyWidth: number,
  bodyHeight: number,
  color: StyleColor,
  latexScale = 0.92
): DrawPart {
  const cjk = hasCjk(rawLabel);
  const plain = rawLabel.replace(/\\[a-zA-Z]+|[{}^_]/g, "");
  let visualUnits = 0;
  for (const ch of plain) {
    visualUnits += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1.05 : 0.6;
  }
  const fitsInside =
    !cjk && visualUnits <= Math.max(1.8, bodyWidth * 2.4) && bodyHeight >= 0.45;

  if (fitsInside) {
    return {
      name: "label",
      geometry: { kind: "latex", pos: center, latex: rawLabel, scale: latexScale },
      color,
    };
  }
  return {
    name: "label",
    geometry: cjk
      ? { kind: "text", pos: outsidePos, text: rawLabel, size: 18, avoidOverlap: true }
      : { kind: "latex", pos: outsidePos, latex: rawLabel, scale: Math.min(latexScale, 0.85), avoidOverlap: true },
    color,
  };
}

export const blockPlugin: FigurePlugin = {
  type: "mech.block",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    on: z.string().optional().describe("放置的支撑面 id（如 slope 或 ground）"),
    at: z.number().min(0).max(1).default(0.5).describe("在支撑面上的相对位置 0~1"),
    pos: Vec2Schema.optional().describe("不依赖支撑面时的中心坐标"),
    hangBelow: z.string().optional().describe("悬挂在某锚点下方（如绳末端或弹簧底端）"),
    angleDeg: z.number().default(0).describe("无支撑面时的旋转角（度）"),
    width: z.number().positive().default(1.05).describe("宽度"),
    height: z.number().positive().default(0.72).describe("高度"),
    label: z.string().optional().describe("质量标签，如 m、A、2\\text{kg}"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "物块（可贴合斜面/地面，或悬挂在绳/弹簧下）",
    example: { op: "create", id: "box", type: "mech.block", params: { on: "slope", at: 0.6, label: "m" } },
    anchors: { center: "重心", bottom: "底面接触中点", top: "顶面中点", left: "左侧中点", right: "右侧中点" },
  },
  resolve(p, ctx: SceneCtx) {
    const w = Number(p.width ?? 1.05);
    const h = Number(p.height ?? 0.72);
    let center: Vec2;
    let tangent: Vec2;
    let normal: Vec2;

    if (p.on) {
      const placed = ctx.resolveLineAt(String(p.on), Number(p.at ?? 0.5));
      tangent = norm(placed.dir);
      normal = norm(placed.normal);
      center = add(placed.pos, scale(normal, h / 2));
    } else if (p.hangBelow) {
      const topPt = ctx.resolvePoint(String(p.hangBelow));
      tangent = { x: 1, y: 0 };
      normal = { x: 0, y: 1 };
      center = { x: topPt.x, y: topPt.y - h / 2 };
    } else {
      center = (p.pos as Vec2) ?? { x: 0, y: h / 2 };
      const rad = degToRad(Number(p.angleDeg ?? 0));
      tangent = { x: Math.cos(rad), y: Math.sin(rad) };
      normal = perpCCW(tangent);
    }

    const hw = scale(tangent, w / 2);
    const hh = scale(normal, h / 2);
    const c1 = add(add(center, scale(hw, -1)), scale(hh, -1));
    const c2 = add(add(center, hw), scale(hh, -1));
    const c3 = add(add(center, hw), hh);
    const c4 = add(add(center, scale(hw, -1)), hh);

    return {
      bbox: bboxFromPoints([c1, c2, c3, c4], 0.15),
      data: {
        center,
        tangent,
        normal,
        w,
        h,
        corners: [c1, c2, c3, c4],
        bottom: add(center, scale(hh, -1)),
        top: add(center, hh),
        left: add(center, scale(hw, -1)),
        right: add(center, hw),
        label: p.label,
        color: p.color ?? "ink",
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    const t = d.tangent as Vec2;
    const n = d.normal as Vec2;
    return {
      center: { kind: "point", pos: d.center as Vec2, dir: t, normal: n },
      bottom: { kind: "point", pos: d.bottom as Vec2, dir: t, normal: n },
      top: { kind: "point", pos: d.top as Vec2, dir: t, normal: n },
      left: { kind: "point", pos: d.left as Vec2, dir: t, normal: n },
      right: { kind: "point", pos: d.right as Vec2, dir: t, normal: n },
    };
  },
  parts(geo) {
    const d = geo.data;
    const color = (d.color as never) ?? "ink";
    const parts: DrawPart[] = [
      {
        name: "body",
        geometry: {
          kind: "polyline",
          points: d.corners as Vec2[],
          closed: true,
          fill: true,
          fillOpacity: 0.1,
        },
        color,
        strokeWidth: 2.6,
        defaultDuration: 0.5,
      },
    ];
    if (d.label) {
      const outsidePos = add(
        d.top as Vec2,
        add(scale(d.normal as Vec2, 0.34), scale(d.tangent as Vec2, (d.w as number) * 0.55))
      );
      parts.push(
        buildBodyLabelPart(
          String(d.label),
          d.center as Vec2,
          outsidePos,
          d.w as number,
          d.h as number,
          color,
          0.92
        )
      );
    }
    return parts;
  },
};

export const ballPlugin: FigurePlugin = {
  type: "mech.ball",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    on: z.string().optional().describe("支撑面 id"),
    at: z.number().min(0).max(1).default(0.5),
    pos: Vec2Schema.optional().describe("球心坐标"),
    hangBelow: z.string().optional().describe("悬挂在某锚点下方"),
    r: z.number().positive().default(0.42).describe("球半径"),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "小球（光滑球体 / 质点）",
    example: { op: "create", id: "ball", type: "mech.ball", params: { pos: { x: 2, y: 2 }, r: 0.4, label: "m" } },
    anchors: { center: "球心", top: "顶点", bottom: "底点", left: "左点", right: "右点" },
  },
  resolve(p, ctx) {
    const r = Number(p.r ?? 0.42);
    let center: Vec2;
    if (p.on) {
      const placed = ctx.resolveLineAt(String(p.on), Number(p.at ?? 0.5));
      center = add(placed.pos, scale(placed.normal, r));
    } else if (p.hangBelow) {
      const topPt = ctx.resolvePoint(String(p.hangBelow));
      center = { x: topPt.x, y: topPt.y - r };
    } else {
      center = (p.pos as Vec2) ?? { x: 0, y: r };
    }
    return {
      bbox: bboxFromPoints([center], r + 0.15),
      data: { center, r, label: p.label, color: p.color ?? "ink" },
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
      { name: "body", geometry: { kind: "circle", center: c, r, fill: true, fillOpacity: 0.1 }, color },
    ];
    if (geo.data.label) {
      const outsidePos = { x: c.x + r * 0.85, y: c.y + r + 0.34 };
      parts.push(
        buildBodyLabelPart(String(geo.data.label), c, outsidePos, r * 1.6, r * 1.6, color, 0.9)
      );
    }
    return parts;
  },
};

export const leverPlugin: FigurePlugin = {
  type: "mech.lever",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    pivot: Vec2Schema.default({ x: 3.5, y: 1.5 }).describe("支点 O 坐标"),
    leftLength: z.number().positive().default(2.6).describe("左臂长"),
    rightLength: z.number().positive().default(1.8).describe("右臂长"),
    angleDeg: z.number().default(0).describe("杠杆倾角（度，0 为水平）"),
    pivotLabel: z.string().default("O"),
    leftLabel: z.string().optional().describe("左端字母，如 A"),
    rightLabel: z.string().optional().describe("右端字母，如 B"),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "轻质杠杆 + 三角支点（初中杠杆平衡题主力）",
    example: { op: "create", id: "lever", type: "mech.lever", params: { leftLength: 3, rightLength: 1.5, pivotLabel: "O", leftLabel: "A", rightLabel: "B" } },
    anchors: {
      pivot: "支点 O",
      leftEnd: "左端点 A",
      rightEnd: "右端点 B",
      bar: "杠杆整条线段（可用于挂重物）",
      leftArm: "左力臂线段",
      rightArm: "右力臂线段",
    },
  },
  resolve(p) {
    const pivot = (p.pivot as Vec2) ?? { x: 3.5, y: 1.5 };
    const leftL = Number(p.leftLength ?? 2.6);
    const rightL = Number(p.rightLength ?? 1.8);
    const rad = degToRad(Number(p.angleDeg ?? 0));
    const dir = { x: Math.cos(rad), y: Math.sin(rad) };
    const normal = perpCCW(dir);

    const leftEnd = add(pivot, scale(dir, -leftL));
    const rightEnd = add(pivot, scale(dir, rightL));

    const triH = 0.65;
    const triW = 0.55;
    const fulcrumPts: Vec2[] = [
      pivot,
      { x: pivot.x - triW / 2, y: pivot.y - triH },
      { x: pivot.x + triW / 2, y: pivot.y - triH },
    ];

    return {
      bbox: bboxFromPoints([leftEnd, rightEnd, ...fulcrumPts], 0.45),
      data: {
        pivot,
        leftEnd,
        rightEnd,
        dir,
        normal,
        fulcrumPts,
        pivotLabel: p.pivotLabel ?? "O",
        leftLabel: p.leftLabel,
        rightLabel: p.rightLabel,
        color: p.color ?? "ink",
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    const pivot = d.pivot as Vec2;
    const leftEnd = d.leftEnd as Vec2;
    const rightEnd = d.rightEnd as Vec2;
    const dir = d.dir as Vec2;
    const normal = d.normal as Vec2;
    return {
      pivot: { kind: "point", pos: pivot },
      center: { kind: "point", pos: pivot },
      leftEnd: { kind: "point", pos: leftEnd },
      rightEnd: { kind: "point", pos: rightEnd },
      bar: { kind: "line", from: leftEnd, to: rightEnd, dir, normal },
      leftArm: { kind: "line", from: leftEnd, to: pivot, dir, normal },
      rightArm: { kind: "line", from: pivot, to: rightEnd, dir, normal },
    };
  },
  parts(geo) {
    const d = geo.data;
    const pivot = d.pivot as Vec2;
    const leftEnd = d.leftEnd as Vec2;
    const rightEnd = d.rightEnd as Vec2;
    const color = (d.color as never) ?? "ink";
    const parts: DrawPart[] = [
      {
        name: "fulcrum",
        geometry: { kind: "polyline", points: d.fulcrumPts as Vec2[], closed: true, fill: true, fillOpacity: 0.14 },
        color,
      },
      {
        name: "bar",
        geometry: { kind: "line", from: leftEnd, to: rightEnd },
        color,
        strokeWidth: 4.2,
      },
      {
        name: "pivot_dot",
        geometry: { kind: "circle", center: pivot, r: 0.09, fill: true, fillOpacity: 1 },
        color,
        rough: false,
      },
      {
        name: "pivot_label",
        geometry: { kind: "latex", pos: add(pivot, { x: 0.35, y: 0.38 }), latex: String(d.pivotLabel), scale: 0.9, avoidOverlap: true },
        color,
      },
    ];
    if (d.leftLabel) {
      parts.push({
        name: "left_label",
        geometry: { kind: "latex", pos: add(leftEnd, { x: -0.2, y: 0.38 }), latex: String(d.leftLabel), scale: 0.9, avoidOverlap: true },
        color,
      });
    }
    if (d.rightLabel) {
      parts.push({
        name: "right_label",
        geometry: { kind: "latex", pos: add(rightEnd, { x: 0.2, y: 0.38 }), latex: String(d.rightLabel), scale: 0.9, avoidOverlap: true },
        color,
      });
    }
    return parts;
  },
};

export const cartPlugin: FigurePlugin = {
  type: "mech.cart",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({
    on: z.string().optional(),
    at: z.number().min(0).max(1).default(0.5),
    pos: Vec2Schema.optional(),
    width: z.number().positive().default(1.4),
    height: z.number().positive().default(0.65),
    label: z.string().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "带两个轮子的小车",
    example: { op: "create", id: "cart", type: "mech.cart", params: { on: "ground", at: 0.4, label: "M" } },
    anchors: { center: "车身中心", bottom: "轮底接触点", top: "车顶中点", left: "车左端", right: "车右端" },
  },
  resolve(p, ctx) {
    const w = Number(p.width ?? 1.4);
    const h = Number(p.height ?? 0.65);
    const wheelR = 0.18;
    let basePos: Vec2;
    let tangent: Vec2;
    let normal: Vec2;
    if (p.on) {
      const placed = ctx.resolveLineAt(String(p.on), Number(p.at ?? 0.5));
      basePos = placed.pos;
      tangent = norm(placed.dir);
      normal = norm(placed.normal);
    } else {
      basePos = (p.pos as Vec2) ?? { x: 2, y: 0 };
      tangent = { x: 1, y: 0 };
      normal = { x: 0, y: 1 };
    }
    const bodyCenter = add(basePos, scale(normal, wheelR * 2 + h / 2));
    const hw = scale(tangent, w / 2);
    const hh = scale(normal, h / 2);
    const corners = [
      add(add(bodyCenter, scale(hw, -1)), scale(hh, -1)),
      add(add(bodyCenter, hw), scale(hh, -1)),
      add(add(bodyCenter, hw), hh),
      add(add(bodyCenter, scale(hw, -1)), hh),
    ];
    const w1 = add(add(basePos, scale(tangent, -w * 0.3)), scale(normal, wheelR));
    const w2 = add(add(basePos, scale(tangent, w * 0.3)), scale(normal, wheelR));
    return {
      bbox: bboxFromPoints([...corners, w1, w2, basePos], wheelR + 0.15),
      data: {
        center: bodyCenter,
        bottom: basePos,
        top: add(bodyCenter, hh),
        left: add(bodyCenter, scale(hw, -1)),
        right: add(bodyCenter, hw),
        tangent,
        normal,
        corners,
        w1,
        w2,
        wheelR,
        label: p.label,
        color: p.color ?? "ink",
      },
    };
  },
  anchors(geo) {
    const d = geo.data;
    return {
      center: { kind: "point", pos: d.center as Vec2, dir: d.tangent as Vec2, normal: d.normal as Vec2 },
      bottom: { kind: "point", pos: d.bottom as Vec2 },
      top: { kind: "point", pos: d.top as Vec2 },
      left: { kind: "point", pos: d.left as Vec2 },
      right: { kind: "point", pos: d.right as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const color = (d.color as never) ?? "ink";
    const parts: DrawPart[] = [
      { name: "body", geometry: { kind: "polyline", points: d.corners as Vec2[], closed: true, fill: true, fillOpacity: 0.1 }, color },
      { name: "wheel_1", geometry: { kind: "circle", center: d.w1 as Vec2, r: d.wheelR as number }, color },
      { name: "wheel_2", geometry: { kind: "circle", center: d.w2 as Vec2, r: d.wheelR as number }, color },
    ];
    if (d.label) {
      const outsidePos = add(
        d.top as Vec2,
        add(scale(d.normal as Vec2, 0.34), scale(d.tangent as Vec2, 0.55))
      );
      parts.push(
        buildBodyLabelPart(String(d.label), d.center as Vec2, outsidePos, 1.4, 0.65, color, 0.9)
      );
    }
    return parts;
  },
};

export { lerpVec };
