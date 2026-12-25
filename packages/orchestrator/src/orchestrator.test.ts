import { describe, it, expect } from "vitest";
import { z } from "zod";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";
import { FigureRegistry, type FigurePlugin } from "@chalkai-physics/board-engine";
import {
  buildThinkingParams,
  LessonOrchestrator,
  loadLlmConfig,
  NdjsonStreamParser,
  parseThinkingLevel,
  verifySolution,
  type JsonSchemaSpec,
  type LlmClient,
  type LlmRole,
  type LlmUsageCallback,
} from "./index.js";

const stubInclinePlugin: FigurePlugin = {
  type: "mech.incline",
  pack: "mechanics",
  grade: ["junior", "senior"],
  params: z.object({ angleDeg: z.number().default(30), length: z.number().default(6) }),
  doc: { summary: "斜面", example: {}, anchors: { surface: "斜面" } },
  resolve: () => ({ bbox: { minX: 0, minY: 0, maxX: 6, maxY: 3 }, data: {} }),
  anchors: () => ({ center: { kind: "point", pos: { x: 3, y: 1 } } }),
  parts: () => [],
};

describe("@chalkai-physics/orchestrator", () => {
  it("parses chunked NDJSON with markdown fences cleanly", () => {
    const parser = new NdjsonStreamParser();
    const out1 = parser.push('```ndjson\n{"id":"s1","a":1}\n{"id":');
    expect(out1.length).toBe(1);
    expect(out1[0].ok && (out1[0].value as { id: string }).id).toBe("s1");

    const out2 = parser.push('"s2","a":2}\n```\n');
    expect(out2.length).toBe(1);
    expect(out2[0].ok && (out2[0].value as { id: string }).id).toBe("s2");
    expect(parser.flush()).toEqual([]);
  });

  it("verifies physics numerical answers via mathjs and catches arithmetic errors", () => {
    const problem = {
      text: "m=2kg, theta=30deg, g=10",
      grade: "senior" as const,
      scenario: "block on incline",
      givens: [
        { symbol: "m", value: 2, unit: "kg", desc: "mass" },
        { symbol: "theta", value: 30, unit: "deg", desc: "angle" },
        { symbol: "g", value: 10, unit: "m/s^2", desc: "gravity" },
      ],
      unknowns: [{ symbol: "f", unit: "N", desc: "friction" }],
      subQuestions: ["find f"],
      domains: ["mechanics"],
      knowledgePoints: [],
    };

    const right = verifySolution(problem, {
      approach: "equilibrium",
      steps: [{ id: "1", reasoning: "eq", equations: ["f=mg\\sin\\theta"], equationsExpr: ["f = m * g * sin(theta)"] }],
      answers: [{ subQuestion: 1, symbol: "f", expr: "m * g * sin(theta)", value: 10, unit: "N" }],
      pitfalls: [],
    });
    expect(right.passed).toBe(true);
    expect(right.verifiedValues.f).toBeCloseTo(10, 4);

    const wrong = verifySolution(problem, {
      approach: "equilibrium",
      steps: [{ id: "1", reasoning: "eq", equations: ["f=mg\\sin\\theta"], equationsExpr: ["f = m * g * sin(theta)"] }],
      answers: [{ subQuestion: 1, symbol: "f", expr: "m * g * sin(theta)", value: 17.32, unit: "N" }],
      pitfalls: [],
    });
    expect(wrong.passed).toBe(false);
    expect(wrong.discrepancies[0]).toContain("不一致");
  });

  it("orchestrates Parser -> Solver(retry) -> Verifier -> Planner -> Lecturer + auto-repairs bad step", async () => {
    const registry = new FigureRegistry().register([stubInclinePlugin]);
    let solverCalls = 0;
    let repairCalls = 0;

    const mockLlm: LlmClient = {
      isConfigured: () => true,
      async completeJson<S extends z.ZodTypeAny>(
        role: LlmRole,
        messages: ChatCompletionMessageParam[],
        schema: S
      ): Promise<z.output<S>> {
        const sys = String(messages[0]?.content ?? "");
        if (sys.includes("审题")) {
          return schema.parse({
            text: "m=2kg 静止在 30° 斜面上",
            grade: "senior",
            scenario: "斜面静止物块",
            givens: [
              { symbol: "m", value: 2, unit: "kg", desc: "质量" },
              { symbol: "theta", value: 30, unit: "deg", desc: "倾角" },
            ],
            unknowns: [{ symbol: "f", unit: "N", desc: "静摩擦力" }],
            subQuestions: ["求 f"],
            domains: ["mechanics"],
            knowledgePoints: ["受力分析"],
          });
        }
        if (role === "solver") {
          solverCalls += 1;
          return schema.parse({
            approach: "正交分解平衡",
            steps: [
              {
                id: "sol1",
                reasoning: "沿斜面平衡",
                equations: ["f = mg\\sin\\theta"],
                equationsExpr: ["f = m * g * sin(theta)"],
              },
            ],
            answers: [
              {
                subQuestion: 1,
                symbol: "f",
                expr: "m * g * sin(theta)",
                value: solverCalls === 1 ? 99 : 10, // First call intentionally wrong to trigger Verifier retry!
                unit: "N",
              },
            ],
            pitfalls: ["不要套滑动摩擦公式"],
          });
        }
        if (sys.includes("教学设计师")) {
          return schema.parse({
            title: "斜面平衡测试课",
            domains: ["mechanics"],
            boardLayout: "figure-left",
            outline: [
              { phase: "model", goal: "画斜面和物块" },
              { phase: "equation", goal: "列方程" },
            ],
            checkpoints: [],
          });
        }
        // Repair call
        repairCalls += 1;
        return schema.parse({
          id: "s2",
          phase: "equation",
          say: "列式[[e1]]",
          actions: [{ op: "write", id: "eq1", region: "derivation", latex: "f=mg\\sin\\theta", cue: "e1" }],
        });
      },
      async *streamText() {
        yield '{"id":"s1","phase":"model","say":"画斜面[[c1]]","actions":[{"op":"create","id":"slope","type":"mech.incline","params":{"angleDeg":30,"length":6},"cue":"c1"}]}\n';
        // Intentionally bad step (missing cue in say) to test Repair!
        yield '{"id":"s2","phase":"equation","say":"列式","actions":[{"op":"write","id":"eq1","region":"derivation","latex":"f=mg\\\\sin\\\\theta","cue":"missing_cue"}]}\n';
      },
    };

    const orch = new LessonOrchestrator(mockLlm, registry);
    const streamedSteps: string[] = [];
    const result = await orch.run(
      { text: "m=2kg 静止在 30° 斜面求静摩擦力", grade: "senior" },
      { onStep: (s) => { streamedSteps.push(s.id); } }
    );

    expect(solverCalls).toBe(2);
    expect(repairCalls).toBe(1);
    expect(result.verification.passed).toBe(true);
    expect(result.layoutAudit.sceneErrors).toBe(0);
    expect(streamedSteps).toEqual(["s1", "s2"]);
  });

  it("runs dedicated concept mode without invoking problem Solver", async () => {
    const registry = new FigureRegistry().register([stubInclinePlugin]);
    let solverInvoked = false;

    const mockLlm: LlmClient = {
      isConfigured: () => true,
      async completeJson<S extends z.ZodTypeAny>(role: LlmRole, _m: ChatCompletionMessageParam[], schema: S): Promise<z.output<S>> {
        if (role === "solver") solverInvoked = true;
        return schema.parse({
          title: "牛顿第二定律精讲",
          domains: ["mechanics"],
          knowledgePoints: ["牛顿第二定律"],
          conceptSummary: "合力决定加速度",
          keyFormulas: ["F=ma"],
          commonMisconceptions: ["力是维持运动的原因"],
          outline: [
            { phase: "read", goal: "引入" },
            { phase: "model", goal: "建模" },
            { phase: "equation", goal: "公式" },
          ],
        });
      },
      async *streamText() {
        yield '{"id":"c1","phase":"model","say":"先看模型[[m1]]","actions":[{"op":"create","id":"slope","type":"mech.incline","params":{"angleDeg":30,"length":6},"cue":"m1"}]}\n';
        yield '{"id":"c2","phase":"equation","say":"核心公式[[e1]]","actions":[{"op":"write","id":"eq1","region":"derivation","latex":"F=ma","cue":"e1"}]}\n';
      },
    };

    const orch = new LessonOrchestrator(mockLlm, registry);
    const res = await orch.run({ text: "牛顿第二定律", grade: "senior", mode: "concept" });
    expect(solverInvoked).toBe(false);
    expect(res.meta.mode).toBe("concept");
    expect(res.meta.studentLevel).toBe("standard");
    expect(res.steps.length).toBe(2);
    expect(res.layoutAudit.passed).toBe(true);
  });

  it("propagates studentLevel into solver, planner, lecturer, and QA prompts", async () => {
    const registry = new FigureRegistry().register([stubInclinePlugin]);
    const capturedPrompts: { stage: string; sys: string }[] = [];

    const mockLlm: LlmClient = {
      isConfigured: () => true,
      async completeJson<S extends z.ZodTypeAny>(
        role: LlmRole,
        messages: ChatCompletionMessageParam[],
        schema: S
      ): Promise<z.output<S>> {
        const sys = String(messages[0]?.content ?? "");
        if (sys.includes("审题")) {
          capturedPrompts.push({ stage: "parser", sys });
          return schema.parse({
            text: "m=2kg 静止在 30° 斜面上",
            grade: "senior",
            scenario: "斜面静止物块",
            givens: [
              { symbol: "m", value: 2, unit: "kg", desc: "质量" },
              { symbol: "theta", value: 30, unit: "deg", desc: "倾角" },
            ],
            unknowns: [{ symbol: "f", unit: "N", desc: "静摩擦力" }],
            subQuestions: ["求 f"],
            domains: ["mechanics"],
            knowledgePoints: ["受力分析"],
          });
        }
        if (role === "solver") {
          capturedPrompts.push({ stage: "solver", sys });
          return schema.parse({
            approach: "分步受力分析",
            steps: [
              {
                id: "sol1",
                reasoning: "沿斜面方向平衡",
                equations: ["f = mg\\sin\\theta"],
                equationsExpr: ["f = m * g * sin(theta)"],
              },
            ],
            answers: [{ subQuestion: 1, symbol: "f", expr: "m * g * sin(theta)", value: 10, unit: "N" }],
            pitfalls: ["方向画反"],
          });
        }
        capturedPrompts.push({ stage: "planner", sys });
        return schema.parse({
          title: "斜面静摩擦基础讲解",
          domains: ["mechanics"],
          boardLayout: "figure-left",
          outline: [
            { phase: "read", goal: "生活类比引入" },
            { phase: "model", goal: "画斜面和物块" },
            { phase: "equation", goal: "列方程" },
          ],
          checkpoints: [],
        });
      },
      async *streamText(role: LlmRole, messages: ChatCompletionMessageParam[]) {
        const sys = String(messages[0]?.content ?? "");
        capturedPrompts.push({ stage: role, sys });
        if (role === "qa") {
          yield '{"id":"qa1","phase":"qa","layer":"qa","say":"想象你在滑梯上，摩擦力拉住你不往下滑。明白了吗？我们继续讲。","actions":[]}\n';
          return;
        }
        yield '{"id":"s1","phase":"model","say":"画斜面[[c1]]","actions":[{"op":"create","id":"slope","type":"mech.incline","params":{"angleDeg":30,"length":6},"cue":"c1"}]}\n';
      },
    };

    const orch = new LessonOrchestrator(mockLlm, registry);
    const res = await orch.run({
      text: "m=2kg 静止在 30° 斜面求静摩擦力",
      grade: "senior",
      studentLevel: "basic",
    });

    expect(res.meta.studentLevel).toBe("basic");
    expect(capturedPrompts.find((p) => p.stage === "solver")?.sys).toContain("基础薄弱");
    expect(capturedPrompts.find((p) => p.stage === "planner")?.sys).toContain("7~9 步");
    expect(capturedPrompts.find((p) => p.stage === "lecturer")?.sys).toContain("彻底听懂、不跳步");

    await orch.answerQuestion(
      {
        question: "为什么摩擦力朝上？",
        problemText: "m=2kg 静止在 30° 斜面上",
        spokenSummary: "画斜面",
        knownObjects: [{ id: "slope", type: "mech.incline" }],
        grade: "senior",
        studentLevel: "basic",
      },
      () => {}
    );
    expect(capturedPrompts.find((p) => p.stage === "qa")?.sys).toContain("切忌直接复读原公式");
  });

  it("aggregates token usage and stage latencies across pipeline and QA calls", async () => {
    const registry = new FigureRegistry().register([stubInclinePlugin]);

    const mockLlm: LlmClient = {
      isConfigured: () => true,
      async completeJson<S extends z.ZodTypeAny>(
        role: LlmRole,
        messages: ChatCompletionMessageParam[],
        schema: S,
        _spec?: JsonSchemaSpec,
        _signal?: AbortSignal,
        onUsage?: LlmUsageCallback
      ): Promise<z.output<S>> {
        const sys = String(messages[0]?.content ?? "");
        onUsage?.({
          role,
          model: "test-model",
          durationMs: 120,
          promptTokens: 100,
          completionTokens: 50,
          totalTokens: 150,
          reasoningTokens: role === "solver" ? 30 : undefined,
        });
        if (sys.includes("审题")) {
          return schema.parse({
            text: "m=2kg 静止在 30° 斜面上",
            grade: "senior",
            scenario: "斜面静止物块",
            givens: [{ symbol: "m", value: 2, unit: "kg", desc: "质量" }],
            unknowns: [{ symbol: "f", unit: "N", desc: "静摩擦力" }],
            subQuestions: ["求 f"],
            domains: ["mechanics"],
            knowledgePoints: ["受力分析"],
          });
        }
        if (role === "solver") {
          return schema.parse({
            approach: "受力平衡",
            steps: [
              {
                id: "sol1",
                reasoning: "沿斜面平衡",
                equations: ["f = mg\\sin\\theta"],
                equationsExpr: ["f = 10"],
              },
            ],
            answers: [{ subQuestion: 1, symbol: "f", expr: "10", value: 10, unit: "N" }],
            pitfalls: [],
          });
        }
        return schema.parse({
          title: "用量测试课",
          domains: ["mechanics"],
          boardLayout: "figure-left",
          outline: [
            { phase: "model", goal: "画斜面" },
            { phase: "solve", goal: "求解" },
          ],
          checkpoints: [],
        });
      },
      async *streamText(role: LlmRole, _messages, _signal, onUsage) {
        if (role === "qa") {
          yield '{"id":"qa1","phase":"qa","layer":"qa","say":"因为有下滑趋势。明白了吗？我们继续讲。","actions":[]}\n';
          onUsage?.({
            role: "qa",
            model: "test-qa-model",
            durationMs: 90,
            promptTokens: 80,
            completionTokens: 40,
            totalTokens: 120,
          });
          return;
        }
        yield '{"id":"s1","phase":"model","say":"画斜面[[c1]]","actions":[{"op":"create","id":"slope","type":"mech.incline","params":{"angleDeg":30,"length":6},"cue":"c1"}]}\n';
        onUsage?.({
          role: "lecturer",
          model: "test-stream-model",
          durationMs: 260,
          promptTokens: 200,
          completionTokens: 140,
          totalTokens: 340,
        });
      },
    };

    const orch = new LessonOrchestrator(mockLlm, registry);
    let usageUpdates = 0;
    const res = await orch.run(
      { text: "m=2kg 静止在 30° 斜面", grade: "senior" },
      { onUsage: () => { usageUpdates += 1; } }
    );

    expect(usageUpdates).toBeGreaterThanOrEqual(4);
    expect(res.usage.llmCalls).toBe(4);
    expect(res.usage.promptTokens).toBe(500);
    expect(res.usage.completionTokens).toBe(290);
    expect(res.usage.totalTokens).toBe(790);
    expect(res.usage.reasoningTokens).toBe(30);
    expect(res.usage.stages.some((s) => s.stage === "lecturing")).toBe(true);

    let qaTokens = 0;
    await orch.answerQuestion(
      {
        question: "为什么？",
        problemText: "m=2kg",
        spokenSummary: "画斜面",
        knownObjects: [{ id: "slope", type: "mech.incline" }],
        grade: "senior",
      },
      () => {},
      undefined,
      (entry) => {
        qaTokens = entry.totalTokens;
      }
    );
    expect(qaTokens).toBe(120);
  });

  it("parses LLM_THINKING_LEVEL env vars and maps provider-specific thinking params", () => {
    expect(parseThinkingLevel(undefined)).toBeUndefined();
    expect(parseThinkingLevel("default")).toBeUndefined();
    expect(parseThinkingLevel("off")).toBe("off");
    expect(parseThinkingLevel("NONE")).toBe("off");
    expect(parseThinkingLevel("Low")).toBe("low");
    expect(parseThinkingLevel("HIGH")).toBe("high");

    const cfg = loadLlmConfig({
      LLM_THINKING_LEVEL: "low",
      LLM_THINKING_LEVEL_SOLVER: "high",
      LLM_THINKING_LEVEL_QA: "off",
      LLM_THINKING_LEVEL_VISION: "default",
    });
    expect(cfg.thinkingLevels).toEqual({
      solver: "high",
      lecturer: "low",
      qa: "off",
      vision: undefined,
    });

    // DashScope / Qwen mapping
    expect(
      buildThinkingParams("off", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3.7-plus")
    ).toEqual({ enable_thinking: false });
    expect(
      buildThinkingParams("medium", "https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3.7-plus")
    ).toEqual({ enable_thinking: true, thinking_budget: 4096 });

    // Volcengine Ark mapping
    expect(
      buildThinkingParams("off", "https://ark.cn-beijing.volces.com/api/v3", "doubao-seed-2.0")
    ).toEqual({ thinking: { type: "disabled" } });
    expect(
      buildThinkingParams("high", "https://ark.cn-beijing.volces.com/api/v3", "doubao-seed-2.0")
    ).toEqual({ thinking: { type: "enabled" }, reasoning_effort: "high" });

    // Standard OpenAI-compatible mapping
    expect(buildThinkingParams("low", "https://api.openai.com/v1", "o4-mini")).toEqual({
      reasoning_effort: "low",
    });
    expect(buildThinkingParams("off", "https://api.openai.com/v1", "gpt-5")).toEqual({
      reasoning_effort: "none",
    });
    expect(buildThinkingParams(undefined, "https://api.openai.com/v1", "gpt-5")).toEqual({});
  });

  it("coerces imperfect QA outputs (missing id, invalid color, multiline JSON, plain text) instead of dropping them", async () => {
    const registry = new FigureRegistry().register([stubInclinePlugin]);
    const runWithStream = async (chunks: string[]) => {
      const mockLlm: LlmClient = {
        isConfigured: () => true,
        completeJson: async () => {
          throw new Error("not used");
        },
        async *streamText() {
          for (const c of chunks) yield c;
        },
      };
      const orch = new LessonOrchestrator(mockLlm, registry);
      const emitted: unknown[] = [];
      const steps = await orch.answerQuestion(
        {
          question: "0到M是多少米呢？",
          objectId: "wave",
          problemText: "波形图中波长为 4m，M 点位于半个波长处",
          spokenSummary: "画出波形",
          knownObjects: [{ id: "wave", type: "tw.waveform" }],
          grade: "senior",
        },
        (s) => {
          emitted.push(s);
        }
      );
      return { steps, emitted };
    };

    // 1. Missing `id`, synonym `answer` instead of `say`, invalid color "yellow", `label` on annotate
    const r1 = await runWithStream([
      '{"phase":"qa","layer":"qa","answer":"从原点到 M 点正好是半个波长，即 2 米。明白了吗？我们继续讲。","actions":[{"op":"annotate","target":"wave","label":"2 m","color":"yellow"},{"op":"circle","target":"nonexistent"}]}\n',
    ]);
    expect(r1.steps).toHaveLength(1);
    expect(r1.emitted).toHaveLength(1);
    expect(r1.steps[0].id).toBe("qa_1");
    expect(r1.steps[0].say).toContain("2 米");
    expect(r1.steps[0].actions).toEqual([
      { op: "annotate", target: "wave", text: "2 m", color: "applied" },
    ]);

    // 2. Pretty-printed multiline JSON inside markdown code fence
    const r2 = await runWithStream([
      "```json\n{\n",
      '  "id": "qa_pretty",\n',
      '  "phase": "qa",\n',
      '  "layer": "qa",\n',
      '  "say": "M 点在横坐标 2 米处。明白了吗？我们继续讲。",\n',
      '  "actions": [{"op": "underline", "target": "wave", "color": "applied"}]\n',
      "}\n```",
    ]);
    expect(r2.steps).toHaveLength(1);
    expect(r2.steps[0].id).toBe("qa_pretty");
    expect(r2.steps[0].actions[0]?.op).toBe("underline");

    // 3. Plain prose fallback when QA model ignores JSON formatting altogether
    const r3 = await runWithStream(["原点到 M 点的距离是 2 米，因为 M 在半波长位置。明白了吗？我们继续讲。"]);
    expect(r3.steps).toHaveLength(1);
    expect(r3.steps[0].say).toContain("2 米");
    expect(r3.steps[0].actions).toEqual([{ op: "circle", target: "wave", color: "applied" }]);

    // 4. Coerces new attention ops (focus with singular target, indicate, emphasize with style fallback)
    const r4 = await runWithStream([
      '{"id":"qa_attn","phase":"qa","layer":"qa","say":"[[c1]]注意看波形图。明白了吗？我们继续讲。","actions":[{"op":"focus","target":"wave","cue":"c1"},{"op":"indicate","target":"wave","color":"elastic","cue":"c1"},{"op":"emphasize","target":"wave","style":"unknown","color":"elastic","cue":"c1"}]}\n',
    ]);
    expect(r4.steps).toHaveLength(1);
    expect(r4.steps[0].actions).toEqual([
      { op: "focus", targets: ["wave"], cue: "c1" },
      { op: "indicate", target: "wave", color: "elastic", cue: "c1" },
      { op: "emphasize", target: "wave", style: "box", color: "elastic", cue: "c1" },
    ]);
  });

  it("skips text-transcription parsing for image problems and solves directly from the image", async () => {
    const registry = new FigureRegistry().register([stubInclinePlugin]);
    const stagesSeen: string[] = [];
    let parserCalled = false;
    let visionSolveCalls = 0;
    let sawImageUrlInSolver = false;

    const mockLlm: LlmClient = {
      isConfigured: () => true,
      async completeJson<S extends z.ZodTypeAny>(
        role: LlmRole,
        messages: ChatCompletionMessageParam[],
        schema: S,
        _spec?: JsonSchemaSpec,
        _signal?: AbortSignal,
        onUsage?: LlmUsageCallback
      ): Promise<z.output<S>> {
        const sys = String(messages[0]?.content ?? "");
        if (sys.includes("审题与识题助手")) {
          parserCalled = true;
          throw new Error("Separate parsing stage should not be invoked for image problems");
        }
        onUsage?.({
          role,
          model: "test-vlm",
          durationMs: 100,
          promptTokens: 120,
          completionTokens: 60,
          totalTokens: 180,
        });
        if (role === "vision") {
          visionSolveCalls += 1;
          const userContent = messages[1]?.content;
          if (
            Array.isArray(userContent) &&
            userContent.some(
              (part) => part.type === "image_url" && part.image_url.url.startsWith("data:image/jpeg;base64,")
            )
          ) {
            sawImageUrlInSolver = true;
          }
          return schema.parse({
            scenario: "30度斜面上的静止物块",
            givens: [
              { symbol: "m", value: 2, unit: "kg", desc: "物块质量" },
              { symbol: "theta", value: 30, unit: "deg", desc: "斜面倾角" },
            ],
            unknowns: [{ symbol: "f", unit: "N", desc: "静摩擦力" }],
            subQuestions: ["求静摩擦力 f"],
            domains: ["mechanics"],
            knowledgePoints: ["共点力平衡"],
            figureHint: "斜面倾角30度，物块静止在斜面上",
            approach: "沿斜面正交分解列平衡方程",
            steps: [
              {
                id: "sol1",
                reasoning: "沿斜面方向合力为零",
                equations: ["f = mg\\sin\\theta"],
                equationsExpr: ["f = m * g * sin(theta)"],
              },
            ],
            answers: [
              {
                subQuestion: 1,
                symbol: "f",
                expr: "m * g * sin(theta)",
                value: visionSolveCalls === 1 ? 88 : 10,
                unit: "N",
              },
            ],
            pitfalls: ["静摩擦力不能直接用 μN"],
          });
        }
        return schema.parse({
          title: "斜面静止物块看图直解",
          domains: ["mechanics"],
          boardLayout: "figure-left",
          outline: [
            { phase: "model", goal: "画出斜面与物块" },
            { phase: "equation", goal: "列平衡方程" },
          ],
          checkpoints: [],
        });
      },
      async *streamText(role, _messages, _signal, onUsage) {
        yield '{"id":"s1","phase":"model","say":"先画出斜面[[c1]]","actions":[{"op":"create","id":"slope","type":"mech.incline","params":{"angleDeg":30,"length":6},"cue":"c1"}]}\n';
        onUsage?.({
          role,
          model: "test-lecturer",
          durationMs: 150,
          promptTokens: 150,
          completionTokens: 80,
          totalTokens: 230,
        });
      },
    };

    const orch = new LessonOrchestrator(mockLlm, registry);
    const res = await orch.run(
      {
        imageBase64: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
        grade: "senior",
        studentLevel: "standard",
      },
      {
        onStatus: (stage) => stagesSeen.push(stage),
      }
    );

    expect(parserCalled).toBe(false);
    expect(sawImageUrlInSolver).toBe(true);
    expect(visionSolveCalls).toBe(2); // Initial solve + 1 retry after mathjs discrepancy
    expect(stagesSeen).not.toContain("parsing");
    expect(stagesSeen[0]).toBe("solving");
    expect(res.verification.passed).toBe(true);
    expect(res.verification.verifiedValues.f).toBeCloseTo(10, 4);
    expect(res.meta.problem?.text).toBe("");
    expect(res.meta.problem?.scenario).toBe("30度斜面上的静止物块");
    expect(res.usage.stages.some((s) => s.stage === "parsing")).toBe(false);
    expect(res.steps).toHaveLength(1);
  });
});
