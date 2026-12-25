import type { WebSocket } from "@fastify/websocket";
import { z } from "zod";
import {
  GradeSchema,
  LessonModeSchema,
  StudentLevelSchema,
  parseCues,
  type BoardLayout,
  type Grade,
  type LessonMeta,
  type LessonUsageMetrics,
  type StageUsageEntry,
  type StepTiming,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import type { FigureRegistry } from "@chalkai-physics/board-engine";
import { LessonOrchestrator, type LlmClient } from "@chalkai-physics/orchestrator";
import type { DoubaoTtsClient } from "@chalkai-physics/volc";
import {
  emptyUsage,
  lessonNeedsAudioRepair,
  LessonJobManager,
  recordKnownObjects,
  type JobSubscriber,
  type LessonJob,
} from "./jobs.js";
import { ensureBuiltinSampleInStore } from "./samples.js";
import { computeProblemHash, type LessonStore, type StoredLesson, type StoredStep } from "./store.js";

const ClientMessageSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("session.start"),
    payload: z.object({
      text: z.string().optional(),
      imageBase64: z.string().optional(),
      sourceLessonId: z.string().optional(),
      grade: GradeSchema.default("senior"),
      studentLevel: StudentLevelSchema.default("standard"),
      mode: LessonModeSchema.default("problem"),
      bypassCache: z.boolean().optional(),
    }),
  }),
  z.object({
    type: z.literal("session.load"),
    payload: z.object({ lessonId: z.string().min(1) }),
  }),
  z.object({
    type: z.literal("interrupt.begin"),
    payload: z.object({
      stepId: z.string().optional(),
      t: z.number().optional(),
      via: z.enum(["voice", "text", "click"]).default("text"),
      objectId: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("question.text"),
    payload: z.object({
      text: z.string().min(1),
      objectId: z.string().optional(),
      currentStepId: z.string().optional(),
    }),
  }),
  z.object({
    type: z.literal("feedback"),
    payload: z.object({
      stepId: z.string().optional(),
      rating: z.number().int().min(1).max(5).optional(),
      comment: z.string().min(1),
    }),
  }),
]);

interface ActiveSessionState {
  lessonId: string;
  grade: Grade;
  studentLevel: StudentLevel;
  problemText: string;
  meta?: LessonMeta;
  board?: BoardLayout;
  usage: LessonUsageMetrics | null;
  steps: StoredStep[];
  knownObjects: { id: string; type: string }[];
}

export interface SessionHandlerDeps {
  llm: LlmClient;
  tts: DoubaoTtsClient;
  registry: FigureRegistry;
  store: LessonStore;
  jobs?: LessonJobManager;
  builtinSamples?: Map<string, StoredLesson>;
  publicServerUrl: string;
  cacheEnabled: boolean;
}

