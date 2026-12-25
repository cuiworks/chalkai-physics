import { z } from "zod";
import { Vec2Schema, type Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  bboxFromPoints,
  degToRad,
  lerpVec,
  radToDeg,
  scale,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
} from "@chalkai-physics/board-engine";
import { buildArrowParts, buildHatchParts } from "@chalkai-physics/pack-core";

export const rayDiagramPlugin: FigurePlugin = {
  type: "opt.rayDiagram",
  pack: "optics",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 3, y: 2.2 }).describe("入射点 O 坐标"),
    width: z.number().positive().default(5.6).describe("分界面宽度"),
    incidentDeg: z.number().min(5).max(85).default(45).describe("入射角（与法线夹角，度）"),
    n1: z.number().positive().default(1.0).describe("上方介质折射率 n₁"),
    n2: z.number().positive().default(1.5).describe("下方介质折射率 n₂"),
    topMedium: z.string().default("空气 n_1"),
    bottomMedium: z.string().default("玻璃 n_2"),
    showReflected: z.boolean().default(true),
    showRefracted: z.boolean().default(true),
  }),
  doc: {
    summary: "光的反射与折射光路图（严格按斯涅尔定律 n₁sinθ₁ = n₂sinθ₂ 计算，自动判断全反射）",
    example: { op: "create", id: "ray", type: "opt.rayDiagram", params: { incidentDeg: 45, n1: 1.0, n2: 1.5, topMedium: "空气", bottomMedium: "玻璃" } },
    anchors: { origin: "入射点 O", normalTop: "法线上端", normalBottom: "法线下端" },
  },
  resolve(p) {
    const O = (p.origin as Vec2) ?? { x: 3, y: 2.2 };
    const w = Number(p.width ?? 5.6);
    const theta1Deg = Number(p.incidentDeg ?? 45);
    const theta1 = degToRad(theta1Deg);
    const n1 = Number(p.n1 ?? 1.0);
    const n2 = Number(p.n2 ?? 1.5);

    const sin2 = (n1 * Math.sin(theta1)) / n2;
    const isTotalInternalReflection = sin2 > 1;
    const theta2 = isTotalInternalReflection ? null : Math.asin(sin2);
    const theta2Deg = theta2 !== null ? radToDeg(theta2) : null;

    const rayLen = 2.35;
    // Incident ray comes from upper-left toward O
    const inStart: Vec2 = { x: O.x - Math.sin(theta1) * rayLen, y: O.y + Math.cos(theta1) * rayLen };
    // Reflected ray goes from O to upper-right
    const refEnd: Vec2 = { x: O.x + Math.sin(theta1) * rayLen, y: O.y + Math.cos(theta1) * rayLen };
    // Refracted ray goes from O to lower-right
    const refrEnd: Vec2 | null =
      theta2 !== null
        ? { x: O.x + Math.sin(theta2) * rayLen, y: O.y - Math.cos(theta2) * rayLen }
        : null;

    const leftPt: Vec2 = { x: O.x - w / 2, y: O.y };
    const rightPt: Vec2 = { x: O.x + w / 2, y: O.y };
    const normTop: Vec2 = { x: O.x, y: O.y + rayLen * 0.95 };
    const normBot: Vec2 = { x: O.x, y: O.y - rayLen * 0.95 };

    const pts = [leftPt, rightPt, normTop, normBot, inStart, refEnd];
    if (refrEnd) pts.push(refrEnd);

    return {
      bbox: bboxFromPoints(pts, 0.35),
      data: {
        O,
        leftPt,
        rightPt,
        normTop,
        normBot,
        inStart,
        refEnd,
        refrEnd,
        theta1,
        theta2,
        incidentAngleDeg: theta1Deg,
        refractedAngleDeg: theta2Deg,
        isTotalInternalReflection,
        n1,
        n2,
        topMedium: p.topMedium ?? "n_1",
        bottomMedium: p.bottomMedium ?? "n_2",
        showReflected: p.showReflected !== false,
        showRefracted: p.showRefracted !== false,
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    return {
      origin: { kind: "point", pos: d.O as Vec2 },
      center: { kind: "point", pos: d.O as Vec2 },
      normalTop: { kind: "point", pos: d.normTop as Vec2 },
      normalBottom: { kind: "point", pos: d.normBot as Vec2 },
    };
  },
  parts(geo) {
    const d = geo.data;
    const O = d.O as Vec2;
    const leftPt = d.leftPt as Vec2;
    const rightPt = d.rightPt as Vec2;
    const normTop = d.normTop as Vec2;
    const normBot = d.normBot as Vec2;
    const inStart = d.inStart as Vec2;
    const refEnd = d.refEnd as Vec2;
    const refrEnd = d.refrEnd as Vec2 | null;
    const theta1 = d.theta1 as number;
    const theta2 = d.theta2 as number | null;

    const parts: DrawPart[] = [
      // Subtle tint for bottom medium
      {
        name: "medium_bg",
        geometry: {
          kind: "polyline",
          points: [leftPt, rightPt, { x: rightPt.x, y: normBot.y }, { x: leftPt.x, y: normBot.y }],
          closed: true,
          fill: true,
          fillOpacity: 0.07,
        },
        color: "applied",
        strokeWidth: 0,
        rough: false,
      },
      { name: "interface", geometry: { kind: "line", from: leftPt, to: rightPt }, color: "ink", strokeWidth: 2.6 },
      { name: "normal", geometry: { kind: "line", from: normTop, to: normBot, dashed: true }, color: "aux", strokeWidth: 1.7 },
      { name: "med_top", geometry: { kind: "text", pos: { x: leftPt.x + 0.75, y: O.y + 0.42 }, text: String(d.topMedium), size: 17 }, color: "aux" },
      { name: "med_bot", geometry: { kind: "text", pos: { x: leftPt.x + 0.75, y: O.y - 0.42 }, text: String(d.bottomMedium), size: 17 }, color: "aux" },
      // Incident ray (arrow at midpoint + full line)
      { name: "inc_line", geometry: { kind: "line", from: inStart, to: O }, color: "gravity", strokeWidth: 2.9 },
      ...buildArrowParts(inStart, lerpVec(inStart, O, 0.55), { prefix: "inc_arr", color: "gravity", strokeWidth: 2.9, headLength: 0.25 }),
      // Incident angle arc (from +y normal Pi/2 to Pi/2 + theta1)
      { name: "ang1_arc", geometry: { kind: "arc", center: O, r: 0.72, startAngle: Math.PI / 2, endAngle: Math.PI / 2 + theta1 }, color: "gravity", strokeWidth: 1.7 },
      {
        name: "ang1_lbl",
        geometry: {
          kind: "latex",
          pos: { x: O.x - Math.sin(theta1 / 2) * 1.05, y: O.y + Math.cos(theta1 / 2) * 1.05 },
          latex: "\\theta_1",
          scale: 0.82,
          avoidOverlap: true,
        },
        color: "gravity",
      },
    ];

    if (d.showReflected) {
      const isTir = Boolean(d.isTotalInternalReflection);
      parts.push(
        { name: "ref_line", geometry: { kind: "line", from: O, to: refEnd }, color: isTir ? "gravity" : "elastic", strokeWidth: isTir ? 3.2 : 2.5 },
        ...buildArrowParts(O, lerpVec(O, refEnd, 0.55), { prefix: "ref_arr", color: isTir ? "gravity" : "elastic", strokeWidth: isTir ? 3.2 : 2.5, headLength: 0.25 })
      );
      if (isTir) {
        parts.push({
          name: "tir_note",
          geometry: { kind: "text", pos: { x: O.x + 1.4, y: O.y - 0.8 }, text: "发生全反射！", size: 19 },
          color: "gravity",
        });
      }
    }

    if (d.showRefracted && refrEnd && theta2 !== null) {
      parts.push(
        { name: "refr_line", geometry: { kind: "line", from: O, to: refrEnd }, color: "normal", strokeWidth: 2.9 },
        ...buildArrowParts(O, lerpVec(O, refrEnd, 0.55), { prefix: "refr_arr", color: "normal", strokeWidth: 2.9, headLength: 0.25 }),
        { name: "ang2_arc", geometry: { kind: "arc", center: O, r: 0.72, startAngle: -Math.PI / 2, endAngle: -Math.PI / 2 + theta2 }, color: "normal", strokeWidth: 1.7 },
        {
          name: "ang2_lbl",
          geometry: {
            kind: "latex",
            pos: { x: O.x + Math.sin(theta2 / 2) * 1.05, y: O.y - Math.cos(theta2 / 2) * 1.05 },
            latex: "\\theta_2",
            scale: 0.82,
            avoidOverlap: true,
          },
          color: "normal",
        }
      );
    }

    return parts;
  },
};

export const lensPlugin: FigurePlugin = {
  type: "opt.lens",
  pack: "optics",
  grade: ["junior", "senior"],
  params: z.object({
    center: Vec2Schema.default({ x: 3.5, y: 2.2 }).describe("光心 O 坐标"),
    lensType: z.enum(["convex", "concave"]).default("convex").describe("凸透镜 convex / 凹透镜 concave"),
    focalLength: z.number().positive().default(1.4).describe("焦距 f（绝对值）"),
    objectDist: z.number().positive().default(2.6).describe("物距 u"),
    objectHeight: z.number().positive().default(1.05).describe("物高 h"),
    showPrincipalRays: z.boolean().default(true).describe("是否画三条特殊光线"),
  }),
  doc: {
    summary: "凸透镜 / 凹透镜成像作图（严格按薄透镜公式 1/u + 1/v = 1/f 自动计算像距、像高、虚实像与特殊光线）",
    example: { op: "create", id: "lens", type: "opt.lens", params: { lensType: "convex", focalLength: 1.4, objectDist: 2.6, objectHeight: 1.05 } },
    anchors: { center: "光心 O", leftF: "左焦点 F", rightF: "右焦点 F'", objectTop: "物顶 A", imageTop: "像顶 A'" },
  },
  resolve(p) {
    const O = (p.center as Vec2) ?? { x: 3.5, y: 2.2 };
    const lensType = (p.lensType as "convex" | "concave") ?? "convex";
    const fAbs = Number(p.focalLength ?? 1.4);
    const f = lensType === "convex" ? fAbs : -fAbs;
    const u = Number(p.objectDist ?? 2.6);
    const hObj = Number(p.objectHeight ?? 1.05);

    // Thin lens equation: 1/v = 1/f - 1/u
    const invV = 1 / f - 1 / u;
    const atFocus = Math.abs(invV) < 1e-4;
    const v = atFocus ? null : 1 / invV;
    const isVirtual = v !== null && v < 0;
    const hImg = v !== null ? (-v / u) * hObj : null;

    const lensHalfH = Math.max(1.5, hObj * 1.45);
    const objBase: Vec2 = { x: O.x - u, y: O.y };
    const objTop: Vec2 = { x: O.x - u, y: O.y + hObj };

    // Clamp display position if image is very far away (near focus)
    const clampedV = v !== null ? Math.max(-4.5, Math.min(4.8, v)) : null;
    const clampedHImg =
      clampedV !== null && v !== null && hImg !== null ? (hImg * clampedV) / v : null;
    const imgBase: Vec2 | null = clampedV !== null ? { x: O.x + clampedV, y: O.y } : null;
    const imgTop: Vec2 | null =
      imgBase && clampedHImg !== null ? { x: imgBase.x, y: O.y + clampedHImg } : null;

    const axisLeft: Vec2 = { x: Math.min(objBase.x, imgBase?.x ?? objBase.x, O.x - fAbs * 2.3) - 0.7, y: O.y };
    const axisRight: Vec2 = { x: Math.max(O.x + fAbs * 2.3, imgBase?.x ?? O.x + fAbs * 2.3) + 0.7, y: O.y };

    const pts = [
      axisLeft,
      axisRight,
      { x: O.x, y: O.y + lensHalfH + 0.3 },
      { x: O.x, y: O.y - lensHalfH - 0.3 },
      objTop,
    ];
    if (imgTop) pts.push(imgTop);

    return {
      bbox: bboxFromPoints(pts, 0.35),
      data: {
        O,
        lensType,
        fAbs,
        f,
        u,
        hObj,
        imageDist: v,
        imageHeight: hImg,
        isVirtual,
        atFocus,
        lensHalfH,
        objBase,
        objTop,
        imgBase,
        imgTop,
        axisLeft,
        axisRight,
        leftF: { x: O.x - fAbs, y: O.y },
        rightF: { x: O.x + fAbs, y: O.y },
        left2F: { x: O.x - 2 * fAbs, y: O.y },
        right2F: { x: O.x + 2 * fAbs, y: O.y },
        showPrincipalRays: p.showPrincipalRays !== false,
      },
    };
  },
  anchors(geo) {
    const d = geo.data;
    const res: Record<string, Anchor> = {
      center: { kind: "point", pos: d.O as Vec2 },
      leftF: { kind: "point", pos: d.leftF as Vec2 },
      rightF: { kind: "point", pos: d.rightF as Vec2 },
      objectTop: { kind: "point", pos: d.objTop as Vec2 },
    };
    if (d.imgTop) res.imageTop = { kind: "point", pos: d.imgTop as Vec2 };
    return res;
  },
  parts(geo) {
    const d = geo.data;
    const O = d.O as Vec2;
    const lensHalfH = d.lensHalfH as number;
    const objBase = d.objBase as Vec2;
    const objTop = d.objTop as Vec2;
    const imgBase = d.imgBase as Vec2 | null;
    const imgTop = d.imgTop as Vec2 | null;
    const axisLeft = d.axisLeft as Vec2;
    const axisRight = d.axisRight as Vec2;
    const leftF = d.leftF as Vec2;
    const rightF = d.rightF as Vec2;
    const left2F = d.left2F as Vec2;
    const right2F = d.right2F as Vec2;

    const topTip: Vec2 = { x: O.x, y: O.y + lensHalfH };
    const botTip: Vec2 = { x: O.x, y: O.y - lensHalfH };

    const lensTips: DrawPart[] =
      d.lensType === "convex"
        ? [
            ...buildArrowParts(O, topTip, { prefix: "lt", color: "applied", strokeWidth: 2.6, headLength: 0.28 }),
            ...buildArrowParts(O, botTip, { prefix: "lb", color: "applied", strokeWidth: 2.6, headLength: 0.28 }),
          ]
        : [
            { name: "lt_v", geometry: { kind: "polyline", points: [{ x: O.x - 0.22, y: topTip.y + 0.14 }, topTip, { x: O.x + 0.22, y: topTip.y + 0.14 }] }, color: "applied", strokeWidth: 2.5 },
            { name: "lb_v", geometry: { kind: "polyline", points: [{ x: O.x - 0.22, y: botTip.y - 0.14 }, botTip, { x: O.x + 0.22, y: botTip.y - 0.14 }] }, color: "applied", strokeWidth: 2.5 },
          ];

    const parts: DrawPart[] = [
      // Principal optical axis
      { name: "axis", geometry: { kind: "line", from: axisLeft, to: axisRight, dashed: true }, color: "aux", strokeWidth: 1.7 },
      // Lens symbol (vertical bar + outward arrows for convex, inward for concave)
      { name: "lens_bar", geometry: { kind: "line", from: botTip, to: topTip }, color: "applied", strokeWidth: 3.2 },
      ...lensTips,
      { name: "O_lbl", geometry: { kind: "latex", pos: { x: O.x + 0.24, y: O.y - 0.28 }, latex: "O", scale: 0.8 }, color: "ink" },
      // Focal markers F and 2F
      ...[
        { pt: leftF, lbl: "F", id: "lf" },
        { pt: rightF, lbl: "F", id: "rf" },
        { pt: left2F, lbl: "2F", id: "l2f" },
        { pt: right2F, lbl: "2F", id: "r2f" },
      ].flatMap(({ pt, lbl, id }): DrawPart[] => [
        { name: `dot_${id}`, geometry: { kind: "circle", center: pt, r: 0.06, fill: true, fillOpacity: 1 }, color: "ink", rough: false },
        { name: `lbl_${id}`, geometry: { kind: "latex", pos: { x: pt.x, y: pt.y - 0.34 }, latex: lbl, scale: 0.78, avoidOverlap: true }, color: "aux" },
      ]),
      // Object arrow
      ...buildArrowParts(objBase, objTop, { prefix: "obj", color: "normal", strokeWidth: 3.1, headLength: 0.26 }),
      { name: "obj_lbl", geometry: { kind: "latex", pos: add(objTop, { x: -0.25, y: 0.25 }), latex: "A", scale: 0.85, avoidOverlap: true }, color: "normal" },
    ];

    if (d.showPrincipalRays && imgTop) {
      const hitParallel: Vec2 = { x: O.x, y: objTop.y };
      const isVirt = Boolean(d.isVirtual);

      // Ray 1: Parallel to axis -> hits lens -> refracts through rightF (or diverges from leftF)
      parts.push(
        { name: "ray1_a", geometry: { kind: "line", from: objTop, to: hitParallel }, color: "gravity", strokeWidth: 2.0 },
        ...buildArrowParts(objTop, lerpVec(objTop, hitParallel, 0.55), { prefix: "r1a", color: "gravity", strokeWidth: 2.0, headLength: 0.18 })
      );
      if (!isVirt) {
        parts.push(
          { name: "ray1_b", geometry: { kind: "line", from: hitParallel, to: imgTop }, color: "gravity", strokeWidth: 2.0 },
          ...buildArrowParts(hitParallel, lerpVec(hitParallel, imgTop, 0.55), { prefix: "r1b", color: "gravity", strokeWidth: 2.0, headLength: 0.18 })
        );
      } else {
        const outDir =
          d.lensType === "convex"
            ? { x: rightF.x - hitParallel.x, y: rightF.y - hitParallel.y }
            : { x: hitParallel.x - leftF.x, y: hitParallel.y - leftF.y };
        const rayEnd = add(hitParallel, scale(outDir, 1.4));
        parts.push(
          { name: "ray1_b", geometry: { kind: "line", from: hitParallel, to: rayEnd }, color: "gravity", strokeWidth: 2.0 },
          { name: "ray1_ext", geometry: { kind: "line", from: hitParallel, to: imgTop, dashed: true }, color: "gravity", strokeWidth: 1.6, opacity: 0.7 }
        );
      }

      // Ray 2: Straight through optical center O
      if (!isVirt) {
        parts.push(
          { name: "ray2", geometry: { kind: "line", from: objTop, to: imgTop }, color: "friction", strokeWidth: 2.0 },
          ...buildArrowParts(objTop, lerpVec(objTop, O, 0.55), { prefix: "r2a", color: "friction", strokeWidth: 2.0, headLength: 0.18 })
        );
      } else {
        const throughO = add(O, scale({ x: O.x - objTop.x, y: O.y - objTop.y }, 1.1));
        parts.push(
          { name: "ray2", geometry: { kind: "line", from: objTop, to: throughO }, color: "friction", strokeWidth: 2.0 },
          { name: "ray2_ext", geometry: { kind: "line", from: objTop, to: imgTop, dashed: true }, color: "friction", strokeWidth: 1.6, opacity: 0.7 }
        );
      }
    }

    // Image arrow (solid if real, dashed if virtual)
    if (imgBase && imgTop) {
      parts.push(
        ...buildArrowParts(imgBase, imgTop, {
          prefix: "img",
          color: "electric",
          dashed: Boolean(d.isVirtual),
          strokeWidth: 3.0,
          headLength: 0.26,
        }),
        {
          name: "img_lbl",
          geometry: {
            kind: "latex",
            pos: add(imgTop, { x: 0.3, y: imgTop.y >= O.y ? 0.25 : -0.25 }),
            latex: "A'",
            scale: 0.85,
            avoidOverlap: true,
          },
          color: "electric",
        }
      );
    }

    return parts;
  },
};

export const planeMirrorPlugin: FigurePlugin = {
  type: "opt.planeMirror",
  pack: "optics",
  grade: ["junior", "senior"],
  params: z.object({
    mirrorX: z.number().default(3.2),
    height: z.number().positive().default(3.8),
    objectDist: z.number().positive().default(1.8),
    objectHeight: z.number().positive().default(1.3),
    objLabel: z.string().default("AB"),
    imgLabel: z.string().default("A'B'"),
  }),
  doc: {
    summary: "平面镜成像对称作图（等大、等距、正立虚像）",
    example: { op: "create", id: "mirror", type: "opt.planeMirror", params: { objectDist: 1.8, objectHeight: 1.3 } },
    anchors: { mirrorCenter: "镜面中点", objectTop: "物顶", imageTop: "虚像顶" },
  },
  resolve(p) {
    const mx = Number(p.mirrorX ?? 3.2);
    const mh = Number(p.height ?? 3.8);
    const d = Number(p.objectDist ?? 1.8);
    const oh = Number(p.objectHeight ?? 1.3);
    const yBot = 0.5;
    const objBot: Vec2 = { x: mx - d, y: yBot + 0.8 };
    const objTop: Vec2 = { x: mx - d, y: objBot.y + oh };
    const imgBot: Vec2 = { x: mx + d, y: objBot.y };
    const imgTop: Vec2 = { x: mx + d, y: objTop.y };
    const mBot: Vec2 = { x: mx, y: yBot };
    const mTop: Vec2 = { x: mx, y: yBot + mh };

    return {
      bbox: bboxFromPoints([mBot, mTop, objBot, objTop, imgBot, imgTop], 0.45),
      data: { mx, mBot, mTop, objBot, objTop, imgBot, imgTop, objLabel: p.objLabel ?? "AB", imgLabel: p.imgLabel ?? "A'B'" },
    };
  },
  anchors(geo) {
    const d = geo.data;
    return {
      mirrorCenter: { kind: "point", pos: lerpVec(d.mBot as Vec2, d.mTop as Vec2, 0.5) },
      objectTop: { kind: "point", pos: d.objTop as Vec2 },
      imageTop: { kind: "point", pos: d.imgTop as Vec2 },
      center: { kind: "point", pos: lerpVec(d.mBot as Vec2, d.mTop as Vec2, 0.5) },
    };
  },
  parts(geo) {
    const d = geo.data;
    const mBot = d.mBot as Vec2;
    const mTop = d.mTop as Vec2;
    const objBot = d.objBot as Vec2;
    const objTop = d.objTop as Vec2;
    const imgBot = d.imgBot as Vec2;
    const imgTop = d.imgTop as Vec2;

    return [
      { name: "mirror", geometry: { kind: "line", from: mBot, to: mTop }, color: "ink", strokeWidth: 3.0 },
      ...buildHatchParts(mBot, mTop, { x: 1, y: 0 }, { prefix: "hatch", spacing: 0.36, depth: 0.22 }),
      ...buildArrowParts(objBot, objTop, { prefix: "obj", color: "normal", strokeWidth: 3.0, headLength: 0.25 }),
      ...buildArrowParts(imgBot, imgTop, { prefix: "img", color: "electric", dashed: true, strokeWidth: 2.8, headLength: 0.25 }),
      { name: "sym_top", geometry: { kind: "line", from: objTop, to: imgTop, dashed: true }, color: "aux", strokeWidth: 1.5 },
      { name: "sym_bot", geometry: { kind: "line", from: objBot, to: imgBot, dashed: true }, color: "aux", strokeWidth: 1.5 },
      { name: "obj_lbl", geometry: { kind: "latex", pos: add(objTop, { x: -0.35, y: 0.25 }), latex: String(d.objLabel), scale: 0.85, avoidOverlap: true }, color: "normal" },
      { name: "img_lbl", geometry: { kind: "latex", pos: add(imgTop, { x: 0.35, y: 0.25 }), latex: String(d.imgLabel), scale: 0.85, avoidOverlap: true }, color: "electric" },
    ];
  },
};

export const opticsPack: FigurePlugin[] = [rayDiagramPlugin, lensPlugin, planeMirrorPlugin];
