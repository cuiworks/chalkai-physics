import type { BoardLayout, Rect, RegionName, Vec2 } from "@chalkai-physics/dsl";
import {
  bboxCenter,
  bboxOverlaps,
  bboxSize,
  isEmptyBBox,
  segmentToBBoxDist,
  type BBox,
} from "./math.js";
import { renderLatexToSvg } from "./mathjax.js";

export const DEFAULT_BOARD_WIDTH = 1600;
export const DEFAULT_BOARD_HEIGHT = 900;

/**
 * Virtual board canvas size in SVG user units. Defaults to 16:9 (1600x900).
 * Exported as live ES-module bindings so offline renderers (e.g. portrait video export)
 * can switch to a different aspect via `setBoardSize()` BEFORE calling `createBoard()`.
 */
export let BOARD_WIDTH = DEFAULT_BOARD_WIDTH;
export let BOARD_HEIGHT = DEFAULT_BOARD_HEIGHT;

export function setBoardSize(width: number, height: number): void {
  if (!(width > 0) || !(height > 0)) {
    throw new Error(`Invalid board size ${width}x${height}`);
  }
  BOARD_WIDTH = width;
  BOARD_HEIGHT = height;
}

export function getBoardSize(): { width: number; height: number } {
  return { width: BOARD_WIDTH, height: BOARD_HEIGHT };
}

export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function regionToScreen(rect: Rect): ScreenRect {
  return {
    x: rect.x * BOARD_WIDTH,
    y: rect.y * BOARD_HEIGHT,
    w: rect.w * BOARD_WIDTH,
    h: rect.h * BOARD_HEIGHT,
  };
}

export interface WorldTransform {
  scale: number;
  originScreen: Vec2;
  worldBBox: BBox;
  region: ScreenRect;
  toScreen(p: Vec2): Vec2;
  toScreenLen(l: number): number;
  toWorld(p: Vec2): Vec2;
}

export function computeWorldTransform(
  rawBBox: BBox,
  region: ScreenRect,
  figureWorld?: BoardLayout["figureWorld"]
): WorldTransform {
  const padding = 58;
  const availW = Math.max(120, region.w - padding * 2);
  const availH = Math.max(120, region.h - padding * 2);

  let worldBBox: BBox;
  if (figureWorld) {
    const ox = figureWorld.origin?.x ?? 0;
    const oy = figureWorld.origin?.y ?? 0;
    worldBBox = {
      minX: ox,
      minY: oy,
      maxX: ox + figureWorld.width,
      maxY: oy + figureWorld.height,
    };
  } else if (isEmptyBBox(rawBBox)) {
    worldBBox = { minX: -4, minY: -2, maxX: 6, maxY: 6 };
  } else {
    const size = bboxSize(rawBBox);
    const padX = Math.max(0.8, size.x * 0.14);
    const padY = Math.max(0.8, size.y * 0.14);
    worldBBox = {
      minX: rawBBox.minX - padX,
      minY: rawBBox.minY - padY,
      maxX: rawBBox.maxX + padX,
      maxY: rawBBox.maxY + padY,
    };
  }

  const size = bboxSize(worldBBox);
  const scaleX = availW / Math.max(1, size.x);
  const scaleY = availH / Math.max(1, size.y);
  const scale = Math.min(scaleX, scaleY, 120);

  const wCenter = bboxCenter(worldBBox);
  const sCenter = {
    x: region.x + region.w / 2,
    y: region.y + region.h / 2,
  };

  // screenX = sCenter.x + (worldX - wCenter.x) * scale
  // screenY = sCenter.y - (worldY - wCenter.y) * scale (y-up -> y-down)
  const originScreen: Vec2 = {
    x: sCenter.x - wCenter.x * scale,
    y: sCenter.y + wCenter.y * scale,
  };

  return {
    scale,
    originScreen,
    worldBBox,
    region,
    toScreen(p: Vec2): Vec2 {
      return {
        x: originScreen.x + p.x * scale,
        y: originScreen.y - p.y * scale,
      };
    },
    toScreenLen(l: number): number {
      return l * scale;
    },
    toWorld(p: Vec2): Vec2 {
      return {
        x: (p.x - originScreen.x) / scale,
        y: (originScreen.y - p.y) / scale,
      };
    },
  };
}

export interface LabelCandidate {
  id: string;
  anchorScreen: Vec2;
  width: number;
  height: number;
}

export interface PlacedLabel {
  id: string;
  x: number;
  y: number;
  box: BBox;
}

/**
 * Estimate rendered screen width for plain text, properly accounting for
 * full-width CJK characters (~1.04em) vs ASCII characters (~0.58em).
 */
