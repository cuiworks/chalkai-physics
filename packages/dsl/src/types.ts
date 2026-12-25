import { z } from "zod";

export const GradeSchema = z.enum(["junior", "senior"]);
export type Grade = z.infer<typeof GradeSchema>;

export const StudentLevelSchema = z.enum(["basic", "standard", "advanced"]);
export type StudentLevel = z.infer<typeof StudentLevelSchema>;

export const STUDENT_LEVEL_META: Record<
  StudentLevel,
  { label: string; shortLabel: string; description: string }
> = {
  basic: {
    label: "基础薄弱",
    shortLabel: "基础",
    description: "放慢节奏、多用生活类比、补充前置概念并拆分计算不跳步",
  },
  standard: {
    label: "中等巩固",
    shortLabel: "中等",
    description: "标准课堂节奏，兼顾直观理解、模型规范与常规高频考点",
  },
  advanced: {
    label: "基础扎实",
    shortLabel: "拔高",
    description: "凝练主干思路，侧重物理本质、解法选择与临界变式拓展",
  },
};

export const LessonModeSchema = z.enum(["problem", "concept"]);
export type LessonMode = z.infer<typeof LessonModeSchema>;

export const PhaseSchema = z.enum([
  "read",
  "model",
  "analyze",
  "equation",
  "solve",
  "check",
  "summary",
  "pitfall",
  "checkpoint",
  "qa",
]);
export type Phase = z.infer<typeof PhaseSchema>;

export const RegionNameSchema = z.enum(["title", "figure", "derivation", "notes"]);
export type RegionName = z.infer<typeof RegionNameSchema>;

export const RectSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  w: z.number().positive().max(1),
  h: z.number().positive().max(1),
});
export type Rect = z.infer<typeof RectSchema>;

export const Vec2Schema = z.object({
  x: z.number(),
  y: z.number(),
});
export type Vec2 = z.infer<typeof Vec2Schema>;

export const BoardLayoutSchema = z.object({
  regions: z.object({
    title: RectSchema,
    figure: RectSchema,
    derivation: RectSchema,
    notes: RectSchema.optional(),
  }),
  figureWorld: z
    .object({
      width: z.number().positive(),
      height: z.number().positive(),
      origin: Vec2Schema.optional(),
    })
    .optional(),
});
export type BoardLayout = z.infer<typeof BoardLayoutSchema>;

export const DEFAULT_BOARD_LAYOUT: BoardLayout = {
  regions: {
    title: { x: 0, y: 0, w: 1, h: 0.085 },
    figure: { x: 0, y: 0.085, w: 0.54, h: 0.915 },
    derivation: { x: 0.54, y: 0.085, w: 0.46, h: 0.915 },
  },
};

export const StyleColorSchema = z.enum([
  "ink",
  "gravity",
  "normal",
  "friction",
  "tension",
  "elastic",
  "applied",
  "electric",
  "magnetic",
  "velocity",
  "acceleration",
  "highlight",
  "aux",
]);
export type StyleColor = z.infer<typeof StyleColorSchema>;

export const DirectionSchema = z.string().min(1);
export type DirectionExpr = z.infer<typeof DirectionSchema>;

export const MotionSpecSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("slide"),
    along: z.string().min(1),
    v0: z.number().default(0),
    a: z.number().default(2),
    fromAt: z.number().optional(),
    toAt: z.number().optional(),
  }),
  z.object({
    kind: z.literal("projectile"),
    v0: z.number(),
    angleDeg: z.number().default(0),
    g: z.number().default(9.8),
  }),
  z.object({
    kind: z.literal("circular"),
    center: z.string().min(1),
    r: z.number().positive(),
    omega: z.number(),
    startAngleDeg: z.number().default(0),
  }),
  z.object({
    kind: z.literal("path"),
    path: z.string().min(1),
  }),
  z.object({
    kind: z.literal("param"),
    param: z.string().min(1),
    from: z.number(),
    to: z.number(),
  }),
]);
export type MotionSpec = z.infer<typeof MotionSpecSchema>;

