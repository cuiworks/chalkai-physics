import { z } from "zod";
import { StyleColorSchema, Vec2Schema, type Vec2 } from "@chalkai-physics/dsl";
import {
  bboxFromPoints,
  lerpVec,
  type Anchor,
  type DrawPart,
  type FigurePlugin,
  type SceneCtx,
} from "@chalkai-physics/board-engine";
import { buildArrowParts } from "@chalkai-physics/pack-core";
import { buildCircuitSymbolParts, type CircuitCompKind } from "./symbols.js";

const CompKindSchema = z.enum([
  "battery",
  "resistor",
  "rheostat",
  "bulb",
  "ammeter",
  "voltmeter",
  "switch",
  "capacitor",
]);

const CompSpecSchema = z.object({
  kind: CompKindSchema,
  label: z.string().optional(),
  closed: z.boolean().optional(),
  color: StyleColorSchema.optional(),
});

const BranchSpecSchema = z.object({
  components: z.array(CompSpecSchema).min(1),
  currentLabel: z.string().optional().describe("支路电流标注，如 I_1"),
});

export const circuitPlugin: FigurePlugin = {
  type: "elec.circuit",
  pack: "electricity",
  grade: ["junior", "senior"],
  params: z.object({
    origin: Vec2Schema.default({ x: 0, y: 0 }),
    width: z.number().positive().default(6.0).describe("电路图总宽"),
    height: z.number().positive().default(3.6).describe("电路图总高"),
    sourceLabel: z.string().default("U").describe("电源标注，如 U=12\\,\\text{V} 或 E,r"),
    mainBranch: z
      .array(CompSpecSchema)
      .default([{ kind: "switch", label: "S", closed: true }])
      .describe("干路（底部与电源串联）元件列表"),
    branches: z
      .array(BranchSpecSchema)
      .min(1)
      .max(3)
      .describe("1 条支路=串联电路；2~3 条支路=并联/混联电路"),
    voltmeter: z
      .object({
        across: z.enum(["parallelBlock", "source"]).default("parallelBlock"),
        label: z.string().default("V"),
      })
      .optional()
      .describe("可选并联在支路组或电源两端的电压表"),
    showMainCurrent: z.string().optional().describe("可选干路电流标注，如 I"),
  }),
  doc: {
    summary: "自动布线的完整电路原理图（支持串联、并联、混联、电表、开关、滑动变阻器，无需手算导线坐标）",
    example: {
      op: "create",
      id: "ckt",
      type: "elec.circuit",
      params: {
        sourceLabel: "U=6\\,\\text{V}",
        mainBranch: [
          { kind: "switch", label: "S", closed: true },
          { kind: "ammeter", label: "A" },
        ],
        branches: [
          { components: [{ kind: "resistor", label: "R_1" }], currentLabel: "I_1" },
          { components: [{ kind: "resistor", label: "R_2" }], currentLabel: "I_2" },
        ],
        voltmeter: { across: "parallelBlock", label: "V" },
        showMainCurrent: "I",
      },
    },
    anchors: { center: "电路中心", source: "电源位置", leftNode: "左侧分流节点", rightNode: "右侧汇流节点" },
    notes: "串联电路只需在 branches 里放 1 条支路（里面放多个元件）；并联电路放 2~3 条支路即可自动正交布线",
  },
  resolve(p) {
    const origin = (p.origin as Vec2) ?? { x: 0, y: 0 };
    const w = Number(p.width ?? 6.0);
    const h = Number(p.height ?? 3.6);
    const branches = p.branches as z.infer<typeof BranchSpecSchema>[];
    const mainBranch = (p.mainBranch as z.infer<typeof CompSpecSchema>[]) ?? [];
    const branchSpacing = 1.25;
    const totalBranchH = (branches.length - 1) * branchSpacing;
    const baseBranchY = origin.y + h - totalBranchH * 0.45;
    const topBranchY = baseBranchY + totalBranchH;

    const vm = p.voltmeter as { across?: "parallelBlock" | "source"; label?: string } | undefined;
    const topPad = vm?.across === "parallelBlock" ? 1.75 : 0.75;
    const botPad = vm?.across === "source" ? 1.65 : 0.75;

    return {
      bbox: bboxFromPoints(
        [
          { x: origin.x - 0.5, y: origin.y - botPad },
          { x: origin.x + w + 0.5, y: topBranchY + topPad },
        ],
        0.2
      ),
      data: {
        origin,
        w,
        h,
        baseBranchY,
        topBranchY,
        branchSpacing,
        sourceLabel: p.sourceLabel ?? "U",
        mainBranch,
        branches,
        voltmeter: p.voltmeter,
        showMainCurrent: p.showMainCurrent,
      },
    };
  },
  anchors(geo): Record<string, Anchor> {
    const d = geo.data;
    const o = d.origin as Vec2;
    const w = d.w as number;
    const baseY = d.baseBranchY as number;
    const topY = d.topBranchY as number;
    const midBranchY = (baseY + topY) / 2;
    return {
      center: { kind: "point", pos: { x: o.x + w / 2, y: (o.y + topY) / 2 } },
      source: { kind: "point", pos: { x: o.x + w * 0.25, y: o.y } },
      leftNode: { kind: "point", pos: { x: o.x, y: midBranchY } },
      rightNode: { kind: "point", pos: { x: o.x + w, y: midBranchY } },
    };
  },
  parts(geo) {
    const d = geo.data;
    const o = d.origin as Vec2;
    const w = d.w as number;
    const baseY = d.baseBranchY as number;
    const topY = d.topBranchY as number;
    const branchSpacing = d.branchSpacing as number;
    const mainBranch = d.mainBranch as z.infer<typeof CompSpecSchema>[];
    const branches = d.branches as z.infer<typeof BranchSpecSchema>[];

    const parts: DrawPart[] = [];
    const xL = o.x;
    const xR = o.x + w;
    const yBot = o.y;

    // 1. Bottom rail: battery + mainBranch components evenly distributed
    const botItems: z.infer<typeof CompSpecSchema>[] = [
      { kind: "battery", label: String(d.sourceLabel) },
      ...mainBranch,
    ];
    const botSegW = w / botItems.length;
    botItems.forEach((comp, idx) => {
      const p0: Vec2 = { x: xL + idx * botSegW, y: yBot };
      const p1: Vec2 = { x: xL + (idx + 1) * botSegW, y: yBot };
      parts.push(
        ...buildCircuitSymbolParts({
          prefix: `bot_${idx}`,
          kind: comp.kind as CircuitCompKind,
          from: p0,
          to: p1,
          label: comp.label,
          closed: comp.closed,
          labelSide: "bottom",
          color: comp.color,
        })
      );
    });

    // 2. Left & Right vertical bus wires up to top branch
    parts.push(
      { name: "bus_left", geometry: { kind: "line", from: { x: xL, y: yBot }, to: { x: xL, y: topY } }, color: "ink", strokeWidth: 2.3 },
      { name: "bus_right", geometry: { kind: "line", from: { x: xR, y: yBot }, to: { x: xR, y: topY } }, color: "ink", strokeWidth: 2.3 }
    );

    const vm = d.voltmeter as { across: "parallelBlock" | "source"; label: string } | undefined;

    // 3. Parallel / series branches
    branches.forEach((branch, bIdx) => {
      const y = baseY + bIdx * branchSpacing;
      const segW = w / branch.components.length;
      const isTopWithVoltmeterAbove =
        vm?.across === "parallelBlock" && bIdx === branches.length - 1;
      branch.components.forEach((comp, cIdx) => {
        const p0: Vec2 = { x: xL + cIdx * segW, y };
        const p1: Vec2 = { x: xL + (cIdx + 1) * segW, y };
        parts.push(
          ...buildCircuitSymbolParts({
            prefix: `br_${bIdx}_${cIdx}`,
            kind: comp.kind as CircuitCompKind,
            from: p0,
            to: p1,
            label: comp.label,
            closed: comp.closed,
            labelSide: isTopWithVoltmeterAbove ? "bottom" : "top",
            color: comp.color,
          })
        );
      });

      if (branches.length > 1) {
        parts.push(
          { name: `junc_l_${bIdx}`, geometry: { kind: "circle", center: { x: xL, y }, r: 0.07, fill: true, fillOpacity: 1 }, color: "ink", rough: false },
          { name: `junc_r_${bIdx}`, geometry: { kind: "circle", center: { x: xR, y }, r: 0.07, fill: true, fillOpacity: 1 }, color: "ink", rough: false }
        );
      }

      if (branch.currentLabel) {
        const a0: Vec2 = { x: xL + 0.25, y: y + 0.16 };
        const a1: Vec2 = { x: xL + 0.85, y: y + 0.16 };
        parts.push(
          ...buildArrowParts(a0, a1, { prefix: `cur_${bIdx}`, color: "normal", strokeWidth: 2, headLength: 0.18 }),
          {
            name: `cur_lbl_${bIdx}`,
            geometry: { kind: "latex", pos: { x: xL + 0.55, y: y + 0.44 }, latex: branch.currentLabel, scale: 0.8, avoidOverlap: true },
            color: "normal",
          }
        );
      }
    });

    // 4. Optional voltmeter loop
    if (vm) {
      const vxL = xL + w * 0.22;
      const vxR = xL + w * 0.78;
      if (vm.across === "parallelBlock") {
        const vy = topY + 1.32;
        parts.push(
          { name: "vm_l", geometry: { kind: "line", from: { x: vxL, y: topY }, to: { x: vxL, y: vy } }, color: "electric", strokeWidth: 2 },
          { name: "vm_r", geometry: { kind: "line", from: { x: vxR, y: topY }, to: { x: vxR, y: vy } }, color: "electric", strokeWidth: 2 },
          { name: "vm_jl", geometry: { kind: "circle", center: { x: vxL, y: topY }, r: 0.06, fill: true, fillOpacity: 1 }, color: "electric", rough: false },
          { name: "vm_jr", geometry: { kind: "circle", center: { x: vxR, y: topY }, r: 0.06, fill: true, fillOpacity: 1 }, color: "electric", rough: false },
          ...buildCircuitSymbolParts({
            prefix: "vm",
            kind: "voltmeter",
            from: { x: vxL, y: vy },
            to: { x: vxR, y: vy },
            label: vm.label,
            labelSide: "top",
          })
        );
      } else {
        const vy = yBot - 1.25;
        parts.push(
          { name: "vm_l", geometry: { kind: "line", from: { x: vxL, y: yBot }, to: { x: vxL, y: vy } }, color: "electric", strokeWidth: 2 },
          { name: "vm_r", geometry: { kind: "line", from: { x: vxR, y: yBot }, to: { x: vxR, y: vy } }, color: "electric", strokeWidth: 2 },
          ...buildCircuitSymbolParts({
            prefix: "vm",
            kind: "voltmeter",
            from: { x: vxL, y: vy },
            to: { x: vxR, y: vy },
            label: vm.label,
            labelSide: "bottom",
          })
        );
      }
    }

    // 5. Optional main current arrow on left bus
    if (d.showMainCurrent) {
      const cy = (yBot + baseY) / 2;
      parts.push(
        ...buildArrowParts(
          { x: xL - 0.24, y: cy - 0.35 },
          { x: xL - 0.24, y: cy + 0.35 },
          { prefix: "main_i", color: "gravity", strokeWidth: 2.2, headLength: 0.2 }
        ),
        {
          name: "main_i_lbl",
          geometry: { kind: "latex", pos: { x: xL - 0.56, y: cy }, latex: String(d.showMainCurrent), scale: 0.85, avoidOverlap: true },
          color: "gravity",
        }
      );
    }

    return parts;
  },
};

