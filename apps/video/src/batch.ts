import fs from "node:fs";
import path from "node:path";
import {
  GradeSchema,
  LessonModeSchema,
  LessonSchema,
  StudentLevelSchema,
  type Grade,
  type Lesson,
  type LessonMode,
  type LessonUsageMetrics,
  type StepTiming,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import { FigureRegistry, type ThemeName } from "@chalkai-physics/board-engine";
import { corePack } from "@chalkai-physics/pack-core";
import { mechanicsPack } from "@chalkai-physics/pack-mechanics";
import { kinematicsPack } from "@chalkai-physics/pack-kinematics";
import { electricityPack } from "@chalkai-physics/pack-electricity";
import { electromagnetismPack } from "@chalkai-physics/pack-electromagnetism";
import { opticsPack } from "@chalkai-physics/pack-optics";
import { thermalWavesPack } from "@chalkai-physics/pack-thermal-waves";
import { OpenAiLlmClient, type VerificationResult } from "@chalkai-physics/orchestrator";
import { DoubaoTtsClient } from "@chalkai-physics/volc";
import { computeProblemHash, LessonStore, type StoredLesson } from "@chalkai-physics/server/store";
import { lessonNeedsAudioRepair, LessonJobManager } from "@chalkai-physics/server/jobs";
import type { AudioTrack } from "./audio.js";
import { VideoRenderer, type ExportLessonInput, type ExportOptions, type ExportResult } from "./exporter.js";
import type { BrandInfo } from "./payload.js";
import type { VideoFormat } from "./profiles.js";

export interface BatchProblemItem {
  id?: string;
  text: string;
  grade?: Grade;
  studentLevel?: StudentLevel;
  mode?: LessonMode;
  title?: string;
  coverTitle?: string;
  tag?: string;
  theme?: ThemeName;
}

export interface BatchDefaults {
  grade: Grade;
  studentLevel: StudentLevel;
  mode: LessonMode;
  theme: ThemeName;
}

export function createFullRegistry(): FigureRegistry {
  return new FigureRegistry()
    .register(corePack)
    .register(mechanicsPack)
    .register(kinematicsPack)
    .register(electricityPack)
    .register(electromagnetismPack)
    .register(opticsPack)
    .register(thermalWavesPack);
}

export function slugify(input: string, fallback: string): string {
  const ascii = input
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return ascii || fallback;
}

function normalizeRawItem(raw: unknown): BatchProblemItem {
  if (typeof raw === "string") {
    return { text: raw.trim() };
  }
  if (!raw || typeof raw !== "object") {
    throw new Error(`Invalid batch item: ${JSON.stringify(raw)}`);
  }
  const o = raw as Record<string, unknown>;
  const text = typeof o.text === "string" ? o.text.trim() : "";
  if (!text) {
    throw new Error(`Batch item is missing non-empty "text": ${JSON.stringify(raw)}`);
  }
  const grade = o.grade ? GradeSchema.parse(o.grade) : undefined;
  const studentLevel = o.studentLevel ? StudentLevelSchema.parse(o.studentLevel) : undefined;
  const mode = o.mode ? LessonModeSchema.parse(o.mode) : undefined;
  const theme =
    o.theme === "whiteboard" || o.theme === "blackboard" || o.theme === "textbook"
      ? o.theme
      : undefined;
  return {
    id: typeof o.id === "string" && o.id.trim() ? o.id.trim() : undefined,
    text,
    grade,
    studentLevel,
    mode,
    title: typeof o.title === "string" && o.title.trim() ? o.title.trim() : undefined,
    coverTitle: typeof o.coverTitle === "string" && o.coverTitle.trim() ? o.coverTitle.trim() : undefined,
    tag: typeof o.tag === "string" && o.tag.trim() ? o.tag.trim() : undefined,
    theme,
  };
}

/**
 * Parses a batch input file:
 * - `.json`: array of strings/objects, or `{ defaults?, items: [...] }`
 * - `.jsonl` / `.ndjson`: one JSON string/object per non-empty line
 * - `.txt` / `.md`: blank-line separated problems (or numbered lines like `1. ...`)
 */
export function parseBatchFile(filePath: string): {
  items: BatchProblemItem[];
  defaults?: Partial<BatchDefaults>;
} {
  const raw = fs.readFileSync(filePath, "utf-8").trim();
  const ext = path.extname(filePath).toLowerCase();

  if (ext === ".json") {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return { items: parsed.map(normalizeRawItem) };
    }
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as { items?: unknown }).items)) {
      const obj = parsed as { items: unknown[]; defaults?: Partial<BatchDefaults> };
      return {
        items: obj.items.map(normalizeRawItem),
        defaults: obj.defaults,
      };
    }
    throw new Error("JSON batch file must be an array or an object with an `items` array");
  }

  if (ext === ".jsonl" || ext === ".ndjson") {
    const items = raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => normalizeRawItem(JSON.parse(l)));
    return { items };
  }

  // Plain text / Markdown: split on blank lines; fallback to single-line numbered items
  const blocks = raw
    .split(/\r?\n\s*\r?\n/)
    .map((b) =>
      b
        .replace(/^#+\s*/gm, "")
        .replace(/^\s*(?:\d+[.、)）]|[-*])\s+/, "")
        .trim()
    )
    .filter((b) => b && !b.startsWith("//"));

  return {
    items: blocks.map((text) => ({ text })),
  };
}

