import type { z } from "zod";
import type { Grade, StyleColor, Vec2 } from "@chalkai-physics/dsl";
import type { BBox } from "./math.js";

export type Anchor =
  | { kind: "point"; pos: Vec2; dir?: Vec2; normal?: Vec2 }
  | { kind: "line"; from: Vec2; to: Vec2; dir: Vec2; normal: Vec2 }
  | { kind: "direction"; vec: Vec2 }
  | { kind: "angle"; vertex: Vec2; startAngle: number; endAngle: number; radius: number };

export type DrawGeometry =
  | { kind: "line"; from: Vec2; to: Vec2; dashed?: boolean }
  | { kind: "polyline"; points: Vec2[]; closed?: boolean; dashed?: boolean; fill?: boolean; fillOpacity?: number }
  | { kind: "circle"; center: Vec2; r: number; fill?: boolean; fillOpacity?: number; dashed?: boolean }
  | { kind: "ellipse"; center: Vec2; rx: number; ry: number; fill?: boolean; fillOpacity?: number }
  | { kind: "arc"; center: Vec2; r: number; startAngle: number; endAngle: number; dashed?: boolean }
  | { kind: "path"; d: string; dashed?: boolean; fill?: boolean }
  | {
      kind: "text";
      pos: Vec2;
      text: string;
      size?: number;
      anchor?: "start" | "middle" | "end";
      avoidOverlap?: boolean;
    }
  | {
      kind: "latex";
      pos: Vec2;
      latex: string;
      scale?: number;
      avoidOverlap?: boolean;
    };

export interface DrawPart {
  name: string;
  geometry: DrawGeometry;
  color?: StyleColor;
  strokeWidth?: number;
  opacity?: number;
  defaultDuration?: number;
  rough?: boolean;
}

export interface ResolvedGeometry<D = Record<string, unknown>> {
  bbox: BBox;
  data: D;
}

export interface ResolvedObject {
  id: string;
  type: string;
  params: Record<string, unknown>;
  geo: ResolvedGeometry;
  anchors: Record<string, Anchor>;
  parts: DrawPart[];
  hiddenInitially: boolean;
}

export interface SceneCtx {
  getObject(id: string): ResolvedObject | undefined;
  getAnchor(ref: string): Anchor | undefined;
  resolvePoint(refOrPos: string | Vec2): Vec2;
  resolveDirection(dirExpr: string): Vec2;
  resolveLineAt(ref: string, t: number): { pos: Vec2; dir: Vec2; normal: Vec2 };
}

export interface FigureDoc {
  summary: string;
  example: Record<string, unknown>;
  anchors: Record<string, string>;
  notes?: string;
}

export interface FigurePlugin<P = Record<string, unknown>, D = Record<string, unknown>> {
  type: string;
  pack: string;
  grade: Grade[];
  params: z.ZodType<P>;
  doc: FigureDoc;
  resolve(params: P, ctx: SceneCtx): ResolvedGeometry<D>;
  anchors(geo: ResolvedGeometry<D>): Record<string, Anchor>;
  parts(geo: ResolvedGeometry<D>): DrawPart[];
}