const ActionBase = {
  cue: z.string().min(1).optional(),
  duration: z.number().positive().optional(),
};

export const CreateActionSchema = z.object({
  ...ActionBase,
  op: z.literal("create"),
  id: z.string().min(1),
  type: z.string().min(1),
  params: z.record(z.unknown()).default({}),
  hidden: z.boolean().optional(),
});

export const DrawActionSchema = z.object({
  ...ActionBase,
  op: z.literal("draw"),
  target: z.string().min(1),
  parts: z.array(z.string()).optional(),
});

export const WriteActionSchema = z.object({
  ...ActionBase,
  op: z.literal("write"),
  id: z.string().min(1),
  region: RegionNameSchema.default("derivation"),
  latex: z.string().optional(),
  text: z.string().optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  color: StyleColorSchema.optional(),
  scale: z.number().positive().optional(),
});

export const HighlightActionSchema = z.object({
  ...ActionBase,
  op: z.literal("highlight"),
  target: z.string().min(1),
  color: StyleColorSchema.optional(),
});

export const FocusActionSchema = z.object({
  ...ActionBase,
  op: z.literal("focus"),
  targets: z.preprocess((val) => {
    if (typeof val === "string") return val.trim() ? [val.trim()] : [];
    return val;
  }, z.array(z.string().min(1)).default([])),
  dimOpacity: z.number().min(0.1).max(0.85).optional(),
  color: StyleColorSchema.optional(),
});

export const IndicateActionSchema = z.object({
  ...ActionBase,
  op: z.literal("indicate"),
  target: z.string().min(1),
  color: StyleColorSchema.optional(),
});

export const EmphasizeStyleSchema = z.enum(["box", "bar", "double-underline"]);
export type EmphasizeStyle = z.infer<typeof EmphasizeStyleSchema>;

export const EmphasizeActionSchema = z.object({
  ...ActionBase,
  op: z.literal("emphasize"),
  target: z.string().min(1),
  style: EmphasizeStyleSchema.default("box"),
  color: StyleColorSchema.optional(),
});

export const CircleActionSchema = z.object({
  ...ActionBase,
  op: z.literal("circle"),
  target: z.string().min(1),
  color: StyleColorSchema.optional(),
});

export const UnderlineActionSchema = z.object({
  ...ActionBase,
  op: z.literal("underline"),
  target: z.string().min(1),
  color: StyleColorSchema.optional(),
});

export const AnnotateActionSchema = z.object({
  ...ActionBase,
  op: z.literal("annotate"),
  id: z.string().min(1).optional(),
  target: z.string().min(1),
  text: z.string().optional(),
  latex: z.string().optional(),
  side: z.enum(["top", "bottom", "left", "right", "auto"]).optional(),
  color: StyleColorSchema.optional(),
});

export const UpdateActionSchema = z.object({
  ...ActionBase,
  op: z.literal("update"),
  target: z.string().min(1),
  params: z.record(z.unknown()),
});

export const AnimateActionSchema = z.object({
  ...ActionBase,
  op: z.literal("animate"),
  target: z.string().min(1),
  motion: MotionSpecSchema,
  show: z.array(z.enum(["trajectory", "velocity", "strobe"])).optional(),
});

export const EraseActionSchema = z.object({
  ...ActionBase,
  op: z.literal("erase"),
  target: z.string().min(1),
});

export const ClearRegionActionSchema = z.object({
  ...ActionBase,
  op: z.literal("clearRegion"),
  region: RegionNameSchema,
});

export const CameraActionSchema = z.object({
  ...ActionBase,
  op: z.literal("camera"),
  focus: z.string().min(1).optional(),
  zoom: z.number().positive().optional(),
  reset: z.boolean().optional(),
});

