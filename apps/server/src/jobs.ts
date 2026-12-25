import { randomUUID } from "node:crypto";
import {
  parseCues,
  type BoardLayout,
  type Grade,
  type LessonMeta,
  type LessonMode,
  type LessonUsageMetrics,
  type StageUsageEntry,
  type Step,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import type { FigureRegistry } from "@chalkai-physics/board-engine";
import {
  LessonOrchestrator,
  type LlmClient,
  type VerificationResult,
} from "@chalkai-physics/orchestrator";
import type { DoubaoTtsClient } from "@chalkai-physics/volc";
import type { LessonStore, StoredLesson, StoredStep } from "./store.js";

export interface JobStepEntry extends StoredStep {
  ttsFallback?: boolean;
  ttsWarning?: string;
}

export interface JobSubscriber {
  send(type: string, payload: unknown, sessionId?: string | null): void;
  audioUrlFor(filename: string | null): string | null;
  imageUrlFor?: (filename: string | null) => string | null;
}

export interface LessonJob {
  lessonId: string;
  cacheKey: string;
  cached: boolean;
  isSample?: boolean;
  grade: Grade;
  studentLevel: StudentLevel;
  problemText: string;
  problemImage: string | null;
  status: "running" | "completed" | "failed" | "aborted";
  stage: string;
  stageDetail: string;
  title: string;
  meta: LessonMeta | null;
  board: BoardLayout | null;
  verification: VerificationResult;
  usage: LessonUsageMetrics | null;
  steps: JobStepEntry[];
  knownObjects: { id: string; type: string }[];
  error: { code: string; message: string; retryable: boolean } | null;
  abortController: AbortController;
  subscribers: Set<JobSubscriber>;
  done: Promise<void>;
  cleanupTimer?: ReturnType<typeof setTimeout>;
}

export interface StartGenerationParams {
  text: string;
  imageBase64?: string;
  grade: Grade;
  studentLevel: StudentLevel;
  mode: LessonMode;
  cacheKey: string;
}

export interface LessonJobManagerDeps {
  llm: LlmClient;
  tts: DoubaoTtsClient;
  registry: FigureRegistry;
  store: LessonStore;
  /** How long to keep finished jobs in memory for immediate re-attach (ms). */
  finishedRetentionMs?: number;
}

export function emptyUsage(cached = false): LessonUsageMetrics {
  return {
    totalDurationMs: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    reasoningTokens: 0,
    llmCalls: 0,
    ttsDurationMs: 0,
    ttsSteps: 0,
    cached,
    stages: [],
  };
}

export function recordKnownObjects(step: Step, list: { id: string; type: string }[]): void {
  for (const a of step.actions) {
    if (a.op === "create") list.push({ id: a.id, type: a.type });
    else if (a.op === "write") list.push({ id: a.id, type: "board.write" });
  }
}

export function stepNeedsAudio(
  storedStep: StoredStep,
  store: LessonStore,
  tts: Pick<DoubaoTtsClient, "isConfigured">
): boolean {
  if (!tts.isConfigured()) return false;
  const { plainText } = parseCues(storedStep.step.say);
  if (!plainText.trim()) return false;
  return !store.hasAudioFile(storedStep.audioFile);
}

export function lessonNeedsAudioRepair(
  stored: StoredLesson,
  store: LessonStore,
  tts: Pick<DoubaoTtsClient, "isConfigured">
): boolean {
  return stored.steps.some((s) => stepNeedsAudio(s, store, tts));
}

export class LessonJobManager {
  private readonly jobs = new Map<string, LessonJob>();
  private readonly finishedRetentionMs: number;

  constructor(private readonly deps: LessonJobManagerDeps) {
    this.finishedRetentionMs = deps.finishedRetentionMs ?? 15_000;
  }

  getJob(lessonId: string): LessonJob | undefined {
    return this.jobs.get(lessonId);
  }

  findRunningByCacheKey(cacheKey: string): LessonJob | undefined {
    for (const job of this.jobs.values()) {
      if (job.status === "running" && job.cacheKey === cacheKey) {
        return job;
      }
    }
    return undefined;
  }

  private broadcast(job: LessonJob, type: string, payload: unknown): void {
    for (const sub of job.subscribers) {
      sub.send(type, payload, job.lessonId);
    }
  }

  private broadcastEach(
    job: LessonJob,
    type: string,
    factory: (sub: JobSubscriber) => unknown
  ): void {
    for (const sub of job.subscribers) {
      sub.send(type, factory(sub), job.lessonId);
    }
  }

  private scheduleCleanup(job: LessonJob): void {
    if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
    job.cleanupTimer = setTimeout(() => {
      if (this.jobs.get(job.lessonId) === job) {
        this.jobs.delete(job.lessonId);
      }
    }, this.finishedRetentionMs);
    job.cleanupTimer.unref?.();
  }

  /**
   * Synchronously replays all state accumulated so far to `sub` and registers `sub`
   * to receive all future live updates from `job` with zero missed or duplicate steps.
   */
  attachSubscriber(job: LessonJob, sub: JobSubscriber): void {
    sub.send(
      "session.created",
      {
        sessionId: job.lessonId,
        lessonId: job.lessonId,
        cached: job.cached,
        isSample: Boolean(job.isSample),
      },
      job.lessonId
    );
    if (job.status === "running") {
      sub.send("status", { stage: job.stage, detail: job.stageDetail }, job.lessonId);
    }
    if (job.meta && job.board) {
      sub.send(
        "lesson.meta",
        {
          id: job.lessonId,
          title: job.title,
          problemText: job.problemText || job.meta.problem?.text || "",
          problemImageUrl: sub.imageUrlFor?.(job.problemImage) ?? null,
          meta: job.meta,
          board: job.board,
          verification: job.verification,
        },
        job.lessonId
      );
    }
    if (job.usage) {
      sub.send("usage.update", { usage: job.usage }, job.lessonId);
    }
    for (const item of job.steps) {
      sub.send(
        "step.ready",
        {
          step: item.step,
          timing: item.timing,
          audioUrl: sub.audioUrlFor(item.audioFile),
          ...(item.ttsFallback !== undefined ? { ttsFallback: item.ttsFallback } : {}),
          ...(item.ttsWarning ? { ttsWarning: item.ttsWarning } : {}),
        },
        job.lessonId
      );
    }
    if (job.status === "completed") {
      sub.send(
        "lesson.complete",
        {
          lessonId: job.lessonId,
          totalSteps: job.steps.length,
          usage: job.usage,
        },
        job.lessonId
      );
      return;
    }
    if (job.status === "failed" && job.error) {
      sub.send("error", job.error, job.lessonId);
      return;
    }
    if (job.status === "running") {
      job.subscribers.add(sub);
    }
  }

  detachSubscriber(job: LessonJob, sub: JobSubscriber): void {
    job.subscribers.delete(sub);
  }

  startGenerationJob(params: StartGenerationParams, initialSubscriber?: JobSubscriber): LessonJob {
    const lessonId = `les_${randomUUID().slice(0, 10)}`;
    const tts = this.deps.tts;
    const abortController = new AbortController();
    const orchestrator = new LessonOrchestrator(this.deps.llm, this.deps.registry);
    const startedAt = Date.now();

    let latestLlmUsage: LessonUsageMetrics = emptyUsage(false);
    let ttsDurationMs = 0;
    let ttsSteps = 0;
    let ttfsMs: number | undefined;
    let offsetMs = 0;

    const buildCombinedUsage = (): LessonUsageMetrics => {
      const stages: StageUsageEntry[] = [...latestLlmUsage.stages];
      if (ttsSteps > 0) {
        stages.push({
          stage: "tts",
          label: `语音合成 (${ttsSteps}步)`,
          role: "tts",
          model: tts.config.tts.resourceId,
          durationMs: ttsDurationMs,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
        });
      }
      return {
        ...latestLlmUsage,
        totalDurationMs: Date.now() - startedAt,
        ttfsMs,
        ttsDurationMs,
        ttsSteps,
        cached: false,
        stages,
      };
    };

    const problemImage = params.imageBase64
      ? this.deps.store.saveImage(lessonId, params.imageBase64)
      : null;

    const job: LessonJob = {
      lessonId,
      cacheKey: params.cacheKey,
      cached: false,
      grade: params.grade,
      studentLevel: params.studentLevel,
      problemText: params.text,
      problemImage,
      status: "running",
      stage: params.imageBase64 ? "solving" : "parsing",
      stageDetail: params.imageBase64
        ? "已上传题目图片，正在直接看图求解..."
        : "正在审题、提取已知量与物理情景...",
      title: "物理讲解",
      meta: null,
      board: null,
      verification: {
        passed: true,
        checkedCount: 0,
        verifiedValues: {},
        discrepancies: [],
      },
      usage: emptyUsage(false),
      steps: [],
      knownObjects: [],
      error: null,
      abortController,
      subscribers: new Set(),
      done: Promise.resolve(),
    };

    this.jobs.set(lessonId, job);
    if (initialSubscriber) {
      this.attachSubscriber(job, initialSubscriber);
    }

    job.done = (async () => {
      try {
        const result = await orchestrator.run(
          {
            text: params.text,
            imageBase64: params.imageBase64,
            grade: params.grade,
            studentLevel: params.studentLevel,
            mode: params.mode,
          },
          {
            onStatus: (stage, detail) => {
              job.stage = stage;
              job.stageDetail = detail ?? "";
              this.broadcast(job, "status", { stage, detail });
            },
            onMeta: ({ title, meta, board, verification }) => {
              job.title = title;
              job.meta = meta;
              job.board = board;
              job.verification = verification;
              const problemText = params.text || meta.problem?.text || "";
              if (problemText) job.problemText = problemText;
              this.broadcastEach(job, "lesson.meta", (sub) => ({
                id: lessonId,
                title,
                problemText,
                problemImageUrl: sub.imageUrlFor?.(job.problemImage) ?? null,
                meta,
                board,
                verification,
              }));
            },
            onUsage: (u) => {
              latestLlmUsage = u;
              const combined = buildCombinedUsage();
              job.usage = combined;
              this.broadcast(job, "usage.update", { usage: combined });
            },
            onStep: async (step) => {
              const tTts = Date.now();
              const ttsRes = await tts.synthesizeStep(
                step,
                offsetMs,
                abortController.signal
              );
              ttsDurationMs += Date.now() - tTts;
              ttsSteps += 1;
              offsetMs += ttsRes.timing.durationMs;

              let audioFile: string | null = null;
              if (ttsRes.audioBuffer && ttsRes.audioBuffer.length > 0) {
                const ext = ttsRes.format === "ogg_opus" ? "ogg" : ttsRes.format;
                audioFile = this.deps.store.saveAudio(lessonId, step.id, ttsRes.audioBuffer, ext);
              }

              const entry: JobStepEntry = {
                step,
                timing: ttsRes.timing,
                audioFile,
                ttsFallback: ttsRes.fallbackUsed,
                ttsWarning: tts.isConfigured() ? ttsRes.error : undefined,
              };
              job.steps.push(entry);
              recordKnownObjects(step, job.knownObjects);
              if (ttfsMs === undefined) {
                ttfsMs = Date.now() - startedAt;
              }

              this.broadcastEach(job, "step.ready", (sub) => ({
                step,
                timing: ttsRes.timing,
                audioUrl: sub.audioUrlFor(audioFile),
                ttsFallback: ttsRes.fallbackUsed,
                ttsWarning: tts.isConfigured() ? ttsRes.error : undefined,
              }));

              const combined = buildCombinedUsage();
              job.usage = combined;
              this.broadcast(job, "usage.update", { usage: combined });
            },
          },
          abortController.signal
        );

        if (abortController.signal.aborted) {
          job.status = "aborted";
          return;
        }

        latestLlmUsage = result.usage;
        const finalUsage = buildCombinedUsage();
        job.usage = finalUsage;

        if (job.meta && job.board && job.steps.length > 0) {
          this.deps.store.saveLesson({
            id: lessonId,
            cacheKey: params.cacheKey,
            title: job.title,
            grade: params.grade,
            studentLevel: params.studentLevel,
            problemText: job.problemText || job.meta.problem?.text || "",
            problemImage: job.problemImage,
            meta: job.meta,
            board: job.board,
            verification: job.verification,
            usage: finalUsage,
            steps: job.steps.map(({ step, timing, audioFile }) => ({
              step,
              timing,
              audioFile,
            })),
            createdAt: Date.now(),
          });
        }

        job.status = "completed";
        this.broadcast(job, "usage.update", { usage: finalUsage });
        this.broadcast(job, "lesson.complete", {
          lessonId,
          totalSteps: job.steps.length,
          usage: finalUsage,
        });
      } catch (err) {
        if (abortController.signal.aborted) {
          job.status = "aborted";
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        job.status = "failed";
        job.error = { code: "PIPELINE_FAILED", message, retryable: true };
        this.broadcast(job, "error", job.error);
      } finally {
        job.subscribers.clear();
        this.scheduleCleanup(job);
      }
    })();

    return job;
  }

  /**
   * Streams an already-stored lesson that has missing step audio:
   * - Leading healthy steps are replayed immediately so playback starts right away.
   * - Missing steps are synthesized sequentially, broadcast live, and persisted back to SQLite.
   */
  startRepairJob(stored: StoredLesson, initialSubscriber?: JobSubscriber): LessonJob {
    const existing = this.jobs.get(stored.id);
    if (existing && existing.status === "running") {
      if (initialSubscriber) this.attachSubscriber(existing, initialSubscriber);
      return existing;
    }

    const tts = this.deps.tts;
    const abortController = new AbortController();
    const storedUsage = stored.usage ? { ...stored.usage, cached: true } : null;

    // Pre-populate contiguous healthy prefix so playback starts immediately on attach
    let prefixCount = 0;
    let offsetMs = 0;
    const prefixSteps: JobStepEntry[] = [];
    const knownObjects: { id: string; type: string }[] = [];
    while (
      prefixCount < stored.steps.length &&
      !stepNeedsAudio(stored.steps[prefixCount], this.deps.store, tts)
    ) {
      const s = stored.steps[prefixCount];
      const timing = { ...s.timing, offsetMs };
      offsetMs += timing.durationMs;
      prefixSteps.push({ step: s.step, timing, audioFile: s.audioFile });
      recordKnownObjects(s.step, knownObjects);
      prefixCount += 1;
    }

    const job: LessonJob = {
      lessonId: stored.id,
      cacheKey: stored.cacheKey,
      cached: true,
      isSample: Boolean(stored.isSample),
      grade: stored.grade,
      studentLevel: stored.studentLevel,
      problemText: stored.problemText,
      problemImage: stored.problemImage ?? null,
      status: "running",
      stage: "lecturing",
      stageDetail:
        stored.isSample || prefixCount === 0
          ? `正在准备语音讲解（${prefixCount + 1}/${stored.steps.length}）...`
          : `正在补全剩余步骤语音（${prefixCount + 1}/${stored.steps.length}）...`,
      title: stored.title,
      meta: stored.meta,
      board: stored.board,
      verification: stored.verification,
      usage: storedUsage,
      steps: prefixSteps,
      knownObjects,
      error: null,
      abortController,
      subscribers: new Set(),
      done: Promise.resolve(),
    };

    this.jobs.set(stored.id, job);
    if (initialSubscriber) {
      this.attachSubscriber(job, initialSubscriber);
    }

    job.done = (async () => {
      try {
        let repairedAny = false;
        for (let i = prefixCount; i < stored.steps.length; i++) {
          if (abortController.signal.aborted) {
            job.status = "aborted";
            return;
          }
          const orig = stored.steps[i];
          const needs = stepNeedsAudio(orig, this.deps.store, tts);

          let entry: JobStepEntry;
          if (needs) {
            job.stage = "lecturing";
            job.stageDetail =
              stored.isSample || prefixCount === 0
                ? `正在准备第 ${i + 1}/${stored.steps.length} 步语音...`
                : `正在补全第 ${i + 1}/${stored.steps.length} 步语音...`;
            this.broadcast(job, "status", { stage: job.stage, detail: job.stageDetail });

            const ttsRes = await tts.synthesizeStep(
              orig.step,
              offsetMs,
              abortController.signal
            );
            let audioFile: string | null = null;
            if (ttsRes.audioBuffer && ttsRes.audioBuffer.length > 0) {
              const ext = ttsRes.format === "ogg_opus" ? "ogg" : ttsRes.format;
              audioFile = this.deps.store.saveAudio(
                stored.id,
                orig.step.id,
                ttsRes.audioBuffer,
                ext
              );
              repairedAny = true;
            }
            entry = {
              step: orig.step,
              timing: ttsRes.timing,
              audioFile,
              ttsFallback: ttsRes.fallbackUsed,
              ttsWarning: tts.isConfigured() ? ttsRes.error : undefined,
            };
          } else {
            entry = {
              step: orig.step,
              timing: { ...orig.timing, offsetMs },
              audioFile: orig.audioFile,
            };
          }

          offsetMs += entry.timing.durationMs;
          job.steps.push(entry);
          recordKnownObjects(entry.step, job.knownObjects);

          this.broadcastEach(job, "step.ready", (sub) => ({
            step: entry.step,
            timing: entry.timing,
            audioUrl: sub.audioUrlFor(entry.audioFile),
            ...(entry.ttsFallback !== undefined ? { ttsFallback: entry.ttsFallback } : {}),
            ...(entry.ttsWarning ? { ttsWarning: entry.ttsWarning } : {}),
          }));
        }

        if (abortController.signal.aborted) {
          job.status = "aborted";
          return;
        }

        if (repairedAny) {
          this.deps.store.updateLessonSteps(
            stored.id,
            job.steps.map(({ step, timing, audioFile }) => ({ step, timing, audioFile }))
          );
        }

        job.status = "completed";
        this.broadcast(job, "lesson.complete", {
          lessonId: stored.id,
          totalSteps: job.steps.length,
          usage: job.usage,
        });
      } catch (err) {
        if (abortController.signal.aborted) {
          job.status = "aborted";
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        job.status = "failed";
        job.error = { code: "AUDIO_REPAIR_FAILED", message, retryable: true };
        this.broadcast(job, "error", job.error);
      } finally {
        job.subscribers.clear();
        this.scheduleCleanup(job);
      }
    })();

    return job;
  }

  shutdown(): void {
    for (const job of this.jobs.values()) {
      if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
      job.abortController.abort();
      job.subscribers.clear();
    }
    this.jobs.clear();
  }
}
