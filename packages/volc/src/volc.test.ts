import { describe, it, expect } from "vitest";
import {
  alignCuesToWords,
  aggregateTtsChunks,
  DoubaoTtsClient,
  parseMp3DurationMs,
  parseTtsJsonChunks,
} from "./index.js";

describe("@chalkai-physics/volc", () => {
  it("aligns cues accurately against TTS word timestamps", () => {
    const say = "画一个斜面，[[c1]]倾角是30°，[[c2]]再放物块。";
    const words = [
      { word: "画", startMs: 0, endMs: 120 },
      { word: "一个", startMs: 120, endMs: 320 },
      { word: "斜面", startMs: 320, endMs: 650 },
      { word: "倾角", startMs: 750, endMs: 1050 },
      { word: "是", startMs: 1050, endMs: 1180 },
      { word: "三十度", startMs: 1180, endMs: 1680 },
      { word: "再", startMs: 1800, endMs: 1950 },
      { word: "放", startMs: 1950, endMs: 2100 },
      { word: "物块", startMs: 2100, endMs: 2450 },
    ];
    const res = alignCuesToWords("s1", say, words, 1000);
    expect(res.usedFallback).toBe(false);
    expect(res.timing.offsetMs).toBe(1000);
    // [[c1]] precedes "倾角" -> 750ms
    expect(res.timing.cueTimesMs.c1).toBe(750);
    // [[c2]] precedes "再" -> 1800ms
    expect(res.timing.cueTimesMs.c2).toBe(1800);
    expect(res.timing.durationMs).toBeGreaterThanOrEqual(2450);
  });

  it("falls back cleanly when timestamps are empty", () => {
    const res = alignCuesToWords("s1", "重力[[g]]向下，支持力[[n]]向上。", [], 0, 3000);
    expect(res.usedFallback).toBe(true);
    expect(res.timing.durationMs).toBe(3000);
    expect(res.timing.cueTimesMs.n).toBeGreaterThan(res.timing.cueTimesMs.g);
  });

  it("parses and aggregates chunked Doubao TTS 2.0 JSON stream", () => {
    const raw =
      JSON.stringify({
        code: 0,
        data: Buffer.from("abc").toString("base64"),
        sentence: {
          words: [
            { word: "重力", startTime: 0.0, endTime: 0.4 },
            { word: "向下", startTime: 0.4, endTime: 0.9 },
          ],
        },
      }) +
      "\n" +
      JSON.stringify({
        code: 0,
        data: Buffer.from("def").toString("base64"),
      }) +
      "\n" +
      JSON.stringify({ code: 20000000, usage: { text_words: 4 } });

    const chunks = parseTtsJsonChunks(raw);
    expect(chunks.length).toBe(3);
    const agg = aggregateTtsChunks(chunks);
    expect(agg.completed).toBe(true);
    expect(agg.audioBuffer.toString()).toBe("abcdef");
    expect(agg.words).toEqual([
      { word: "重力", startMs: 0, endMs: 400 },
      { word: "向下", startMs: 400, endMs: 900 },
    ]);
  });

  it("parses exact duration from MPEG-2 Layer III 24kHz 64kbps MP3 frames", () => {
    // Build 100 valid MPEG-2 (version=2) Layer III (layer=1) 64kbps (idx=8) 24kHz (idx=1) frames:
    // header bytes: 0xFF, 0xF3, 0x84, 0x00 -> frameSize = floor((576/8 * 64000) / 24000) = 192 bytes
    // 100 frames * 576 / 24000 = 2.400s = 2400ms
    const id3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x05, 0, 0, 0, 0, 0]);
    const frame = Buffer.alloc(192);
    frame[0] = 0xff;
    frame[1] = 0xf3;
    frame[2] = 0x84;
    frame[3] = 0x00;
    const buf = Buffer.concat([id3, ...Array.from({ length: 100 }, () => frame)]);
    expect(parseMp3DurationMs(buf)).toBe(2400);
  });

  it("extracts string-formatted timestamps and addition.frontend words", () => {
    const agg = aggregateTtsChunks([
      {
        code: 0,
        addition: JSON.stringify({
          frontend: JSON.stringify({
            words: [
              { word: "受力", start_time: "0.10", end_time: "0.45" },
              { word: "分析", start_time: "0.45", end_time: "0.90" },
            ],
          }),
        }),
      },
      { code: 20000000 },
    ]);
    expect(agg.words).toEqual([
      { word: "受力", startMs: 100, endMs: 450 },
      { word: "分析", startMs: 450, endMs: 900 },
    ]);
  });

  it("rethrows AbortError instead of silently falling back to empty audio", async () => {
    const client = new DoubaoTtsClient({ apiKey: "test-key" });
    const ac = new AbortController();
    ac.abort();

    await expect(
      client.synthesizeStep({ id: "s7", say: "接下来计算加速度。" }, 0, ac.signal)
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
