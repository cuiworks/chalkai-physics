import {
  ActionSchema,
  DEFAULT_BOARD_LAYOUT,
  SolutionSchema,
  StepSchema,
  StructuredProblemSchema,
  StyleColorSchema,
  parseCues,
  validateStep,
  type Action,
  type BoardLayout,
  type Grade,
  type LessonMeta,
  type LessonMode,
  type LessonUsageMetrics,
  type Solution,
  type StageUsageEntry,
  type Step,
  type StructuredProblem,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import {
  detectStepFigureOverlaps,
  extractObjectSpecs,
  solveSpecs,
  type FigureRegistry,
} from "@chalkai-physics/board-engine";
import type { LlmCallUsage, LlmClient } from "./llm.js";
import { NdjsonStreamParser } from "./ndjson.js";
import {
  buildConceptLecturerMessages,
  buildConceptPlanMessages,
  buildDirectImageSolverMessages,
  buildLecturerMessages,
  buildParserMessages,
  buildPlannerMessages,
  buildQaMessages,
  buildRepairMessages,
  buildSolverMessages,
  ConceptPlanSchema,
  DirectImageSolveSchema,
  LessonPlanSchema,
  type LessonPlan,
} from "./prompts.js";
import { auditLessonLayout, type LayoutAuditResult } from "./critic.js";
import { verifySolution, type VerificationResult } from "./verify.js";

export type PipelineStage = "parsing" | "solving" | "verifying" | "planning" | "lecturing";

export interface RunLessonInput {
  text?: string;
  imageBase64?: string;
  grade: Grade;
  studentLevel?: StudentLevel;
  mode?: LessonMode;
}

export interface RunLessonCallbacks {
  onStatus?: (stage: PipelineStage, detail?: string) => void;
  onMeta?: (payload: {
    title: string;
    meta: LessonMeta;
    board: BoardLayout;
    verification: VerificationResult;
    plan: LessonPlan;
  }) => void | Promise<void>;
  onStep?: (step: Step, index: number) => void | Promise<void>;
  onUsage?: (usage: LessonUsageMetrics) => void;
}

export interface RunLessonResult {
  title: string;
  meta: LessonMeta;
  board: BoardLayout;
  steps: Step[];
  verification: VerificationResult;
  layoutAudit: LayoutAuditResult;
  usage: LessonUsageMetrics;
}

function createUsageTracker(startedAt: number, onUsage?: (usage: LessonUsageMetrics) => void) {
  const stages: StageUsageEntry[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let reasoningTokens = 0;
  let llmCalls = 0;

  const snapshot = (): LessonUsageMetrics => ({
    totalDurationMs: Date.now() - startedAt,
    promptTokens,
    completionTokens,
    totalTokens,
    reasoningTokens,
    llmCalls,
    ttsDurationMs: 0,
    ttsSteps: 0,
    stages: [...stages],
  });

  const recordStage = (entry: StageUsageEntry, isLlm: boolean) => {
    stages.push(entry);
    promptTokens += entry.promptTokens;
    completionTokens += entry.completionTokens;
    totalTokens += entry.totalTokens;
    reasoningTokens += entry.reasoningTokens ?? 0;
    if (isLlm) llmCalls += 1;
    onUsage?.(snapshot());
  };

  const trackLlm = (stage: string, label: string) => (u: LlmCallUsage) => {
    recordStage(
      {
        stage,
        label,
        role: u.role,
        model: u.model,
        durationMs: u.durationMs,
        promptTokens: u.promptTokens,
        completionTokens: u.completionTokens,
        totalTokens: u.totalTokens,
        reasoningTokens: u.reasoningTokens,
      },
      true
    );
  };

  return { recordStage, trackLlm, snapshot };
}

const VALID_QA_OPS = new Set([
  "focus",
  "indicate",
  "emphasize",
  "highlight",
  "circle",
  "underline",
  "annotate",
]);
const VALID_EMPHASIZE_STYLES = new Set(["box", "bar", "double-underline"]);
const VALID_SIDES = new Set(["top", "bottom", "left", "right", "auto"]);

function extractBalancedJsonObjects(text: string): unknown[] {
  const results: unknown[] = [];
  let depth = 0;
  let inString = false;
  let escape = false;
  let start = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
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
        try {
          results.push(JSON.parse(text.slice(start, i + 1)));
        } catch {
          // ignore malformed fragment
        }
        start = -1;
      }
    }
  }
  return results;
}