export const AskActionSchema = z.object({
  ...ActionBase,
  op: z.literal("ask"),
  question: z.string().min(1),
  choices: z.array(z.string()).optional(),
  answer: z.number().int().nonnegative().optional(),
  explain: z.string().optional(),
});

export const ActionSchema = z.discriminatedUnion("op", [
  CreateActionSchema,
  DrawActionSchema,
  WriteActionSchema,
  HighlightActionSchema,
  FocusActionSchema,
  IndicateActionSchema,
  EmphasizeActionSchema,
  CircleActionSchema,
  UnderlineActionSchema,
  AnnotateActionSchema,
  UpdateActionSchema,
  AnimateActionSchema,
  EraseActionSchema,
  ClearRegionActionSchema,
  CameraActionSchema,
  AskActionSchema,
]);
export type Action = z.infer<typeof ActionSchema>;

function normalizeRawAction(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;

  if (obj.op === "ask") {
    let changed = false;
    const next: Record<string, unknown> = { ...obj };

    if (next.choices === undefined && next.options !== undefined) {
      if (Array.isArray(next.options)) {
        const mapped = next.options
          .map((item) => (typeof item === "string" ? item.trim() : String(item ?? "").trim()))
          .filter((s) => s.length > 0);
        if (mapped.length > 0) {
          next.choices = mapped;
          changed = true;
        }
      } else if (next.options && typeof next.options === "object") {
        const mapped = Object.values(next.options as Record<string, unknown>)
          .map((item) => (typeof item === "string" ? item.trim() : String(item ?? "").trim()))
          .filter((s) => s.length > 0);
        if (mapped.length > 0) {
          next.choices = mapped;
          changed = true;
        }
      }
    }

    if (next.explain === undefined) {
      const altExplain = [next.explanation, next.analysis, next.reason].find(
        (v): v is string => typeof v === "string" && v.trim().length > 0
      );
      if (altExplain) {
        next.explain = altExplain.trim();
        changed = true;
      }
    }

    const rawAnswer =
      next.answer ?? next.correctAnswer ?? next.correctIndex ?? next.correct;
    if (rawAnswer !== undefined) {
      if (typeof rawAnswer === "string") {
        const trimmed = rawAnswer.trim();
        if (/^[A-Fa-f]$/.test(trimmed)) {
          next.answer = trimmed.toUpperCase().charCodeAt(0) - 65;
          changed = true;
        } else if (/^\d+$/.test(trimmed)) {
          next.answer = Number(trimmed);
          changed = true;
        }
      } else if (next.answer === undefined && typeof rawAnswer === "number") {
        next.answer = rawAnswer;
        changed = true;
      }
    }

    return changed ? next : raw;
  }

  if (obj.op === "focus" && obj.targets === undefined && typeof obj.target === "string") {
    const t = obj.target.trim();
    return { ...obj, targets: t ? [t] : [] };
  }

  return raw;
}

function normalizeRawStep(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.actions)) return raw;
  let anyChanged = false;
  const actions = obj.actions.map((a) => {
    const norm = normalizeRawAction(a);
    if (norm !== a) anyChanged = true;
    return norm;
  });
  return anyChanged ? { ...obj, actions } : raw;
}

const RawStepSchema = z.object({
  id: z.string().min(1),
  phase: PhaseSchema,
  say: z.string(),
  actions: z.array(ActionSchema).default([]),
  layer: z.enum(["main", "qa"]).optional(),
});

export const StepSchema = z.preprocess(normalizeRawStep, RawStepSchema);
export type Step = z.output<typeof StepSchema>;

/**
 * Resilient optional number for LLM-generated JSON:
 * - accepts finite numbers
 * - coerces pure numeric strings like "30" or "3.14"
 * - gracefully maps non-numeric strings ("静止", "√3", "未知"), empty strings, or null to undefined
 */