export function estimateTextWidthPx(text: string, fontSize = 22): number {
  let units = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x2e80) {
      units += 1.04;
    } else if (/[MWGOQmw]/.test(ch)) {
      units += 0.72;
    } else if (/[\s.,:;!'|il1]/.test(ch)) {
      units += 0.36;
    } else {
      units += 0.6;
    }
  }
  return Math.max(24, units * fontSize + fontSize * 0.35);
}

const CANDIDATE_OFFSETS: Vec2[] = [
  { x: 0, y: 0 },
  { x: 0, y: -1.0 },
  { x: 0, y: 1.0 },
  { x: 0.7, y: -0.7 },
  { x: -0.7, y: -0.7 },
  { x: 0.7, y: 0.7 },
  { x: -0.7, y: 0.7 },
  { x: 1.0, y: 0 },
  { x: -1.0, y: 0 },
  { x: 0, y: -1.85 },
  { x: 0, y: 1.85 },
  { x: 1.25, y: -1.1 },
  { x: -1.25, y: -1.1 },
  { x: 1.25, y: 1.1 },
  { x: -1.25, y: 1.1 },
  { x: 1.8, y: 0 },
  { x: -1.8, y: 0 },
  { x: 0, y: -2.8 },
  { x: 0, y: 2.8 },
  { x: 1.9, y: -1.9 },
  { x: -1.9, y: -1.9 },
  { x: 1.9, y: 1.9 },
  { x: -1.9, y: 1.9 },
];

/**
 * Greedy multi-ring label placement using exact bounding-box vs segment distance
 * so wide CJK text and symbols avoid crossing lines/arrows and stay inside bounds.
 */
export function placeLabels(
  labels: LabelCandidate[],
  obstacleSegments: [Vec2, Vec2][],
  bounds: ScreenRect
): Map<string, PlacedLabel> {
  const placed = new Map<string, PlacedLabel>();
  const placedBoxes: BBox[] = [];
  const margin = 10;

  const clampCenter = (cx: number, cy: number, w: number, h: number): Vec2 => {
    const minCx = bounds.x + margin + w / 2;
    const maxCx = bounds.x + bounds.w - margin - w / 2;
    const minCy = bounds.y + margin + h / 2;
    const maxCy = bounds.y + bounds.h - margin - h / 2;
    return {
      x: minCx <= maxCx ? Math.max(minCx, Math.min(cx, maxCx)) : bounds.x + bounds.w / 2,
      y: minCy <= maxCy ? Math.max(minCy, Math.min(cy, maxCy)) : bounds.y + bounds.h / 2,
    };
  };

  for (const label of labels) {
    let bestScore = Infinity;
    let bestPos: Vec2 = label.anchorScreen;
    let bestBox: BBox = {
      minX: label.anchorScreen.x - label.width / 2,
      minY: label.anchorScreen.y - label.height / 2,
      maxX: label.anchorScreen.x + label.width / 2,
      maxY: label.anchorScreen.y + label.height / 2,
    };

    // Keep horizontal steps reasonable for very wide text so candidates don't jump out of bounds
    const stepX = Math.max(30, Math.min(label.width * 0.72, 110));
    const stepY = Math.max(26, label.height * 1.25);

    // Build candidate centers: clamped versions of each ring offset + raw offsets
    const candidates: Vec2[] = [];
    const seen = new Set<string>();
    const pushCand = (p: Vec2) => {
      const k = `${Math.round(p.x)},${Math.round(p.y)}`;
      if (!seen.has(k)) {
        seen.add(k);
        candidates.push(p);
      }
    };

    for (const off of CANDIDATE_OFFSETS) {
      const rx = label.anchorScreen.x + off.x * stepX;
      const ry = label.anchorScreen.y + off.y * stepY;
      pushCand(clampCenter(rx, ry, label.width, label.height));
    }

    // For wide labels (>120px), also try horizontal slide shifts along the same & nearby rows
    if (label.width > 120) {
      const wideShift = label.width * 0.55;
      for (const sy of [0, -stepY, stepY, -stepY * 2, stepY * 2]) {
        for (const sx of [-wideShift, wideShift, -wideShift * 1.6, wideShift * 1.6]) {
          pushCand(
            clampCenter(
              label.anchorScreen.x + sx,
              label.anchorScreen.y + sy,
              label.width,
              label.height
            )
          );
        }
      }
    }

    for (const cand of candidates) {
      const cx = cand.x;
      const cy = cand.y;
      const box: BBox = {
        minX: cx - label.width / 2,
        minY: cy - label.height / 2,
        maxX: cx + label.width / 2,
        maxY: cy + label.height / 2,
      };

      const disp = Math.hypot(cx - label.anchorScreen.x, cy - label.anchorScreen.y);
      let score = disp * 0.12;

      // Strong penalty for going outside figure region
      if (
        box.minX < bounds.x + 6 ||
        box.maxX > bounds.x + bounds.w - 6 ||
        box.minY < bounds.y + 6 ||
        box.maxY > bounds.y + bounds.h - 6
      ) {
        score += 350;
      }

      // Strong penalty for overlapping already placed labels
      for (const other of placedBoxes) {
        if (bboxOverlaps(box, other, 5)) {
          score += 220;
        }
      }

      // Exact box-vs-segment collision & clearance check
      for (const [a, b] of obstacleSegments) {
        const d = segmentToBBoxDist(a, b, box);
        if (d <= 0.5) {
          score += 150;
        } else if (d < 9) {
          score += (9 - d) * 6;
        }
      }

      if (score < bestScore) {
        bestScore = score;
        bestPos = { x: cx, y: cy };
        bestBox = box;
      }
    }

    placed.set(label.id, { id: label.id, x: bestPos.x, y: bestPos.y, box: bestBox });
    placedBoxes.push(bestBox);
  }

  return placed;
}

