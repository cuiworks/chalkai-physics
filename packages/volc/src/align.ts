import { estimateStepTiming, parseCues, type StepTiming, type WordTiming } from "@chalkai-physics/dsl";

export interface RawTtsWord {
  word: string;
  startMs: number;
  endMs: number;
}

const SKIP_CHAR_RE = /[\s，,。\.！？!?;；:：、""''‘’（）()【】\[\]—\-·…~～]/;

const DIGIT_MAP: Record<string, string> = {
  "0": "零",
  "1": "一",
  "2": "二",
  "3": "三",
  "4": "四",
  "5": "五",
  "6": "六",
  "7": "七",
  "8": "八",
  "9": "九",
  "°": "度",
};

interface NormChar {
  ch: string;
  origIndex: number;
}

function normalizeChars(text: string): NormChar[] {
  const out: NormChar[] = [];
  const arr = Array.from(text);
  for (let i = 0; i < arr.length; i++) {
    const c = arr[i];
    if (SKIP_CHAR_RE.test(c)) continue;
    const mapped = DIGIT_MAP[c] ?? c.toLowerCase();
    out.push({ ch: mapped, origIndex: i });
  }
  return out;
}

interface WordChar {
  ch: string;
  wordIndex: number;
  startMs: number;
  endMs: number;
}

function flattenWords(words: RawTtsWord[]): WordChar[] {
  const out: WordChar[] = [];
  words.forEach((w, wordIndex) => {
    const chars = Array.from(w.word);
    const nonSkip = chars.filter((c) => !SKIP_CHAR_RE.test(c));
    const count = Math.max(1, nonSkip.length);
    const dur = Math.max(1, w.endMs - w.startMs);
    let k = 0;
    for (const c of chars) {
      if (SKIP_CHAR_RE.test(c)) continue;
      const mapped = DIGIT_MAP[c] ?? c.toLowerCase();
      const s = Math.round(w.startMs + (dur * k) / count);
      const e = Math.round(w.startMs + (dur * (k + 1)) / count);
      out.push({ ch: mapped, wordIndex, startMs: s, endMs: e });
      k += 1;
    }
  });
  return out;
}

export interface CueAlignmentResult {
  timing: StepTiming;
  matchRatio: number;
  usedFallback: boolean;
}

/**
 * Aligns `[[cueId]]` markers in `say` against TTS word-level timestamps using
 * edit-distance DP so digit normalization ("30°" -> "三十度") and punctuation
 * differences do not break cue synchronization.
 */