function coerceQaStep(
  rawVal: unknown,
  index: number,
  knownSet: Set<string>,
  fallbackObjectId?: string
): Step | null {
  if (!rawVal || typeof rawVal !== "object" || Array.isArray(rawVal)) return null;
  const obj = rawVal as Record<string, unknown>;

  const sayCandidates = [obj.say, obj.text, obj.answer, obj.speech, obj.content, obj.explanation];
  const rawSay = sayCandidates.find((v): v is string => typeof v === "string" && v.trim().length > 0);
  if (!rawSay) return null;

  const say = rawSay.trim();
  const id =
    typeof obj.id === "string" && obj.id.trim().length > 0 ? obj.id.trim() : `qa_${index + 1}`;
  const validCues = new Set(parseCues(say).cues.map((c) => c.id));

  const actions: Action[] = [];
  if (Array.isArray(obj.actions)) {
    for (const item of obj.actions) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const a = item as Record<string, unknown>;
      const op = typeof a.op === "string" ? a.op.trim() : "";
      if (!VALID_QA_OPS.has(op)) continue;

      const colorRes = StyleColorSchema.safeParse(a.color);
      const color = colorRes.success ? colorRes.data : "applied";
      const cue =
        typeof a.cue === "string" && validCues.has(a.cue.trim()) ? a.cue.trim() : undefined;
      const duration =
        typeof a.duration === "number" && Number.isFinite(a.duration) && a.duration > 0
          ? a.duration
          : undefined;

      let candidate: Record<string, unknown>;
      if (op === "focus") {
        const rawList = Array.isArray(a.targets)
          ? a.targets
          : typeof a.target === "string" && a.target.trim().length > 0
            ? [a.target.trim()]
            : fallbackObjectId
              ? [fallbackObjectId]
              : [];
        const targets = rawList
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          .map((t) => t.trim())
          .filter((t) => knownSet.has(t.split(".")[0]));
        if (targets.length === 0 && !Array.isArray(a.targets)) continue;
        const dimOpacity =
          typeof a.dimOpacity === "number" &&
          Number.isFinite(a.dimOpacity) &&
          a.dimOpacity >= 0.1 &&
          a.dimOpacity <= 0.85
            ? a.dimOpacity
            : undefined;
        candidate = {
          op,
          targets,
          ...(dimOpacity !== undefined ? { dimOpacity } : {}),
          ...(colorRes.success ? { color } : {}),
          ...(cue ? { cue } : {}),
          ...(duration ? { duration } : {}),
        };
      } else {
        const rawTarget =
          typeof a.target === "string" && a.target.trim().length > 0
            ? a.target.trim()
            : fallbackObjectId;
        if (!rawTarget || !knownSet.has(rawTarget.split(".")[0])) continue;

        candidate = {
          op,
          target: rawTarget,
          color,
          ...(cue ? { cue } : {}),
          ...(duration ? { duration } : {}),
        };

        if (op === "emphasize") {
          const rawStyle = typeof a.style === "string" ? a.style.trim() : "";
          candidate.style = VALID_EMPHASIZE_STYLES.has(rawStyle) ? rawStyle : "box";
        }

        if (op === "annotate") {
          const textVal = [a.text, a.label, a.content].find(
            (v): v is string => typeof v === "string" && v.trim().length > 0
          );
          const latexVal =
            typeof a.latex === "string" && a.latex.trim().length > 0 ? a.latex.trim() : undefined;
          if (!textVal && !latexVal) continue;
          if (textVal) candidate.text = textVal.trim();
          if (latexVal) candidate.latex = latexVal;
          if (typeof a.side === "string" && VALID_SIDES.has(a.side)) {
            candidate.side = a.side;
          }
        }
      }

      const validatedAction = ActionSchema.safeParse(candidate);
      if (validatedAction.success) {
        actions.push(validatedAction.data);
      }
    }
  }

  return {
    id,
    phase: "qa",
    layer: "qa",
    say,
    actions,
  };
}

export class LessonOrchestrator {
  constructor(
    private readonly llm: LlmClient,
    private readonly registry: FigureRegistry
  ) {}

