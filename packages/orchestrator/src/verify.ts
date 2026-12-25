import { create, all } from "mathjs";
import { isChoiceAnswer, type Solution, type StructuredProblem } from "@chalkai-physics/dsl";

const math = create(all);

export interface VerificationResult {
  passed: boolean;
  checkedCount: number;
  verifiedValues: Record<string, number>;
  discrepancies: string[];
}

function normalizeSymbol(sym: string): string {
  return sym
    .trim()
    .replace(/\\theta|θ/g, "theta")
    .replace(/\\alpha|α/g, "alpha")
    .replace(/\\beta|β/g, "beta")
    .replace(/\\mu|μ/g, "mu")
    .replace(/\\Delta\s*|Δ/g, "Delta_")
    .replace(/\\pi|π/g, "pi")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, "");
}

function normalizeExpr(expr: string, degSymbols: Set<string>): string {
  let s = expr
    .replace(/\\theta|θ/g, "theta")
    .replace(/\\alpha|α/g, "alpha")
    .replace(/\\beta|β/g, "beta")
    .replace(/\\mu|μ/g, "mu")
    .replace(/\\Delta\s*|Δ/g, "Delta_")
    .replace(/\\sin/g, "sin")
    .replace(/\\cos/g, "cos")
    .replace(/\\tan/g, "tan")
    .replace(/\\sqrt/g, "sqrt")
    .replace(/×/g, "*")
    .replace(/÷/g, "/");

  // Convert trig calls on degree-valued givens like sin(theta) -> sin(theta * pi / 180)
  for (const sym of degSymbols) {
    const re = new RegExp(`\\b(sin|cos|tan)\\(\\s*${sym}\\s*\\)`, "g");
    s = s.replace(re, `$1(${sym} * pi / 180)`);
  }
  // Convert numeric degrees like sin(30°) -> sin(30 * pi / 180)
  s = s.replace(/\b(sin|cos|tan)\(\s*(\d+(?:\.\d+)?)\s*°\s*\)/g, "$1($2 * pi / 180)");
  return s;
}

/**
 * Numerically cross-checks the Solver's `equationsExpr` and `answers` using mathjs.
 */
export function verifySolution(
  problem: StructuredProblem,
  solution: Solution
): VerificationResult {
  const scope: Record<string, number> = { g: 10 };
  const degSymbols = new Set<string>();

  for (const given of problem.givens) {
    if (typeof given.value === "number" && Number.isFinite(given.value)) {
      const sym = normalizeSymbol(given.symbol);
      scope[sym] = given.value;
      if (given.unit && /deg|°|度/i.test(given.unit)) {
        degSymbols.add(sym);
      }
    }
  }

  // Evaluate sequential assignment equations from Solver
  for (const step of solution.steps) {
    for (const rawExpr of step.equationsExpr ?? []) {
      const expr = normalizeExpr(rawExpr, degSymbols);
      const eqParts = expr.split("=");
      if (eqParts.length === 2) {
        const lhs = normalizeSymbol(eqParts[0]);
        const rhs = eqParts[1].trim();
        if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(lhs) && rhs.length > 0) {
          try {
            const val = math.evaluate(rhs, scope);
            if (typeof val === "number" && Number.isFinite(val)) {
              scope[lhs] = val;
            }
          } catch {
            // Skip symbolic or non-assignment equations
          }
        }
      }
    }
  }

  const verifiedValues: Record<string, number> = {};
  const discrepancies: string[] = [];
  let checkedCount = 0;

  for (const ans of solution.answers) {
    if (ans.kind === "text" || isChoiceAnswer(ans)) {
      continue;
    }
    const sym = normalizeSymbol(ans.symbol);
    let computed: number | undefined = scope[sym];

    if (computed === undefined && ans.expr) {
      try {
        const val = math.evaluate(normalizeExpr(ans.expr, degSymbols), scope);
        if (typeof val === "number" && Number.isFinite(val)) {
          computed = val;
          scope[sym] = val;
        }
      } catch {
        // non-numeric answer expr
      }
    }

    if (computed !== undefined) {
      verifiedValues[ans.symbol] = Number(computed.toFixed(6));
    }

    if (computed !== undefined && typeof ans.value === "number" && Number.isFinite(ans.value)) {
      checkedCount += 1;
      const denom = Math.max(1e-6, Math.abs(computed), Math.abs(ans.value));
      const relErr = Math.abs(computed - ans.value) / denom;
      if (relErr > 0.025 && Math.abs(computed - ans.value) > 0.02) {
        discrepancies.push(
          `答案 ${ans.symbol} 数值不一致：方程复算得 ${computed.toFixed(4)}，Solver 给出 ${ans.value}`
        );
      }
    }
  }

  return {
    passed: discrepancies.length === 0,
    checkedCount,
    verifiedValues,
    discrepancies,
  };
}
