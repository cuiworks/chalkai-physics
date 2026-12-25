import { afterAll, describe, it, expect } from "vitest";
import { DEFAULT_BOARD_LAYOUT, type Lesson } from "@chalkai-physics/dsl";
import { loadBuiltinSamples } from "../samples.js";
import { closePdfBrowser, resolveChromiumExecutable } from "./chromium.js";
import { exportLessonPdf, parsePdfTheme, sanitizePdfFilename } from "./exporter.js";
import { buildLessonPdfHtml } from "./html.js";

describe("@chalkai-physics/server PDF export", () => {
  afterAll(async () => {
    await closePdfBrowser();
  });

  it("sanitizes PDF filenames and parses board themes safely", () => {
    expect(sanitizePdfFilename("高中物理 · 斜面/静摩擦:题?1", "les_1")).toBe(
      "高中物理 · 斜面 静摩擦 题 1.pdf"
    );
    expect(sanitizePdfFilename("   ", "les_fallback")).toBe("les_fallback.pdf");
    expect(parsePdfTheme("whiteboard")).toBe("whiteboard");
    expect(parsePdfTheme("blackboard")).toBe("blackboard");
    expect(parsePdfTheme("unknown")).toBe("textbook");
    expect(parsePdfTheme(undefined)).toBe("textbook");
  });

  it("builds printable A4 HTML with LaTeX SVG equations, problem image, quiz, and board snapshots", () => {
    const lesson: Lesson = {
      id: "les_pdf_test",
      title: "高中物理 · 斜面静止物块 <测试>",
      meta: {
        grade: "senior",
        studentLevel: "standard",
        mode: "problem",
        domains: ["mechanics"],
        knowledgePoints: ["受力分析", "共点力平衡"],
        problem: {
          text: "",
          grade: "senior",
          scenario: "4kg 物块静止在 30° 粗糙斜面上",
          givens: [
            { symbol: "m", value: 4, unit: "kg", desc: "质量" },
            { symbol: "theta", value: 30, unit: "deg", desc: "倾角" },
          ],
          unknowns: [{ symbol: "f", unit: "N", desc: "静摩擦力" }],
          subQuestions: ["求 f"],
          domains: ["mechanics"],
          knowledgePoints: ["受力分析"],
        },
        solution: {
          approach: "建立沿斜面与垂直斜面的正交坐标系列平衡方程。",
          steps: [
            {
              id: "sol1",
              reasoning: "沿斜面方向合力为零",
              equations: ["f = mg\\sin\\theta"],
              equationsExpr: ["f = m * g * sin(theta)"],
            },
          ],
          answers: [{ subQuestion: 1, symbol: "f", expr: "m * g * sin(theta)", value: 20, unit: "N" }],
          pitfalls: ["静摩擦力不能套用滑动摩擦公式 μN"],
        },
      },
      board: DEFAULT_BOARD_LAYOUT,
      steps: [
        {
          id: "s1",
          phase: "model",
          say: "[[c1]]先画出斜面和物块。",
          actions: [{ op: "write", id: "w1", region: "derivation", latex: "f=mg\\sin\\theta" }],
        },
        {
          id: "s2",
          phase: "checkpoint",
          say: "如果倾角增大但仍静止，静摩擦力如何变化？[[q]]",
          actions: [
            {
              op: "ask",
              question: "倾角增大且物块仍静止时，静摩擦力 f 将如何变化？",
              choices: ["增大", "减小", "不变"],
              answer: 0,
              explain: "因为 f = mg sin θ，θ 增大则 sin θ 增大。",
              cue: "q",
            },
          ],
        },
      ],
    };

    const html = buildLessonPdfHtml({
      lesson,
      problemText: "",
      problemImageDataUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==",
      verification: {
        passed: true,
        checkedCount: 1,
        verifiedValues: { f: 20 },
        discrepancies: [],
      },
      snapshots: {
        s1: '<svg viewBox="0 0 1280 720"><rect width="10" height="10"/></svg>',
      },
      theme: "textbook",
      generatedAt: 1700000000000,
    });

    expect(html).toContain("&lt;测试&gt;");
    expect(html).toContain("data:image/jpeg;base64,/9j/4AAQSkZJRg==");
    expect(html).toContain("4kg 物块静止在 30° 粗糙斜面上");
    expect(html).toContain("核心思路与完整推导");
    // MathJax renders equations as inline SVG
    expect(html).toContain('<div class="formula-item"><svg');
    expect(html).toContain("mathjs 数值复算已通过");
    expect(html).toContain("静摩擦力不能套用滑动摩擦公式");
    expect(html).toContain("随堂小测");
    expect(html).toContain("正确答案");
    expect(html).toContain('<svg viewBox="0 0 1280 720">');
    // Cue tokens should be stripped from printed narration
    expect(html).not.toContain("[[c1]]");
    expect(html).not.toContain("[[q]]");
  });

  it("scopes duplicate SVG clipPath IDs across multiple step snapshots so later derivation writes stay visible", () => {
    const lesson: Lesson = {
      id: "les_clip_scope",
      title: "多步剪裁隔离测试",
      meta: {
        grade: "senior",
        studentLevel: "standard",
        mode: "problem",
        domains: ["mechanics"],
        knowledgePoints: [],
      },
      board: DEFAULT_BOARD_LAYOUT,
      steps: [
        { id: "s1", phase: "read", say: "第一步", actions: [] },
        { id: "s2", phase: "equation", say: "第二步", actions: [] },
      ],
    };

    const s1Svg =
      '<svg viewBox="0 0 1280 720"><defs><clipPath id="pt-clip-1"><rect width="200" height="30"/></clipPath><clipPath id="pt-clip-2"><rect width="0" height="30"/></clipPath></defs><g clip-path="url(#pt-clip-1)"><text>行1</text></g><g clip-path="url(#pt-clip-2)"><text>行2</text></g></svg>';
    const s2Svg =
      '<svg viewBox="0 0 1280 720"><defs><clipPath id="pt-clip-1"><rect width="200" height="30"/></clipPath><clipPath id="pt-clip-2"><rect width="240" height="30"/></clipPath></defs><g clip-path="url(#pt-clip-1)"><text>行1</text></g><g clip-path="url(#pt-clip-2)"><text>行2</text></g></svg>';

    const html = buildLessonPdfHtml({
      lesson,
      snapshots: { s1: s1Svg, s2: s2Svg },
      theme: "textbook",
    });

    expect(html).toContain('id="pdf-step-1-pt-clip-2"');
    expect(html).toContain('clip-path="url(#pdf-step-1-pt-clip-2)"');
    expect(html).toContain('id="pdf-step-2-pt-clip-2"');
    expect(html).toContain('clip-path="url(#pdf-step-2-pt-clip-2)"');
    expect(html).not.toContain('id="pt-clip-2"');
  });

  it("renders legacy and explicit multiple-choice answers as option pills and hides dummy numeric verification", () => {
    const lesson: Lesson = {
      id: "les_choice_pdf",
      title: "带电小球多选题",
      meta: {
        grade: "senior",
        studentLevel: "standard",
        mode: "problem",
        domains: ["electricity"],
        knowledgePoints: ["库仑定律"],
        solution: {
          approach: "受力平衡结合几何相似三角形分析。",
          steps: [],
          answers: [
            { subQuestion: 1, symbol: "B", expr: "2", value: 2 },
            { subQuestion: 1, symbol: "D", expr: "4", value: 4 },
          ],
          pitfalls: [],
        },
      },
      board: DEFAULT_BOARD_LAYOUT,
      steps: [{ id: "s1", phase: "solve", say: "选 B 和 D。", actions: [] }],
    };

    const html = buildLessonPdfHtml({
      lesson,
      verification: {
        passed: true,
        checkedCount: 2,
        verifiedValues: { B: 2, D: 4 },
        discrepancies: [],
      },
      snapshots: {},
      theme: "textbook",
    });

    expect(html).toContain("正确选项");
    expect(html).toContain('<span class="choice-answer-pill">B</span>');
    expect(html).toContain('<span class="choice-answer-pill">D</span>');
    expect(html).not.toContain("B</code> = <strong>2</strong>");
    expect(html).not.toContain("mathjs 数值复算已通过");
  });

  const hasChromium = Boolean(resolveChromiumExecutable());
  it.skipIf(!hasChromium)(
    "renders a valid multi-step vector PDF buffer via headless Chromium",
    async () => {
      const samples = loadBuiltinSamples();
      const sample = samples.get("incline-static-01");
      expect(sample).toBeTruthy();

      const exported = await exportLessonPdf(
        sample!,
        { readImageAsDataUrl: () => null },
        { theme: "textbook" }
      );

      expect(exported.filename.endsWith(".pdf")).toBe(true);
      expect(exported.buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
      expect(exported.buffer.length).toBeGreaterThan(15_000);
    },
    30_000
  );
});
