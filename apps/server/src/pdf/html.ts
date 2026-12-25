import {
  formatSolutionAnswers,
  hasMeaningfulNumericVerification,
  parseCues,
  type Lesson,
  type Phase,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import { renderLatexToSvg, scopeSvgIds, type ThemeName } from "@chalkai-physics/board-engine";
import type { VerificationResult } from "@chalkai-physics/orchestrator";
import { FONT_LINK_TAGS } from "./fonts.js";

const PHASE_LABELS: Record<Phase, string> = {
  read: "读题审题",
  model: "物理建模",
  analyze: "深入分析",
  equation: "列写方程",
  solve: "代入求解",
  check: "检验核对",
  summary: "方法总结",
  pitfall: "高频易错",
  checkpoint: "随堂小测",
  qa: "互动答疑",
};

const STUDENT_LEVEL_LABELS: Record<StudentLevel, string> = {
  basic: "基础薄弱 · 详讲不跳步",
  standard: "中等巩固 · 规范推演",
  advanced: "基础扎实 · 聚焦本质",
};

const CHOICE_LETTERS = ["A", "B", "C", "D", "E", "F"];

export interface LessonPdfHtmlInput {
  lesson: Lesson;
  problemText?: string;
  problemImageDataUrl?: string | null;
  verification?: VerificationResult | null;
  snapshots: Record<string, string>;
  theme: ThemeName;
  generatedAt?: number;
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderLatexInlineBlock(latex: string): string {
  const cleaned = latex.trim();
  if (!cleaned) return "";
  const rendered = renderLatexToSvg(cleaned, 0.92);
  return `<div class="formula-item">${rendered.svgString}</div>`;
}

/**
 * Generates a print-ready A4 HTML document containing the full problem,
 * step-by-step LaTeX derivation, answers, verification status, pitfalls,
 * and every whiteboard narration step with vector SVG snapshots.
 */
export function buildLessonPdfHtml(input: LessonPdfHtmlInput): string {
  const { lesson, problemImageDataUrl, verification, snapshots, theme } = input;
  const meta = lesson.meta;
  const problem = meta.problem;
  const solution = meta.solution;
  const title = lesson.title || meta.title || "物理完整推导讲义";
  const gradeLabel = meta.grade === "junior" ? "初中物理" : "高中物理";
  const levelLabel = STUDENT_LEVEL_LABELS[meta.studentLevel ?? "standard"];
  const modeLabel = meta.mode === "concept" ? "知识点精讲" : "解题推演";
  const dateStr = formatDate(input.generatedAt ?? Date.now());
  const resolvedProblemText = (input.problemText || problem?.text || "").trim();

  // Knowledge points badges
  const kpHtml =
    meta.knowledgePoints && meta.knowledgePoints.length > 0
      ? `<div class="meta-tags">${meta.knowledgePoints
          .map((kp) => `<span class="tag">${escapeHtml(kp)}</span>`)
          .join("")}</div>`
      : "";

  // Section 1: Problem + Givens + Unknowns
  const givensHtml =
    problem && problem.givens.length > 0
      ? `<div class="sub-block">
          <div class="sub-label">已知条件</div>
          <div class="chip-grid">
            ${problem.givens
              .map((g) => {
                const valPart = g.value !== undefined ? ` = ${g.value}` : "";
                const unitPart = g.unit ? ` ${g.unit}` : "";
                const descPart = g.desc ? `（${g.desc}）` : "";
                return `<span class="chip"><code>${escapeHtml(g.symbol)}</code>${escapeHtml(
                  `${valPart}${unitPart}${descPart}`
                )}</span>`;
              })
              .join("")}
          </div>
        </div>`
      : "";

  const unknownsHtml =
    problem && problem.unknowns.length > 0
      ? `<div class="sub-block">
          <div class="sub-label">待求物理量</div>
          <div class="chip-grid">
            ${problem.unknowns
              .map((u) => {
                const unitPart = u.unit ? ` [${u.unit}]` : "";
                const descPart = u.desc ? `（${u.desc}）` : "";
                return `<span class="chip chip-unknown"><code>${escapeHtml(u.symbol)}</code>${escapeHtml(
                  `${unitPart}${descPart}`
                )}</span>`;
              })
              .join("")}
          </div>
        </div>`
      : "";

  const hasProblemSection = Boolean(
    problemImageDataUrl ||
      resolvedProblemText ||
      problem?.scenario ||
      (problem && (problem.givens.length > 0 || problem.unknowns.length > 0))
  );

  const problemSectionHtml = hasProblemSection
    ? `<section class="section">
        <h2 class="section-title"><span class="sec-num">01</span>${
          problemImageDataUrl ? "原题与已知条件" : "题目与已知条件"
        }</h2>
        <div class="card problem-card">
          ${
            problemImageDataUrl
              ? `<div class="problem-image-wrap"><img src="${problemImageDataUrl}" alt="原题图片" class="problem-image" /></div>`
              : ""
          }
          ${
            resolvedProblemText
              ? `<p class="problem-text">${escapeHtml(resolvedProblemText)}</p>`
              : problem?.scenario
                ? `<p class="problem-scenario"><strong>物理情景：</strong>${escapeHtml(problem.scenario)}</p>`
                : ""
          }
          ${givensHtml}
          ${unknownsHtml}
        </div>
      </section>`
    : "";

  // Section 2: Complete Derivation (approach + steps with MathJax LaTeX + answers + verification + pitfalls)
  let sectionIndex = hasProblemSection ? 2 : 1;
  let solutionSectionHtml = "";
  if (solution) {
    const secNo = String(sectionIndex).padStart(2, "0");
    sectionIndex += 1;

    const solStepsHtml = solution.steps
      .map((st, idx) => {
        const latexBlocks =
          st.equations && st.equations.length > 0
            ? `<div class="formula-list">${st.equations.map(renderLatexInlineBlock).join("")}</div>`
            : st.equationsExpr && st.equationsExpr.length > 0
              ? `<div class="expr-fallback">${st.equationsExpr
                  .map((e) => `<code>${escapeHtml(e)}</code>`)
                  .join("")}</div>`
              : "";

        return `<div class="deriv-step">
          <div class="deriv-step-head">
            <span class="deriv-badge">步骤 ${idx + 1}</span>
            <span class="deriv-reason">${escapeHtml(st.reasoning)}</span>
          </div>
          ${latexBlocks}
        </div>`;
      })
      .join("");

    const formattedAnswers = formatSolutionAnswers(solution.answers);
    const showVerifyBadge = hasMeaningfulNumericVerification(solution.answers, verification);
    const answersHtml =
      formattedAnswers.length > 0
        ? `<div class="answers-box">
            <div class="box-title">最终答案</div>
            <div class="answer-grid">
              ${formattedAnswers
                .map((item) => {
                  const idxHtml = item.showSubIndex
                    ? `<span class="answer-idx">(${item.subQuestion})</span>`
                    : "";
                  if (item.kind === "choice") {
                    const pills = (item.choices ?? [item.display])
                      .map((ch) => `<span class="choice-answer-pill">${escapeHtml(ch)}</span>`)
                      .join("");
                    return `<div class="answer-item answer-item-choice">
                      ${idxHtml}<span class="answer-choice-label">${escapeHtml(item.label)}：</span>${pills}
                    </div>`;
                  }
                  if (item.kind === "text") {
                    return `<div class="answer-item">
                      ${idxHtml}<span class="answer-choice-label">${escapeHtml(item.label)}：</span><strong>${escapeHtml(
                        item.display
                      )}</strong>
                    </div>`;
                  }
                  return `<div class="answer-item">
                    ${idxHtml}<span class="answer-eq"><code>${escapeHtml(item.label)}</code> = <strong>${escapeHtml(
                      item.display
                    )}</strong></span>
                  </div>`;
                })
                .join("")}
            </div>
            ${
              showVerifyBadge && verification
                ? `<div class="verify-pill ${verification.passed ? "verify-ok" : "verify-warn"}">
                    ${
                      verification.passed
                        ? `✓ mathjs 数值复算已通过（自动核验 ${verification.checkedCount} 项）`
                        : `⚠ 数值复算存在偏差，建议重点复核：${escapeHtml(
                            verification.discrepancies.join("；")
                          )}`
                    }
                  </div>`
                : ""
            }
          </div>`
        : "";

    const pitfallsHtml =
      solution.pitfalls.length > 0
        ? `<div class="pitfall-box">
            <div class="box-title pitfall-title">高频易错提醒</div>
            <ul class="pitfall-list">
              ${solution.pitfalls.map((p) => `<li>${escapeHtml(p)}</li>`).join("")}
            </ul>
          </div>`
        : "";

    solutionSectionHtml = `<section class="section">
      <h2 class="section-title"><span class="sec-num">${secNo}</span>核心思路与完整推导</h2>
      <div class="approach-box">
        <span class="approach-label">解题思路</span>
        <p>${escapeHtml(solution.approach)}</p>
      </div>
      <div class="deriv-list">${solStepsHtml}</div>
      ${answersHtml}
      ${pitfallsHtml}
    </section>`;
  }

  // Section 3: Full Step-by-Step Whiteboard Progression (narration + vector SVG snapshots + quizzes)
  const boardSecNo = String(sectionIndex).padStart(2, "0");
  const isDarkSnapshot = theme === "blackboard";

  const boardStepsHtml = lesson.steps
    .map((step, idx) => {
      const plainSay = parseCues(step.say).plainText.trim();
      const phaseLabel = PHASE_LABELS[step.phase] ?? step.phase;
      const rawSnapSvg = snapshots[step.id];
      const snapSvg = rawSnapSvg ? scopeSvgIds(rawSnapSvg, `pdf-step-${idx + 1}-`) : undefined;

      const askActions = step.actions.filter(
        (a): a is Extract<typeof a, { op: "ask" }> => a.op === "ask"
      );
      const quizHtml = askActions
        .map((ask) => {
          const choices = ask.choices ?? [];
          const choicesHtml = choices
            .map((choice, cIdx) => {
              const isCorrect = cIdx === ask.answer;
              const letter = CHOICE_LETTERS[cIdx] ?? String(cIdx + 1);
              return `<div class="quiz-choice ${isCorrect ? "quiz-choice-correct" : ""}">
                <span class="quiz-letter">${letter}.</span>
                <span>${escapeHtml(choice)}</span>
                ${isCorrect ? `<span class="quiz-correct-tag">正确答案</span>` : ""}
              </div>`;
            })
            .join("");
          return `<div class="quiz-box">
            <div class="quiz-q"><strong>随堂小测：</strong>${escapeHtml(ask.question)}</div>
            ${choices.length > 0 ? `<div class="quiz-choices">${choicesHtml}</div>` : ""}
            ${
              ask.explain
                ? `<div class="quiz-explain"><strong>解析：</strong>${escapeHtml(ask.explain)}</div>`
                : ""
            }
          </div>`;
        })
        .join("");

      return `<article class="board-step-card">
        <div class="board-step-head">
          <span class="step-index">第 ${idx + 1} 步</span>
          <span class="phase-pill">${escapeHtml(phaseLabel)}</span>
        </div>
        ${plainSay ? `<p class="step-narration">${escapeHtml(plainSay)}</p>` : ""}
        ${
          snapSvg
            ? `<div class="board-snapshot ${isDarkSnapshot ? "board-snapshot-dark" : ""}">${snapSvg}</div>`
            : ""
        }
        ${quizHtml}
      </article>`;
    })
    .join("");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(title)}</title>
${FONT_LINK_TAGS}
<style>
  @page {
    size: A4 portrait;
    margin: 14mm 13mm 16mm 13mm;
  }

  * {
    box-sizing: border-box;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #16262e;
    font-family: "Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 11px;
    line-height: 1.6;
  }

  .pt-board-svg {
    font-synthesis: none;
    text-rendering: geometricPrecision;
    font-kerning: normal;
    font-variant-ligatures: none;
  }

  .doc-header {
    border-top: 4px solid #1b4d7e;
    border-bottom: 1px solid #d7dfe2;
    padding: 12px 0 10px 0;
    margin-bottom: 14px;
  }

  .header-kicker-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }

  .header-badges {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .badge {
    display: inline-block;
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 9.5px;
    font-weight: 600;
  }

  .badge-grade {
    background: #1b4d7e;
    color: #ffffff;
  }

  .badge-mode {
    background: #eef4f8;
    color: #1b4d7e;
    border: 1px solid #c9dae6;
  }

  .badge-level {
    background: #f5f3ec;
    color: #526066;
    border: 1px solid #e0ddd2;
  }

  .header-date {
    font-size: 9.5px;
    color: #7b888e;
    white-space: nowrap;
  }

  .doc-title {
    margin: 0;
    font-family: "Noto Serif SC", "Songti SC", Georgia, serif;
    font-size: 19px;
    font-weight: 700;
    line-height: 1.3;
    color: #102028;
  }

  .meta-tags {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 8px;
  }

  .tag {
    font-size: 9.5px;
    color: #355060;
    background: #f4f7f8;
    border: 1px solid #dde4e7;
    border-radius: 4px;
    padding: 1px 6px;
  }

  .section {
    margin-bottom: 16px;
  }

  .section-title {
    display: flex;
    align-items: center;
    gap: 7px;
    margin: 0 0 9px 0;
    padding-bottom: 4px;
    border-bottom: 1.5px solid #e5eaec;
    font-family: "Noto Serif SC", "Songti SC", Georgia, serif;
    font-size: 13.5px;
    font-weight: 700;
    color: #16262e;
    break-after: avoid;
    page-break-after: avoid;
  }

  .sec-num {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    border-radius: 5px;
    background: #1b4d7e;
    color: #ffffff;
    font-family: "Noto Sans SC", sans-serif;
    font-size: 10px;
    font-weight: 700;
  }

  .card {
    border: 1px solid #dce3e6;
    border-radius: 8px;
    background: #fcfcfb;
    padding: 10px 12px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .problem-image-wrap {
    margin-bottom: 8px;
    text-align: center;
    background: #ffffff;
    border: 1px solid #e5eaec;
    border-radius: 6px;
    padding: 6px;
  }

  .problem-image {
    max-width: 100%;
    max-height: 240px;
    width: auto;
    height: auto;
    object-fit: contain;
    display: inline-block;
  }

  .problem-text,
  .problem-scenario {
    margin: 0 0 8px 0;
    font-size: 11px;
    line-height: 1.65;
    color: #1d2f38;
  }

  .problem-text:last-child,
  .problem-scenario:last-child {
    margin-bottom: 0;
  }

  .sub-block {
    margin-top: 8px;
    padding-top: 7px;
    border-top: 1px dashed #e1e6e8;
  }

  .sub-label {
    font-size: 9.5px;
    font-weight: 700;
    color: #69777d;
    margin-bottom: 4px;
  }

  .chip-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .chip {
    display: inline-block;
    background: #ffffff;
    border: 1px solid #dce3e6;
    border-radius: 5px;
    padding: 2px 7px;
    font-size: 10px;
    color: #243740;
  }

  .chip-unknown {
    background: #f1f6fa;
    border-color: #c8dceb;
    color: #1b4d7e;
  }

  code {
    font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
    font-size: 0.95em;
  }

  .approach-box {
    border-left: 3.5px solid #1b4d7e;
    background: #f4f8fb;
    border-radius: 0 7px 7px 0;
    padding: 8px 12px;
    margin-bottom: 10px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .approach-label {
    display: inline-block;
    font-size: 9.5px;
    font-weight: 700;
    color: #1b4d7e;
    margin-bottom: 2px;
  }

  .approach-box p {
    margin: 0;
    font-size: 10.8px;
    color: #1b3140;
  }

  .deriv-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .deriv-step {
    border: 1px solid #e1e7ea;
    border-radius: 7px;
    background: #ffffff;
    padding: 8px 11px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .deriv-step-head {
    display: flex;
    align-items: baseline;
    gap: 7px;
  }

  .deriv-badge {
    flex: 0 0 auto;
    display: inline-block;
    background: #16262e;
    color: #ffffff;
    border-radius: 4px;
    padding: 1px 6px;
    font-size: 9.5px;
    font-weight: 700;
  }

  .deriv-reason {
    font-size: 10.8px;
    font-weight: 600;
    color: #16262e;
  }

  .formula-list {
    margin-top: 6px;
    padding: 6px 10px;
    background: #fafaf7;
    border: 1px solid #eceae2;
    border-radius: 5px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .formula-item {
    overflow: hidden;
  }

  .formula-item svg {
    display: block;
    max-width: 100%;
    height: auto;
    max-height: 44px;
    color: #122c44;
  }

  .expr-fallback {
    margin-top: 6px;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    color: #1b4d7e;
    font-size: 10.5px;
  }

  .answers-box {
    margin-top: 10px;
    border: 1px solid #c3dfd3;
    background: #f2faf6;
    border-radius: 8px;
    padding: 9px 12px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .box-title {
    font-size: 10.5px;
    font-weight: 700;
    color: #165b44;
    margin-bottom: 5px;
  }

  .answer-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 18px;
  }

  .answer-item {
    font-size: 11.5px;
    color: #0f382a;
  }

  .answer-idx {
    font-weight: 700;
    color: #1f6f54;
    margin-right: 4px;
  }

  .answer-item-choice {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .answer-choice-label {
    font-weight: 600;
    color: #165b44;
  }

  .choice-answer-pill {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 22px;
    height: 22px;
    padding: 0 7px;
    border-radius: 5px;
    background: #1f6f54;
    color: #ffffff;
    font-size: 11.5px;
    font-weight: 700;
    letter-spacing: 0.5px;
  }

  .verify-pill {
    margin-top: 7px;
    padding-top: 6px;
    border-top: 1px dashed #b9d9cb;
    font-size: 9.5px;
    font-weight: 600;
  }

  .verify-ok {
    color: #1f6f54;
  }

  .verify-warn {
    color: #a63426;
  }

  .pitfall-box {
    margin-top: 10px;
    border: 1px solid #eed0cc;
    border-left: 3.5px solid #b83b2e;
    background: #fdf6f5;
    border-radius: 0 7px 7px 0;
    padding: 8px 12px;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .pitfall-title {
    color: #9f2f23;
  }

  .pitfall-list {
    margin: 0;
    padding-left: 16px;
    font-size: 10.5px;
    color: #4f2520;
  }

  .pitfall-list li + li {
    margin-top: 3px;
  }

  .board-step-list {
    display: flex;
    flex-direction: column;
    gap: 11px;
  }

  .board-step-card {
    border: 1px solid #d7dfe2;
    border-radius: 8px;
    background: #ffffff;
    overflow: hidden;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  .board-step-head {
    display: flex;
    align-items: center;
    gap: 7px;
    padding: 6px 10px;
    background: #f5f7f8;
    border-bottom: 1px solid #e4eaec;
  }

  .step-index {
    font-size: 10px;
    font-weight: 700;
    color: #ffffff;
    background: #16262e;
    border-radius: 4px;
    padding: 1px 6px;
  }

  .phase-pill {
    font-size: 9.5px;
    font-weight: 600;
    color: #1b4d7e;
    background: #e6f0f8;
    border-radius: 999px;
    padding: 1px 8px;
  }

  .step-narration {
    margin: 0;
    padding: 8px 11px 6px 11px;
    font-size: 10.8px;
    line-height: 1.62;
    color: #1d2f38;
  }

  .board-snapshot {
    margin: 2px 10px 10px 10px;
    border: 1px solid #dfe5e8;
    border-radius: 6px;
    overflow: hidden;
    background: #ffffff;
  }

  .board-snapshot-dark {
    background: #12241e;
    border-color: #27443a;
  }

  .board-snapshot svg {
    display: block;
    width: 100%;
    height: auto;
  }

  .quiz-box {
    margin: 0 10px 10px 10px;
    padding: 8px 10px;
    border-radius: 6px;
    border: 1px solid #d9e6f2;
    background: #f5f9fc;
    font-size: 10.2px;
  }

  .quiz-q {
    color: #123454;
    margin-bottom: 5px;
  }

  .quiz-choices {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .quiz-choice {
    display: flex;
    align-items: baseline;
    gap: 5px;
    padding: 2px 6px;
    border-radius: 4px;
    color: #334650;
  }

  .quiz-choice-correct {
    background: #e6f5ee;
    color: #15533e;
    font-weight: 600;
  }

  .quiz-letter {
    font-weight: 700;
  }

  .quiz-correct-tag {
    margin-left: auto;
    font-size: 9px;
    background: #1f6f54;
    color: #ffffff;
    border-radius: 999px;
    padding: 0 6px;
  }

  .quiz-explain {
    margin-top: 5px;
    padding-top: 5px;
    border-top: 1px dashed #c8dae8;
    color: #355060;
  }
</style>
</head>
<body>
  <header class="doc-header">
    <div class="header-kicker-row">
      <div class="header-badges">
        <span class="badge badge-grade">${escapeHtml(gradeLabel)}</span>
        <span class="badge badge-mode">${escapeHtml(modeLabel)}</span>
        <span class="badge badge-level">${escapeHtml(levelLabel)}</span>
      </div>
      <span class="header-date">共 ${lesson.steps.length} 步 · ${escapeHtml(dateStr)}</span>
    </div>
    <h1 class="doc-title">${escapeHtml(title)}</h1>
    ${kpHtml}
  </header>

  ${problemSectionHtml}
  ${solutionSectionHtml}

  <section class="section">
    <h2 class="section-title"><span class="sec-num">${boardSecNo}</span>完整板书推演过程</h2>
    <div class="board-step-list">
      ${boardStepsHtml}
    </div>
  </section>
</body>
</html>`;
}