export const componentPlugin: FigurePlugin = {
  type: "elec.component",
  pack: "electricity",
  grade: ["junior", "senior"],
  params: z.object({
    kind: CompKindSchema.describe("元件类型"),
    from: z.union([z.string(), Vec2Schema]).describe("左/起点"),
    to: z.union([z.string(), Vec2Schema]).describe("右/终点"),
    label: z.string().optional(),
    closed: z.boolean().optional(),
    color: StyleColorSchema.optional(),
  }),
  doc: {
    summary: "单个电路元件（用于自定义连线电路）",
    example: { op: "create", id: "R1", type: "elec.component", params: { kind: "resistor", from: { x: 0, y: 2 }, to: { x: 2.5, y: 2 }, label: "R_1" } },
    anchors: { start: "起点", end: "终点", center: "中心" },
  },
  resolve(p, ctx: SceneCtx) {
    const from = ctx.resolvePoint(p.from as string | Vec2);
    const to = ctx.resolvePoint(p.to as string | Vec2);
    return {
      bbox: bboxFromPoints([from, to], 0.55),
      data: { kind: p.kind, from, to, label: p.label, closed: p.closed, color: p.color },
    };
  },
  anchors(geo) {
    const from = geo.data.from as Vec2;
    const to = geo.data.to as Vec2;
    return {
      start: { kind: "point", pos: from },
      end: { kind: "point", pos: to },
      center: { kind: "point", pos: lerpVec(from, to, 0.5) },
    };
  },
  parts(geo) {
    return buildCircuitSymbolParts({
      prefix: "comp",
      kind: geo.data.kind as CircuitCompKind,
      from: geo.data.from as Vec2,
      to: geo.data.to as Vec2,
      label: geo.data.label as string | undefined,
      closed: geo.data.closed as boolean | undefined,
      color: geo.data.color as never,
    });
  },
};

export const electricityPack: FigurePlugin[] = [circuitPlugin, componentPlugin];