export function storedLessonToExportInput(
  stored: StoredLesson,
  audioDir: string
): ExportLessonInput {
  const lesson: Lesson = {
    id: stored.id,
    title: stored.title,
    meta: stored.meta,
    board: stored.board,
    steps: stored.steps.map((s) => s.step),
  };
  const timings: StepTiming[] = stored.steps.map((s) => s.timing);
  const audioTracks: AudioTrack[] = [];
  for (const s of stored.steps) {
    if (!s.audioFile) continue;
    const full = path.join(audioDir, s.audioFile);
    if (fs.existsSync(full)) {
      audioTracks.push({ file: full, offsetMs: s.timing.offsetMs });
    }
  }
  return {
    lesson,
    timings,
    audioTracks,
    problemText: stored.problemText,
    verification: stored.verification,
    usage: stored.usage ?? null,
  };
}

export function loadSampleLessonFile(repoRoot: string, sampleIdOrPath: string): Lesson {
  const candidates = [
    sampleIdOrPath,
    path.join(repoRoot, "examples/lessons", sampleIdOrPath),
    path.join(repoRoot, "examples/lessons", `${sampleIdOrPath}.json`),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      const parsed = JSON.parse(fs.readFileSync(p, "utf-8"));
      return LessonSchema.parse(parsed);
    }
  }
  throw new Error(`Sample lesson not found: ${sampleIdOrPath}`);
}

export async function synthesizeSampleAudio(params: {
  lesson: Lesson;
  tts: DoubaoTtsClient;
  store: LessonStore;
  log?: (msg: string) => void;
}): Promise<{ timings: StepTiming[]; audioTracks: AudioTrack[] }> {
  const { lesson, tts, store, log } = params;
  const timings: StepTiming[] = [];
  const audioTracks: AudioTrack[] = [];
  let offsetMs = 0;

  for (let i = 0; i < lesson.steps.length; i++) {
    const step = lesson.steps[i];
    log?.(`  TTS step ${i + 1}/${lesson.steps.length} (${step.id})...`);
    const res = await tts.synthesizeStep(step, offsetMs);
    timings.push(res.timing);
    if (res.audioBuffer && res.audioBuffer.length > 0) {
      const ext = res.format === "ogg_opus" ? "ogg" : res.format;
      const filename = store.saveAudio(`sample_${lesson.id}`, step.id, res.audioBuffer, ext);
      audioTracks.push({ file: path.join(store.audioDir, filename), offsetMs });
    }
    offsetMs += res.timing.durationMs;
  }
  return { timings, audioTracks };
}

