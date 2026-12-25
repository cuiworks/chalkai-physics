import type { Step, StepTiming, WordTiming } from "./types.js";

const CUE_REGEX = /\[\[([a-zA-Z0-9_-]+)\]\]/g;

export interface ParsedCue {
  id: string;
  charIndex: number;
}

export interface ParsedSay {
  plainText: string;
  cues: ParsedCue[];
  duplicates: string[];
}

export function parseCues(say: string): ParsedSay {
  let plainText = "";
  let lastIndex = 0;
  const cues: ParsedCue[] = [];
  const seen = new Set<string>();
  const duplicates: string[] = [];

  for (const match of say.matchAll(CUE_REGEX)) {
    const idx = match.index ?? 0;
    const cueId = match[1];
    plainText += say.slice(lastIndex, idx);
    if (seen.has(cueId)) {
      duplicates.push(cueId);
    } else {
      seen.add(cueId);
    }
    cues.push({ id: cueId, charIndex: plainText.length });
    lastIndex = idx + match[0].length;
  }

  plainText += say.slice(lastIndex);
  return { plainText, cues, duplicates };
}

function charWeight(ch: string): number {
  if (/[，,、；;]/.test(ch)) return 1.8;
  if (/[。！？.!?]/.test(ch)) return 2.8;
  if (/\s/.test(ch)) return 0.3;
  return 1;
}

/**
 * Estimate timing for a step from its text length & punctuation when TTS timestamps
 * are not available (used in M1 offline playback and as fallback).
 */
export function estimateStepTiming(
  step: Pick<Step, "id" | "say">,
  offsetMs = 0,
  charsPerSec = 4.6
): StepTiming {
  const { plainText, cues } = parseCues(step.say);
  const chars = Array.from(plainText);
  const msPerWeight = 1000 / charsPerSec;

  const charStarts: number[] = [];
  const words: WordTiming[] = [];
  let cursor = 0;

  for (const ch of chars) {
    const startMs = Math.round(cursor);
    const dur = charWeight(ch) * msPerWeight;
    cursor += dur;
    const endMs = Math.round(cursor);
    charStarts.push(startMs);
    words.push({ word: ch, startMs, endMs });
  }

  // Add slight trailing pause between steps
  const durationMs = Math.max(1200, Math.round(cursor + 450));

  const cueTimesMs: Record<string, number> = {};
  for (const cue of cues) {
    if (cue.charIndex < charStarts.length) {
      cueTimesMs[cue.id] = charStarts[cue.charIndex];
    } else {
      cueTimesMs[cue.id] = Math.round(cursor);
    }
  }

  return {
    stepId: step.id,
    offsetMs,
    durationMs,
    cueTimesMs,
    words,
    plainText,
  };
}

export function estimateLessonTimings(steps: Pick<Step, "id" | "say">[], charsPerSec = 4.6): StepTiming[] {
  let offset = 0;
  return steps.map((step) => {
    const t = estimateStepTiming(step, offset, charsPerSec);
    offset += t.durationMs;
    return t;
  });
}