const LooseOptionalNumber = z.preprocess((val) => {
  if (val === null || val === undefined || val === "") return undefined;
  if (typeof val === "number") return Number.isFinite(val) ? val : undefined;
  if (typeof val === "string") {
    const cleaned = val.trim().replace(/[°℃%]$/, "");
    if (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(cleaned)) {
      const n = Number(cleaned);
      return Number.isFinite(n) ? n : undefined;
    }
    return undefined;
  }
  return undefined;
}, z.number().optional());

const LooseOptionalString = z.preprocess(
  (val) => (val === null || val === "" ? undefined : typeof val === "number" ? String(val) : val),
  z.string().optional()
);

export const StructuredProblemSchema = z.object({
  text: z.string(),
  grade: GradeSchema,
  scenario: z.string(),
  givens: z
    .array(
      z.object({
        symbol: z.string(),
        value: LooseOptionalNumber,
        unit: LooseOptionalString,
        desc: z.string().default(""),
      })
    )
    .default([]),
  unknowns: z
    .array(
      z.object({
        symbol: z.string(),
        unit: LooseOptionalString,
        desc: z.string().default(""),
      })
    )
    .default([]),
  subQuestions: z.array(z.string()).default([]),
  domains: z.array(z.string()).default([]),
  knowledgePoints: z.array(z.string()).default([]),
  figureHint: LooseOptionalString,
});
export type StructuredProblem = z.infer<typeof StructuredProblemSchema>;

export const SolutionAnswerKindSchema = z.enum(["numeric", "choice", "text"]);
export type SolutionAnswerKind = z.infer<typeof SolutionAnswerKindSchema>;

export const SolutionAnswerSchema = z.object({
  subQuestion: z.coerce.number().int().positive().default(1),
  kind: SolutionAnswerKindSchema.optional(),
  symbol: z.string(),
  expr: z.string().default(""),
  value: LooseOptionalNumber,
  unit: LooseOptionalString,
});
export type SolutionAnswer = z.infer<typeof SolutionAnswerSchema>;

export const SolutionSchema = z.object({
  approach: z.string(),
  steps: z.array(
    z.object({
      id: z.string(),
      reasoning: z.string(),
      equations: z.array(z.string()).default([]),
      equationsExpr: z.array(z.string()).default([]),
    })
  ),
  answers: z.array(SolutionAnswerSchema),
  pitfalls: z.array(z.string()).default([]),
});
export type Solution = z.infer<typeof SolutionSchema>;

export const LessonMetaSchema = z.object({
  grade: GradeSchema,
  studentLevel: StudentLevelSchema.default("standard"),
  mode: LessonModeSchema.default("problem"),
  domains: z.array(z.string()).default(["mechanics"]),
  knowledgePoints: z.array(z.string()).default([]),
  title: z.string().optional(),
  problem: StructuredProblemSchema.optional(),
  solution: SolutionSchema.optional(),
});
export type LessonMeta = z.infer<typeof LessonMetaSchema>;

export const LessonSchema = z.object({
  id: z.string().min(1),
  title: z.string().optional(),
  meta: LessonMetaSchema,
  board: BoardLayoutSchema.default(DEFAULT_BOARD_LAYOUT),
  steps: z.array(StepSchema).min(1),
});
export type Lesson = z.infer<typeof LessonSchema>;

export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
}

export interface StepTiming {
  stepId: string;
  offsetMs: number;
  durationMs: number;
  cueTimesMs: Record<string, number>;
  words: WordTiming[];
  plainText: string;
}

export interface StageUsageEntry {
  stage: string;
  label: string;
  role?: string;
  model?: string;
  durationMs: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens?: number;
}

export interface LessonUsageMetrics {
  totalDurationMs: number;
  ttfsMs?: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  reasoningTokens: number;
  llmCalls: number;
  ttsDurationMs: number;
  ttsSteps: number;
  cached?: boolean;
  stages: StageUsageEntry[];
}