export interface LaidOutWriteItem {
  id: string;
  region: RegionName;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  latex?: string;
  text?: string;
  lines?: string[];
  align: "left" | "center" | "right";
  scale: number;
}

function wrapTextToWidth(text: string, maxWidthPx: number, fontSize: number): string[] {
  const paragraphs = text.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    if (!para) {
      lines.push("");
      continue;
    }
    let current = "";
    for (const ch of para) {
      const next = current + ch;
      if (current && estimateTextWidthPx(next, fontSize) > maxWidthPx) {
        lines.push(current);
        current = ch;
      } else {
        current = next;
      }
    }
    if (current) lines.push(current);
  }
  return lines.length > 0 ? lines : [""];
}

export class RegionLayouter {
  private cursors = new Map<RegionName, { y: number; page: number }>();
  private regions: Record<RegionName, ScreenRect>;

  constructor(layout: BoardLayout) {
    this.regions = {
      title: regionToScreen(layout.regions.title),
      figure: regionToScreen(layout.regions.figure),
      derivation: regionToScreen(layout.regions.derivation),
      notes: layout.regions.notes
        ? regionToScreen(layout.regions.notes)
        : regionToScreen(layout.regions.derivation),
    };
  }

  getRegionRect(name: RegionName): ScreenRect {
    return this.regions[name];
  }

  clearRegion(name: RegionName): void {
    const cur = this.cursors.get(name);
    this.cursors.set(name, {
      y: this.regions[name].y + (name === "title" ? 16 : 32),
      page: (cur?.page ?? 0) + 1,
    });
  }

  placeWrite(params: {
    id: string;
    region: RegionName;
    latex?: string;
    text?: string;
    align?: "left" | "center" | "right";
    scale?: number;
  }): LaidOutWriteItem {
    const rect = this.regions[params.region];
    const padX = params.region === "title" ? 28 : 34;
    const padTop = params.region === "title" ? 16 : 34;
    const padBottom = 26;

    let cur = this.cursors.get(params.region);
    if (!cur) {
      cur = { y: rect.y + padTop, page: 0 };
      this.cursors.set(params.region, cur);
    }

    const scale = params.scale ?? (params.region === "title" ? 1.15 : 1.0);
    let width = 0;
    let height = 0;
    let wrappedLines: string[] | undefined;

    if (params.latex) {
      const rendered = renderLatexToSvg(params.latex, scale * 1.15);
      const maxW = rect.w - padX * 2;
      const shrink = rendered.widthPx > maxW ? maxW / rendered.widthPx : 1;
      width = rendered.widthPx * shrink;
      height = rendered.heightPx * shrink;
    } else {
      const fontSize = (params.region === "title" ? 28 : 22) * scale;
      const text = params.text ?? "";
      const maxW = Math.max(120, rect.w - padX * 2);
      wrappedLines = wrapTextToWidth(text, maxW, fontSize);
      const maxLineW = wrappedLines.reduce(
        (acc, line) => Math.max(acc, estimateTextWidthPx(line, fontSize)),
        0
      );
      width = Math.min(maxW, Math.max(24, maxLineW));
      height = wrappedLines.length * (fontSize * 1.45);
    }

    // Auto-paginate if overflowing vertical bounds (except title)
    if (params.region !== "title" && cur.y + height > rect.y + rect.h - padBottom) {
      cur.page += 1;
      cur.y = rect.y + padTop;
    }

    const align = params.align ?? (params.region === "title" ? "left" : "left");
    let x = rect.x + padX;
    if (align === "center") {
      x = rect.x + (rect.w - width) / 2;
    } else if (align === "right") {
      x = rect.x + rect.w - padX - width;
    }

    const item: LaidOutWriteItem = {
      id: params.id,
      region: params.region,
      page: cur.page,
      x,
      y: cur.y,
      width,
      height,
      latex: params.latex,
      text: params.text,
      lines: wrappedLines,
      align,
      scale,
    };

    const lineGap = params.region === "title" ? 8 : 20;
    cur.y += height + lineGap;
    return item;
  }
}
