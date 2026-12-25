import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect } from "vitest";
import { DEFAULT_BOARD_LAYOUT } from "@chalkai-physics/dsl";
import { computeProblemHash, defaultDatabasePath, LessonStore } from "./store.js";

it("uses ChalkAI Physics for new installations and preserves both previous database names", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "chalkai-physics-db-"));
  const current = path.join(dir, "chalkai-physics.db");
  const previous = path.join(dir, "chalkaloud.db");
  const legacy = path.join(dir, "physics_teacher.db");
  try {
    expect(defaultDatabasePath(dir)).toBe(current);
    fs.writeFileSync(legacy, "original");
    expect(defaultDatabasePath(dir)).toBe(legacy);
    fs.writeFileSync(previous, "previous");
    expect(defaultDatabasePath(dir)).toBe(previous);
    fs.writeFileSync(current, "new");
    expect(defaultDatabasePath(dir)).toBe(current);
    expect(fs.readFileSync(previous, "utf8")).toBe("previous");
    expect(fs.readFileSync(legacy, "utf8")).toBe("original");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("@chalkai-physics/server LessonStore", () => {
  it("isolates cache keys by studentLevel for the same problem", () => {
    const basicHash = computeProblemHash("质量 2kg 物块静止在 30° 斜面上", "senior", "problem", "basic");
    const stdHash = computeProblemHash("质量 2kg 物块静止在 30° 斜面上", "senior", "problem", "standard");
    const advHash = computeProblemHash("质量 2kg 物块静止在 30° 斜面上", "senior", "problem", "advanced");

    expect(basicHash).not.toBe(stdHash);
    expect(stdHash).not.toBe(advHash);
    expect(basicHash).not.toBe(advHash);
  });

  it("persists studentLevel and migrates legacy databases without student_level column", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-store-test-"));
    const dbPath = path.join(tmpDir, "legacy.db");
    const audioDir = path.join(tmpDir, "audio");

    try {
      // Simulate legacy DB schema before student_level existed
      const legacyDb = new DatabaseSync(dbPath);
      legacyDb.exec(`
        CREATE TABLE lessons (
          id TEXT PRIMARY KEY,
          cache_key TEXT NOT NULL,
          title TEXT NOT NULL,
          grade TEXT NOT NULL,
          problem_text TEXT NOT NULL,
          meta_json TEXT NOT NULL,
          board_json TEXT NOT NULL,
          verification_json TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE lesson_steps (
          lesson_id TEXT NOT NULL,
          step_index INTEGER NOT NULL,
          step_id TEXT NOT NULL,
          step_json TEXT NOT NULL,
          timing_json TEXT NOT NULL,
          audio_file TEXT,
          PRIMARY KEY (lesson_id, step_index)
        );
      `);
      legacyDb
        .prepare(
          `INSERT INTO lessons (id, cache_key, title, grade, problem_text, meta_json, board_json, verification_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          "les_legacy",
          "old_hash",
          "历史课程",
          "senior",
          "旧题干",
          JSON.stringify({ grade: "senior", mode: "problem", domains: ["mechanics"], knowledgePoints: [] }),
          JSON.stringify(DEFAULT_BOARD_LAYOUT),
          JSON.stringify({ passed: true, checkedCount: 0, verifiedValues: {}, discrepancies: [] }),
          1000
        );
      legacyDb.close();

      // Open with LessonStore -> should migrate cleanly
      const store = new LessonStore(dbPath, audioDir);
      const legacy = store.getLesson("les_legacy");
      expect(legacy?.studentLevel).toBe("standard");
      expect(legacy?.meta.studentLevel).toBe("standard");

      // Save a new lesson with basic studentLevel & usage metrics
      store.saveLesson({
        id: "les_basic",
        cacheKey: computeProblemHash("斜面题", "senior", "problem", "basic"),
        title: "斜面题（基础）",
        grade: "senior",
        studentLevel: "basic",
        problemText: "斜面题",
        meta: {
          grade: "senior",
          studentLevel: "basic",
          mode: "problem",
          domains: ["mechanics"],
          knowledgePoints: [],
        },
        board: DEFAULT_BOARD_LAYOUT,
        verification: { passed: true, checkedCount: 0, verifiedValues: {}, discrepancies: [] },
        usage: {
          totalDurationMs: 4200,
          ttfsMs: 2100,
          promptTokens: 600,
          completionTokens: 350,
          totalTokens: 950,
          reasoningTokens: 0,
          llmCalls: 4,
          ttsDurationMs: 800,
          ttsSteps: 3,
          cached: false,
          stages: [
            {
              stage: "solving",
              label: "解题推导",
              role: "solver",
              model: "qwen3.7-plus",
              durationMs: 1200,
              promptTokens: 200,
              completionTokens: 120,
              totalTokens: 320,
            },
          ],
        },
        steps: [],
        createdAt: 2000,
      });

      const fetched = store.getLesson("les_basic");
      expect(fetched?.studentLevel).toBe("basic");
      expect(fetched?.meta.studentLevel).toBe("basic");
      expect(fetched?.usage?.totalTokens).toBe(950);
      expect(fetched?.usage?.ttfsMs).toBe(2100);
      expect(legacy?.usage).toBeNull();

      const listed = store.listLessons(10);
      expect(listed.find((l) => l.id === "les_basic")?.studentLevel).toBe("basic");
      expect(listed.find((l) => l.id === "les_legacy")?.studentLevel).toBe("standard");

      // Built-in sample lessons should be persisted & retrievable by ID,
      // but excluded from user recent lessons list and user cache lookup.
      store.saveLesson({
        id: "incline-static-01",
        cacheKey: "sample:deadbeef",
        title: "内置示范课",
        grade: "senior",
        studentLevel: "standard",
        problemText: "示范题干",
        meta: {
          grade: "senior",
          studentLevel: "standard",
          mode: "problem",
          domains: ["mechanics"],
          knowledgePoints: [],
        },
        board: DEFAULT_BOARD_LAYOUT,
        verification: { passed: true, checkedCount: 0, verifiedValues: {}, discrepancies: [] },
        steps: [],
        createdAt: 0,
        isSample: true,
      });

      const sample = store.getLesson("incline-static-01");
      expect(sample?.isSample).toBe(true);
      expect(store.listLessons(20).some((l) => l.id === "incline-static-01")).toBe(false);
      expect(store.findByCacheKey("sample:deadbeef")).toBeNull();

      // Persists uploaded problem image and reads it back as data URL
      const rawImgB64 = Buffer.from("fake-jpeg-bytes").toString("base64");
      const savedImgName = store.saveImage("les_img", `data:image/jpeg;base64,${rawImgB64}`);
      expect(savedImgName).toBeTruthy();
      expect(store.hasImageFile(savedImgName)).toBe(true);
      expect(store.readImageAsDataUrl(savedImgName)).toBe(`data:image/jpeg;base64,${rawImgB64}`);

      store.saveLesson({
        id: "les_img",
        cacheKey: "img_hash",
        title: "图片物理题",
        grade: "senior",
        studentLevel: "standard",
        problemText: "",
        problemImage: savedImgName,
        meta: {
          grade: "senior",
          studentLevel: "standard",
          mode: "problem",
          domains: ["mechanics"],
          knowledgePoints: [],
        },
        board: DEFAULT_BOARD_LAYOUT,
        verification: { passed: true, checkedCount: 0, verifiedValues: {}, discrepancies: [] },
        steps: [],
        createdAt: 3000,
      });

      const fetchedImg = store.getLesson("les_img");
      expect(fetchedImg?.problemImage).toBe(savedImgName);
      expect(store.listLessons(10).find((l) => l.id === "les_img")?.problemImage).toBe(savedImgName);

      store.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
