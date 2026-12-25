import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect } from "vitest";
import type { WebSocket } from "@fastify/websocket";
import { DEFAULT_BOARD_LAYOUT, type Step } from "@chalkai-physics/dsl";
import { FigureRegistry } from "@chalkai-physics/board-engine";
import { corePack } from "@chalkai-physics/pack-core";
import type { LlmClient } from "@chalkai-physics/orchestrator";
import type { DoubaoTtsClient, SynthesizedStepResult } from "@chalkai-physics/volc";
import { LessonJobManager } from "./jobs.js";
import { loadBuiltinSamples } from "./samples.js";
import { attachWsSession } from "./session.js";
import { computeProblemHash, LessonStore } from "./store.js";

class MockWebSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  sent: Array<{ type: string; sessionId: string | null; payload: Record<string, unknown> }> = [];

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }

  receive(msg: unknown): void {
    this.emit("message", JSON.stringify(msg));
  }

  close(): void {
    this.readyState = 3;
    this.emit("close");
  }
}

function makeStep(id: string, say: string): Step {
  return {
    id,
    phase: "analyze",
    say,
    actions: [{ op: "write", id: `w_${id}`, region: "derivation", text: `公式 ${id}` }],
  };
}

function createFakeLlm(steps: Step[]): LlmClient {
  return {
    isConfigured: () => true,
    async completeJson(role, messages, schema) {
      const sys = String(messages[0]?.content ?? "");
      if (sys.includes("审题")) {
        return schema.parse({
          text: "质量 2kg 的物块在光滑水平面上受 6N 拉力，求加速度。",
          grade: "senior",
          scenario: "光滑水平面物块受力加速",
          givens: [
            { symbol: "m", value: 2, unit: "kg", desc: "质量" },
            { symbol: "F", value: 6, unit: "N", desc: "拉力" },
          ],
          unknowns: [{ symbol: "a", unit: "m/s^2", desc: "加速度" }],
          subQuestions: ["求加速度 a"],
          domains: ["mechanics"],
          knowledgePoints: ["牛顿第二定律"],
        });
      }
      if (role === "solver") {
        return schema.parse({
          approach: "牛顿第二定律直接求解",
          steps: [
            {
              id: "sol1",
              reasoning: "合力等于质量乘以加速度",
              equations: ["a = \\frac{F}{m}"],
              equationsExpr: ["a = F / m"],
            },
          ],
          answers: [{ subQuestion: 1, symbol: "a", expr: "F / m", value: 3, unit: "m/s^2" }],
          pitfalls: [],
        });
      }
      return schema.parse({
        title: "牛顿第二定律示例",
        domains: ["mechanics"],
        boardLayout: "figure-left",
        outline: steps.map((s) => ({ phase: s.phase, goal: s.id })),
        checkpoints: [],
      });
    },
    async *streamText() {
      for (const s of steps) {
        yield JSON.stringify(s) + "\n";
      }
    },
  };
}

