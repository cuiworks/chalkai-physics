/**
 * Browser-side renderer bundled by esbuild and injected into a headless Chromium page.
 * It composes one video frame (header / progress / board / subtitles / footer) and exposes a
 * deterministic `seek(ms)` so every frame can be captured independently (parallel-safe).
 */
import {
  createBoard,
  FigureRegistry,
  getTheme,
  setBoardSize,
  type BoardController,
  type TimelinePlan,
} from "@chalkai-physics/board-engine";
import { corePack } from "@chalkai-physics/pack-core";
import { mechanicsPack } from "@chalkai-physics/pack-mechanics";
import { kinematicsPack } from "@chalkai-physics/pack-kinematics";
import { electricityPack } from "@chalkai-physics/pack-electricity";
import { electromagnetismPack } from "@chalkai-physics/pack-electromagnetism";
import { opticsPack } from "@chalkai-physics/pack-optics";
import { thermalWavesPack } from "@chalkai-physics/pack-thermal-waves";
import type { Lesson } from "@chalkai-physics/dsl";
import {
  PHASE_LABELS,
  type BrowserRenderApi,
  type CoverOptions,
  type RenderPayload,
} from "../payload.js";
import type { PxRect } from "../profiles.js";
import type { SubtitleCue } from "../subtitles.js";

declare global {
  interface Window {
    __PT__: BrowserRenderApi;
  }
}

const ACCENT = "#ea580c";

const FRAME_BG: Record<string, string> = {
  whiteboard: "#efe9dc",
  blackboard: "#0b1813",
  textbook: "#e9eef5",
};

const UI_FONT =
  '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  style: Partial<CSSStyleDeclaration> = {},
  text?: string
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node.style, style);
  if (text !== undefined) node.textContent = text;
  return node;
}

function placeAbs(node: HTMLElement, r: PxRect): void {
  Object.assign(node.style, {
    position: "absolute",
    left: `${r.x}px`,
    top: `${r.y}px`,
    width: `${r.w}px`,
    height: `${r.h}px`,
  });
}

let board: BoardController | null = null;
let plan: TimelinePlan | null = null;
let payloadRef: RenderPayload | null = null;
let stage: HTMLDivElement;
let subtitleBox: HTMLDivElement | null = null;
let subtitleText: HTMLDivElement | null = null;
let phaseChip: HTMLDivElement | null = null;
let progressFills: { el: HTMLDivElement; startMs: number; endMs: number }[] = [];
let stepOrder: { id: string; phase: string; startMs: number; endMs: number }[] = [];
let lastCue: SubtitleCue | null | undefined;

function buildRegistry(): FigureRegistry {
  return new FigureRegistry()
    .register(corePack)
    .register(mechanicsPack)
    .register(kinematicsPack)
    .register(electricityPack)
    .register(electromagnetismPack)
    .register(opticsPack)
    .register(thermalWavesPack);
}

function buildHeader(p: RenderPayload, ink: string): void {
  const r = p.profile.header;
  if (!r) return;
  const header = el("div", {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "24px",
    fontFamily: UI_FONT,
  });
  placeAbs(header, r);

  const left = el("div", { display: "flex", alignItems: "center", gap: "18px", minWidth: "0" });
  const logo = el(
    "div",
    {
      width: "84px",
      height: "84px",
      borderRadius: "22px",
      background: ACCENT,
      color: "#fff",
      fontSize: "46px",
      fontWeight: "800",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      flex: "0 0 auto",
    },
    "物"
  );
  const name = el(
    "div",
    {
      fontSize: "44px",
      fontWeight: "800",
      color: ink,
      whiteSpace: "nowrap",
      overflow: "hidden",
      textOverflow: "ellipsis",
    },
    p.brand.name
  );
  left.append(logo, name);

  const tag = el(
    "div",
    {
      fontSize: "32px",
      fontWeight: "700",
      color: ACCENT,
      border: `3px solid ${ACCENT}`,
      borderRadius: "999px",
      padding: "8px 26px",
      whiteSpace: "nowrap",
      maxWidth: "520px",
      overflow: "hidden",
      textOverflow: "ellipsis",
    },
    p.brand.tag
  );
  header.append(left);
  if (p.brand.tag) header.append(tag);
  stage.append(header);
}