export async function generateOrLoadLesson(params: {
  item: BatchProblemItem;
  defaults: BatchDefaults;
  store: LessonStore;
  llm: OpenAiLlmClient;
  tts: DoubaoTtsClient;
  jobs: LessonJobManager;
  bypassCache?: boolean;
  log?: (msg: string) => void;
}): Promise<{ stored: StoredLesson; fromCache: boolean }> {
  const { item, defaults, store, llm, tts, jobs, bypassCache, log } = params;
  const grade = item.grade ?? defaults.grade;
  const studentLevel = item.studentLevel ?? defaults.studentLevel;
  const mode = item.mode ?? defaults.mode;
  const cacheKey = computeProblemHash(item.text, grade, mode, studentLevel);

  if (!bypassCache) {
    const hit = store.findByCacheKey(cacheKey);
    if (hit && hit.steps.length > 0) {
      if (lessonNeedsAudioRepair(hit, store, tts)) {
        log?.(`  Cache hit (${hit.id}), repairing missing TTS audio...`);
        const repairJob = jobs.startRepairJob(hit);
        await repairJob.done;
        if (repairJob.status === "failed") {
          throw new Error(repairJob.error?.message ?? "Audio repair failed");
        }
        const reloaded = store.getLesson(hit.id);
        return { stored: reloaded ?? hit, fromCache: true };
      }
      log?.(`  Cache hit (${hit.id}, ${hit.steps.length} steps)`);
      return { stored: hit, fromCache: true };
    }
  }

  if (!llm.isConfigured()) {
    throw new Error(
      "LLM_API_KEY is not configured in .env; cannot generate new lessons (use --lesson or --sample to export offline)."
    );
  }

  log?.(`  Generating lesson via LLM + TTS (${grade}/${studentLevel}/${mode})...`);
  const job = jobs.startGenerationJob({
    text: item.text,
    grade,
    studentLevel,
    mode,
    cacheKey,
  });
  await job.done;

  if (job.status !== "completed") {
    throw new Error(job.error?.message ?? `Generation ended with status=${job.status}`);
  }
  const saved = store.getLesson(job.lessonId);
  if (!saved) {
    throw new Error(`Generated lesson ${job.lessonId} was not persisted to store`);
  }
  return { stored: saved, fromCache: false };
}

export interface BatchRunOptions {
  items: BatchProblemItem[];
  defaults: BatchDefaults;
  outDir: string;
  formats: VideoFormat[];
  fps: number;
  workers: number;
  tailMs: number;
  showSubtitles: boolean;
  brand: BrandInfo;
  bgmFile?: string;
  bgmVolume?: number;
  bypassCache?: boolean;
  skipExisting?: boolean;
  strictVerify?: boolean;
  store: LessonStore;
  llm: OpenAiLlmClient;
  tts: DoubaoTtsClient;
  jobs: LessonJobManager;
  renderer: VideoRenderer;
  log?: (msg: string) => void;
}

export interface BatchItemReport {
  index: number;
  slug: string;
  status: "ok" | "skipped_verification" | "failed";
  lessonId?: string;
  fromCache?: boolean;
  verification?: VerificationResult;
  usage?: LessonUsageMetrics | null;
  exportResult?: ExportResult;
  error?: string;
}

