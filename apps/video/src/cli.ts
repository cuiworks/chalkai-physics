#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import {
  GradeSchema,
  LessonModeSchema,
  StudentLevelSchema,
  type Grade,
  type LessonMode,
  type StudentLevel,
} from "@chalkai-physics/dsl";
import type { ThemeName } from "@chalkai-physics/board-engine";
import { OpenAiLlmClient } from "@chalkai-physics/orchestrator";
import { DoubaoTtsClient } from "@chalkai-physics/volc";
import { defaultDatabasePath, LessonStore } from "@chalkai-physics/server/store";
import { LessonJobManager } from "@chalkai-physics/server/jobs";
import {
  createFullRegistry,
  generateOrLoadLesson,
  loadSampleLessonFile,
  parseBatchFile,
  runBatch,
  slugify,
  storedLessonToExportInput,
  synthesizeSampleAudio,
  type BatchDefaults,
} from "./batch.js";
import { VideoRenderer } from "./exporter.js";
import { parseFormats } from "./profiles.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");

dotenv.config({ path: path.join(repoRoot, ".env") });

interface ParsedArgs {
  command: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
}

function parseArgv(argv: string[]): ParsedArgs {
  const args = argv.slice(2);
  let command = "help";
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  let i = 0;
  if (args[0] && !args[0].startsWith("-")) {
    command = args[0];
    i = 1;
  }

  for (; i < args.length; i++) {
    const token = args[i];
    if (token === "-h" || token === "--help") {
      flags.help = true;
    } else if (token.startsWith("--no-")) {
      flags[token.slice(5)] = false;
    } else if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      if (eq !== -1) {
        flags[token.slice(2, eq)] = token.slice(eq + 1);
      } else {
        const key = token.slice(2);
        const next = args[i + 1];
        if (next && !next.startsWith("-")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { command, positionals, flags };
}

function strFlag(flags: Record<string, string | boolean>, key: string, fallback?: string): string | undefined {
  const v = flags[key];
  if (typeof v === "string") return v;
  return fallback;
}

function numFlag(flags: Record<string, string | boolean>, key: string, fallback: number): number {
  const v = flags[key];
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return fallback;
}

function boolFlag(flags: Record<string, string | boolean>, key: string, fallback: boolean): boolean {
  const v = flags[key];
  if (typeof v === "boolean") return v;
  if (typeof v === "string") return v !== "false" && v !== "0";
  return fallback;
}

function parseTheme(raw?: string): ThemeName {
  const v = (raw ?? process.env.BOARD_THEME ?? process.env.DEFAULT_THEME ?? "whiteboard").trim();
  if (v === "whiteboard" || v === "blackboard" || v === "textbook") return v;
  throw new Error(`Invalid --theme "${v}" (use whiteboard | blackboard | textbook)`);
}

function createStore(): LessonStore {
  const dbUrl = process.env.DATABASE_URL ?? defaultDatabasePath(path.resolve(repoRoot, process.env.PT_DATA_DIR || "data"));
  const resolvedDb = dbUrl.startsWith("file:./")
    ? path.join(repoRoot, dbUrl.slice("file:./".length))
    : dbUrl;
  const audioDirRaw = process.env.AUDIO_STORAGE_DIR ?? path.join(process.env.PT_DATA_DIR || "data", "audio");
  const audioDir = path.isAbsolute(audioDirRaw) ? audioDirRaw : path.resolve(repoRoot, audioDirRaw);
  return new LessonStore(resolvedDb, audioDir);
}

function printHelp(): void {
  console.log(`
ChalkAI Physics 视频导出 & 批量内容生产工具

用法:
  pnpm video list
      列出本地数据库已缓存的讲解 (DB) 和内置示例讲解 (samples)

  pnpm video export --lesson <lessonId> [选项]
      将数据库中已生成的讲解直接导出为视频 + 封面 + SRT 字幕 + 发布文案（0 额外模型费用）

  pnpm video export --sample <sampleId> [--tts] [选项]
      将 examples/lessons/<sampleId>.json 导出为视频（加 --tts 则合成真实豆包语音）

  pnpm video generate --text "物理题目..." [选项]
      调用 LLM + TTS 生成一道新题讲解（命中缓存自动复用）并直接导出视频

  pnpm video batch <file.json|file.jsonl|file.txt> [选项]
      批量从题目清单生成讲解并导出成片，输出 manifest.json + SUMMARY.md + 每题独立发布包

常用选项:
  --format <vertical|landscape|both>   视频比例，默认 vertical (1080x1920 竖屏)
  --out <dir>                          输出目录，默认 ./out/<slug 或 batch>
  --theme <whiteboard|blackboard|textbook>  白板主题，默认读取 .env 或 whiteboard
  --fps <number>                       帧率，默认 30
  --workers <number>                   并行渲染页数，默认 min(3, CPU核数)
  --tail-ms <number>                   结尾画面停留毫秒数，默认 1500
  --brand <name>                       顶部账号名，默认 "ChalkAI Physics"
  --tag <text>                         顶部右侧标签（默认自动生成，如 "高中物理 · 力学"）
  --cta <text>                         底部引导语，默认 "关注我，每天一道物理题"
  --bgm <path>                         可选背景音乐文件（自动循环+低音量+淡入淡出）
  --bgm-volume <0..1>                  背景音乐音量，默认 0.12
  --no-subtitles                       关闭画面内嵌字幕（仍会生成 .srt）
  --grade <junior|senior>              默认年级，默认 senior
  --level <basic|standard|advanced>    讲解难度，默认 standard
  --mode <problem|concept>             模式，默认 problem
  --title <text>                       自定义标题
  --cover-title <text>                 自定义封面大字标题
  --bypass-cache                       忽略 SQLite 缓存强制重算
  --skip-existing                      已存在目标 MP4 时跳过渲染
  --strict-verify                      数值复算未通过时跳过导出，防止错题流出
  --limit <number>                     batch 模式下只跑前 N 题（便于先试跑）
`);
}

function commonExportConfig(flags: Record<string, string | boolean>) {
  const defaultWorkers = Math.max(1, Math.min(3, os.cpus().length));
  const bgmRaw = strFlag(flags, "bgm");
  return {
    formats: parseFormats(strFlag(flags, "format", "vertical")),
    theme: parseTheme(strFlag(flags, "theme")),
    fps: Math.max(10, Math.min(60, numFlag(flags, "fps", 30))),
    workers: Math.max(1, Math.min(6, numFlag(flags, "workers", defaultWorkers))),
    tailMs: Math.max(0, numFlag(flags, "tail-ms", 1500)),
    showSubtitles: boolFlag(flags, "subtitles", true),
    brand: {
      name: strFlag(flags, "brand", process.env.VIDEO_BRAND_NAME || "ChalkAI Physics")!,
      tag: strFlag(flags, "tag", "")!,
      cta: strFlag(flags, "cta", process.env.VIDEO_BRAND_CTA || "关注我，每天一道物理题")!,
    },
    bgmFile: bgmRaw ? path.resolve(process.cwd(), bgmRaw) : undefined,
    bgmVolume: numFlag(flags, "bgm-volume", 0.12),
    skipExisting: boolFlag(flags, "skip-existing", false),
    overrideTitle: strFlag(flags, "title"),
    overrideCoverTitle: strFlag(flags, "cover-title"),
    overrideTag: strFlag(flags, "tag"),
  };
}

async function cmdList(): Promise<void> {
  const store = createStore();
  try {
    const lessons = store.listLessons(50);
    console.log(`\n=== 本地数据库已缓存讲解 (${lessons.length}) ===`);
    if (lessons.length === 0) {
      console.log("  (空)");
    } else {
      for (const l of lessons) {
        const stored = store.getLesson(l.id);
        const audioCount = stored ? stored.steps.filter((s) => store.hasAudioFile(s.audioFile)).length : 0;
        const ok = stored?.verification?.passed ? "✓" : "!";
        console.log(
          `  ${l.id}  [${l.grade}/${l.studentLevel}] steps=${l.stepCount} audio=${audioCount}/${l.stepCount} verify=${ok}  ${l.title}`
        );
      }
    }
  } finally {
    store.close();
  }

  const samplesDir = path.join(repoRoot, "examples/lessons");
  const sampleFiles = fs
    .readdirSync(samplesDir)
    .filter((f) => f.endsWith(".json"))
    .sort();
  console.log(`\n=== 内置示例讲解 (${sampleFiles.length}) ===`);
  for (const f of sampleFiles) {
    console.log(`  ${f.replace(/\.json$/, "")}`);
  }
  console.log("");
}

async function cmdExport(flags: Record<string, string | boolean>): Promise<void> {
  const lessonId = strFlag(flags, "lesson");
  const sampleId = strFlag(flags, "sample");
  const allDb = boolFlag(flags, "all-db", false);

  if (!lessonId && !sampleId && !allDb) {
    throw new Error("请指定 --lesson <id>、--sample <id> 或 --all-db");
  }

  const cfg = commonExportConfig(flags);
  const store = createStore();
  const tts = new DoubaoTtsClient();
  const renderer = new VideoRenderer();

  try {
    if (allDb) {
      const limit = numFlag(flags, "limit", 50);
      const list = store.listLessons(limit);
      const baseOut = path.resolve(process.cwd(), strFlag(flags, "out", "./out/db-export")!);
      console.log(`准备从数据库导出 ${list.length} 条讲解 → ${baseOut}`);
      for (let i = 0; i < list.length; i++) {
        const row = list[i];
        const stored = store.getLesson(row.id);
        if (!stored || stored.steps.length === 0) continue;
        const num = String(i + 1).padStart(3, "0");
        const slug = `${num}_${slugify(stored.title, stored.id)}`;
        const outDir = path.join(baseOut, slug);
        console.log(`\n[${i + 1}/${list.length}] ${stored.id} (${stored.title})`);
        const res = await renderer.exportLesson(storedLessonToExportInput(stored, store.audioDir), {
          ...cfg,
          outDir,
          slug,
          pcmSampleRate: tts.config.tts.sampleRate,
          onProgress: ({ format, frame, totalFrames }) => {
            if (frame === totalFrames || frame % Math.max(15, cfg.fps) === 0) {
              console.log(`  [${format}] ${frame}/${totalFrames} (${Math.round((frame / totalFrames) * 100)}%)`);
            }
          },
        });
        console.log(`  ✅ 完成 (${res.durationSec.toFixed(1)}s) → ${outDir}`);
      }
      return;
    }

    if (lessonId) {
      const stored = store.getLesson(lessonId);
      if (!stored) throw new Error(`数据库中未找到讲解 ID: ${lessonId}`);
      const slug = slugify(stored.title, stored.id);
      const outDir = path.resolve(process.cwd(), strFlag(flags, "out", `./out/${slug}`)!);
      console.log(`导出数据库讲解: ${stored.id} (${stored.title}) → ${outDir}`);
      const res = await renderer.exportLesson(storedLessonToExportInput(stored, store.audioDir), {
        ...cfg,
        outDir,
        slug,
        pcmSampleRate: tts.config.tts.sampleRate,
        onProgress: ({ format, frame, totalFrames }) => {
          if (frame === totalFrames || frame % Math.max(15, cfg.fps) === 0) {
            console.log(`  [${format}] ${frame}/${totalFrames} (${Math.round((frame / totalFrames) * 100)}%)`);
          }
        },
      });
      console.log(`\n✅ 导出成功 (${res.durationSec.toFixed(1)}s):`);
      for (const o of res.outputs) {
        console.log(`   [${o.format}] 视频: ${o.videoPath}`);
        console.log(`   [${o.format}] 封面: ${o.coverPath}`);
      }
      console.log(`   字幕: ${res.srtPath}`);
      console.log(`   文案: ${res.publishPath}`);
      return;
    }

    if (sampleId) {
      const lesson = loadSampleLessonFile(repoRoot, sampleId);
      const slug = slugify(lesson.id, "sample");
      const outDir = path.resolve(process.cwd(), strFlag(flags, "out", `./out/${slug}`)!);
      const useTts = boolFlag(flags, "tts", false);
      let timings = undefined;
      let audioTracks = undefined;

      if (useTts) {
        if (!tts.isConfigured()) {
          throw new Error("开启了 --tts，但 .env 中未配置 VOLC_SPEECH_API_KEY");
        }
        console.log(`为示例讲解合成豆包语音: ${lesson.id}...`);
        const synth = await synthesizeSampleAudio({
          lesson,
          tts,
          store,
          log: (m) => console.log(m),
        });
        timings = synth.timings;
        audioTracks = synth.audioTracks;
      }

      console.log(`导出示例讲解: ${lesson.id} (${lesson.title ?? lesson.meta.title ?? ""}) → ${outDir}`);
      const res = await renderer.exportLesson(
        {
          lesson,
          timings,
          audioTracks,
          problemText: lesson.meta.problem?.text,
        },
        {
          ...cfg,
          outDir,
          slug,
          pcmSampleRate: tts.config.tts.sampleRate,
          onProgress: ({ format, frame, totalFrames }) => {
            if (frame === totalFrames || frame % Math.max(15, cfg.fps) === 0) {
              console.log(`  [${format}] ${frame}/${totalFrames} (${Math.round((frame / totalFrames) * 100)}%)`);
            }
          },
        }
      );
      console.log(`\n✅ 导出成功 (${res.durationSec.toFixed(1)}s):`);
      for (const o of res.outputs) {
        console.log(`   [${o.format}] 视频: ${o.videoPath}`);
        console.log(`   [${o.format}] 封面: ${o.coverPath}`);
      }
      console.log(`   字幕: ${res.srtPath}`);
      console.log(`   文案: ${res.publishPath}`);
    }
  } finally {
    await renderer.close();
    store.close();
  }
}

async function cmdGenerate(flags: Record<string, string | boolean>): Promise<void> {
  const text = strFlag(flags, "text")?.trim();
  if (!text) throw new Error('请使用 --text "题目内容..." 提供物理题目');

  const cfg = commonExportConfig(flags);
  const defaults: BatchDefaults = {
    grade: GradeSchema.parse(strFlag(flags, "grade", "senior")),
    studentLevel: StudentLevelSchema.parse(strFlag(flags, "level", "standard")),
    mode: LessonModeSchema.parse(strFlag(flags, "mode", "problem")),
    theme: cfg.theme,
  };

  const registry = createFullRegistry();
  const llm = new OpenAiLlmClient();
  const tts = new DoubaoTtsClient();
  const store = createStore();
  const jobs = new LessonJobManager({ llm, tts, registry, store });
  const renderer = new VideoRenderer();

  try {
    const { stored, fromCache } = await generateOrLoadLesson({
      item: { text, title: cfg.overrideTitle, coverTitle: cfg.overrideCoverTitle, tag: cfg.overrideTag },
      defaults,
      store,
      llm,
      tts,
      jobs,
      bypassCache: boolFlag(flags, "bypass-cache", false),
      log: (m) => console.log(m),
    });

    if (boolFlag(flags, "strict-verify", false) && !stored.verification.passed) {
      throw new Error(
        `数值复算未通过（--strict-verify 拦截）: ${stored.verification.discrepancies.join("; ")}`
      );
    }

    const slug = slugify(cfg.overrideTitle ?? stored.title, stored.id);
    const outDir = path.resolve(process.cwd(), strFlag(flags, "out", `./out/${slug}`)!);
    console.log(
      `开始导出视频 (${fromCache ? "命中缓存" : "新生成"}: ${stored.id}) → ${outDir}`
    );
    const res = await renderer.exportLesson(storedLessonToExportInput(stored, store.audioDir), {
      ...cfg,
      outDir,
      slug,
      pcmSampleRate: tts.config.tts.sampleRate,
      onProgress: ({ format, frame, totalFrames }) => {
        if (frame === totalFrames || frame % Math.max(15, cfg.fps) === 0) {
          console.log(`  [${format}] ${frame}/${totalFrames} (${Math.round((frame / totalFrames) * 100)}%)`);
        }
      },
    });
    console.log(`\n✅ 导出成功 (${res.durationSec.toFixed(1)}s):`);
    for (const o of res.outputs) {
      console.log(`   [${o.format}] 视频: ${o.videoPath}`);
      console.log(`   [${o.format}] 封面: ${o.coverPath}`);
    }
    console.log(`   字幕: ${res.srtPath}`);
    console.log(`   文案: ${res.publishPath}`);
  } finally {
    jobs.shutdown();
    await renderer.close();
    store.close();
  }
}

async function cmdBatch(positionals: string[], flags: Record<string, string | boolean>): Promise<void> {
  const inputFile = positionals[0] ?? strFlag(flags, "input");
  if (!inputFile) {
    throw new Error("请提供题目清单文件，例如: pnpm video batch examples/batch-problems.json");
  }
  const resolvedInput = path.resolve(process.cwd(), inputFile);
  if (!fs.existsSync(resolvedInput)) {
    throw new Error(`找不到题目清单文件: ${resolvedInput}`);
  }

  const parsed = parseBatchFile(resolvedInput);
  const limit = numFlag(flags, "limit", parsed.items.length);
  const items = parsed.items.slice(0, Math.max(1, limit));
  if (items.length === 0) {
    throw new Error(`题目清单为空: ${resolvedInput}`);
  }

  const cfg = commonExportConfig(flags);
  const defaults: BatchDefaults = {
    grade: (strFlag(flags, "grade")
      ? GradeSchema.parse(strFlag(flags, "grade"))
      : parsed.defaults?.grade ?? "senior") as Grade,
    studentLevel: (strFlag(flags, "level")
      ? StudentLevelSchema.parse(strFlag(flags, "level"))
      : parsed.defaults?.studentLevel ?? "standard") as StudentLevel,
    mode: (strFlag(flags, "mode")
      ? LessonModeSchema.parse(strFlag(flags, "mode"))
      : parsed.defaults?.mode ?? "problem") as LessonMode,
    theme: strFlag(flags, "theme") ? cfg.theme : (parsed.defaults?.theme ?? cfg.theme),
  };

  const batchName = slugify(path.basename(resolvedInput, path.extname(resolvedInput)), "batch");
  const outDir = path.resolve(process.cwd(), strFlag(flags, "out", `./out/${batchName}`)!);

  const registry = createFullRegistry();
  const llm = new OpenAiLlmClient();
  const tts = new DoubaoTtsClient();
  const store = createStore();
  const jobs = new LessonJobManager({ llm, tts, registry, store });
  const renderer = new VideoRenderer();

  console.log(
    `开始批量生产：共 ${items.length} 题 | 比例=${cfg.formats.join(",")} | 主题=${defaults.theme} | FPS=${cfg.fps} | 并行页=${cfg.workers}`
  );
  console.log(`输出目录: ${outDir}`);

  try {
    const { reports, summaryPath, manifestPath } = await runBatch({
      items,
      defaults,
      outDir,
      formats: cfg.formats,
      fps: cfg.fps,
      workers: cfg.workers,
      tailMs: cfg.tailMs,
      showSubtitles: cfg.showSubtitles,
      brand: cfg.brand,
      bgmFile: cfg.bgmFile,
      bgmVolume: cfg.bgmVolume,
      bypassCache: boolFlag(flags, "bypass-cache", false),
      skipExisting: cfg.skipExisting,
      strictVerify: boolFlag(flags, "strict-verify", false),
      store,
      llm,
      tts,
      jobs,
      renderer,
      log: (m) => console.log(m),
    });

    const okCount = reports.filter((r) => r.status === "ok").length;
    const failCount = reports.filter((r) => r.status === "failed").length;
    console.log(`\n========== 批量任务完成 ==========`);
    console.log(`成功: ${okCount}/${items.length} | 失败: ${failCount}`);
    console.log(`总览清单: ${summaryPath}`);
    console.log(`JSON 数据: ${manifestPath}`);
    if (failCount > 0) process.exitCode = 1;
  } finally {
    jobs.shutdown();
    await renderer.close();
    store.close();
  }
}

async function main(): Promise<void> {
  const { command, positionals, flags } = parseArgv(process.argv);
  if (flags.help || command === "help" || command === "--help") {
    printHelp();
    return;
  }

  switch (command) {
    case "list":
      await cmdList();
      return;
    case "export":
      await cmdExport(flags);
      return;
    case "generate":
      await cmdGenerate(flags);
      return;
    case "batch":
      await cmdBatch(positionals, flags);
      return;
    default:
      console.error(`未知命令: ${command}`);
      printHelp();
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`\n❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