export function attachWsSession(ws: WebSocket, deps: SessionHandlerDeps): void {
  const jobManager =
    deps.jobs ??
    new LessonJobManager({
      llm: deps.llm,
      tts: deps.tts,
      registry: deps.registry,
      store: deps.store,
    });

  let staticActive: ActiveSessionState | null = null;
  let attachedJob: LessonJob | null = null;

  const getActiveSession = (): ActiveSessionState | null => {
    if (attachedJob) {
      return {
        lessonId: attachedJob.lessonId,
        grade: attachedJob.grade,
        studentLevel: attachedJob.studentLevel,
        problemText: attachedJob.problemText,
        meta: attachedJob.meta ?? undefined,
        board: attachedJob.board ?? undefined,
        usage: attachedJob.usage,
        steps: attachedJob.steps,
        knownObjects: attachedJob.knownObjects,
      };
    }
    return staticActive;
  };

  const send = (type: string, payload: unknown, sessionId?: string | null) => {
    if (ws.readyState !== ws.OPEN) return;
    const sid = sessionId !== undefined ? sessionId : (attachedJob?.lessonId ?? staticActive?.lessonId ?? null);
    ws.send(JSON.stringify({ type, sessionId: sid, payload }));
  };

  const audioUrlFor = (filename: string | null): string | null =>
    filename ? `${deps.publicServerUrl.replace(/\/$/, "")}/audio/${filename}` : null;

  const imageUrlFor = (filename: string | null): string | null =>
    filename ? `${deps.publicServerUrl.replace(/\/$/, "")}/images/${filename}` : null;

  const subscriber: JobSubscriber = { send, audioUrlFor, imageUrlFor };

  const detachCurrentJob = () => {
    if (attachedJob) {
      jobManager.detachSubscriber(attachedJob, subscriber);
      attachedJob = null;
    }
  };

  const bindJob = (job: LessonJob, alreadyAttached = false) => {
    staticActive = null;
    attachedJob = job;
    if (!alreadyAttached) {
      jobManager.attachSubscriber(job, subscriber);
    }
  };

  const replayStored = (stored: NonNullable<ReturnType<LessonStore["getLesson"]>>, cached: boolean) => {
    detachCurrentJob();
    const storedUsage: LessonUsageMetrics | null = stored.usage
      ? { ...stored.usage, cached }
      : null;
    staticActive = {
      lessonId: stored.id,
      grade: stored.grade,
      studentLevel: stored.studentLevel,
      problemText: stored.problemText,
      meta: stored.meta,
      board: stored.board,
      usage: storedUsage,
      steps: stored.steps,
      knownObjects: [],
    };
    stored.steps.forEach((s) => recordKnownObjects(s.step, staticActive!.knownObjects));

    send("session.created", {
      sessionId: stored.id,
      lessonId: stored.id,
      cached,
      isSample: Boolean(stored.isSample),
    });
    send("lesson.meta", {
      id: stored.id,
      title: stored.title,
      problemText: stored.problemText,
      problemImageUrl: imageUrlFor(stored.problemImage ?? null),
      meta: stored.meta,
      board: stored.board,
      verification: stored.verification,
    });
    if (storedUsage) {
      send("usage.update", { usage: storedUsage });
    }
    for (const item of stored.steps) {
      send("step.ready", {
        step: item.step,
        timing: item.timing,
        audioUrl: audioUrlFor(item.audioFile),
      });
    }
    send("lesson.complete", {
      lessonId: stored.id,
      totalSteps: stored.steps.length,
      usage: storedUsage,
    });
  };

  ws.on("message", async (raw: unknown) => {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(String(raw));
    } catch {
      send("error", { code: "BAD_JSON", message: "消息不是合法 JSON", retryable: false });
      return;
    }

    const msgRes = ClientMessageSchema.safeParse(parsedJson);
    if (!msgRes.success) {
      send("error", {
        code: "INVALID_MESSAGE",
        message: msgRes.error.issues.map((i) => i.message).join("; "),
        retryable: false,
      });
      return;
    }

    const msg = msgRes.data;

    if (msg.type === "session.load") {
      detachCurrentJob();
      const inFlight = jobManager.getJob(msg.payload.lessonId);
      if (inFlight && (inFlight.status === "running" || inFlight.status === "completed")) {
        bindJob(inFlight);
        return;
      }

      const stored =
        (deps.builtinSamples
          ? ensureBuiltinSampleInStore(msg.payload.lessonId, deps.store, deps.builtinSamples)
          : null) ?? deps.store.getLesson(msg.payload.lessonId);
      if (!stored) {
        if (inFlight && inFlight.status === "failed" && inFlight.error) {
          send("error", inFlight.error, inFlight.lessonId);
          return;
        }
        send("error", { code: "NOT_FOUND", message: "未找到该讲解记录", retryable: false });
        return;
      }

      if (lessonNeedsAudioRepair(stored, deps.store, deps.tts)) {
        const repairJob = jobManager.startRepairJob(stored, subscriber);
        bindJob(repairJob, true);
        return;
      }

      replayStored(stored, true);
      return;
    }

    if (msg.type === "session.start") {
      const { text = "", imageBase64, sourceLessonId, grade, studentLevel, mode, bypassCache } =
        msg.payload;
      let resolvedImageBase64 = imageBase64;
      if (!resolvedImageBase64 && sourceLessonId) {
        const srcLesson = deps.store.getLesson(sourceLessonId);
        if (srcLesson?.problemImage) {
          resolvedImageBase64 = deps.store.readImageAsDataUrl(srcLesson.problemImage) ?? undefined;
        }
      }
      if (!text.trim() && !resolvedImageBase64) {
        send("error", { code: "EMPTY_INPUT", message: "请输入物理题目或知识点", retryable: false });
        return;
      }

      detachCurrentJob();

      const cacheKey = computeProblemHash(text || "image-only", grade, mode, studentLevel);
      if (deps.cacheEnabled && !bypassCache && text.trim() && !resolvedImageBase64) {
        const runningSame = jobManager.findRunningByCacheKey(cacheKey);
        if (runningSame) {
          bindJob(runningSame);
          return;
        }
        const hit = deps.store.findByCacheKey(cacheKey);
        if (hit && hit.steps.length > 0) {
          if (lessonNeedsAudioRepair(hit, deps.store, deps.tts)) {
            const repairJob = jobManager.startRepairJob(hit, subscriber);
            bindJob(repairJob, true);
            return;
          }
          replayStored(hit, true);
          return;
        }
      }

      if (!deps.llm.isConfigured()) {
        send("error", {
          code: "LLM_NOT_CONFIGURED",
          message: "请在右上角设置中连接模型，再提交题目。",
          retryable: false,
        });
        return;
      }

      const job = jobManager.startGenerationJob(
        { text, imageBase64: resolvedImageBase64, grade, studentLevel, mode, cacheKey },
        subscriber
      );
      bindJob(job, true);
      return;
    }

    if (msg.type === "question.text") {
      const active = getActiveSession();
      if (!active) {
        send("error", { code: "NO_SESSION", message: "当前没有进行中的讲解", retryable: false });
        return;
      }
      if (!deps.llm.isConfigured()) {
        send("error", { code: "LLM_NOT_CONFIGURED", message: "请在右上角设置中连接模型后再提问。", retryable: false });
        return;
      }
      const spokenSummary = active.steps
        .map((s) => `${s.step.id}: ${parseCues(s.step.say).plainText}`)
        .join("\n");

      let qaTtsMs = 0;
      let qaTtsCount = 0;
      const appendUsageEntry = (entry: StageUsageEntry, isLlm: boolean) => {
        const current = getActiveSession();
        if (!current) return;
        const base = current.usage ?? emptyUsage(false);
        const updated: LessonUsageMetrics = {
          ...base,
          totalDurationMs: base.totalDurationMs + entry.durationMs,
          promptTokens: base.promptTokens + entry.promptTokens,
          completionTokens: base.completionTokens + entry.completionTokens,
          totalTokens: base.totalTokens + entry.totalTokens,
          reasoningTokens: base.reasoningTokens + (entry.reasoningTokens ?? 0),
          llmCalls: base.llmCalls + (isLlm ? 1 : 0),
          ttsDurationMs: base.ttsDurationMs + (isLlm ? 0 : entry.durationMs),
          ttsSteps: base.ttsSteps + (isLlm ? 0 : qaTtsCount),
          stages: [...base.stages, entry],
        };
        if (attachedJob) attachedJob.usage = updated;
        else if (staticActive) staticActive.usage = updated;
        send("usage.update", { usage: updated });
      };

      try {
        const orchestrator = new LessonOrchestrator(deps.llm, deps.registry);
        const qaSteps = await orchestrator.answerQuestion(
          {
            question: msg.payload.text,
            objectId: msg.payload.objectId,
            currentStepId: msg.payload.currentStepId,
            problemText:
              active.meta?.problem?.text ||
              active.problemText ||
              active.meta?.problem?.scenario ||
              active.meta?.title ||
              "图片物理题",
            solution: active.meta?.solution,
            spokenSummary,
            knownObjects: active.knownObjects,
            grade: active.grade,
            studentLevel: active.studentLevel,
          },
          async (qaStep) => {
            const tQaTts = Date.now();
            // Synthesize each QA step at offsetMs=0 so frontend plays each step sequentially from 0s
            const ttsRes = await deps.tts.synthesizeStep(qaStep, 0);
            qaTtsMs += Date.now() - tQaTts;
            qaTtsCount += 1;
            let audioFile: string | null = null;
            if (ttsRes.audioBuffer && ttsRes.audioBuffer.length > 0) {
              const ext = ttsRes.format === "ogg_opus" ? "ogg" : ttsRes.format;
              audioFile = deps.store.saveAudio(
                active.lessonId,
                `qa_${qaStep.id}`,
                ttsRes.audioBuffer,
                ext
              );
            }
            send("qa.step.ready", {
              step: qaStep,
              timing: ttsRes.timing as StepTiming,
              audioUrl: audioUrlFor(audioFile),
            });
          },
          undefined,
          (qaEntry) => appendUsageEntry(qaEntry, true)
        );
        if (qaTtsCount > 0) {
          appendUsageEntry(
            {
              stage: "qa_tts",
              label: `插讲语音 (${qaTtsCount}步)`,
              role: "tts",
              model: deps.tts.config.tts.resourceId,
              durationMs: qaTtsMs,
              promptTokens: 0,
              completionTokens: 0,
              totalTokens: 0,
            },
            false
          );
        }
        if (qaSteps.length === 0) {
          send("error", {
            code: "QA_EMPTY",
            message: "老师暂时没有生成有效回答，请换种方式再问一次。",
            retryable: true,
          });
          return;
        }
        send("qa.complete", {});
      } catch (err) {
        send("error", {
          code: "QA_FAILED",
          message: err instanceof Error ? err.message : String(err),
          retryable: true,
        });
      }
      return;
    }

    if (msg.type === "feedback") {
      const active = getActiveSession();
      if (active) {
        deps.store.addFeedback(
          active.lessonId,
          msg.payload.stepId ?? null,
          msg.payload.rating ?? null,
          msg.payload.comment
        );
        send("feedback.saved", { ok: true });
      }
    }
  });

  ws.on("close", () => {
    // Only detach this socket; keep background lesson generation / audio repair running
    // so refreshing the page seamlessly re-attaches via `session.load`.
    detachCurrentJob();
  });
}
