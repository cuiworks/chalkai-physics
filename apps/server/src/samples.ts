import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { estimateStepTiming, LessonSchema, type Lesson } from "@chalkai-physics/dsl";
import type { LessonStore, StoredLesson, StoredStep } from "./store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const defaultSamplesDir = path.resolve(__dirname, "../../../examples/lessons");

function buildSampleLesson(lesson: Lesson, rawJson: string): StoredLesson {
  const digest = createHash("sha256").update(rawJson).digest("hex").slice(0, 16);
  let offsetMs = 0;
  const steps: StoredStep[] = lesson.steps.map((step) => {
    const timing = estimateStepTiming(step, offsetMs);
    offsetMs += timing.durationMs;
    return {
      step,
      timing,
      audioFile: null,
    };
  });

  const studentLevel = lesson.meta.studentLevel ?? "standard";
  const title = lesson.title ?? lesson.meta.title ?? lesson.id;
  const problemText = lesson.meta.problem?.text ?? title;

  return {
    id: lesson.id,
    cacheKey: `sample:${digest}`,
    title,
    grade: lesson.meta.grade,
    studentLevel,
    problemText,
    meta: { ...lesson.meta, studentLevel },
    board: lesson.board,
    verification: {
      passed: true,
      checkedCount: 0,
      verifiedValues: {},
      discrepancies: [],
    },
    usage: null,
    steps,
    createdAt: 0,
    isSample: true,
  };
}

/**
 * Loads all curated built-in lessons from `examples/lessons/*.json`.
 */
export function loadBuiltinSamples(samplesDir = defaultSamplesDir): Map<string, StoredLesson> {
  const map = new Map<string, StoredLesson>();
  if (!fs.existsSync(samplesDir)) return map;

  const files = fs
    .readdirSync(samplesDir)
    .filter((f) => f.endsWith(".json"))
    .sort();

  for (const file of files) {
    const fullPath = path.join(samplesDir, file);
    try {
      const raw = fs.readFileSync(fullPath, "utf8");
      const parsed = LessonSchema.parse(JSON.parse(raw));
      const stored = buildSampleLesson(parsed, raw);
      map.set(stored.id, stored);
    } catch (err) {
      console.warn(`[samples] Skipping invalid sample lesson ${file}:`, err);
    }
  }

  return map;
}

/**
 * Resolves a built-in sample lesson from SQLite (preserving pre-synthesized audio
 * files when the sample JSON has not changed) or seeds it into SQLite on first access.
 */
export function ensureBuiltinSampleInStore(
  lessonId: string,
  store: LessonStore,
  samples: Map<string, StoredLesson>
): StoredLesson | null {
  const sample = samples.get(lessonId);
  if (!sample) return null;

  const existing = store.getLesson(lessonId);
  if (existing && existing.cacheKey === sample.cacheKey && existing.isSample) {
    return existing;
  }

  store.saveLesson(sample);
  return store.getLesson(lessonId) ?? sample;
}