function createDeferred<T = void>() {
  let resolve!: (val: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

describe("@chalkai-physics/server LessonJobManager & refresh recovery", () => {
  it("keeps generating remaining steps & audio after WS closes and re-attaches cleanly on refresh", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-jobs-refresh-"));
    const store = new LessonStore(path.join(tmpDir, "test.db"), path.join(tmpDir, "audio"));
    const registry = new FigureRegistry().register(corePack);

    const steps = [
      makeStep("s1", "第一步，我们先读题。"),
      makeStep("s2", "第二步，列牛顿第二定律方程。"),
      makeStep("s3", "第三步，代入数值解得加速度。"),
    ];
    const llm = createFakeLlm(steps);

    const s1Done = createDeferred();
    const allowS2 = createDeferred();
    const ttsCalls: string[] = [];

    const fakeTts = {
      config: { tts: { resourceId: "seed-tts-2.0" } },
      isConfigured: () => true,
      async synthesizeStep(
        step: Pick<Step, "id" | "say">,
        offsetMs = 0,
        signal?: AbortSignal
      ): Promise<SynthesizedStepResult> {
        if (signal?.aborted) {
          const err = new Error("aborted");
          err.name = "AbortError";
          throw err;
        }
        ttsCalls.push(step.id);
        if (step.id === "s2") {
          await allowS2.promise;
        }
        if (signal?.aborted) {
          const err = new Error("aborted");
          err.name = "AbortError";
          throw err;
        }
        const res: SynthesizedStepResult = {
          timing: {
            stepId: step.id,
            plainText: step.say,
            offsetMs,
            durationMs: 2000,
            cueTimesMs: {},
            words: [],
          },
          audioBuffer: Buffer.from(`fake-mp3-${step.id}`),
          format: "mp3",
          fallbackUsed: false,
        };
        if (step.id === "s1") {
          queueMicrotask(() => s1Done.resolve());
        }
        return res;
      },
    } as unknown as DoubaoTtsClient;

    const jobs = new LessonJobManager({ llm, tts: fakeTts, registry, store });

    try {
      // Client 1 starts a lesson
      const ws1 = new MockWebSocket();
      attachWsSession(ws1 as unknown as WebSocket, {
        llm,
        tts: fakeTts,
        registry,
        store,
        jobs,
        publicServerUrl: "http://localhost:8787",
        cacheEnabled: true,
      });

      ws1.receive({
        type: "session.start",
        payload: {
          text: "质量 2kg 物块受 6N 拉力求加速度",
          grade: "senior",
          studentLevel: "standard",
          mode: "problem",
        },
      });

      await s1Done.promise;
      // Give microtask for s1 step.ready broadcast
      await new Promise((r) => setTimeout(r, 15));

      const createdMsg = ws1.sent.find((m) => m.type === "session.created");
      expect(createdMsg).toBeTruthy();
      const lessonId = String(createdMsg!.payload.lessonId);
      expect(ws1.sent.filter((m) => m.type === "step.ready").map((m) => (m.payload.step as Step).id)).toEqual([
        "s1",
      ]);

      // User refreshes page -> WS1 closes while s2 & s3 have not finished yet!
      ws1.close();

      // Refreshed page opens WS2 and sends session.load(lessonId)
      const ws2 = new MockWebSocket();
      attachWsSession(ws2 as unknown as WebSocket, {
        llm,
        tts: fakeTts,
        registry,
        store,
        jobs,
        publicServerUrl: "http://localhost:8787",
        cacheEnabled: true,
      });
      ws2.receive({ type: "session.load", payload: { lessonId } });

      // WS2 immediately receives meta + s1 replay
      expect(ws2.sent.some((m) => m.type === "lesson.meta")).toBe(true);
      expect(ws2.sent.filter((m) => m.type === "step.ready").map((m) => (m.payload.step as Step).id)).toEqual([
        "s1",
      ]);

      // Unblock s2 & s3 TTS
      allowS2.resolve();
      const runningJob = jobs.getJob(lessonId);
      expect(runningJob).toBeTruthy();
      await runningJob!.done;

      // WS2 must receive s1, s2, s3 (no duplicates, all with valid audioUrl) + lesson.complete
      const readyOnWs2 = ws2.sent.filter((m) => m.type === "step.ready");
      expect(readyOnWs2.map((m) => (m.payload.step as Step).id)).toEqual(["s1", "s2", "s3"]);
      for (const m of readyOnWs2) {
        expect(typeof m.payload.audioUrl).toBe("string");
        expect(String(m.payload.audioUrl)).toContain("/audio/");
      }
      expect(ws2.sent.some((m) => m.type === "lesson.complete")).toBe(true);

      // TTS should only have been invoked once per step
      expect(ttsCalls).toEqual(["s1", "s2", "s3"]);

      // SQLite should contain all 3 steps with valid audio files
      const saved = store.getLesson(lessonId);
      expect(saved?.steps.length).toBe(3);
      expect(saved?.steps.every((s) => store.hasAudioFile(s.audioFile))).toBe(true);
    } finally {
      jobs.shutdown();
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("auto-repairs stored lessons that have missing step audio on session.load and persists them", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-jobs-repair-"));
    const store = new LessonStore(path.join(tmpDir, "test.db"), path.join(tmpDir, "audio"));
    const registry = new FigureRegistry().register(corePack);

    const s1Audio = store.saveAudio("les_partial", "s1", Buffer.from("existing-s1-mp3"), "mp3");
    store.saveLesson({
      id: "les_partial",
      cacheKey: computeProblemHash("部分缺失音频的题目", "senior", "problem", "standard"),
      title: "残缺音频课",
      grade: "senior",
      studentLevel: "standard",
      problemText: "部分缺失音频的题目",
      meta: {
        grade: "senior",
        studentLevel: "standard",
        mode: "problem",
        domains: ["mechanics"],
        knowledgePoints: [],
      },
      board: DEFAULT_BOARD_LAYOUT,
      verification: { passed: true, checkedCount: 0, verifiedValues: {}, discrepancies: [] },
      steps: [
        {
          step: makeStep("s1", "第一步有音频。"),
          timing: { stepId: "s1", plainText: "第一步有音频。", offsetMs: 0, durationMs: 1500, cueTimesMs: {}, words: [] },
          audioFile: s1Audio,
        },
        {
          step: makeStep("s2", "第二步音频丢失。"),
          timing: { stepId: "s2", plainText: "第二步音频丢失。", offsetMs: 1500, durationMs: 1800, cueTimesMs: {}, words: [] },
          audioFile: null,
        },
        {
          step: makeStep("s3", "第三步音频丢失。"),
          timing: { stepId: "s3", plainText: "第三步音频丢失。", offsetMs: 3300, durationMs: 1900, cueTimesMs: {}, words: [] },
          audioFile: null,
        },
      ],
      createdAt: Date.now(),
    });

    const repairedCalls: string[] = [];
    const fakeTts = {
      config: { tts: { resourceId: "seed-tts-2.0" } },
      isConfigured: () => true,
      async synthesizeStep(step: Pick<Step, "id" | "say">, offsetMs = 0): Promise<SynthesizedStepResult> {
        repairedCalls.push(step.id);
        return {
          timing: {
            stepId: step.id,
            plainText: step.say,
            offsetMs,
            durationMs: 2100,
            cueTimesMs: {},
            words: [],
          },
          audioBuffer: Buffer.from(`repaired-mp3-${step.id}`),
          format: "mp3",
          fallbackUsed: false,
        };
      },
    } as unknown as DoubaoTtsClient;

    const llm = createFakeLlm([]);
    const jobs = new LessonJobManager({ llm, tts: fakeTts, registry, store });

    try {
      const ws = new MockWebSocket();
      attachWsSession(ws as unknown as WebSocket, {
        llm,
        tts: fakeTts,
        registry,
        store,
        jobs,
        publicServerUrl: "http://localhost:8787",
        cacheEnabled: true,
      });

      ws.receive({ type: "session.load", payload: { lessonId: "les_partial" } });
      const repairJob = jobs.getJob("les_partial");
      expect(repairJob).toBeTruthy();
      await repairJob!.done;

      // Only missing steps s2 & s3 should have been synthesized
      expect(repairedCalls).toEqual(["s2", "s3"]);

      const readyMsgs = ws.sent.filter((m) => m.type === "step.ready");
      expect(readyMsgs.map((m) => (m.payload.step as Step).id)).toEqual(["s1", "s2", "s3"]);
      expect(readyMsgs.every((m) => typeof m.payload.audioUrl === "string")).toBe(true);
      expect(ws.sent.some((m) => m.type === "lesson.complete")).toBe(true);

      // Persisted back to SQLite with contiguous offsets and valid audio files
      const updated = store.getLesson("les_partial");
      expect(updated?.steps.every((s) => store.hasAudioFile(s.audioFile))).toBe(true);
      expect(updated?.steps.map((s) => s.timing.offsetMs)).toEqual([0, 1500, 3600]);
    } finally {
      jobs.shutdown();
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("does not save a partial lesson to SQLite if the job is aborted mid-generation", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-jobs-abort-"));
    const store = new LessonStore(path.join(tmpDir, "test.db"), path.join(tmpDir, "audio"));
    const registry = new FigureRegistry().register(corePack);

    const steps = [makeStep("s1", "第一步。"), makeStep("s2", "第二步。")];
    const llm = createFakeLlm(steps);
    const enteredS2 = createDeferred();

    const fakeTts = {
      config: { tts: { resourceId: "seed-tts-2.0" } },
      isConfigured: () => true,
      async synthesizeStep(
        step: Pick<Step, "id" | "say">,
        offsetMs = 0,
        signal?: AbortSignal
      ): Promise<SynthesizedStepResult> {
        if (step.id === "s2") {
          enteredS2.resolve();
          await new Promise<void>((_, reject) => {
            if (signal?.aborted) {
              const e = new Error("aborted");
              e.name = "AbortError";
              reject(e);
              return;
            }
            signal?.addEventListener("abort", () => {
              const e = new Error("aborted");
              e.name = "AbortError";
              reject(e);
            });
          });
        }
        return {
          timing: {
            stepId: step.id,
            plainText: step.say,
            offsetMs,
            durationMs: 1000,
            cueTimesMs: {},
            words: [],
          },
          audioBuffer: Buffer.from(`mp3-${step.id}`),
          format: "mp3",
          fallbackUsed: false,
        };
      },
    } as unknown as DoubaoTtsClient;

    const jobs = new LessonJobManager({ llm, tts: fakeTts, registry, store });

    try {
      const job = jobs.startGenerationJob({
        text: "测试中断不写残缺库",
        grade: "senior",
        studentLevel: "standard",
        mode: "problem",
        cacheKey: "abort-test",
      });
      await enteredS2.promise;
      jobs.shutdown();
      await job.done;

      expect(job.status).toBe("aborted");
      expect(store.getLesson(job.lessonId)).toBeNull();
    } finally {
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("loads built-in sample lessons via session.load, synthesizes TTS once, and replays from store", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-jobs-sample-"));
    const store = new LessonStore(path.join(tmpDir, "test.db"), path.join(tmpDir, "audio"));
    const registry = new FigureRegistry().register(corePack);
    const builtinSamples = loadBuiltinSamples();
    expect(builtinSamples.has("incline-static-01")).toBe(true);

    const ttsCalls: string[] = [];
    const fakeTts = {
      config: { tts: { resourceId: "seed-tts-2.0" } },
      isConfigured: () => true,
      async synthesizeStep(step: Pick<Step, "id" | "say">, offsetMs = 0): Promise<SynthesizedStepResult> {
        ttsCalls.push(step.id);
        return {
          timing: {
            stepId: step.id,
            plainText: step.say,
            offsetMs,
            durationMs: 1500,
            cueTimesMs: {},
            words: [],
          },
          audioBuffer: Buffer.from(`sample-mp3-${step.id}`),
          format: "mp3",
          fallbackUsed: false,
        };
      },
    } as unknown as DoubaoTtsClient;

    const llm = createFakeLlm([]);
    const jobs = new LessonJobManager({ llm, tts: fakeTts, registry, store });

    try {
      // First load seeds sample and synthesizes audio via repair job
      const ws1 = new MockWebSocket();
      attachWsSession(ws1 as unknown as WebSocket, {
        llm,
        tts: fakeTts,
        registry,
        store,
        jobs,
        builtinSamples,
        publicServerUrl: "http://localhost:8787",
        cacheEnabled: true,
      });
      ws1.receive({ type: "session.load", payload: { lessonId: "incline-static-01" } });

      const repairJob = jobs.getJob("incline-static-01");
      expect(repairJob).toBeTruthy();
      await repairJob!.done;

      const created1 = ws1.sent.find((m) => m.type === "session.created");
      expect(created1?.payload.isSample).toBe(true);
      const ready1 = ws1.sent.filter((m) => m.type === "step.ready");
      expect(ready1.length).toBeGreaterThan(0);
      expect(ready1.every((m) => typeof m.payload.audioUrl === "string")).toBe(true);
      expect(ttsCalls.length).toBe(ready1.length);

      // Sample must NOT appear in user recent lessons shelf
      expect(store.listLessons(30).some((l) => l.id === "incline-static-01")).toBe(false);

      // Second load replays straight from SQLite with zero extra TTS calls
      const ws2 = new MockWebSocket();
      attachWsSession(ws2 as unknown as WebSocket, {
        llm,
        tts: fakeTts,
        registry,
        store,
        jobs,
        builtinSamples,
        publicServerUrl: "http://localhost:8787",
        cacheEnabled: true,
      });
      ws2.receive({ type: "session.load", payload: { lessonId: "incline-static-01" } });

      const created2 = ws2.sent.find((m) => m.type === "session.created");
      expect(created2?.payload.isSample).toBe(true);
      expect(ws2.sent.filter((m) => m.type === "step.ready").length).toBe(ready1.length);
      expect(ws2.sent.some((m) => m.type === "lesson.complete")).toBe(true);
      expect(ttsCalls.length).toBe(ready1.length);
    } finally {
      jobs.shutdown();
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("persists uploaded problem image, solves directly without parsing, and reuses stored image via sourceLessonId", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-jobs-image-"));
    const store = new LessonStore(path.join(tmpDir, "test.db"), path.join(tmpDir, "audio"));
    const registry = new FigureRegistry().register(corePack);
    const steps = [makeStep("s1", "直接看图讲解第一步。")];

    let visionCalls = 0;
    const llm: LlmClient = {
      isConfigured: () => true,
      async completeJson(role, _messages, schema) {
        if (role === "vision") {
          visionCalls += 1;
          return schema.parse({
            scenario: "斜面物块看图题",
            givens: [{ symbol: "m", value: 2, unit: "kg", desc: "质量" }],
            unknowns: [{ symbol: "f", unit: "N", desc: "静摩擦力" }],
            subQuestions: ["求 f"],
            domains: ["mechanics"],
            knowledgePoints: ["受力分析"],
            approach: "受力平衡",
            steps: [{ id: "sol1", reasoning: "平衡", equations: ["f=10"], equationsExpr: ["f = 10"] }],
            answers: [{ subQuestion: 1, symbol: "f", expr: "10", value: 10, unit: "N" }],
            pitfalls: [],
          });
        }
        return schema.parse({
          title: "图片题直解示例",
          domains: ["mechanics"],
          boardLayout: "figure-left",
          outline: [
            { phase: "model", goal: "建模" },
            { phase: "solve", goal: "求解" },
          ],
          checkpoints: [],
        });
      },
      async *streamText() {
        for (const s of steps) yield JSON.stringify(s) + "\n";
      },
    };

    const fakeTts = {
      config: { tts: { resourceId: "seed-tts-2.0" } },
      isConfigured: () => true,
      async synthesizeStep(step: Pick<Step, "id" | "say">, offsetMs = 0): Promise<SynthesizedStepResult> {
        return {
          timing: {
            stepId: step.id,
            plainText: step.say,
            offsetMs,
            durationMs: 1200,
            cueTimesMs: {},
            words: [],
          },
          audioBuffer: Buffer.from(`img-mp3-${step.id}`),
          format: "mp3",
          fallbackUsed: false,
        };
      },
    } as unknown as DoubaoTtsClient;

    const jobs = new LessonJobManager({ llm, tts: fakeTts, registry, store });
    const sampleDataUrl = `data:image/jpeg;base64,${Buffer.from("jpeg-payload").toString("base64")}`;

    try {
      const ws1 = new MockWebSocket();
      attachWsSession(ws1 as unknown as WebSocket, {
        llm,
        tts: fakeTts,
        registry,
        store,
        jobs,
        publicServerUrl: "http://localhost:8787",
        cacheEnabled: true,
      });

      ws1.receive({
        type: "session.start",
        payload: {
          imageBase64: sampleDataUrl,
          grade: "senior",
          studentLevel: "standard",
          mode: "problem",
        },
      });

      const created1 = ws1.sent.find((m) => m.type === "session.created");
      expect(created1).toBeTruthy();
      const firstLessonId = String(created1!.payload.lessonId);
      const job1 = jobs.getJob(firstLessonId);
      expect(job1?.stage).toBe("solving");
      await job1!.done;

      const meta1 = ws1.sent.find((m) => m.type === "lesson.meta");
      expect(String(meta1?.payload.problemImageUrl)).toContain("/images/");
      const saved1 = store.getLesson(firstLessonId);
      expect(saved1?.problemImage).toBeTruthy();
      expect(store.hasImageFile(saved1?.problemImage)).toBe(true);

      // Switch student level from a refreshed page using sourceLessonId (without re-sending base64)
      const ws2 = new MockWebSocket();
      attachWsSession(ws2 as unknown as WebSocket, {
        llm,
        tts: fakeTts,
        registry,
        store,
        jobs,
        publicServerUrl: "http://localhost:8787",
        cacheEnabled: true,
      });

      ws2.receive({
        type: "session.start",
        payload: {
          sourceLessonId: firstLessonId,
          grade: "senior",
          studentLevel: "basic",
          mode: "problem",
        },
      });

      const created2 = ws2.sent.find((m) => m.type === "session.created");
      expect(created2).toBeTruthy();
      const secondLessonId = String(created2!.payload.lessonId);
      await jobs.getJob(secondLessonId)!.done;

      expect(visionCalls).toBe(2);
      const meta2 = ws2.sent.find((m) => m.type === "lesson.meta");
      expect(String(meta2?.payload.problemImageUrl)).toContain("/images/");
      expect(store.getLesson(secondLessonId)?.studentLevel).toBe("basic");
    } finally {
      jobs.shutdown();
      store.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