function buildProgress(p: RenderPayload, ink: string, totalMs: number): void {
  const r = p.profile.progress;
  if (!r) return;
  const wrap = el("div", { display: "flex", alignItems: "center", gap: "18px", fontFamily: UI_FONT });
  placeAbs(wrap, r);

  phaseChip = el("div", {
    flex: "0 0 auto",
    minWidth: "150px",
    height: `${r.h}px`,
    lineHeight: `${r.h}px`,
    textAlign: "center",
    borderRadius: "10px",
    background: ink,
    color: FRAME_BG[p.theme] ?? "#fff",
    fontSize: "24px",
    fontWeight: "700",
  });

  const bar = el("div", { flex: "1 1 auto", display: "flex", gap: "6px", height: "12px" });
  progressFills = [];
  for (const s of stepOrder) {
    const seg = el("div", {
      flex: `${Math.max(1, s.endMs - s.startMs)} 1 0`,
      background: "rgba(127,127,127,0.25)",
      borderRadius: "6px",
      overflow: "hidden",
    });
    const fill = el("div", { width: "0%", height: "100%", background: ACCENT });
    seg.append(fill);
    bar.append(seg);
    progressFills.push({ el: fill, startMs: s.startMs, endMs: s.endMs });
  }
  wrap.append(phaseChip, bar);
  stage.append(wrap);
  void totalMs;
}

function buildSubtitles(p: RenderPayload): void {
  if (!p.showSubtitles) return;
  const r = p.profile.subtitle;
  subtitleBox = el("div", {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    pointerEvents: "none",
  });
  placeAbs(subtitleBox, r);
  subtitleText = el("div", {
    maxWidth: `${r.w}px`,
    padding: "10px 28px",
    borderRadius: "16px",
    background: "rgba(15, 23, 42, 0.84)",
    color: "#fff",
    fontFamily: UI_FONT,
    fontSize: `${p.profile.subtitleFontPx}px`,
    fontWeight: "700",
    lineHeight: "1.32",
    textAlign: "center",
    letterSpacing: "1px",
    visibility: "hidden",
  });
  subtitleBox.append(subtitleText);
  stage.append(subtitleBox);
}

function buildFooter(p: RenderPayload, ink: string): void {
  const r = p.profile.footer;
  if (!r || !p.brand.cta) return;
  const footer = el(
    "div",
    {
      display: "flex",
      alignItems: "flex-start",
      justifyContent: "center",
      paddingTop: "8px",
      boxSizing: "border-box",
      fontFamily: UI_FONT,
      fontSize: "30px",
      fontWeight: "600",
      color: ink,
      opacity: "0.55",
    },
    p.brand.cta
  );
  placeAbs(footer, r);
  stage.append(footer);
}

function findCue(cues: SubtitleCue[], ms: number): SubtitleCue | null {
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const c = cues[mid];
    if (ms < c.startMs) hi = mid - 1;
    else if (ms >= c.endMs) lo = mid + 1;
    else return c;
  }
  return null;
}

function updateChrome(ms: number): void {
  const p = payloadRef;
  if (!p) return;

  if (subtitleText) {
    const cue = findCue(p.subtitles, ms);
    if (cue !== lastCue) {
      lastCue = cue;
      subtitleText.textContent = cue?.text ?? "";
      subtitleText.style.visibility = cue ? "visible" : "hidden";
    }
  }

  if (progressFills.length > 0) {
    for (const f of progressFills) {
      const frac = Math.max(0, Math.min(1, (ms - f.startMs) / Math.max(1, f.endMs - f.startMs)));
      f.el.style.width = `${(frac * 100).toFixed(2)}%`;
    }
  }

  if (phaseChip && stepOrder.length > 0) {
    let idx = stepOrder.findIndex((s) => ms >= s.startMs && ms < s.endMs);
    if (idx < 0) idx = ms <= 0 ? 0 : stepOrder.length - 1;
    const s = stepOrder[idx];
    phaseChip.textContent = `${PHASE_LABELS[s.phase as keyof typeof PHASE_LABELS] ?? "讲解"} ${idx + 1}/${stepOrder.length}`;
  }
}

