import type { StyleColor } from "@chalkai-physics/dsl";

export type ThemeName = "whiteboard" | "blackboard" | "textbook";

export const BOARD_FONT_FAMILIES = {
  handwriting: '"LXGW WenKai"',
  serif: '"Noto Serif SC"',
  sans: '"Noto Sans SC"',
} as const;

export interface Theme {
  name: ThemeName;
  label: string;
  background: string;
  gridColor: string | null;
  dividerColor: string;
  frameColor: string;
  ink: string;
  surfaceFill: string;
  palette: Record<StyleColor, string>;
  strokeWidth: number;
  rough: { roughness: number; bowing: number } | null;
  fonts: {
    text: string;
    title: string;
    /** Exact bundled font weight for body text (avoids cross-OS synthetic bolding) */
    textWeight: number;
    /** Exact bundled font weight for diagram labels & callouts */
    labelWeight: number;
    /** Exact bundled font weight for board titles */
    titleWeight: number;
    latexScale: number;
  };
}

export const THEMES: Record<ThemeName, Theme> = {
  whiteboard: {
    name: "whiteboard",
    label: "白板马克笔",
    background: "#fcfbf7",
    gridColor: "#e8e5dc",
    dividerColor: "#d6d3c8",
    frameColor: "#d6d3c8",
    ink: "#1e293b",
    surfaceFill: "rgba(30, 41, 59, 0.06)",
    palette: {
      ink: "#1e293b",
      gravity: "#dc2626",
      normal: "#2563eb",
      friction: "#16a34a",
      tension: "#9333ea",
      elastic: "#d97706",
      applied: "#0891b2",
      electric: "#db2777",
      magnetic: "#4f46e5",
      velocity: "#ea580c",
      acceleration: "#e11d48",
      highlight: "rgba(250, 204, 21, 0.42)",
      aux: "#64748b",
    },
    strokeWidth: 2.6,
    rough: { roughness: 1.05, bowing: 1.0 },
    fonts: {
      text: `${BOARD_FONT_FAMILIES.handwriting}, ${BOARD_FONT_FAMILIES.sans}, sans-serif`,
      title: `${BOARD_FONT_FAMILIES.handwriting}, ${BOARD_FONT_FAMILIES.sans}, sans-serif`,
      textWeight: 400,
      labelWeight: 700,
      titleWeight: 700,
      latexScale: 1.05,
    },
  },
  blackboard: {
    name: "blackboard",
    label: "黑板粉笔",
    background: "#1a332a",
    gridColor: "rgba(255, 255, 255, 0.04)",
    dividerColor: "rgba(241, 245, 240, 0.22)",
    frameColor: "#5c4033",
    ink: "#f2f5f0",
    surfaceFill: "rgba(242, 245, 240, 0.09)",
    palette: {
      ink: "#f2f5f0",
      gravity: "#f87171",
      normal: "#60a5fa",
      friction: "#4ade80",
      tension: "#c084fc",
      elastic: "#fbbf24",
      applied: "#22d3ee",
      electric: "#f472b6",
      magnetic: "#818cf8",
      velocity: "#fb923c",
      acceleration: "#fb7185",
      highlight: "rgba(253, 224, 71, 0.28)",
      aux: "#94a3b8",
    },
    strokeWidth: 2.6,
    rough: { roughness: 1.7, bowing: 1.35 },
    fonts: {
      text: `${BOARD_FONT_FAMILIES.handwriting}, ${BOARD_FONT_FAMILIES.sans}, sans-serif`,
      title: `${BOARD_FONT_FAMILIES.handwriting}, ${BOARD_FONT_FAMILIES.sans}, sans-serif`,
      textWeight: 400,
      labelWeight: 700,
      titleWeight: 700,
      latexScale: 1.05,
    },
  },
  textbook: {
    name: "textbook",
    label: "教材插图",
    background: "#ffffff",
    gridColor: null,
    dividerColor: "#e2e8f0",
    frameColor: "#cbd5e1",
    ink: "#0f172a",
    surfaceFill: "rgba(15, 23, 42, 0.05)",
    palette: {
      ink: "#0f172a",
      gravity: "#b91c1c",
      normal: "#1d4ed8",
      friction: "#15803d",
      tension: "#7e22ce",
      elastic: "#b45309",
      applied: "#0e7490",
      electric: "#be185d",
      magnetic: "#4338ca",
      velocity: "#c2410c",
      acceleration: "#be123c",
      highlight: "rgba(250, 204, 21, 0.35)",
      aux: "#64748b",
    },
    strokeWidth: 2.0,
    rough: null,
    fonts: {
      text: `${BOARD_FONT_FAMILIES.serif}, ${BOARD_FONT_FAMILIES.sans}, serif`,
      title: `${BOARD_FONT_FAMILIES.sans}, sans-serif`,
      textWeight: 400,
      labelWeight: 700,
      titleWeight: 700,
      latexScale: 1.0,
    },
  },
};

export function getTheme(name: ThemeName = "whiteboard"): Theme {
  return THEMES[name] ?? THEMES.whiteboard;
}

export function resolveColor(theme: Theme, color?: StyleColor): string {
  if (!color) return theme.ink;
  return theme.palette[color] ?? theme.ink;
}

const DEFAULT_FONT_WARMUP_TEXT =
  "物理白板已知求解结论受力分析运动学电学光学0123456789+-=×÷·()[]：，。、？！";

function extractPrimaryFamily(fontStack: string): string {
  const first = fontStack.split(",")[0]?.trim() ?? "";
  return first || BOARD_FONT_FAMILIES.handwriting;
}

/**
 * Ensures the bundled webfonts for a board theme (and optional lesson text) are loaded
 * before measuring SVG bounding boxes or capturing static frames/snapshots.
 */
export async function ensureBoardFontsLoaded(
  themeName: ThemeName = "whiteboard",
  sampleText?: string
): Promise<void> {
  if (typeof document === "undefined" || !("fonts" in document) || !document.fonts) {
    return;
  }
  const theme = getTheme(themeName);
  const textFamily = extractPrimaryFamily(theme.fonts.text);
  const titleFamily = extractPrimaryFamily(theme.fonts.title);
  const text = sampleText && sampleText.trim().length > 0 ? sampleText : DEFAULT_FONT_WARMUP_TEXT;

  const specs = new Set<string>([
    `${theme.fonts.textWeight} 22px ${textFamily}`,
    `${theme.fonts.labelWeight} 22px ${textFamily}`,
    `${theme.fonts.titleWeight} 28px ${titleFamily}`,
  ]);

  try {
    await Promise.all(Array.from(specs, (spec) => document.fonts.load(spec, text)));
    await document.fonts.ready;
  } catch {
    // Never block rendering if a headless/test environment lacks FontFaceSet support
  }
}