export async function runBatch(opts: BatchRunOptions): Promise<{
  reports: BatchItemReport[];
  manifestPath: string;
  summaryPath: string;
}> {
  const { items, defaults, outDir, log } = opts;
  fs.mkdirSync(outDir, { recursive: true });

  const reports: BatchItemReport[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const num = String(i + 1).padStart(3, "0");
    const slug = `${num}_${slugify(item.id ?? item.title ?? item.text.slice(0, 18), `item-${num}`)}`;
    const itemDir = path.join(outDir, slug);
    log?.(`\n[${i + 1}/${items.length}] ${slug}`);

    try {
      const { stored, fromCache } = await generateOrLoadLesson({
        item,
        defaults,
        store: opts.store,
        llm: opts.llm,
        tts: opts.tts,
        jobs: opts.jobs,
        bypassCache: opts.bypassCache,
        log,
      });

      if (opts.strictVerify && stored.verification && !stored.verification.passed) {
        log?.(`  ⚠️ Skipped (--strict-verify): ${stored.verification.discrepancies.join("; ")}`);
        reports.push({
          index: i + 1,
          slug,
          status: "skipped_verification",
          lessonId: stored.id,
          fromCache,
          verification: stored.verification,
          usage: stored.usage ?? null,
        });
        continue;
      }

      const exportInput = storedLessonToExportInput(stored, opts.store.audioDir);
      const exportOpts: ExportOptions = {
        outDir: itemDir,
        slug,
        formats: opts.formats,
        theme: item.theme ?? defaults.theme,
        fps: opts.fps,
        workers: opts.workers,
        tailMs: opts.tailMs,
        showSubtitles: opts.showSubtitles,
        brand: opts.brand,
        bgmFile: opts.bgmFile,
        bgmVolume: opts.bgmVolume,
        pcmSampleRate: opts.tts.config.tts.sampleRate,
        overrideTitle: item.title,
        overrideCoverTitle: item.coverTitle,
        overrideTag: item.tag,
        skipExisting: opts.skipExisting,
        onProgress: ({ format, frame, totalFrames }) => {
          if (frame === totalFrames || frame % Math.max(15, opts.fps) === 0) {
            const pct = Math.round((frame / totalFrames) * 100);
            log?.(`  [${format}] ${frame}/${totalFrames} (${pct}%)`);
          }
        },
      };

      const exportResult = await opts.renderer.exportLesson(exportInput, exportOpts);
      log?.(
        `  ✅ Done (${exportResult.durationSec.toFixed(1)}s) → ${path.relative(process.cwd(), itemDir)}`
      );
      reports.push({
        index: i + 1,
        slug,
        status: "ok",
        lessonId: stored.id,
        fromCache,
        verification: stored.verification,
        usage: stored.usage ?? null,
        exportResult,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log?.(`  ❌ Failed: ${message}`);
      reports.push({
        index: i + 1,
        slug,
        status: "failed",
        error: message,
      });
    }
  }

  const totalTokens = reports.reduce(
    (sum, r) => sum + (r.fromCache ? 0 : (r.usage?.totalTokens ?? 0)),
    0
  );
  const manifestPath = path.join(outDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        total: items.length,
        succeeded: reports.filter((r) => r.status === "ok").length,
        skippedVerification: reports.filter((r) => r.status === "skipped_verification").length,
        failed: reports.filter((r) => r.status === "failed").length,
        freshLlmTokens: totalTokens,
        items: reports.map((r) => ({
          index: r.index,
          slug: r.slug,
          status: r.status,
          lessonId: r.lessonId,
          fromCache: r.fromCache,
          verificationPassed: r.verification?.passed ?? null,
          discrepancies: r.verification?.discrepancies ?? [],
          durationSec: r.exportResult?.durationSec ?? null,
          videoTitle: r.exportResult?.copy.videoTitle ?? null,
          outputs: r.exportResult?.outputs.map((o) => ({
            format: o.format,
            videoPath: path.relative(outDir, o.videoPath),
            coverPath: path.relative(outDir, o.coverPath),
          })),
          error: r.error ?? null,
        })),
      },
      null,
      2
    ),
    "utf-8"
  );

  const summaryLines = [
    `# 批量物理讲题视频产出清单`,
    "",
    `- 生成时间：${new Date().toISOString()}`,
    `- 总计：${items.length} 条 | 成功：${reports.filter((r) => r.status === "ok").length} | 复算拦截：${reports.filter((r) => r.status === "skipped_verification").length} | 失败：${reports.filter((r) => r.status === "failed").length}`,
    `- 本次新消耗 LLM Tokens：${totalTokens}`,
    "",
    "| # | Slug | 状态 | 数值复算 | 时长 | 视频标题 | 目录 |",
    "|---|---|---|---|---|---|---|",
    ...reports.map((r) => {
      const verifyCell =
        r.verification === undefined
          ? "-"
          : r.verification.passed
            ? "✅ 通过"
            : `⚠️ 需抽检`;
      const dur = r.exportResult ? `${r.exportResult.durationSec.toFixed(1)}s` : "-";
      const title = r.exportResult?.copy.videoTitle ?? r.error ?? "-";
      const statusCell =
        r.status === "ok"
          ? r.fromCache
            ? "✅ (缓存)"
            : "✅"
          : r.status === "skipped_verification"
            ? "⚠️ 跳过"
            : "❌ 失败";
      return `| ${r.index} | \`${r.slug}\` | ${statusCell} | ${verifyCell} | ${dur} | ${title} | \`${r.slug}/\` |`;
    }),
    "",
  ];
  const summaryPath = path.join(outDir, "SUMMARY.md");
  fs.writeFileSync(summaryPath, summaryLines.join("\n"), "utf-8");

  return { reports, manifestPath, summaryPath };
}
