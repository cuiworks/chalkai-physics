import type { SolutionAnswer } from "./types.js";

const LETTER_INDEX: Record<string, number> = {
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  E: 5,
  F: 6,
};

const CHOICE_SYMBOL_PREFIX_RE = /^(?:正确选项|答案选项|选项|选|答案|choice|answer)\s*[:：]?\s*([A-F](?:[\s、,，/&和与]*[A-F])*)$/i;
const CHOICE_GENERIC_SYMBOL_RE = /^(?:答案|正确选项|选项|选择|选择题|choice|answer)$/i;
const PURE_CHOICE_LIST_RE = /^([A-F](?:[\s、,，/&和与]*[A-F])*)$/i;

function parseLetters(raw: string): string[] {
  const letters = raw
    .toUpperCase()
    .split(/[^A-F]+/)
    .filter((ch) => ch.length > 0)
    .flatMap((chunk) => chunk.split(""));
  return Array.from(new Set(letters));
}

/**
 * Detects whether a `SolutionAnswer` represents a multiple-choice option answer
 * (both explicit `kind: "choice"` and legacy solver workarounds like `B = 2`,
 * `B = 1`, or `symbol: "选项B", unit: "选项序号"`) and returns the option letters.
 */
export function extractChoiceLetters(ans: SolutionAnswer): string[] | null {
  const sym = ans.symbol.trim();
  const expr = (ans.expr ?? "").trim();
  const unit = (ans.unit ?? "").trim();

  // 1. Explicit choice kind
  if (ans.kind === "choice") {
    const fromExpr = PURE_CHOICE_LIST_RE.test(expr) ? parseLetters(expr) : [];
    if (fromExpr.length > 0) return fromExpr;
    const fromSymPrefix = sym.match(CHOICE_SYMBOL_PREFIX_RE);
    if (fromSymPrefix?.[1]) return parseLetters(fromSymPrefix[1]);
    if (PURE_CHOICE_LIST_RE.test(sym)) return parseLetters(sym);
    return null;
  }

  // 2. Generic label ("答案" / "选项") with pure letter expr ("BD", "B、D", "C")
  if (CHOICE_GENERIC_SYMBOL_RE.test(sym)) {
    const cleanedExpr = expr.replace(/^选项\s*/, "");
    if (PURE_CHOICE_LIST_RE.test(cleanedExpr)) {
      return parseLetters(cleanedExpr);
    }
  }

  // 3. Symbol explicitly prefixed with "选项B" / "正确选项BD", or unit mentioning "选项"
  const symPrefix = sym.match(CHOICE_SYMBOL_PREFIX_RE);
  if (symPrefix?.[1]) {
    return parseLetters(symPrefix[1]);
  }
  if (/选项/.test(unit)) {
    if (PURE_CHOICE_LIST_RE.test(sym)) return parseLetters(sym);
    const cleanedExpr = expr.replace(/^选项\s*/, "");
    if (PURE_CHOICE_LIST_RE.test(cleanedExpr)) return parseLetters(cleanedExpr);
  }

  // 4. Legacy solver workaround: single letter A-F with no physical unit and
  // dummy ordinal/boolean value (e.g. B = 2, D = 4 or B = 1, D = 1)
  if (!unit && /^[A-F]$/.test(sym)) {
    const ordinal = LETTER_INDEX[sym];
    const hasDummyExpr =
      expr === "" ||
      expr === sym ||
      expr === String(ordinal) ||
      expr === "1" ||
      expr.toLowerCase() === "true";
    const hasDummyVal =
      ans.value === undefined || ans.value === ordinal || ans.value === 1;
    if (hasDummyExpr && hasDummyVal) {
      return [sym];
    }
  }

  return null;
}

export function isChoiceAnswer(ans: SolutionAnswer): boolean {
  return extractChoiceLetters(ans) !== null;
}

export interface FormattedAnswerItem {
  subQuestion: number;
  showSubIndex: boolean;
  kind: "choice" | "numeric" | "text";
  /** For numeric/text: symbol or label; for choice: "正确选项" */
  label: string;
  /** Formatted answer value (e.g. "B、D" or "20 N") */
  display: string;
  choices?: string[];
}

/**
 * Formats `solution.answers` for clean UI/PDF rendering:
 * - Merges multiple choice letters under the same subQuestion into one clean item (e.g. "B、D")
 * - Hides redundant `(1)` prefix when there is only a single sub-question
 * - Preserves normal physics equations / numeric values with units
 */
export function formatSolutionAnswers(answers: SolutionAnswer[]): FormattedAnswerItem[] {
  if (answers.length === 0) return [];

  const distinctSubQuestions = new Set(answers.map((a) => a.subQuestion));
  const showSubIndex = distinctSubQuestions.size > 1;

  // Group choice letters by subQuestion while preserving encounter order
  const choiceGroups = new Map<number, string[]>();
  const orderedSlots: Array<
    | { type: "choice-group"; subQuestion: number }
    | { type: "single"; answer: SolutionAnswer }
  > = [];

  for (const ans of answers) {
    const letters = extractChoiceLetters(ans);
    if (letters && letters.length > 0) {
      let existing = choiceGroups.get(ans.subQuestion);
      if (!existing) {
        existing = [];
        choiceGroups.set(ans.subQuestion, existing);
        orderedSlots.push({ type: "choice-group", subQuestion: ans.subQuestion });
      }
      for (const ch of letters) {
        if (!existing.includes(ch)) existing.push(ch);
      }
    } else {
      orderedSlots.push({ type: "single", answer: ans });
    }
  }

  const result: FormattedAnswerItem[] = [];
  for (const slot of orderedSlots) {
    if (slot.type === "choice-group") {
      const letters = choiceGroups.get(slot.subQuestion) ?? [];
      letters.sort();
      result.push({
        subQuestion: slot.subQuestion,
        showSubIndex,
        kind: "choice",
        label: "正确选项",
        display: letters.join("、"),
        choices: letters,
      });
    } else {
      const a = slot.answer;
      if (a.kind === "text" || (a.value === undefined && !a.unit && /结论|答案|判断/.test(a.symbol))) {
        result.push({
          subQuestion: a.subQuestion,
          showSubIndex,
          kind: "text",
          label: a.symbol || "结论",
          display: a.expr || "",
        });
      } else {
        const valStr = a.value !== undefined ? String(a.value) : a.expr;
        const unitStr = a.unit ? ` ${a.unit}` : "";
        result.push({
          subQuestion: a.subQuestion,
          showSubIndex,
          kind: "numeric",
          label: a.symbol,
          display: `${valStr}${unitStr}`.trim(),
        });
      }
    }
  }

  return result;
}

/**
 * Returns false if a stored verification result only verified dummy choice-letter
 * numbers (like `{ B: 2, D: 4 }` from legacy runs), preventing misleading badges.
 */
export function hasMeaningfulNumericVerification(
  answers: SolutionAnswer[] | undefined,
  verification: { checkedCount: number; verifiedValues?: Record<string, number> } | null | undefined
): boolean {
  if (!verification || verification.checkedCount <= 0) return false;
  if (!answers || answers.length === 0) return true;
  return answers.some((a) => !isChoiceAnswer(a) && a.kind !== "text");
}