export function alignCuesToWords(
  stepId: string,
  say: string,
  rawWords: RawTtsWord[],
  offsetMs = 0,
  explicitDurationMs?: number
): CueAlignmentResult {
  const { plainText, cues } = parseCues(say);
  const lastWordEnd = rawWords.length > 0 ? Math.max(...rawWords.map((w) => w.endMs)) : 0;
  const audioDurationMs = Math.max(explicitDurationMs ?? 0, lastWordEnd);

  if (rawWords.length === 0 || audioDurationMs <= 0) {
    const est = estimateStepTiming({ id: stepId, say }, offsetMs);
    if (explicitDurationMs && explicitDurationMs > 0) {
      const scale = explicitDurationMs / Math.max(1, est.durationMs);
      const scaledCues: Record<string, number> = {};
      for (const [k, v] of Object.entries(est.cueTimesMs)) {
        scaledCues[k] = Math.round(v * scale);
      }
      const scaledWords: WordTiming[] = est.words.map((w) => ({
        word: w.word,
        startMs: Math.round(w.startMs * scale),
        endMs: Math.round(w.endMs * scale),
      }));
      return {
        timing: {
          stepId,
          offsetMs,
          durationMs: Math.round(explicitDurationMs),
          cueTimesMs: scaledCues,
          words: scaledWords,
          plainText,
        },
        matchRatio: 0,
        usedFallback: true,
      };
    }
    return { timing: est, matchRatio: 0, usedFallback: true };
  }

  const a = normalizeChars(plainText);
  const b = flattenWords(rawWords);
  const n = a.length;
  const m = b.length;

  // Guard huge strings from O(n*m) explosion (a step is normally < 120 chars)
  if (n === 0 || m === 0 || n * m > 250_000) {
    return proportionalFallback(stepId, plainText, cues, rawWords, offsetMs, audioDurationMs);
  }

  // Standard edit-distance DP
  const dp = new Int32Array((n + 1) * (m + 1));
  const stride = m + 1;
  for (let i = 0; i <= n; i++) dp[i * stride] = i;
  for (let j = 0; j <= m; j++) dp[j] = j;

  for (let i = 1; i <= n; i++) {
    const row = i * stride;
    const prevRow = (i - 1) * stride;
    const ai = a[i - 1].ch;
    for (let j = 1; j <= m; j++) {
      const cost = ai === b[j - 1].ch ? 0 : 1;
      const del = dp[prevRow + j] + 1;
      const ins = dp[row + j - 1] + 1;
      const sub = dp[prevRow + j - 1] + cost;
      dp[row + j] = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;
    }
  }

  // Backtrack mapping: for each index i in `a`, find matched index j in `b`
  const aToB = new Int32Array(n).fill(-1);
  let matches = 0;
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0) {
      const cost = a[i - 1].ch === b[j - 1].ch ? 0 : 1;
      if (dp[i * stride + j] === dp[(i - 1) * stride + (j - 1)] + cost) {
        aToB[i - 1] = j - 1;
        if (cost === 0) matches += 1;
        i -= 1;
        j -= 1;
        continue;
      }
    }
    if (i > 0 && dp[i * stride + j] === dp[(i - 1) * stride + j] + 1) {
      i -= 1;
    } else {
      j -= 1;
    }
  }

  const matchRatio = matches / Math.max(1, n);
  if (matchRatio < 0.5) {
    return proportionalFallback(stepId, plainText, cues, rawWords, offsetMs, audioDurationMs);
  }

  // Fill any unmapped indices in aToB by nearest neighbor
  let lastValid = 0;
  for (let idx = 0; idx < n; idx++) {
    if (aToB[idx] !== -1) {
      lastValid = aToB[idx];
    } else {
      aToB[idx] = lastValid;
    }
  }

  const cueTimesMs: Record<string, number> = {};
  for (const cue of cues) {
    // Find first normalized char at or after cue.charIndex
    const normIdx = a.findIndex((nc) => nc.origIndex >= cue.charIndex);
    if (normIdx === -1) {
      cueTimesMs[cue.id] = Math.round(lastWordEnd);
    } else {
      const bIdx = aToB[normIdx];
      cueTimesMs[cue.id] = b[Math.max(0, Math.min(m - 1, bIdx))].startMs;
    }
  }

  const words: WordTiming[] = rawWords.map((w) => ({
    word: w.word,
    startMs: Math.round(w.startMs),
    endMs: Math.round(w.endMs),
  }));

  return {
    timing: {
      stepId,
      offsetMs,
      durationMs: Math.round(audioDurationMs + 250),
      cueTimesMs,
      words,
      plainText,
    },
    matchRatio,
    usedFallback: false,
  };
}

function proportionalFallback(
  stepId: string,
  plainText: string,
  cues: { id: string; charIndex: number }[],
  rawWords: RawTtsWord[],
  offsetMs: number,
  audioDurationMs: number
): CueAlignmentResult {
  const len = Math.max(1, plainText.length);
  const cueTimesMs: Record<string, number> = {};
  for (const cue of cues) {
    cueTimesMs[cue.id] = Math.round((cue.charIndex / len) * audioDurationMs);
  }
  return {
    timing: {
      stepId,
      offsetMs,
      durationMs: Math.round(audioDurationMs + 250),
      cueTimesMs,
      words: rawWords.map((w) => ({
        word: w.word,
        startMs: Math.round(w.startMs),
        endMs: Math.round(w.endMs),
      })),
      plainText,
    },
    matchRatio: 0,
    usedFallback: true,
  };
}
