import type { BoardLayout } from "@chalkai-physics/dsl";

export type VideoFormat = "vertical" | "landscape";

export interface PxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Describes how one output video frame is composed.
 * All rects are in output pixel space; `board.size` is the virtual SVG board canvas
 * (board-engine units) that is scaled into `board.rect`.
 */
export interface VideoProfile {
  format: VideoFormat;
  width: number;
  height: number;
  board: {
    size: { width: number; height: number };
    rect: PxRect;
    /** Region override (normalized) so the board re-flows natively for this aspect. */
    regions?: BoardLayout["regions"];
  };
  header: PxRect | null;
  progress: PxRect | null;
  subtitle: PxRect;
  footer: PxRect | null;
  subtitleFontPx: number;
  /** Soft max characters per subtitle line (CJK). */
  subtitleMaxChars: number;
}

/**
 * 9:16 for Douyin / 视频号 / 小红书 / Shorts.
 * The board itself becomes portrait (figure on top, derivation below) instead of letterboxing a
 * 16:9 board, so formulas stay legible on a phone.
 */
export const VERTICAL_PROFILE: VideoProfile = {
  format: "vertical",
  width: 1080,
  height: 1920,
  board: {
    size: { width: 900, height: 1150 },
    rect: { x: 0, y: 250, w: 1080, h: 1380 },
    regions: {
      title: { x: 0, y: 0, w: 1, h: 0.08 },
      figure: { x: 0, y: 0.08, w: 1, h: 0.44 },
      derivation: { x: 0, y: 0.52, w: 1, h: 0.48 },
    },
  },
  header: { x: 48, y: 70, w: 984, h: 110 },
  progress: { x: 48, y: 196, w: 984, h: 36 },
  subtitle: { x: 40, y: 1648, w: 1000, h: 150 },
  footer: { x: 0, y: 1810, w: 1080, h: 110 },
  subtitleFontPx: 46,
  subtitleMaxChars: 18,
};

/** 16:9 for B站 / YouTube / B2B delivery. Keeps the native 1600x900 board. */
export const LANDSCAPE_PROFILE: VideoProfile = {
  format: "landscape",
  width: 1920,
  height: 1080,
  board: {
    size: { width: 1600, height: 900 },
    rect: { x: 96, y: 8, w: 1728, h: 972 },
  },
  header: null,
  progress: null,
  subtitle: { x: 96, y: 984, w: 1728, h: 92 },
  footer: null,
  subtitleFontPx: 40,
  subtitleMaxChars: 32,
};

export function getProfile(format: VideoFormat): VideoProfile {
  return format === "vertical" ? VERTICAL_PROFILE : LANDSCAPE_PROFILE;
}

export function parseFormats(raw: string | undefined): VideoFormat[] {
  const v = (raw ?? "vertical").trim().toLowerCase();
  if (v === "both" || v === "all") return ["vertical", "landscape"];
  const out: VideoFormat[] = [];
  for (const part of v.split(",").map((s) => s.trim())) {
    if (part === "vertical" || part === "portrait" || part === "9:16") out.push("vertical");
    else if (part === "landscape" || part === "horizontal" || part === "16:9") out.push("landscape");
    else if (part) throw new Error(`Unknown format "${part}" (use vertical | landscape | both)`);
  }
  return out.length > 0 ? Array.from(new Set(out)) : ["vertical"];
}
