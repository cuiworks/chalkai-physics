import type { StyleColor, Vec2 } from "@chalkai-physics/dsl";
import {
  add,
  dist,
  lerpVec,
  norm,
  perpCCW,
  scale,
  sub,
  type DrawPart,
} from "@chalkai-physics/board-engine";
import { buildArrowParts } from "@chalkai-physics/pack-core";

export type CircuitCompKind =
  | "battery"
  | "resistor"
  | "rheostat"
  | "bulb"
  | "ammeter"
  | "voltmeter"
  | "switch"
  | "capacitor";

/**
 * Renders a standard Chinese middle/high-school IEC schematic symbol centered between `from` and `to`.
 * Draws connecting lead wires on both ends so components plug seamlessly into any branch.
 */
export function buildCircuitSymbolParts(params: {
  prefix: string;
  kind: CircuitCompKind;
  from: Vec2;
  to: Vec2;
  label?: string;
  closed?: boolean;
  labelSide?: "top" | "bottom";
  color?: StyleColor;
}): DrawPart[] {
  const { prefix, kind, from, to, label, closed = true, labelSide = "top", color = "ink" } = params;
  const total = dist(from, to);
  const dir = norm(sub(to, from));
  const n = perpCCW(dir);
  const mid = lerpVec(from, to, 0.5);

  const symSpan =
    kind === "resistor" || kind === "rheostat"
      ? Math.min(1.05, total * 0.52)
      : kind === "battery"
        ? Math.min(0.4, total * 0.25)
        : kind === "capacitor"
          ? Math.min(0.28, total * 0.22)
          : kind === "switch"
            ? Math.min(0.75, total * 0.42)
            : Math.min(0.72, total * 0.42); // bulb, ammeter, voltmeter

  const pL = add(mid, scale(dir, -symSpan / 2));
  const pR = add(mid, scale(dir, symSpan / 2));

  const parts: DrawPart[] = [
    { name: `${prefix}_lead_l`, geometry: { kind: "line", from, to: pL }, color: "ink", strokeWidth: 2.3 },
    { name: `${prefix}_lead_r`, geometry: { kind: "line", from: pR, to }, color: "ink", strokeWidth: 2.3 },
  ];

  const lblSign = labelSide === "top" ? 1 : -1;
  const lblDist = kind === "rheostat" ? 0.68 : 0.52;

  if (kind === "resistor" || kind === "rheostat") {
    const h = 0.22;
    const c1 = add(pL, scale(n, -h));
    const c2 = add(pR, scale(n, -h));
    const c3 = add(pR, scale(n, h));
    const c4 = add(pL, scale(n, h));
    parts.push({
      name: `${prefix}_box`,
      geometry: { kind: "polyline", points: [c1, c2, c3, c4], closed: true, fill: true, fillOpacity: 0.06 },
      color,
      strokeWidth: 2.6,
    });
    if (kind === "rheostat") {
      // Sliding wiper arrow pointing down onto top center of resistor box
      const wiperTop = add(mid, scale(n, h + 0.36));
      const wiperTouch = add(mid, scale(n, h + 0.02));
      const wiperLead = add(wiperTop, scale(dir, 0.35));
      parts.push(
        { name: `${prefix}_wiper_arm`, geometry: { kind: "line", from: wiperLead, to: wiperTop }, color, strokeWidth: 2.1 },
        ...buildArrowParts(wiperTop, wiperTouch, { prefix: `${prefix}_wiper`, color, strokeWidth: 2.2, headLength: 0.18 })
      );
    }
  } else if (kind === "battery") {
    // Long thin positive plate on left (pL), short thick negative plate on right (pR)
    parts.push(
      {
        name: `${prefix}_pos`,
        geometry: { kind: "line", from: add(pL, scale(n, -0.38)), to: add(pL, scale(n, 0.38)) },
        color: "gravity",
        strokeWidth: 2.4,
      },
      {
        name: `${prefix}_neg`,
        geometry: { kind: "line", from: add(pR, scale(n, -0.2)), to: add(pR, scale(n, 0.2)) },
        color: "ink",
        strokeWidth: 4.4,
      },
      {
        name: `${prefix}_plus`,
        geometry: { kind: "text", pos: add(pL, add(scale(dir, -0.2), scale(n, 0.28))), text: "+", size: 17 },
        color: "gravity",
      }
    );
  } else if (kind === "capacitor") {
    const h = 0.36;
    parts.push(
      { name: `${prefix}_plate1`, geometry: { kind: "line", from: add(pL, scale(n, -h)), to: add(pL, scale(n, h)) }, color, strokeWidth: 2.8 },
      { name: `${prefix}_plate2`, geometry: { kind: "line", from: add(pR, scale(n, -h)), to: add(pR, scale(n, h)) }, color, strokeWidth: 2.8 }
    );
  } else if (kind === "bulb") {
    const r = symSpan / 2;
    const d = r * 0.707;
    parts.push(
      { name: `${prefix}_ring`, geometry: { kind: "circle", center: mid, r, fill: true, fillOpacity: 0.05 }, color, strokeWidth: 2.5 },
      {
        name: `${prefix}_x1`,
        geometry: {
          kind: "line",
          from: add(mid, add(scale(dir, -d), scale(n, -d))),
          to: add(mid, add(scale(dir, d), scale(n, d))),
        },
        color,
        strokeWidth: 2.1,
      },
      {
        name: `${prefix}_x2`,
        geometry: {
          kind: "line",
          from: add(mid, add(scale(dir, -d), scale(n, d))),
          to: add(mid, add(scale(dir, d), scale(n, -d))),
        },
        color,
        strokeWidth: 2.1,
      }
    );
  } else if (kind === "ammeter" || kind === "voltmeter") {
    const r = symSpan / 2;
    const meterColor: StyleColor = kind === "ammeter" ? "normal" : "electric";
    parts.push(
      { name: `${prefix}_ring`, geometry: { kind: "circle", center: mid, r, fill: true, fillOpacity: 0.08 }, color: meterColor, strokeWidth: 2.6 },
      {
        name: `${prefix}_letter`,
        geometry: { kind: "latex", pos: mid, latex: kind === "ammeter" ? "\\text{A}" : "\\text{V}", scale: 0.9 },
        color: meterColor,
      }
    );
  } else if (kind === "switch") {
    const bladeEnd = closed ? pR : add(pL, add(scale(dir, symSpan * 0.85), scale(n, 0.36)));
    parts.push(
      { name: `${prefix}_t1`, geometry: { kind: "circle", center: pL, r: 0.06, fill: true, fillOpacity: 1 }, color, rough: false },
      { name: `${prefix}_t2`, geometry: { kind: "circle", center: pR, r: 0.06, fill: true, fillOpacity: 1 }, color, rough: false },
      { name: `${prefix}_blade`, geometry: { kind: "line", from: pL, to: bladeEnd }, color, strokeWidth: 2.6 }
    );
  }

  const trimmedLabel = label?.trim();
  const isRedundantMeterLabel =
    (kind === "voltmeter" && (trimmedLabel === "V" || trimmedLabel === "\\text{V}")) ||
    (kind === "ammeter" && (trimmedLabel === "A" || trimmedLabel === "\\text{A}"));

  if (trimmedLabel && !isRedundantMeterLabel) {
    parts.push({
      name: `${prefix}_label`,
      geometry: {
        kind: "latex",
        pos: add(mid, scale(n, lblSign * lblDist)),
        latex: trimmedLabel,
        scale: 0.88,
        avoidOverlap: true,
      },
      color,
    });
  }

  return parts;
}