  async run(
    input: RunLessonInput,
    callbacks: RunLessonCallbacks = {},
    signal?: AbortSignal
  ): Promise<RunLessonResult> {
    if (input.mode === "concept") {
      return this.runConcept(input, callbacks, signal);
    }

    const startedAt = Date.now();
    const tracker = createUsageTracker(startedAt, callbacks.onUsage);
    const studentLevel: StudentLevel = input.studentLevel ?? "standard";
    const hooks = this.registry.createValidationHooks();

    const hasImage = Boolean(input.imageBase64);
    let problem!: StructuredProblem;
    let solution!: Solution;
    let verification: VerificationResult = {
      passed: true,
      checkedCount: 0,
      verifiedValues: {},
      discrepancies: [],
    };
    let lastDiscrepancies: string[] | undefined;

    if (hasImage) {
      // Image problem fast-path: skip separate OCR/text-transcription parsing stage
      // and solve directly from the image while emitting structured givens for mathjs verification.
      for (let attempt = 0; attempt < 3; attempt++) {
        callbacks.onStatus?.(
          "solving",
          attempt === 0 ? "正在直接看图推导方程与求解..." : `正在看图复核修正解答（第 ${attempt + 1} 次）...`
        );
        const solved = await this.llm.completeJson(
          "vision",
          buildDirectImageSolverMessages(
            { text: input.text, imageBase64: input.imageBase64!, grade: input.grade },
            lastDiscrepancies,
            studentLevel
          ),
          DirectImageSolveSchema,
          undefined,
          signal,
          tracker.trackLlm("solving", attempt === 0 ? "看图求解" : `看图复核 #${attempt + 1}`)
        );
        problem = {
          text: (input.text ?? "").trim(),
          grade: input.grade,
          scenario: solved.scenario || "图片物理题",
          givens: solved.givens,
          unknowns: solved.unknowns,
          subQuestions: solved.subQuestions,
          domains: solved.domains,
          knowledgePoints: solved.knowledgePoints,
          figureHint: solved.figureHint,
        };
        solution = {
          approach: solved.approach,
          steps: solved.steps,
          answers: solved.answers,
          pitfalls: solved.pitfalls,
        };

        callbacks.onStatus?.("verifying", "正在用 mathjs 复算方程与数值...");
        const tVerify = Date.now();
        verification = verifySolution(problem, solution);
        tracker.recordStage(
          {
            stage: "verifying",
            label: "数值复算",
            durationMs: Date.now() - tVerify,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
          },
          false
        );
        if (verification.passed) break;
        lastDiscrepancies = verification.discrepancies;
      }
    } else {
      // 1. Parser (text-only problems)
      callbacks.onStatus?.("parsing", "正在审题、提取已知量与物理情景...");
      problem = await this.llm.completeJson(
        "lecturer",
        buildParserMessages(input),
        StructuredProblemSchema,
        undefined,
        signal,
        tracker.trackLlm("parsing", "审题")
      );

      // 2. Solver + Verifier (up to 2 retries on arithmetic discrepancy)
      for (let attempt = 0; attempt < 3; attempt++) {
        callbacks.onStatus?.(
          "solving",
          attempt === 0 ? "正在推导方程与求解..." : `正在复核修正解答（第 ${attempt + 1} 次）...`
        );
        solution = await this.llm.completeJson(
          "solver",
          buildSolverMessages(problem, lastDiscrepancies, studentLevel),
          SolutionSchema,
          undefined,
          signal,
          tracker.trackLlm("solving", attempt === 0 ? "解题推导" : `解题复核 #${attempt + 1}`)
        );

        callbacks.onStatus?.("verifying", "正在用 mathjs 复算方程与数值...");
        const tVerify = Date.now();
        verification = verifySolution(problem, solution);
        tracker.recordStage(
          {
            stage: "verifying",
            label: "数值复算",
            durationMs: Date.now() - tVerify,
            promptTokens: 0,
            completionTokens: 0,
            totalTokens: 0,
          },
          false
        );
        if (verification.passed) break;
        lastDiscrepancies = verification.discrepancies;
      }
    }

    // 3. Planner
    callbacks.onStatus?.("planning", "正在设计边画边讲的教学大纲...");
    const plan = await this.llm.completeJson(
      "lecturer",
      buildPlannerMessages(problem, solution, studentLevel),
      LessonPlanSchema,
      undefined,
      signal,
      tracker.trackLlm("planning", "教学设计")
    );

    const meta: LessonMeta = {
      grade: input.grade,
      studentLevel,
      mode: input.mode ?? "problem",
      domains: plan.domains.length > 0 ? plan.domains : problem.domains,
      knowledgePoints: problem.knowledgePoints,
      title: plan.title,
      problem,
      solution,
    };

    const board: BoardLayout = DEFAULT_BOARD_LAYOUT;
    await callbacks.onMeta?.({ title: plan.title, meta, board, verification, plan });

    // 4. Lecturer (streaming NDJSON -> validate -> optional repair -> emit)
    callbacks.onStatus?.("lecturing", "正在边画边讲...");
    const parser = new NdjsonStreamParser();
    const knownObjects = new Map<string, string>();
    const acceptedSteps: Step[] = [];

    const processCandidate = async (raw: string, parsedObj?: unknown, parseErr?: string) => {
      let step: Step | null = null;
      let errors: string[] = [];

      if (parseErr) {
        errors = [parseErr];
      } else {
        const res = StepSchema.safeParse(parsedObj);
        if (!res.success) {
          errors = res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
        } else {
          const tempKnown = new Map(knownObjects);
          const issues = validateStep(
            res.data,
            acceptedSteps.length,
            tempKnown,
            input.grade,
            hooks
          );
          const errs = issues.filter((i) => i.severity === "error");
          if (errs.length > 0) {
            errors = errs.map((e) => `${e.path}: ${e.message}`);
          } else {
            // Also verify scene geometry solves cleanly and has no severe figure overlaps
            const candidateSteps = [...acceptedSteps, res.data];
            const solved = solveSpecs(extractObjectSpecs(candidateSteps), this.registry);
            const overlaps =
              solved.errors.length === 0 ? detectStepFigureOverlaps(candidateSteps, solved) : [];
            if (solved.errors.length > 0 || overlaps.length > 0) {
              errors = [
                ...solved.errors.map((e) => `${e.objectId ?? "scene"}: ${e.message}`),
                ...overlaps.map(
                  (c) =>
                    `figure overlap: 新图元 "${c.newId}" 与已有未擦除图元 "${c.existingId}" 严重重叠，请在创建 "${c.newId}" 前加 {"op":"clearRegion","region":"figure"} 或 {"op":"erase","target":"${c.existingId}"}，或明显错开 origin 坐标`
                ),
              ];
            } else {
              step = res.data;
            }
          }
        }
      }

      if (!step && errors.length > 0) {
        try {
          const repaired = await this.llm.completeJson(
            "lecturer",
            buildRepairMessages({
              badRaw: raw,
              errors,
              knownObjects: Array.from(knownObjects.keys()),
              grade: input.grade,
              studentLevel,
            }),
            StepSchema,
            undefined,
            signal,
            tracker.trackLlm("repair", "步骤修复")
          );
          const tempKnown = new Map(knownObjects);
          const issues = validateStep(
            repaired,
            acceptedSteps.length,
            tempKnown,
            input.grade,
            hooks
          );
          const stillErrs = issues.filter((i) => i.severity === "error");
          const solved = solveSpecs(
            extractObjectSpecs([...acceptedSteps, repaired]),
            this.registry
          );
          if (stillErrs.length === 0 && solved.errors.length === 0) {
            step = repaired;
          }
        } catch {
          // Drop unrecoverable step instead of crashing whole stream
        }
      }

      if (step) {
        // Update knownObjects state
        for (const a of step.actions) {
          if (a.op === "create") knownObjects.set(a.id, a.type);
          else if (a.op === "write") knownObjects.set(a.id, "board.write");
          else if (a.op === "annotate" && a.id) knownObjects.set(a.id, "board.annotate");
        }
        acceptedSteps.push(step);
        await callbacks.onStep?.(step, acceptedSteps.length - 1);
      }
    };

    for await (const delta of this.llm.streamText(
      "lecturer",
      buildLecturerMessages({ problem, solution, plan, registry: this.registry, studentLevel }),
      signal,
      tracker.trackLlm("lecturing", "边画边讲")
    )) {
      const lines = parser.push(delta);
      for (const line of lines) {
        if (line.ok) await processCandidate(line.raw, line.value);
        else await processCandidate(line.raw, undefined, line.error);
      }
    }

    for (const line of parser.flush()) {
      if (line.ok) await processCandidate(line.raw, line.value);
      else await processCandidate(line.raw, undefined, line.error);
    }

    const layoutAudit = auditLessonLayout(
      { id: "audit", title: plan.title, meta, board, steps: acceptedSteps },
      this.registry
    );

    return {
      title: plan.title,
      meta,
      board,
      steps: acceptedSteps,
      verification,
      layoutAudit,
      usage: tracker.snapshot(),
    };
  }

