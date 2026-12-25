import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { validateLesson, type Grade, type Lesson } from "@chalkai-physics/dsl";
import { FigureRegistry } from "@chalkai-physics/board-engine";
import { corePack } from "@chalkai-physics/pack-core";
import { mechanicsPack } from "@chalkai-physics/pack-mechanics";
import { kinematicsPack } from "@chalkai-physics/pack-kinematics";
import { electricityPack } from "@chalkai-physics/pack-electricity";
import { electromagnetismPack } from "@chalkai-physics/pack-electromagnetism";
import { opticsPack } from "@chalkai-physics/pack-optics";
import { thermalWavesPack } from "@chalkai-physics/pack-thermal-waves";
import {
  auditLessonLayout,
  LessonOrchestrator,
  OpenAiLlmClient,
} from "@chalkai-physics/orchestrator";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(repoRoot, ".env") });

function buildFullRegistry(): FigureRegistry {
  return new FigureRegistry()
    .register(corePack)
    .register(mechanicsPack)
    .register(kinematicsPack)
    .register(electricityPack)
    .register(electromagnetismPack)
    .register(opticsPack)
    .register(thermalWavesPack);
}

interface EvalProblem {
  id: string;
  grade: Grade;
  domain: string;
  title: string;
  text: string;
  expectedAnswers: Record<string, number>;
  expectedPlugins: string[];
}

function parseArgs() {
  const args = process.argv.slice(2);
  const offline = args.includes("--offline");
  const domainIdx = args.indexOf("--domain");
  const domain = domainIdx !== -1 ? args[domainIdx + 1] : undefined;
  const limitIdx = args.indexOf("--limit");
  const limit = limitIdx !== -1 ? Number(args[limitIdx + 1]) : undefined;
  return { offline, domain, limit };
}

function runOfflineEval(registry: FigureRegistry): void {
  const dir = path.join(repoRoot, "examples/lessons");
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  const hooks = registry.createValidationHooks();

  console.log(`\n=== Offline Lesson Quality Audit (${files.length} lessons, ${registry.list().length} registered figures) ===\n`);
  console.log("| Lesson | Grade | Steps | DSL | Layout Score | Labels | Overlaps |");
  console.log("| --- | --- | ---: | :---: | ---: | ---: | ---: |");

  let validCount = 0;
  let zeroOverlapCount = 0;
  let totalScore = 0;

  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), "utf-8")) as Lesson;
    const val = validateLesson(raw, hooks);
    const audit = auditLessonLayout(raw, registry);
    if (val.valid) validCount += 1;
    if (audit.overlappingLabelPairs === 0) zeroOverlapCount += 1;
    totalScore += audit.score;

    console.log(
      `| ${file.replace(".json", "")} | ${raw.meta.grade} | ${raw.steps.length} | ${val.valid ? "✅" : "❌"} | ${audit.score} | ${audit.totalLabels} | ${audit.overlappingLabelPairs} |`
    );
    if (audit.issues.length > 0) {
      audit.issues.forEach((iss) => console.log(`  ↳ ${iss}`));
    }
  }

  console.log("\nSummary:");
  console.log(`- DSL pass rate: ${validCount}/${files.length} (${Math.round((validCount / files.length) * 100)}%)`);
  console.log(`- Zero-overlap rate: ${zeroOverlapCount}/${files.length} (${Math.round((zeroOverlapCount / files.length) * 100)}%)`);
  console.log(`- Average layout score: ${(totalScore / Math.max(1, files.length)).toFixed(1)}/100\n`);

  if (validCount < files.length) process.exit(1);
}

async function runLiveEval(registry: FigureRegistry, domain?: string, limit?: number): Promise<void> {
  const llm = new OpenAiLlmClient();
  if (!llm.isConfigured()) {
    console.error("LLM_API_KEY is not set in .env. Run `pnpm eval --offline` for offline audit.");
    process.exit(1);
  }

  const probDir = path.join(__dirname, "problems");
  const files = fs.readdirSync(probDir).filter((f) => f.endsWith(".json")).sort();
  let problems: EvalProblem[] = files.flatMap(
    (f) => JSON.parse(fs.readFileSync(path.join(probDir, f), "utf-8")) as EvalProblem[]
  );
  if (domain) problems = problems.filter((p) => p.domain === domain);
  if (limit && Number.isFinite(limit)) problems = problems.slice(0, limit);

  const orch = new LessonOrchestrator(llm, registry);
  console.log(`\n=== ChalkAI Physics Eval (${problems.length} problems) ===\n`);

  let verifyPassed = 0;
  let answerMatched = 0;
  let answerTotal = 0;
  let totalLatencyMs = 0;

  for (const prob of problems) {
    const t0 = Date.now();
    process.stdout.write(`Running [${prob.id}] ${prob.title} ... `);
    try {
      const res = await orch.run({ text: prob.text, grade: prob.grade, mode: "problem" });
      const elapsed = Date.now() - t0;
      totalLatencyMs += elapsed;
      if (res.verification.passed) verifyPassed += 1;

      const expectedKeys = Object.keys(prob.expectedAnswers);
      let ok = true;
      if (expectedKeys.length > 0) {
        answerTotal += 1;
        const answers = res.meta.solution?.answers ?? [];
        for (const [sym, expVal] of Object.entries(prob.expectedAnswers)) {
          const found = answers.find(
            (a) =>
              a.symbol.replace(/[\\{}]/g, "").toLowerCase() === sym.toLowerCase() ||
              (typeof a.value === "number" && Math.abs(a.value - expVal) / Math.max(1e-6, Math.abs(expVal)) < 0.03)
          );
          if (!found) ok = false;
        }
        if (ok) answerMatched += 1;
      }

      console.log(
        `steps=${res.steps.length} verify=${res.verification.passed ? "✅" : "⚠️"} ans=${expectedKeys.length === 0 ? "qual" : ok ? "✅" : "❌"} layout=${res.layoutAudit.score} (${(elapsed / 1000).toFixed(1)}s)`
      );
    } catch (err) {
      console.log(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  console.log("\n=== Live Eval Summary ===");
  console.log(`- mathjs verify pass: ${verifyPassed}/${problems.length}`);
  if (answerTotal > 0) console.log(`- Answer accuracy: ${answerMatched}/${answerTotal}`);
  console.log(`- Avg latency: ${(totalLatencyMs / Math.max(1, problems.length) / 1000).toFixed(1)}s`);
}

async function main() {
  const { offline, domain, limit } = parseArgs();
  const registry = buildFullRegistry();

  if (offline) {
    runOfflineEval(registry);
  } else {
    await runLiveEval(registry, domain, limit);
  }
}

void main();
