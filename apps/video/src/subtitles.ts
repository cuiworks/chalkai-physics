import type { StepTiming } from "@chalkai-physics/dsl";

export interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
}

const HARD_BREAK = /[。！？!?；;…]/;
const SOFT_BREAK = /[，,、：:]/;
const STRIP_EDGE = /^[\s，,、。；;：:！!？?…]+|[\s，,、。；;：:]+$/g;

function cleanText(text: string): string {
  return text.replace(STRIP_EDGE, "").trim();
}

function charUnits(text: string): number {
  let n = 0;
  for (const ch of text) {
    n += (ch.codePointAt(0) ?? 0) >= 0x2e80 ? 1 : 0.55;
  }
  return n;
}

interface TimedChar {
  ch: string;
  startMs: number;
  endMs: number;
}

/**
 * Splits text (with absolute per-character timing) into readable subtitle chunks:
 * - always break after sentence-ending punctuation
 * - break after soft punctuation once the chunk is at least ~40% of max
 * - force break when reaching `maxChars`
 */
function chunkTimedChars(chars: TimedChar[], maxChars: number): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let buf: TimedChar[] = [];

  const flush = () => {
    if (buf.length === 0) return;
    const text = cleanText(buf.map((c) => c.ch).join(""));
    if (text) {
      cues.push({ startMs: buf[0].startMs, endMs: buf[buf.length - 1].endMs, text });
    }
    buf = [];
  };

  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    const next = chars[i + 1];
    buf.push(c);
    const len = charUnits(buf.map((b) => b.ch).join(""));
    const midAsciiWord = /[A-Za-z0-9]/.test(c.ch) && next && /[A-Za-z0-9]/.test(next.ch);
    if (HARD_BREAK.test(c.ch)) flush();
    else if (SOFT_BREAK.test(c.ch) && len >= maxChars * 0.25) flush();
    else if (len >= maxChars && !midAsciiWord) flush();
  }
  flush();
  return cues;
}

function charsFromWords(timing: StepTiming): TimedChar[] {
  const out: TimedChar[] = [];
  for (const w of timing.words) {
    const glyphs = Array.from(w.word);
    if (glyphs.length === 0) continue;
    const span = Math.max(0, w.endMs - w.startMs);
    glyphs.forEach((ch, i) => {
      out.push({
        ch,
        startMs: timing.offsetMs + w.startMs + (span * i) / glyphs.length,
        endMs: timing.offsetMs + w.startMs + (span * (i + 1)) / glyphs.length,
      });
    });
  }
  return out;
}

function charsFromPlainText(timing: StepTiming): TimedChar[] {
  const glyphs = Array.from(timing.plainText ?? "");
  if (glyphs.length === 0) return [];
  const per = timing.durationMs / glyphs.length;
  return glyphs.map((ch, i) => ({
    ch,
    startMs: timing.offsetMs + per * i,
    endMs: timing.offsetMs + per * (i + 1),
  }));
}

/**
 * Builds burned-in / SRT subtitle cues from TTS word timings (falls back to evenly
 * distributing `plainText` over the step when word timings are unavailable).
 */
export function buildSubtitleCues(timings: StepTiming[], maxChars = 18): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  for (const timing of timings) {
    const chars = timing.words.length > 0 ? charsFromWords(timing) : charsFromPlainText(timing);
    const stepEnd = timing.offsetMs + timing.durationMs;
    const stepCues = chunkTimedChars(chars, maxChars).map((c) => ({
      startMs: Math.round(Math.max(timing.offsetMs, c.startMs)),
      endMs: Math.round(Math.min(stepEnd, Math.max(c.endMs, c.startMs + 300))),
      text: c.text,
    }));
    // Extend each cue to the next cue start (within the step) to avoid flicker between chunks
    for (let i = 0; i < stepCues.length; i++) {
      const next = stepCues[i + 1];
      if (next && next.startMs - stepCues[i].endMs < 600) stepCues[i].endMs = next.startMs;
      else if (!next) stepCues[i].endMs = Math.max(stepCues[i].endMs, Math.min(stepEnd, stepCues[i].endMs + 400));
    }
    cues.push(...stepCues);
  }
  return cues;
}

function srtTime(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3_600_000);
  const m = Math.floor((total % 3_600_000) / 60_000);
  const s = Math.floor((total % 60_000) / 1000);
  const msr = total % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(msr, 3)}`;
}

export function toSrt(cues: SubtitleCue[]): string {
  return (
    cues
      .map((c, i) => `${i + 1}\n${srtTime(c.startMs)} --> ${srtTime(c.endMs)}\n${c.text}\n`)
      .join("\n")
  );
}