  /** Dedicated pipeline for `mode: "concept"` (skips problem Solver/Verifier) */
  private async runConcept(
    input: RunLessonInput,
    callbacks: RunLessonCallbacks,
    signal?: AbortSignal
  ): Promise<RunLessonResult> {
    const startedAt = Date.now();
    const tracker = createUsageTracker(startedAt, callbacks.onUsage);
    const studentLevel: StudentLevel = input.studentLevel ?? "standard";
    const hooks = this.registry.createValidationHooks();
    const topic = (input.text ?? "").trim() || "物理核心概念";

    callbacks.onStatus?.("planning", "正在设计知识点精讲大纲（引入 → 概念 → 公式 → 误区 → 思考）...");
    const conceptPlan = await this.llm.completeJson(
      "lecturer",
      buildConceptPlanMessages(topic, input.grade, studentLevel),
      ConceptPlanSchema,
      undefined,
      signal,
      tracker.trackLlm("planning", "知识点大纲")
    );

    const meta: LessonMeta = {
      grade: input.grade,
      studentLevel,
      mode: "concept",
      domains: conceptPlan.domains,
      knowledgePoints: conceptPlan.knowledgePoints,
      title: conceptPlan.title,
    };
    const board: BoardLayout = DEFAULT_BOARD_LAYOUT;
    const verification: VerificationResult = {
      passed: true,
      checkedCount: 0,
      verifiedValues: {},
      discrepancies: [],
    };

    await callbacks.onMeta?.({
      title: conceptPlan.title,
      meta,
      board,
      verification,
      plan: {
        title: conceptPlan.title,
        domains: conceptPlan.domains,
        boardLayout: "figure-left",
        outline: conceptPlan.outline,
        checkpoints: [],
      },
    });

    callbacks.onStatus?.("lecturing", "正在边画边讲知识点...");
    const parser = new NdjsonStreamParser();
    const knownObjects = new Map<string, string>();
    const acceptedSteps: Step[] = [];

    const handleCandidate = async (raw: string, parsedObj?: unknown, parseErr?: string) => {
      let step: Step | null = null;
      let errors: string[] = [];
      if (parseErr) {
        errors = [parseErr];
      } else {
        const res = StepSchema.safeParse(parsedObj);
        if (!res.success) {
          errors = res.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
        } else {
          const issues = validateStep(res.data, acceptedSteps.length, new Map(knownObjects), input.grade, hooks);
          const errs = issues.filter((i) => i.severity === "error");
          const candidateSteps = [...acceptedSteps, res.data];
          const solved = solveSpecs(extractObjectSpecs(candidateSteps), this.registry);
          const overlaps =
            errs.length === 0 && solved.errors.length === 0
              ? detectStepFigureOverlaps(candidateSteps, solved)
              : [];
          if (errs.length === 0 && solved.errors.length === 0 && overlaps.length === 0) {
            step = res.data;
          } else {
            errors = [
              ...errs.map((e) => `${e.path}: ${e.message}`),
              ...solved.errors.map((e) => `${e.objectId ?? "scene"}: ${e.message}`),
              ...overlaps.map(
                (c) =>
                  `figure overlap: 新图元 "${c.newId}" 与已有未擦除图元 "${c.existingId}" 严重重叠，请在创建 "${c.newId}" 前加 {"op":"clearRegion","region":"figure"} 或 {"op":"erase","target":"${c.existingId}"}，或明显错开 origin 坐标`
              ),
            ];
          }
        }
      }

      if (!step && errors.length > 0) {
        try {
          const repaired = await this.llm.completeJson(
            "lecturer",
            buildRepairMessages({
              badRaw: raw,
              errors,
              knownObjects: Array.from(knownObjects.keys()),
              grade: input.grade,
              studentLevel,
            }),
            StepSchema,
            undefined,
            signal,
            tracker.trackLlm("repair", "步骤修复")
          );
          const issues = validateStep(repaired, acceptedSteps.length, new Map(knownObjects), input.grade, hooks);
          const solved = solveSpecs(extractObjectSpecs([...acceptedSteps, repaired]), this.registry);
          if (issues.filter((i) => i.severity === "error").length === 0 && solved.errors.length === 0) {
            step = repaired;
          }
        } catch {
          // skip unrecoverable step
        }
      }

      if (step) {
        for (const a of step.actions) {
          if (a.op === "create") knownObjects.set(a.id, a.type);
          else if (a.op === "write") knownObjects.set(a.id, "board.write");
          else if (a.op === "annotate" && a.id) knownObjects.set(a.id, "board.annotate");
        }
        acceptedSteps.push(step);
        await callbacks.onStep?.(step, acceptedSteps.length - 1);
      }
    };

    for await (const delta of this.llm.streamText(
      "lecturer",
      buildConceptLecturerMessages({
        topic,
        grade: input.grade,
        plan: conceptPlan,
        registry: this.registry,
        studentLevel,
      }),
      signal,
      tracker.trackLlm("lecturing", "知识点精讲")
    )) {
      for (const line of parser.push(delta)) {
        if (line.ok) await handleCandidate(line.raw, line.value);
        else await handleCandidate(line.raw, undefined, line.error);
      }
    }
    for (const line of parser.flush()) {
      if (line.ok) await handleCandidate(line.raw, line.value);
      else await handleCandidate(line.raw, undefined, line.error);
    }

    const layoutAudit = auditLessonLayout(
      { id: "audit", title: conceptPlan.title, meta, board, steps: acceptedSteps },
      this.registry
    );

    return {
      title: conceptPlan.title,
      meta,
      board,
      steps: acceptedSteps,
      verification,
      layoutAudit,
      usage: tracker.snapshot(),
    };
  }

