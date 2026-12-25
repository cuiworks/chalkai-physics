import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type StyleColor, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  angleOf,
  bboxFromPoints,
  degToRad,
  norm,
  scale,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
  type SceneCtx,
} from "@chalkai-physics/board-engine";
import { buildArrowParts, buildHatchParts, buildRightAnglePart } from "@chalkai-physics/pack-core";

function solveProjectileFlight(
  y0: number,
  groundY: number,
  vy0: number,
  g: number,
  explicitDuration?: number
): number {
  if (explicitDuration && explicitDuration > 0) return explicitDuration;
  // y0 + vy0*t - 0.5*g*t^2 = groundY  =>  0.5*g*t^2 - vy0*t - (y0 - groundY) = 0
  const dy = Math.max(0, y0 - groundY);
  const disc = vy0 * vy0 + 2 * g * dy;
  const t = (vy0 + Math.sqrt(Math.max(0, disc))) / Math.max(0.01, g);
  return Math.max(0.2, t);
}

export const trajectoryPlugin: FigurePlugin = {
  type: "kin.trajectory",
  pack: "kinematics",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 4 }).describe("抛出点世界坐标（平抛时 y 为初始高度）"),
    v0: z.number().positive().default(6).describe("初速度大小（m/s）"),
    angleDeg: z.number().min(-60).max(85).default(0).describe("抛射仰角（度，0 为平抛，>0 为斜抛）"),
    g: z.number().positive().default(10).describe("重力加速度（m/s²）"),
    groundY: z.number().default(0).describe("地面高度 y"),
    duration: z.number().positive().optional().describe("运动时间（秒，默认自动计算到落地）"),
    showGround: z.boolean().default(true).describe("是否绘制水平地面"),
    showLaunchArrow: z.boolean().default(true).describe("是否绘制初速度 v_0 箭头"),
    v0Label: z.string().default("v_0"),
    heightLabel: z.string().optional().describe("初始高度标注，如 h=20\\,\\text{m}"),
    rangeLabel: z.string().optional().describe("水平射程标注，如 x"),
    color: StyleColorSchema.default("velocity"),
  }),
  doc: {
    summary: "平抛 / 斜抛运动轨迹（由运动学解析式自动计算抛物线、最高点与落地点）",
    example: {
      op: "create",
      id: "traj",
      type: "kin.trajectory",
      params: { origin: { x: 0, y: 3.5 }, v0: 4.5, angleDeg: 0, g: 10, heightLabel: "h", rangeLabel: "x" },
    },
    anchors: {
      start: "抛出点",
      end: "落地点",
      apex: "轨迹最高点",
      mid: "中点（t = T/2）",
      groundStart: "抛出点正下方地面点",
    },
    notes: "平抛设 angleDeg=0 且 origin.y > groundY；斜抛设 angleDeg > 0",
  },
  resolve(p) {
    const rawOrigin = (p.origin as Vec2) ?? { x: 0, y: 4 };
    const v0 = Number(p.v0 ?? 6);
    const angleDeg = Number(p.angleDeg ?? 0);
    const rad = degToRad(angleDeg);
    const g = Number(p.g ?? 10);
    const groundY = Number(p.groundY ?? 0);

    const vx0 = v0 * Math.cos(rad);
    const vy0 = v0 * Math.sin(rad);
    const flightTime = solveProjectileFlight(
      rawOrigin.y,
      groundY,
      vy0,
      g,
      p.duration as number | undefined
    );

    const tApex = vy0 > 0 ? Math.min(flightTime, vy0 / g) : 0;
    const physPos = (t: number): Vec2 => ({
      x: rawOrigin.x + vx0 * t,
      y: rawOrigin.y + vy0 * t - 0.5 * g * t * t,
    });

    const physStart = physPos(0);
    const physApex = physPos(tApex);
    const physEnd = physPos(flightTime);
    const physMid = physPos(flightTime * 0.5);

    // Keep visual span around ~6 world units so arrowheads & labels stay crisp for any v0/h
    const spanX = Math.max(1, Math.abs(physEnd.x - physStart.x));
    const spanY = Math.max(1, physApex.y - groundY);
    const maxSpan = Math.max(spanX, spanY);
    const visScale = maxSpan > 7.2 ? 6.0 / maxSpan : maxSpan < 2.2 ? 3.8 / maxSpan : 1;

    const toVis = (pt: Vec2): Vec2 => ({
      x: rawOrigin.x + (pt.x - rawOrigin.x) * visScale,
      y: groundY + (pt.y - groundY) * visScale,
    });

    const samples = 42;
    const points: Vec2[] = [];
    for (let i = 0; i <= samples; i++) {
      points.push(toVis(physPos((flightTime * i) / samples)));
    }

    const start = toVis(physStart);
    const apex = toVis(physApex);
    const end = toVis(physEnd);
    const mid = toVis(physMid);
    const groundStart: Vec2 = { x: start.x, y: groundY };

    const gLeft: Vec2 = { x: Math.min(start.x, end.x) - 0.8, y: groundY };
    const gRight: Vec2 = { x: Math.max(start.x, end.x) + 0.9, y: groundY };

    const launchDir = norm({ x: vx0, y: vy0 });
    const launchTip = add(start, scale(launchDir, 1.35));

    return {
      bbox: bboxFromPoints(
        [...points, gLeft, gRight, launchTip, { x: gLeft.x, y: groundY - 0.6 }],
        0.35
      ),
      data: {
        start,
        apex,
        end,
        mid,
        groundStart,
        gLeft,
        gRight,
        points,
        launchDir,
        launchTip,
        // Exact analytical physics values preserved for unit tests & downstream motions
        physRange: physEnd.x - physStart.x,
        physMaxHeight: physApex.y - groundY,
        flightTime,
        visScale,
        v0,
        vx0,
        vy0,
        angleDeg,
        g,
        showGround: p.showGround !== false,
        showLaunchArrow: p.showLaunchArrow !== false,
        v0Label: p.v0Label ?? "v_0",
        heightLabel: p.heightLabel,
        rangeLabel: p.rangeLabel,
        color: p.color ?? "velocity",
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    const vx0 = d.vx0 as number;
    const vy0 = d.vy0 as number;
    const g = d.g as number;
    const T = d.flightTime as number;
    const endVelDir = norm({ x: vx0, y: vy0 - g * T });
    const midVelDir = norm({ x: vx0, y: vy0 - g * (T * 0.5) });
    return {
      start: { kind: "point", pos: d.start as Vec2, dir: d.launchDir as Vec2 },
      apex: { kind: "point", pos: d.apex as Vec2, dir: { x: 1, y: 0 } },
      mid: { kind: "point", pos: d.mid as Vec2, dir: midVelDir },
      end: { kind: "point", pos: d.end as Vec2, dir: endVelDir },
      center: { kind: "point", pos: d.mid as Vec2 },
      groundStart: { kind: "point", pos: d.groundStart as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const start = d.start as Vec2;
    const end = d.end as Vec2;
    const groundStart = d.groundStart as Vec2;
    const gLeft = d.gLeft as Vec2;
    const gRight = d.gRight as Vec2;
    const color = (d.color as StyleColor) ?? "velocity";
    const parts: DrawPart[] = [];

    if (d.showGround) {
      parts.push(
        { name: "ground", geometry: { kind: "line", from: gLeft, to: gRight }, color: "ink", strokeWidth: 2.6 },
        ...buildHatchParts(gLeft, gRight, { x: 0, y: -1 }, { prefix: "hatch", spacing: 0.45, depth: 0.24 })
      );
    }

    if (Math.abs(start.y - groundStart.y) > 0.25) {
      parts.push({
        name: "height_guide",
        geometry: { kind: "line", from: start, to: groundStart, dashed: true },
        color: "aux",
        strokeWidth: 1.7,
      });
      if (d.heightLabel) {
        parts.push({
          name: "height_label",
          geometry: {
            kind: "latex",
            pos: { x: start.x - 0.55, y: (start.y + groundStart.y) / 2 },
            latex: String(d.heightLabel),
            scale: 0.9,
            avoidOverlap: true,
          },
          color: "aux",
        });
      }
    }

    parts.push({
      name: "curve",
      geometry: { kind: "polyline", points: d.points as Vec2[], closed: false, dashed: true },
      color,
      strokeWidth: 2.6,
      defaultDuration: 0.9,
    });

    if (d.showLaunchArrow) {
      const tip = d.launchTip as Vec2;
      const dir = d.launchDir as Vec2;
      parts.push(
        ...buildArrowParts(start, tip, { prefix: "v0", color, strokeWidth: 2.8, headLength: 0.3 }),
        {
          name: "v0_label",
          geometry: {
            kind: "latex",
            pos: add(tip, { x: dir.x * 0.25, y: 0.36 }),
            latex: String(d.v0Label),
            scale: 0.92,
            avoidOverlap: true,
          },
          color,
        }
      );
    }

    if (d.rangeLabel) {
      const yDim = groundStart.y - 0.55;
      const midX = (groundStart.x + end.x) / 2;
      parts.push(
        ...buildArrowParts({ x: midX, y: yDim }, { x: groundStart.x, y: yDim }, { prefix: "rx1", color: "aux", strokeWidth: 1.6, headLength: 0.2 }),
        ...buildArrowParts({ x: midX, y: yDim }, { x: end.x, y: yDim }, { prefix: "rx2", color: "aux", strokeWidth: 1.6, headLength: 0.2 }),
        {
          name: "range_label",
          geometry: {
            kind: "latex",
            pos: { x: midX, y: yDim - 0.35 },
            latex: String(d.rangeLabel),
            scale: 0.9,
            avoidOverlap: true,
          },
          color: "aux",
        }
      );
    }

    return parts;
  },
};

export const strobePlugin: FigurePlugin = {
  type: "kin.strobe",
  pack: "kinematics",
  grade: ["junior", "senior"],
  params: z.object({
    on: z.string().describe("依赖的 kin.trajectory id，在其轨迹上按等时间间隔打频闪点"),
    count: z.number().int().min(2).max(10).default(5).describe("频闪点个数"),
    showGuides: z.boolean().default(true).describe("是否画竖直/水平虚线辅助观察等距与 1:3:5 规律"),
    color: StyleColorSchema.default("applied"),
  }),
  doc: {
    summary: "等时间间隔频闪点（直观演示平抛水平匀速、竖直自由落体规律）",
    example: { op: "create", id: "dots", type: "kin.strobe", params: { on: "traj", count: 5, showGuides: true } },
    anchors: { center: "中间频闪点" },
  },
  resolve(p, ctx: SceneCtx) {
    const trajObj = ctx.getObject(String(p.on));
    if (!trajObj) throw new Error(`Trajectory "${p.on}" not found`);
    const d = trajObj.geo.data;
    const start = d.start as Vec2;
    const groundY = (d.groundStart as Vec2).y;
    const vx0 = d.vx0 as number;
    const vy0 = d.vy0 as number;
    const g = d.g as number;
    const T = d.flightTime as number;
    const visScale = (d.visScale as number) ?? 1;
    const count = Number(p.count ?? 5);

    const pts: Vec2[] = [];
    for (let i = 0; i < count; i++) {
      const t = (T * i) / Math.max(1, count - 1);
      pts.push({
        x: start.x + vx0 * t * visScale,
        y: start.y + (vy0 * t - 0.5 * g * t * t) * visScale,
      });
    }
    return {
      bbox: bboxFromPoints(pts, 0.25),
      data: { pts, groundY, startX: start.x, showGuides: p.showGuides !== false, color: p.color ?? "applied" },
    };
  },
  anchors(geo) {
    const pts = geo.data.pts as Vec2[];
    return {
      center: { kind: "point", pos: pts[Math.floor(pts.length / 2)] ?? { x: 0, y: 0 } },
      last: { kind: "point", pos: pts[pts.length - 1] ?? { x: 0, y: 0 } },
    };
  },
  parts(geo) {
    const pts = geo.data.pts as Vec2[];
    const groundY = geo.data.groundY as number;
    const startX = geo.data.startX as number;
    const color = (geo.data.color as StyleColor) ?? "applied";
    const parts: DrawPart[] = [];
    pts.forEach((pt, idx) => {
      if (geo.data.showGuides && idx > 0) {
        parts.push(
          {
            name: `guide_v_${idx}`,
            geometry: { kind: "line", from: pt, to: { x: pt.x, y: groundY }, dashed: true },
            color: "aux",
            strokeWidth: 1.2,
            opacity: 0.65,
          },
          {
            name: `guide_h_${idx}`,
            geometry: { kind: "line", from: pt, to: { x: startX, y: pt.y }, dashed: true },
            color: "aux",
            strokeWidth: 1.2,
            opacity: 0.65,
          }
        );
      }
      parts.push({
        name: `dot_${idx}`,
        geometry: { kind: "circle", center: pt, r: 0.12, fill: true, fillOpacity: 0.85 },
        color,
        rough: false,
        defaultDuration: 0.14,
      });
    });
    return parts;
  },
};

export const velocityVectorPlugin: FigurePlugin = {
  type: "kin.velocityVector",
  pack: "kinematics",
  grade: ["junior", "senior"],
  params: z.object({
    at: z.union([z.string(), Vec2Schema]).describe("速度矢量起点（锚点如 traj.end / traj.mid 或坐标）"),
    vx: z.number().optional().describe("水平分速度（用于正交分解）"),
    vy: z.number().optional().describe("竖直分速度（向下为负）"),
    dir: z.string().optional().describe("不填 vx/vy 时可直接填方向表达式"),
    length: z.number().positive().default(1.75).describe("合速度箭头长度"),
    decompose: z.boolean().default(true).describe("是否画出水平 v_x 与竖直 v_y 分速度"),
    vLabel: z.string().default("v"),
    vxLabel: z.string().default("v_x"),
    vyLabel: z.string().default("v_y"),
    angleLabel: z.string().optional().describe("速度偏角标注，如 \\theta"),
    color: StyleColorSchema.default("velocity"),
  }),
  doc: {
    summary: "速度矢量及其水平/竖直分速度正交分解",
    example: {
      op: "create",
      id: "vend",
      type: "kin.velocityVector",
      params: { at: "traj.mid", vx: 3, vy: -2.5, decompose: true, vLabel: "v", vxLabel: "v_0", vyLabel: "v_y", angleLabel: "\\theta" },
    },
    anchors: { tail: "起点", tip: "合速度尖端", vxTip: "水平分速度尖端", vyTip: "竖直分速度尖端" },
  },
  resolve(p, ctx: SceneCtx) {
    const tail = ctx.resolvePoint(p.at as string | Vec2);
    const length = Number(p.length ?? 1.75);
    let vecDir: Vec2;
    if (typeof p.vx === "number" || typeof p.vy === "number") {
      vecDir = norm({ x: Number(p.vx ?? 1), y: Number(p.vy ?? 0) });
    } else if (p.dir) {
      vecDir = norm(ctx.resolveDirection(String(p.dir)));
    } else {
      const anc = typeof p.at === "string" ? ctx.getAnchor(p.at) : undefined;
      vecDir = anc?.kind === "point" && anc.dir ? norm(anc.dir) : { x: 1, y: 0 };
    }

    const vVec = scale(vecDir, length);
    const tip = add(tail, vVec);
    const vxTip: Vec2 = { x: tail.x + vVec.x, y: tail.y };
    const vyTip: Vec2 = { x: tail.x, y: tail.y + vVec.y };

    return {
      bbox: bboxFromPoints([tail, tip, vxTip, vyTip], 0.4),
      data: {
        tail,
        tip,
        vxTip,
        vyTip,
        vVec,
        vecDir,
        decompose: p.decompose !== false && Math.abs(vVec.x) > 0.2 && Math.abs(vVec.y) > 0.2,
        vLabel: p.vLabel ?? "v",
        vxLabel: p.vxLabel ?? "v_x",
        vyLabel: p.vyLabel ?? "v_y",
        angleLabel: p.angleLabel,
        color: p.color ?? "velocity",
      },
    };
  },
  anchors(geo) {
    return {
      tail: { kind: "point", pos: geo.data.tail as Vec2 },
      tip: { kind: "point", pos: geo.data.tip as Vec2 },
      vxTip: { kind: "point", pos: geo.data.vxTip as Vec2 },
      vyTip: { kind: "point", pos: geo.data.vyTip as Vec2 },
      center: { kind: "point", pos: geo.data.tail as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const tail = d.tail as Vec2;
    const tip = d.tip as Vec2;
    const vxTip = d.vxTip as Vec2;
    const vyTip = d.vyTip as Vec2;
    const vecDir = d.vecDir as Vec2;
    const color = (d.color as StyleColor) ?? "velocity";

    const parts: DrawPart[] = [
      ...buildArrowParts(tail, tip, { prefix: "v", color, strokeWidth: 3.0, headLength: 0.32 }),
      {
        name: "v_label",
        geometry: {
          kind: "latex",
          pos: add(tip, scale(vecDir, 0.38)),
          latex: String(d.vLabel),
          scale: 0.94,
          avoidOverlap: true,
        },
        color,
      },
    ];

    if (d.decompose) {
      const vxDir = norm({ x: vxTip.x - tail.x, y: 0 });
      const vyDir = norm({ x: 0, y: vyTip.y - tail.y });
      parts.push(
        { name: "proj_x", geometry: { kind: "line", from: tip, to: vxTip, dashed: true }, color: "aux", strokeWidth: 1.5 },
        { name: "proj_y", geometry: { kind: "line", from: tip, to: vyTip, dashed: true }, color: "aux", strokeWidth: 1.5 },
        buildRightAnglePart(vxTip, scale(vxDir, -1), vyDir, 0.2, { name: "ra", color: "aux" }),
        ...buildArrowParts(tail, vxTip, { prefix: "vx", color: "applied", dashed: true, strokeWidth: 2.3, headLength: 0.26 }),
        ...buildArrowParts(tail, vyTip, { prefix: "vy", color: "gravity", dashed: true, strokeWidth: 2.3, headLength: 0.26 }),
        {
          name: "vx_label",
          geometry: { kind: "latex", pos: add(vxTip, { x: 0.28, y: 0.32 }), latex: String(d.vxLabel), scale: 0.88, avoidOverlap: true },
          color: "applied",
        },
        {
          name: "vy_label",
          geometry: { kind: "latex", pos: add(vyTip, { x: -0.42, y: 0 }), latex: String(d.vyLabel), scale: 0.88, avoidOverlap: true },
          color: "gravity",
        }
      );

      if (d.angleLabel) {
        const aX = angleOf(vxDir);
        const aV = angleOf(vecDir);
        let diff = aV - aX;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const r = 0.58;
        const mid = aX + diff / 2;
        parts.push(
          { name: "ang_arc", geometry: { kind: "arc", center: tail, r, startAngle: aX, endAngle: aX + diff }, color: "aux", strokeWidth: 1.6 },
          {
            name: "ang_label",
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
    }

    return parts;
  },
};