async function init(p: RenderPayload): Promise<{ durationMs: number }> {
  payloadRef = p;
  const theme = getTheme(p.theme);
  const ink = theme.ink;

  document.documentElement.style.background = FRAME_BG[p.theme] ?? "#fff";
  document.body.style.margin = "0";
  stage = document.getElementById("stage") as HTMLDivElement;
  stage.innerHTML = "";
  Object.assign(stage.style, {
    position: "relative",
    width: `${p.profile.width}px`,
    height: `${p.profile.height}px`,
    overflow: "hidden",
    background: FRAME_BG[p.theme] ?? "#fff",
  });

  // Board must be resized before createBoard() (viewBox is fixed at construction)
  setBoardSize(p.profile.board.size.width, p.profile.board.size.height);
  const boardHost = el("div", {
    borderRadius: p.profile.format === "vertical" ? "0px" : "14px",
    overflow: "hidden",
    boxShadow: p.profile.format === "vertical" ? "none" : "0 10px 30px rgba(0,0,0,0.12)",
  });
  placeAbs(boardHost, p.profile.board.rect);
  stage.append(boardHost);

  const lesson: Lesson = p.profile.board.regions
    ? { ...p.lesson, board: { ...p.lesson.board, regions: p.profile.board.regions } }
    : p.lesson;

  board = createBoard(boardHost, {
    registry: buildRegistry(),
    theme: p.theme,
    interactive: false,
  });
  plan = board.load(lesson, p.timings);

  stepOrder = lesson.steps
    .map((s) => {
      const info = plan!.stepOffsetsSec[s.id];
      return info
        ? { id: s.id, phase: s.phase, startMs: info.startSec * 1000, endMs: info.endSec * 1000 }
        : null;
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const totalMs = plan.totalDurationSec * 1000;
  buildHeader(p, ink);
  buildProgress(p, ink, totalMs);
  buildSubtitles(p);
  buildFooter(p, ink);

  // Preload bundled board webfonts and UI subtitle/header webfonts before frame capture
  await board.ensureFontsLoaded();
  if (document.fonts) {
    const uiChars = [
      p.brand.name,
      p.brand.tag,
      p.brand.cta,
      ...Object.values(PHASE_LABELS),
      ...p.subtitles.map((c) => c.text),
    ]
      .filter(Boolean)
      .join("");
    try {
      await Promise.all([
        document.fonts.load('400 32px "Noto Sans SC"', uiChars || "物理讲解"),
        document.fonts.load('700 46px "Noto Sans SC"', uiChars || "物理讲解"),
      ]);
    } catch {
      // ignore if FontFaceSet.load fails
    }
    await document.fonts.ready;
  }
  lastCue = undefined;
  seek(0);
  return { durationMs: totalMs };
}

function seek(ms: number): void {
  if (!board || !plan) return;
  const clampedSec = Math.max(0, Math.min(ms / 1000, plan.totalDurationSec));
  board.seek(clampedSec);
  updateChrome(ms);
}

function showCover(opts: CoverOptions): void {
  const p = payloadRef;
  if (!p) return;
  const theme = getTheme(p.theme);
  if (subtitleText) subtitleText.style.visibility = "hidden";

  const vertical = p.profile.format === "vertical";
  const r = p.profile.board.rect;
  const overlay = el("div", {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    alignItems: "flex-start",
    gap: vertical ? "34px" : "24px",
    padding: vertical ? "0 72px" : "0 120px",
    boxSizing: "border-box",
    background:
      p.theme === "blackboard" ? "rgba(11, 24, 19, 0.80)" : "rgba(252, 251, 247, 0.84)",
    backdropFilter: "blur(3px)",
    fontFamily: UI_FONT,
    color: theme.ink,
  });
  placeAbs(overlay, r);

  if (opts.kicker) {
    overlay.append(
      el(
        "div",
        {
          fontSize: vertical ? "48px" : "40px",
          fontWeight: "800",
          color: "#fff",
          background: ACCENT,
          padding: vertical ? "10px 30px" : "8px 24px",
          borderRadius: "14px",
        },
        opts.kicker
      )
    );
  }
  overlay.append(
    el(
      "div",
      {
        fontSize: vertical ? "92px" : "84px",
        fontWeight: "900",
        lineHeight: "1.22",
        letterSpacing: "2px",
        display: "-webkit-box",
        webkitLineClamp: "4",
        webkitBoxOrient: "vertical",
        overflow: "hidden",
      } as Partial<CSSStyleDeclaration>,
      opts.title
    )
  );
  if (opts.badge) {
    overlay.append(
      el(
        "div",
        {
          fontSize: vertical ? "40px" : "34px",
          fontWeight: "700",
          color: ACCENT,
          borderLeft: `10px solid ${ACCENT}`,
          paddingLeft: "22px",
        },
        opts.badge
      )
    );
  }
  stage.append(overlay);
}

window.__PT__ = { init, seek, showCover };