  async answerQuestion(
    params: {
      question: string;
      objectId?: string;
      currentStepId?: string;
      problemText: string;
      solution?: Solution;
      spokenSummary: string;
      knownObjects: { id: string; type: string }[];
      grade: Grade;
      studentLevel?: StudentLevel;
    },
    onStep: (step: Step) => void | Promise<void>,
    signal?: AbortSignal,
    onUsage?: (entry: StageUsageEntry) => void
  ): Promise<Step[]> {
    const parser = new NdjsonStreamParser();
    const out: Step[] = [];
    const knownSet = new Set(params.knownObjects.map((o) => o.id));
    let rawOutput = "";

    const emitCandidate = async (val: unknown) => {
      const step = coerceQaStep(val, out.length, knownSet, params.objectId);
      if (!step) return;
      out.push(step);
      await onStep(step);
    };

    for await (const delta of this.llm.streamText(
      "qa",
      buildQaMessages(params),
      signal,
      (u) =>
        onUsage?.({
          stage: "qa",
          label: "打断提问",
          role: u.role,
          model: u.model,
          durationMs: u.durationMs,
          promptTokens: u.promptTokens,
          completionTokens: u.completionTokens,
          totalTokens: u.totalTokens,
          reasoningTokens: u.reasoningTokens,
        })
    )) {
      rawOutput += delta;
      for (const line of parser.push(delta)) {
        if (line.ok) await emitCandidate(line.value);
      }
    }
    for (const line of parser.flush()) {
      if (line.ok) await emitCandidate(line.value);
    }

    // Fallback when QA model emits pretty-printed JSON, a JSON array, or plain text
    if (out.length === 0 && rawOutput.trim().length > 0) {
      const stripped = rawOutput
        .trim()
        .replace(/^```(?:json|ndjson)?\s*\n?/i, "")
        .replace(/\n?```$/i, "")
        .trim();

      let parsedAny = false;
      try {
        const direct = JSON.parse(stripped) as unknown;
        const list = Array.isArray(direct) ? direct : [direct];
        for (const item of list) {
          const before = out.length;
          await emitCandidate(item);
          if (out.length > before) parsedAny = true;
        }
      } catch {
        const objs = extractBalancedJsonObjects(stripped);
        for (const item of objs) {
          const before = out.length;
          await emitCandidate(item);
          if (out.length > before) parsedAny = true;
        }
      }

      if (!parsedAny) {
        const plainText = stripped.replace(/\s+/g, " ").trim();
        if (plainText.length > 0) {
          const fallbackActions: Action[] =
            params.objectId && knownSet.has(params.objectId.split(".")[0])
              ? [{ op: "circle", target: params.objectId, color: "applied" }]
              : [];
          const fallbackStep: Step = {
            id: "qa_1",
            phase: "qa",
            layer: "qa",
            say: plainText,
            actions: fallbackActions,
          };
          out.push(fallbackStep);
          await onStep(fallbackStep);
        }
      }
    }

    return out;
  }
}
