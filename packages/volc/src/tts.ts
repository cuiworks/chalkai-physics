import { randomUUID } from "node:crypto";
import { parseCues, type Step, type StepTiming } from "@chalkai-physics/dsl";
import { alignCuesToWords, type RawTtsWord } from "./align.js";
import { loadVolcSpeechConfig, type VolcSpeechConfig } from "./config.js";
import { parseMp3DurationMs } from "./mp3.js";

export interface TtsWordItem {
  word?: string;
  text?: string;
  startTime?: number | string;
  endTime?: number | string;
  start_time?: number | string;
  end_time?: number | string;
}

export interface TtsChunkPayload {
  code?: number;
  message?: string;
  data?: string | null;
  addition?: string | Record<string, unknown>;
  sentence?: {
    text?: string;
    words?: TtsWordItem[];
  };
  usage?: Record<string, unknown>;
}

export interface ParsedTtsStreamResult {
  audioBuffer: Buffer;
  words: RawTtsWord[];
  completed: boolean;
  errorCode?: number;
  errorMessage?: string;
  usage?: Record<string, unknown>;
}

/**
 * Extracts raw JSON objects from ByteDance HTTP chunked TTS response
 * (handles both NDJSON and concatenated JSON chunks).
 */
export function parseTtsJsonChunks(rawText: string): TtsChunkPayload[] {
  const results: TtsChunkPayload[] = [];
  const trimmed = rawText.trim();
  if (!trimmed) return results;

  // Fast path: newline-delimited JSON
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  let allParsed = true;
  for (const line of lines) {
    try {
      results.push(JSON.parse(line) as TtsChunkPayload);
    } catch {
      allParsed = false;
      break;
    }
  }
  if (allParsed) return results;

  // Fallback: balanced-brace scanner for concatenated JSON objects
  results.length = 0;
  let depth = 0;
  let inString = false;
  let escape = false;
  let start = -1;

  for (let i = 0; i < rawText.length; i++) {
    const ch = rawText[i];
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && inString) {
      escape = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        const slice = rawText.slice(start, i + 1);
        try {
          results.push(JSON.parse(slice) as TtsChunkPayload);
        } catch {
          // ignore malformed fragment
        }
        start = -1;
      }
    }
  }
  return results;
}

function normalizeTimeToMs(val: number, maxValHint: number): number {
  // Agent Plan seed-tts-2.0 returns startTime/endTime in seconds (float, e.g. 0.15, 2.42).
  // Legacy endpoints may return milliseconds (integers > 100).
  if (maxValHint > 120) return Math.round(val);
  return Math.round(val * 1000);
}

export function aggregateTtsChunks(chunks: TtsChunkPayload[]): ParsedTtsStreamResult {
  const audioParts: Buffer[] = [];
  const rawEntries: Array<{ word: string; s: number; e: number }> = [];
  let completed = false;
  let errorCode: number | undefined;
  let errorMessage: string | undefined;
  let usage: Record<string, unknown> | undefined;

  for (const chunk of chunks) {
    const code = chunk.code ?? 0;
    if (code === 20000000) {
      completed = true;
      if (chunk.usage) usage = chunk.usage;
    } else if (code !== 0) {
      errorCode = code;
      errorMessage = chunk.message ?? `TTS error code ${code}`;
    }

    if (chunk.data && typeof chunk.data === "string") {
      audioParts.push(Buffer.from(chunk.data, "base64"));
    }

    const collectWords = (list: unknown) => {
      if (!Array.isArray(list)) return;
      for (const item of list) {
        if (!item || typeof item !== "object") continue;
        const w = item as TtsWordItem;
        const text = w.word ?? w.text ?? "";
        const sRaw = w.startTime ?? w.start_time;
        const eRaw = w.endTime ?? w.end_time;
        const s = typeof sRaw === "number" ? sRaw : typeof sRaw === "string" ? Number(sRaw) : NaN;
        const e = typeof eRaw === "number" ? eRaw : typeof eRaw === "string" ? Number(eRaw) : NaN;
        if (text && Number.isFinite(s) && Number.isFinite(e)) {
          rawEntries.push({ word: text, s, e });
        }
      }
    };

    collectWords(chunk.sentence?.words);

    // Some TTS responses embed frontend/words inside JSON-encoded `addition`
    if (chunk.addition) {
      let addObj: Record<string, unknown> | null = null;
      if (typeof chunk.addition === "string") {
        try {
          addObj = JSON.parse(chunk.addition) as Record<string, unknown>;
        } catch {
          addObj = null;
        }
      } else if (typeof chunk.addition === "object") {
        addObj = chunk.addition;
      }
      if (addObj) {
        collectWords(addObj.words);
        const frontend = addObj.frontend;
        if (typeof frontend === "string") {
          try {
            const parsed = JSON.parse(frontend) as { words?: unknown };
            collectWords(parsed.words);
          } catch {
            // ignore
          }
        } else if (frontend && typeof frontend === "object") {
          collectWords((frontend as { words?: unknown }).words);
        }
      }
    }
  }

  const maxVal = rawEntries.reduce((mx, r) => Math.max(mx, r.e), 0);
  const words: RawTtsWord[] = rawEntries.map((r) => ({
    word: r.word,
    startMs: normalizeTimeToMs(r.s, maxVal),
    endMs: normalizeTimeToMs(r.e, maxVal),
  }));

  return {
    audioBuffer: Buffer.concat(audioParts),
    words,
    completed,
    errorCode,
    errorMessage,
    usage,
  };
}

