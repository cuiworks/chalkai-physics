import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  StudentLevelSchema,
  type BoardLayout,
  type Grade,
  type LessonMeta,
  type LessonUsageMetrics,
  type Step,
  type StepTiming,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import type { VerificationResult } from "@chalkai-physics/orchestrator";
import { parseMp3DurationMs } from "@chalkai-physics/volc";

// Keep upgrades on the existing database without moving the SQLite WAL or sidecar files.
export function defaultDatabasePath(dataDir: string): string {
  const candidates = ["chalkai-physics.db", "chalkaloud.db", "physics_teacher.db"]
    .map(name => path.join(dataDir, name));
  return candidates.find(file => fs.existsSync(file)) ?? candidates[0];
}

function rescaleStepTiming(
  timing: StepTiming,
  newDurationMs: number,
  newOffsetMs: number
): StepTiming {
  const oldDur = Math.max(1, timing.durationMs);
  const scale = newDurationMs / oldDur;
  const cueTimesMs: Record<string, number> = {};
  for (const [k, v] of Object.entries(timing.cueTimesMs)) {
    cueTimesMs[k] = Math.round(v * scale);
  }
  const words = timing.words.map((w) => ({
    word: w.word,
    startMs: Math.round(w.startMs * scale),
    endMs: Math.round(w.endMs * scale),
  }));
  return {
    ...timing,
    offsetMs: newOffsetMs,
    durationMs: newDurationMs,
    cueTimesMs,
    words,
  };
}

export interface StoredStep {
  step: Step;
  timing: StepTiming;
  audioFile: string | null;
}

function parseStudentLevel(raw: unknown): StudentLevel {
  const res = StudentLevelSchema.safeParse(raw);
  return res.success ? res.data : "standard";
}

export interface StoredLesson {
  id: string;
  cacheKey: string;
  title: string;
  grade: Grade;
  studentLevel: StudentLevel;
  problemText: string;
  problemImage?: string | null;
  meta: LessonMeta;
  board: BoardLayout;
  verification: VerificationResult;
  usage?: LessonUsageMetrics | null;
  steps: StoredStep[];
  createdAt: number;
  isSample?: boolean;
}

export function computeProblemHash(
  text: string,
  grade: Grade,
  mode: string,
  studentLevel: StudentLevel = "standard"
): string {
  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[，。！？；：]/g, (ch) => ({ "，": ",", "。": ".", "！": "!", "？": "?", "；": ";", "：": ":" }[ch] ?? ch));
  return createHash("sha256")
    .update(`${grade}::${mode}::${studentLevel}::${normalized}`)
    .digest("hex")
    .slice(0, 24);
}

export class LessonStore {
  private db: DatabaseSync;
  readonly audioDir: string;
  readonly imageDir: string;

  constructor(dbPath: string, audioDir: string, imageDir?: string) {
    const resolvedDb = dbPath.startsWith("file:") ? dbPath.slice(5) : dbPath;
    const resolvedImageDir = imageDir ?? path.join(path.dirname(audioDir), "images");
    fs.mkdirSync(path.dirname(resolvedDb), { recursive: true });
    fs.mkdirSync(audioDir, { recursive: true });
    fs.mkdirSync(resolvedImageDir, { recursive: true });
    this.audioDir = audioDir;
    this.imageDir = resolvedImageDir;

    this.db = new DatabaseSync(resolvedDb);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS lessons (
        id TEXT PRIMARY KEY,
        cache_key TEXT NOT NULL,
        title TEXT NOT NULL,
        grade TEXT NOT NULL,
        student_level TEXT NOT NULL DEFAULT 'standard',
        problem_text TEXT NOT NULL,
        problem_image TEXT,
        meta_json TEXT NOT NULL,
        board_json TEXT NOT NULL,
        verification_json TEXT NOT NULL,
        usage_json TEXT,
        is_sample INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_lessons_cache_key ON lessons(cache_key);

      CREATE TABLE IF NOT EXISTS lesson_steps (
        lesson_id TEXT NOT NULL,
        step_index INTEGER NOT NULL,
        step_id TEXT NOT NULL,
        step_json TEXT NOT NULL,
        timing_json TEXT NOT NULL,
        audio_file TEXT,
        PRIMARY KEY (lesson_id, step_index)
      );

      CREATE TABLE IF NOT EXISTS feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        lesson_id TEXT NOT NULL,
        step_id TEXT,
        rating INTEGER,
        comment TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);

    // Backfill newly added columns for existing SQLite databases created before this migration
    const cols = this.db.prepare(`PRAGMA table_info(lessons)`).all() as Array<{ name?: string }>;
    if (!cols.some((c) => c.name === "student_level")) {
      this.db.exec(`ALTER TABLE lessons ADD COLUMN student_level TEXT NOT NULL DEFAULT 'standard'`);
    }
    if (!cols.some((c) => c.name === "usage_json")) {
      this.db.exec(`ALTER TABLE lessons ADD COLUMN usage_json TEXT`);
    }
    if (!cols.some((c) => c.name === "is_sample")) {
      this.db.exec(`ALTER TABLE lessons ADD COLUMN is_sample INTEGER NOT NULL DEFAULT 0`);
    }
    if (!cols.some((c) => c.name === "problem_image")) {
      this.db.exec(`ALTER TABLE lessons ADD COLUMN problem_image TEXT`);
    }
  }

