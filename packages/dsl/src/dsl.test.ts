import { describe, it, expect } from "vitest";
import {
  parseCues,
  estimateStepTiming,
  validateLesson,
  StepSchema,
  StructuredProblemSchema,
  StudentLevelSchema,
  LessonMetaSchema,
  formatSolutionAnswers,
  hasMeaningfulNumericVerification,
} from "./index.js";

describe("@chalkai-physics/dsl", () => {
  it("extracts cues and strips markers cleanly", () => {
    const res = parseCues("重力[[g]]向下，支持力[[n]]垂直斜面。");
    expect(res.plainText).toBe("重力向下，支持力垂直斜面。");
    expect(res.cues).toEqual([
      { id: "g", charIndex: 2 },
      { id: "n", charIndex: 8 },
    ]);
    expect(res.duplicates).toEqual([]);
  });

  it("detects duplicate cues and unreferenced cues", () => {
    const res = validateLesson({
      id: "bad-cue",
      meta: { grade: "senior", mode: "problem", domains: ["mechanics"], knowledgePoints: [] },
      steps: [
        {
          id: "s1",
          phase: "model",
          say: "画斜面[[c1]]再画[[c1]]还有[[unused]]",
          actions: [{ op: "write", id: "w1", region: "derivation", text: "ok", cue: "missing" }],
        },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.message.includes('Duplicate cue "[[c1]]"'))).toBe(true);
    expect(res.errors.some((e) => e.message.includes('cue "missing"'))).toBe(true);
    expect(res.warnings.some((w) => w.message.includes('Cue "[[unused]]"'))).toBe(true);
  });

  it("rejects referencing an object before it is created", () => {
    const res = validateLesson({
      id: "bad-ref",
      meta: { grade: "senior", mode: "problem", domains: ["mechanics"], knowledgePoints: [] },
      steps: [
        {
          id: "s1",
          phase: "model",
          say: "画斜面[[c1]]",
          actions: [{ op: "draw", target: "slope", cue: "c1" }],
        },
      ],
    });
    expect(res.valid).toBe(false);
    expect(res.errors[0].message).toContain('Target "slope"');
  });

  it("estimates monotonic word and cue timings", () => {
    const timing = estimateStepTiming({ id: "s1", say: "先画[[c1]]斜面，再画[[c2]]物块。" }, 1000);
    expect(timing.offsetMs).toBe(1000);
    expect(timing.cueTimesMs.c1).toBeGreaterThan(0);
    expect(timing.cueTimesMs.c2).toBeGreaterThan(timing.cueTimesMs.c1);
    expect(timing.durationMs).toBeGreaterThan(timing.cueTimesMs.c2);
    expect(timing.words.length).toBe(timing.plainText.length);
  });

  it("coerces stringified numbers and tolerates symbolic strings or nulls in StructuredProblem", () => {
    const parsed = StructuredProblemSchema.parse({
      text: "某物理题",
      grade: "senior",
      scenario: "斜面",
      givens: [
        { symbol: "m", value: "2.5", unit: "kg", desc: "质量" },
        { symbol: "theta", value: "30°", unit: "deg", desc: "倾角" },
        { symbol: "mu", value: "√3/3", unit: null, desc: "动摩擦因数" },
        { symbol: "state", value: "静止", unit: "", desc: "状态" },
      ],
      figureHint: null,
    });
    expect(parsed.givens[0].value).toBe(2.5);
    expect(parsed.givens[1].value).toBe(30);
    expect(parsed.givens[2].value).toBeUndefined();
    expect(parsed.givens[2].unit).toBeUndefined();
    expect(parsed.givens[3].value).toBeUndefined();
    expect(parsed.figureHint).toBeUndefined();
  });

  it("defaults studentLevel to standard for legacy LessonMeta and validates explicit levels", () => {
    const legacy = LessonMetaSchema.parse({ grade: "senior" });
    expect(legacy.studentLevel).toBe("standard");

    const basic = LessonMetaSchema.parse({ grade: "junior", studentLevel: "basic" });
    expect(basic.studentLevel).toBe("basic");

    expect(StudentLevelSchema.safeParse("advanced").success).toBe(true);
    expect(StudentLevelSchema.safeParse("invalid").success).toBe(false);
  });

  it("formats explicit and legacy multiple-choice answers cleanly without misclassifying physics quantities", () => {
    // 1. Explicit choice kind
    const explicit = formatSolutionAnswers([
      { subQuestion: 1, kind: "choice", symbol: "答案", expr: "BD" },
    ]);
    expect(explicit).toEqual([
      {
        subQuestion: 1,
        showSubIndex: false,
        kind: "choice",
        label: "正确选项",
        display: "B、D",
        choices: ["B", "D"],
      },
    ]);

    // 2. Legacy ordinal encoding (B = 2, D = 4)
    const legacyOrdinal = [
      { subQuestion: 1, symbol: "B", expr: "2", value: 2 },
      { subQuestion: 1, symbol: "D", expr: "4", value: 4 },
    ];
    expect(formatSolutionAnswers(legacyOrdinal)).toEqual([
      {
        subQuestion: 1,
        showSubIndex: false,
        kind: "choice",
        label: "正确选项",
        display: "B、D",
        choices: ["B", "D"],
      },
    ]);
    expect(
      hasMeaningfulNumericVerification(legacyOrdinal, {
        checkedCount: 2,
        verifiedValues: { B: 2, D: 4 },
      })
    ).toBe(false);

    // 3. Legacy boolean encoding (B = 1, D = 1)
    expect(
      formatSolutionAnswers([
        { subQuestion: 1, symbol: "B", expr: "1", value: 1 },
        { subQuestion: 1, symbol: "D", expr: "1", value: 1 },
      ])
    ).toEqual([
      {
        subQuestion: 1,
        showSubIndex: false,
        kind: "choice",
        label: "正确选项",
        display: "B、D",
        choices: ["B", "D"],
      },
    ]);

    // 4. Legacy "选项B" with unit "选项序号"
    expect(
      formatSolutionAnswers([
        { subQuestion: 1, symbol: "选项B", expr: "g * sin(theta)", value: 2, unit: "选项序号" },
      ])
    ).toEqual([
      {
        subQuestion: 1,
        showSubIndex: false,
        kind: "choice",
        label: "正确选项",
        display: "B",
        choices: ["B"],
      },
    ]);

    // 5. Real physics quantities with letters B / F must remain numeric
    const numeric = [
      { subQuestion: 1, symbol: "B", expr: "0.8", value: 0.8, unit: "T" },
      { subQuestion: 2, symbol: "F", expr: "B * I * L", value: 2, unit: "N" },
    ];
    expect(formatSolutionAnswers(numeric)).toEqual([
      { subQuestion: 1, showSubIndex: true, kind: "numeric", label: "B", display: "0.8 T" },
      { subQuestion: 2, showSubIndex: true, kind: "numeric", label: "F", display: "2 N" },
    ]);
    expect(hasMeaningfulNumericVerification(numeric, { checkedCount: 2 })).toBe(true);
  });

  it("validates focus, indicate, and emphasize actions and catches unknown targets", () => {
    const valid = validateLesson({
      id: "attention-ok",
      meta: { grade: "senior", mode: "concept", domains: ["optics"], knowledgePoints: [] },
      steps: [
        {
          id: "s1",
          phase: "equation",
          say: "[[w1]]写出临界角公式，[[f1]]聚焦它，[[i1]]闪一下，[[e1]]框出核心结论。",
          actions: [
            { op: "write", id: "eq1", region: "derivation", latex: "\\sin C = 1/n", cue: "w1" },
            { op: "focus", targets: ["eq1"], dimOpacity: 0.28, cue: "f1" },
            { op: "indicate", target: "eq1", color: "elastic", cue: "i1" },
            { op: "emphasize", target: "eq1", style: "double-underline", color: "elastic", cue: "e1" },
          ],
        },
        {
          id: "s2",
          phase: "summary",
          say: "[[f2]]解除聚焦。",
          actions: [{ op: "focus", targets: [], cue: "f2" }],
        },
      ],
    });
    expect(valid.valid).toBe(true);
    expect(valid.errors).toEqual([]);

    const bad = validateLesson({
      id: "attention-bad",
      meta: { grade: "senior", mode: "concept", domains: ["optics"], knowledgePoints: [] },
      steps: [
        {
          id: "s1",
          phase: "analyze",
          say: "[[c1]]测试引用校验",
          actions: [
            { op: "focus", targets: ["missing_obj"], cue: "c1" },
            { op: "indicate", target: "missing_part.ray", cue: "c1" },
            { op: "emphasize", target: "missing_eq", style: "bar", cue: "c1" },
          ],
        },
      ],
    });
    expect(bad.valid).toBe(false);
    expect(bad.errors).toHaveLength(3);
    expect(bad.errors[0].message).toContain('Focus target "missing_obj"');
    expect(bad.errors[1].message).toContain('Target "missing_part.ray"');
    expect(bad.errors[2].message).toContain('Target "missing_eq"');
  });

  it("normalizes common LLM synonym keys on ask (options/explanation/letter answer) and focus (target)", () => {
    const step = StepSchema.parse({
      id: "s21",
      phase: "checkpoint",
      say: "物体距凸透镜 15 cm，成什么像？[[q]]",
      actions: [
        { op: "focus", target: "lens", cue: "q" },
        {
          op: "ask",
          question: "用焦距 f = 10 cm 的凸透镜，u = 15 cm，成的像是？",
          options: ["倒立缩小的实像", "倒立放大的实像", "正立放大的虚像"],
          correctAnswer: "B",
          explanation: "f < u < 2f 时成倒立、放大的实像。",
          cue: "q",
        },
      ],
    });

    expect(step.actions[0]).toEqual({ op: "focus", targets: ["lens"], cue: "q" });
    expect(step.actions[1]).toEqual({
      op: "ask",
      question: "用焦距 f = 10 cm 的凸透镜，u = 15 cm，成的像是？",
      choices: ["倒立缩小的实像", "倒立放大的实像", "正立放大的虚像"],
      answer: 1,
      explain: "f < u < 2f 时成倒立、放大的实像。",
      cue: "q",
    });
  });
});