export interface SynthesizedStepResult {
  timing: StepTiming;
  audioBuffer: Buffer | null;
  format: "mp3" | "ogg_opus" | "pcm";
  logId?: string;
  fallbackUsed: boolean;
  error?: string;
}

export class DoubaoTtsClient {
  readonly config: VolcSpeechConfig;

  constructor(config?: Partial<VolcSpeechConfig>) {
    const base = loadVolcSpeechConfig();
    this.config = {
      ...base,
      ...config,
      tts: { ...base.tts, ...(config?.tts ?? {}) },
      asr: { ...base.asr, ...(config?.asr ?? {}) },
    };
  }

  isConfigured(): boolean {
    return this.config.apiKey.length > 0;
  }

  async synthesizeStep(
    step: Pick<Step, "id" | "say">,
    offsetMs = 0,
    signal?: AbortSignal
  ): Promise<SynthesizedStepResult> {
    if (signal?.aborted) {
      const abortErr = new Error("TTS synthesis aborted");
      abortErr.name = "AbortError";
      throw abortErr;
    }

    const { plainText } = parseCues(step.say);
    if (!plainText.trim() || !this.isConfigured()) {
      const aligned = alignCuesToWords(step.id, step.say, [], offsetMs);
      return {
        timing: aligned.timing,
        audioBuffer: null,
        format: this.config.tts.format,
        fallbackUsed: true,
        error: this.isConfigured() ? undefined : "VOLC_SPEECH_API_KEY not configured",
      };
    }

    const requestId = randomUUID();
    const payload = {
      user: { uid: "chalkai-physics" },
      req_params: {
        text: plainText,
        speaker: this.config.tts.speaker,
        audio_params: {
          format: this.config.tts.format,
          sample_rate: this.config.tts.sampleRate,
          speech_rate: this.config.tts.speechRate,
          loudness_rate: this.config.tts.loudnessRate,
          enable_timestamp: this.config.tts.enableTimestamp,
        },
        additions: JSON.stringify({ disable_markdown_filter: true }),
      },
    };

    try {
      const res = await fetch(this.config.tts.httpUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Api-Key": this.config.apiKey,
          "X-Api-Resource-Id": this.config.tts.resourceId,
          "X-Api-Request-Id": requestId,
        },
        body: JSON.stringify(payload),
        signal,
      });

      const logId = res.headers.get("x-tt-logid") ?? undefined;
      if (!res.ok) {
        const bodyText = await res.text().catch(() => "");
        throw new Error(`Doubao TTS HTTP ${res.status} (logId=${logId ?? "n/a"}): ${bodyText.slice(0, 240)}`);
      }

      const rawText = await res.text();
      const chunks = parseTtsJsonChunks(rawText);
      const agg = aggregateTtsChunks(chunks);

      if (agg.errorCode) {
        throw new Error(`Doubao TTS error ${agg.errorCode} (logId=${logId ?? "n/a"}): ${agg.errorMessage}`);
      }
      if (!agg.completed || agg.audioBuffer.length === 0) {
        throw new Error(`Doubao TTS incomplete response (completed=${agg.completed}, bytes=${agg.audioBuffer.length}, logId=${logId ?? "n/a"})`);
      }

      // Compute exact audio duration from MP3 frames (or PCM byte length) so timeline never drifts from real audio.
      // Fallback byte rate uses Doubao seed-tts-2.0's default 64kbps (8 bytes/ms), not 128kbps.
      let actualAudioDurationMs: number | undefined;
      if (this.config.tts.format === "mp3") {
        actualAudioDurationMs =
          parseMp3DurationMs(agg.audioBuffer) ??
          Math.max(1200, Math.round(agg.audioBuffer.length / 8));
      } else if (this.config.tts.format === "pcm") {
        actualAudioDurationMs = Math.max(
          800,
          Math.round((agg.audioBuffer.length / (this.config.tts.sampleRate * 2)) * 1000)
        );
      } else if (agg.words.length === 0) {
        actualAudioDurationMs = Math.max(1200, Math.round(agg.audioBuffer.length / 6));
      }

      const aligned = alignCuesToWords(
        step.id,
        step.say,
        agg.words,
        offsetMs,
        actualAudioDurationMs
      );
      return {
        timing: aligned.timing,
        audioBuffer: agg.audioBuffer,
        format: this.config.tts.format,
        logId,
        fallbackUsed: aligned.usedFallback,
      };
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      const fallback = alignCuesToWords(step.id, step.say, [], offsetMs);
      return {
        timing: fallback.timing,
        audioBuffer: null,
        format: this.config.tts.format,
        fallbackUsed: true,
        error: msg,
      };
    }
  }
}