  hasImageFile(filename: string | null | undefined): boolean {
    if (!filename) return false;
    return fs.existsSync(path.join(this.imageDir, filename));
  }

  saveImage(lessonId: string, dataUrl: string): string | null {
    const match = dataUrl.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/s);
    if (!match) return null;
    const rawSubtype = match[1].toLowerCase();
    const ext =
      rawSubtype === "jpeg" || rawSubtype === "jpg"
        ? "jpg"
        : rawSubtype === "png"
          ? "png"
          : rawSubtype === "webp"
            ? "webp"
            : "jpg";
    const safeLesson = lessonId.replace(/[^a-zA-Z0-9_-]/g, "");
    const filename = `${safeLesson}_${Date.now()}.${ext}`;
    const buf = Buffer.from(match[2], "base64");
    if (buf.length === 0) return null;
    fs.writeFileSync(path.join(this.imageDir, filename), buf);
    return filename;
  }

  readImageAsDataUrl(filename: string | null | undefined): string | null {
    if (!filename) return null;
    const safeName = path.basename(filename);
    const fullPath = path.join(this.imageDir, safeName);
    if (!fs.existsSync(fullPath)) return null;
    const ext = path.extname(safeName).toLowerCase();
    const mime =
      ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
    const b64 = fs.readFileSync(fullPath).toString("base64");
    return `data:${mime};base64,${b64}`;
  }

  hasAudioFile(filename: string | null): boolean {
    if (!filename) return false;
    return fs.existsSync(path.join(this.audioDir, filename));
  }

  saveAudio(lessonId: string, stepId: string, buf: Buffer, ext: string): string {
    const safeLesson = lessonId.replace(/[^a-zA-Z0-9_-]/g, "");
    const safeStep = stepId.replace(/[^a-zA-Z0-9_-]/g, "");
    const filename = `${safeLesson}_${safeStep}_${Date.now()}.${ext}`;
    fs.writeFileSync(path.join(this.audioDir, filename), buf);
    return filename;
  }

  updateLessonSteps(lessonId: string, steps: StoredStep[]): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare(`DELETE FROM lesson_steps WHERE lesson_id = ?`).run(lessonId);
      const insertStep = this.db.prepare(`
        INSERT INTO lesson_steps (lesson_id, step_index, step_id, step_json, timing_json, audio_file)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      steps.forEach((s, idx) => {
        insertStep.run(
          lessonId,
          idx,
          s.step.id,
          JSON.stringify(s.step),
          JSON.stringify(s.timing),
          s.audioFile
        );
      });
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  saveLesson(lesson: StoredLesson): void {
    const studentLevel = parseStudentLevel(lesson.studentLevel ?? lesson.meta.studentLevel);
    const metaWithLevel: LessonMeta = { ...lesson.meta, studentLevel };
    const insertLesson = this.db.prepare(`
      INSERT OR REPLACE INTO lessons
      (id, cache_key, title, grade, student_level, problem_text, problem_image, meta_json, board_json, verification_json, usage_json, is_sample, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertLesson.run(
      lesson.id,
      lesson.cacheKey,
      lesson.title,
      lesson.grade,
      studentLevel,
      lesson.problemText,
      lesson.problemImage ?? null,
      JSON.stringify(metaWithLevel),
      JSON.stringify(lesson.board),
      JSON.stringify(lesson.verification),
      lesson.usage ? JSON.stringify(lesson.usage) : null,
      lesson.isSample ? 1 : 0,
      lesson.createdAt
    );

    const delSteps = this.db.prepare(`DELETE FROM lesson_steps WHERE lesson_id = ?`);
    delSteps.run(lesson.id);

    const insertStep = this.db.prepare(`
      INSERT INTO lesson_steps (lesson_id, step_index, step_id, step_json, timing_json, audio_file)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    lesson.steps.forEach((s, idx) => {
      insertStep.run(
        lesson.id,
        idx,
        s.step.id,
        JSON.stringify(s.step),
        JSON.stringify(s.timing),
        s.audioFile
      );
    });
  }

  findByCacheKey(cacheKey: string): StoredLesson | null {
    const row = this.db
      .prepare(`SELECT id FROM lessons WHERE cache_key = ? AND is_sample = 0 ORDER BY created_at DESC LIMIT 1`)
      .get(cacheKey) as { id: string } | undefined;
    if (!row) return null;
    return this.getLesson(row.id);
  }

  getLesson(id: string): StoredLesson | null {
    const row = this.db.prepare(`SELECT * FROM lessons WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) return null;

    const stepRows = this.db
      .prepare(`SELECT * FROM lesson_steps WHERE lesson_id = ? ORDER BY step_index ASC`)
      .all(id) as Record<string, unknown>[];

    let runningOffsetMs = 0;
    let needsPersist = false;
    const steps: StoredStep[] = stepRows.map((sr) => {
      const step = JSON.parse(String(sr.step_json)) as Step;
      let timing = JSON.parse(String(sr.timing_json)) as StepTiming;
      const audioFile = sr.audio_file ? String(sr.audio_file) : null;

      let targetDurationMs = timing.durationMs;
      if (audioFile && audioFile.endsWith(".mp3")) {
        const fullPath = path.join(this.audioDir, audioFile);
        if (fs.existsSync(fullPath)) {
          const actualMs = parseMp3DurationMs(fs.readFileSync(fullPath));
          if (actualMs && actualMs > 0) {
            const relDiff = Math.abs(actualMs - timing.durationMs) / actualMs;
            if (relDiff > 0.08) {
              targetDurationMs = actualMs;
              needsPersist = true;
            }
          }
        }
      }

      if (targetDurationMs !== timing.durationMs || timing.offsetMs !== runningOffsetMs) {
        timing = rescaleStepTiming(timing, targetDurationMs, runningOffsetMs);
        needsPersist = true;
      }
      runningOffsetMs += timing.durationMs;
      return { step, timing, audioFile };
    });

    if (needsPersist) {
      const updateStmt = this.db.prepare(
        `UPDATE lesson_steps SET timing_json = ? WHERE lesson_id = ? AND step_index = ?`
      );
      steps.forEach((s, idx) => {
        updateStmt.run(JSON.stringify(s.timing), String(row.id), idx);
      });
    }

    const parsedMeta = JSON.parse(String(row.meta_json)) as LessonMeta;
    const studentLevel = parseStudentLevel(row.student_level ?? parsedMeta.studentLevel);
    let usage: LessonUsageMetrics | null = null;
    if (typeof row.usage_json === "string" && row.usage_json.trim()) {
      try {
        usage = JSON.parse(row.usage_json) as LessonUsageMetrics;
      } catch {
        usage = null;
      }
    }

    return {
      id: String(row.id),
      cacheKey: String(row.cache_key),
      title: String(row.title),
      grade: String(row.grade) as Grade,
      studentLevel,
      problemText: String(row.problem_text),
      problemImage: row.problem_image ? String(row.problem_image) : null,
      meta: { ...parsedMeta, studentLevel },
      board: JSON.parse(String(row.board_json)) as BoardLayout,
      verification: JSON.parse(String(row.verification_json)) as VerificationResult,
      usage,
      createdAt: Number(row.created_at),
      isSample: Boolean(row.is_sample),
      steps,
    };
  }

  listLessons(limit = 30): Array<{
    id: string;
    title: string;
    grade: Grade;
    studentLevel: StudentLevel;
    problemText: string;
    problemImage: string | null;
    stepCount: number;
    createdAt: number;
  }> {
    const rows = this.db
      .prepare(
        `SELECT l.id, l.title, l.grade, l.student_level, l.problem_text, l.problem_image, l.created_at,
                (SELECT COUNT(*) FROM lesson_steps s WHERE s.lesson_id = l.id) AS step_count
         FROM lessons l WHERE l.is_sample = 0 ORDER BY l.created_at DESC LIMIT ?`
      )
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      grade: String(r.grade) as Grade,
      studentLevel: parseStudentLevel(r.student_level),
      problemText: String(r.problem_text),
      problemImage: r.problem_image ? String(r.problem_image) : null,
      stepCount: Number(r.step_count),
      createdAt: Number(r.created_at),
    }));
  }

  addFeedback(lessonId: string, stepId: string | null, rating: number | null, comment: string): void {
    this.db
      .prepare(
        `INSERT INTO feedback (lesson_id, step_id, rating, comment, created_at) VALUES (?, ?, ?, ?, ?)`
      )
      .run(lessonId, stepId, rating, comment, Date.now());
  }

  listFeedback(lessonId: string): Array<{
    id: number;
    lessonId: string;
    stepId: string | null;
    rating: number | null;
    comment: string;
    createdAt: number;
  }> {
    const rows = this.db
      .prepare(`SELECT * FROM feedback WHERE lesson_id = ? ORDER BY created_at DESC`)
      .all(lessonId) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: Number(r.id),
      lessonId: String(r.lesson_id),
      stepId: r.step_id ? String(r.step_id) : null,
      rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
      comment: String(r.comment),
      createdAt: Number(r.created_at),
    }));
  }

  close(): void {
    this.db.close();
  }
}
