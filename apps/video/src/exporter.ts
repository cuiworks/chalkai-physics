import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser, type CDPSession, type Page } from "playwright-core";
import {
  estimateLessonTimings,
  type Lesson,
  type LessonUsageMetrics,
  type StepTiming,
} from "@chalkai-physics/dsl";
import type { ThemeName } from "@chalkai-physics/board-engine";
import type { VerificationResult } from "@chalkai-physics/orchestrator";
import { buildAudioMixArgs, type AudioTrack } from "./audio.js";
import { getBrowserBundle } from "./bundle.js";
import { resolveChromiumExecutable } from "./chromium.js";
import { formatPublishMarkdown, generatePublishCopy, type PublishCopy } from "./copy.js";
import { installFontRoutes, STAGE_URL } from "./fonts.js";
import type { BrandInfo, RenderPayload } from "./payload.js";
import { getProfile, type VideoFormat } from "./profiles.js";
import { buildSubtitleCues, toSrt } from "./subtitles.js";

export interface ExportLessonInput {
  lesson: Lesson;
  timings?: StepTiming[];
  /** Absolute paths + offsets for step audio files (optional; silent track generated if empty). */
  audioTracks?: AudioTrack[];
  problemText?: string;
  verification?: VerificationResult;
  usage?: LessonUsageMetrics | null;
}

export interface ExportOptions {
  outDir: string;
  slug: string;
  formats: VideoFormat[];
  theme: ThemeName;
  fps: number;
  workers: number;
  tailMs: number;
  showSubtitles: boolean;
  brand: BrandInfo;
  bgmFile?: string;
  bgmVolume?: number;
  pcmSampleRate?: number;
  overrideTitle?: string;
  overrideCoverTitle?: string;
  overrideTag?: string;
  ffmpegBin?: string;
  skipExisting?: boolean;
  onProgress?: (info: { format: VideoFormat; frame: number; totalFrames: number }) => void;
}

export interface ExportResult {
  slug: string;
  outDir: string;
  durationSec: number;
  outputs: Array<{
    format: VideoFormat;
    videoPath: string;
    coverPath: string;
    skipped: boolean;
  }>;
  srtPath: string;
  metaPath: string;
  publishPath: string;
  copy: PublishCopy;
}

interface WorkerSlot {
  page: Page;
  cdp: CDPSession;
}

function runFfmpeg(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf-8");
    });
    proc.on("error", (err) => reject(err));
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`));
    });
  });
}

export class VideoRenderer {
  private browser: Browser | null = null;
  private bundleJs: string | null = null;

  async init(): Promise<void> {
    if (!this.bundleJs) {
      this.bundleJs = await getBrowserBundle();
    }
    if (!this.browser) {
      const executablePath = resolveChromiumExecutable();
      this.browser = await chromium.launch({
        headless: true,
        executablePath,
        args: [
          "--no-sandbox",
          "--disable-setuid-sandbox",
          "--disable-dev-shm-usage",
          "--font-render-hinting=none",
        ],
      });
    }
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }

  async exportLesson(input: ExportLessonInput, opts: ExportOptions): Promise<ExportResult> {
    await this.init();
    if (!this.browser || !this.bundleJs) {
      throw new Error("VideoRenderer not initialized");
    }

    const ffmpegBin = opts.ffmpegBin ?? "ffmpeg";
    const timings =
      input.timings && input.timings.length > 0
        ? input.timings
        : estimateLessonTimings(input.lesson.steps);

    const lastTiming = timings[timings.length - 1];
    const lessonDurationMs = lastTiming
      ? Math.max(500, lastTiming.offsetMs + lastTiming.durationMs)
      : 1000;
    const totalMs = lessonDurationMs + Math.max(0, opts.tailMs);
    const totalSec = totalMs / 1000;

    fs.mkdirSync(opts.outDir, { recursive: true });

    const copy = generatePublishCopy({
      lesson: input.lesson,
      problemText: input.problemText,
      verification: input.verification,
      overrideTitle: opts.overrideTitle,
      overrideCoverTitle: opts.overrideCoverTitle,
      overrideTag: opts.overrideTag,
    });

    const brand: BrandInfo = {
      name: opts.brand.name,
      tag: opts.overrideTag ?? (opts.brand.tag || copy.tag),
      cta: opts.brand.cta,
    };

    // Write shared SRT (using vertical's shorter line width so captions stay readable everywhere)
    const srtCues = buildSubtitleCues(timings, 18);
    const srtFileName = `${opts.slug}.srt`;
    const srtPath = path.join(opts.outDir, srtFileName);
    fs.writeFileSync(srtPath, toSrt(srtCues), "utf-8");

    // Pre-mix audio once if any format needs rendering
    const needAnyRender = opts.formats.some((fmt) => {
      const suffix = opts.formats.length > 1 ? `_${fmt}` : "";
      const videoPath = path.join(opts.outDir, `${opts.slug}${suffix}.mp4`);
      return !(opts.skipExisting && fs.existsSync(videoPath));
    });

    let mixedAudioPath: string | null = null;
    if (needAnyRender) {
      mixedAudioPath = path.join(os.tmpdir(), `pt_audio_${opts.slug}_${Date.now()}.m4a`);
      const validTracks = (input.audioTracks ?? []).filter((t) => fs.existsSync(t.file));
      const audioArgs = buildAudioMixArgs(validTracks, totalMs, mixedAudioPath, {
        bgmFile: opts.bgmFile,
        bgmVolume: opts.bgmVolume,
        pcmSampleRate: opts.pcmSampleRate,
      });
      await runFfmpeg(ffmpegBin, audioArgs);
    }

    const outputs: ExportResult["outputs"] = [];
    try {
      for (const fmt of opts.formats) {
        const suffix = opts.formats.length > 1 ? `_${fmt}` : "";
        const videoFile = `${opts.slug}${suffix}.mp4`;
        const coverFile = `cover${suffix}.png`;
        const videoPath = path.join(opts.outDir, videoFile);
        const coverPath = path.join(opts.outDir, coverFile);

        if (opts.skipExisting && fs.existsSync(videoPath)) {
          outputs.push({ format: fmt, videoPath, coverPath, skipped: true });
          continue;
        }

        const profile = getProfile(fmt);
        const subtitles = buildSubtitleCues(timings, profile.subtitleMaxChars);
        const payload: RenderPayload = {
          lesson: input.lesson,
          timings,
          theme: opts.theme,
          profile,
          subtitles,
          showSubtitles: opts.showSubtitles,
          brand,
          tailMs: opts.tailMs,
        };

        await this.renderOneFormat({
          payload,
          copy,
          totalMs,
          lessonDurationMs,
          fps: opts.fps,
          workers: opts.workers,
          ffmpegBin,
          audioPath: mixedAudioPath!,
          videoPath,
          coverPath,
          onProgress: opts.onProgress,
        });

        outputs.push({ format: fmt, videoPath, coverPath, skipped: false });
      }
    } finally {
      if (mixedAudioPath && fs.existsSync(mixedAudioPath)) {
        try {
          fs.unlinkSync(mixedAudioPath);
        } catch {
          // ignore
        }
      }
    }

    const metaPath = path.join(opts.outDir, "meta.json");
    const publishPath = path.join(opts.outDir, "publish.md");

    const metaDoc = {
      slug: opts.slug,
      lessonId: input.lesson.id,
      title: input.lesson.title ?? input.lesson.meta.title ?? "",
      grade: input.lesson.meta.grade,
      domains: input.lesson.meta.domains,
      knowledgePoints: input.lesson.meta.knowledgePoints,
      durationSec: Number(totalSec.toFixed(2)),
      fps: opts.fps,
      theme: opts.theme,
      brand,
      copy,
      verification: input.verification ?? null,
      usage: input.usage ?? null,
      outputs: outputs.map((o) => ({
        format: o.format,
        videoFile: path.basename(o.videoPath),
        coverFile: path.basename(o.coverPath),
      })),
      srtFile: srtFileName,
      generatedAt: new Date().toISOString(),
    };
    fs.writeFileSync(metaPath, JSON.stringify(metaDoc, null, 2), "utf-8");

    const publishMd = formatPublishMarkdown({
      slug: opts.slug,
      lessonId: input.lesson.id,
      copy,
      brand,
      durationSec: totalSec,
      outputs: outputs.map((o) => ({
        format: o.format,
        videoFile: path.basename(o.videoPath),
        coverFile: path.basename(o.coverPath),
      })),
      srtFile: srtFileName,
      verification: input.verification,
      usage: input.usage,
    });
    fs.writeFileSync(publishPath, publishMd, "utf-8");

    return {
      slug: opts.slug,
      outDir: opts.outDir,
      durationSec: totalSec,
      outputs,
      srtPath,
      metaPath,
      publishPath,
      copy,
    };
  }

  private async renderOneFormat(params: {
    payload: RenderPayload;
    copy: PublishCopy;
    totalMs: number;
    lessonDurationMs: number;
    fps: number;
    workers: number;
    ffmpegBin: string;
    audioPath: string;
    videoPath: string;
    coverPath: string;
    onProgress?: (info: { format: VideoFormat; frame: number; totalFrames: number }) => void;
  }): Promise<void> {
    const { payload, copy, totalMs, lessonDurationMs, fps, ffmpegBin, audioPath, videoPath, coverPath } =
      params;
    const { width, height, format } = payload.profile;
    const totalFrames = Math.max(1, Math.ceil((totalMs / 1000) * fps));
    const workerCount = Math.max(1, Math.min(params.workers, totalFrames, 6));

    const context = await this.browser!.newContext({
      viewport: { width, height },
      deviceScaleFactor: 1,
    });
    await installFontRoutes(context);

    const slots: WorkerSlot[] = [];
    try {
      for (let i = 0; i < workerCount; i++) {
        const page = await context.newPage();
        await page.goto(STAGE_URL, { waitUntil: "domcontentloaded" });
        await page.addScriptTag({ content: this.bundleJs! });
        await page.evaluate((p) => window.__PT__.init(p), payload);
        const cdp = await context.newCDPSession(page);
        slots.push({ page, cdp });
      }

      const ffArgs = [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "image2pipe",
        "-vcodec",
        "mjpeg",
        "-framerate",
        String(fps),
        "-i",
        "pipe:0",
        "-i",
        audioPath,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "20",
        "-vf",
        "format=yuv420p",
        "-pix_fmt",
        "yuv420p",
        "-color_range",
        "tv",
        "-c:a",
        "copy",
        "-movflags",
        "+faststart",
        "-shortest",
        videoPath,
      ];

      const ff = spawn(ffmpegBin, ffArgs, { stdio: ["pipe", "ignore", "pipe"] });
      let ffStderr = "";
      ff.stderr.on("data", (d: Buffer) => {
        ffStderr += d.toString("utf-8");
      });
      const ffDone = new Promise<void>((resolve, reject) => {
        ff.on("error", reject);
        ff.on("close", (code) => {
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg mux exited with code ${code}: ${ffStderr.trim()}`));
        });
      });

      const captureFrame = async (slot: WorkerSlot, frameIndex: number): Promise<Buffer> => {
        const ms = (frameIndex / fps) * 1000;
        await slot.page.evaluate((t) => {
          window.__PT__.seek(t);
          // Flush synchronous style/layout before compositor capture
          void document.body.getBoundingClientRect();
        }, ms);
        const res = (await slot.cdp.send("Page.captureScreenshot", {
          format: "jpeg",
          quality: 92,
        })) as { data: string };
        return Buffer.from(res.data, "base64");
      };

      // Capture ordered waves across workers and stream straight to ffmpeg stdin
      let captured = 0;
      for (let base = 0; base < totalFrames; base += workerCount) {
        const waveSize = Math.min(workerCount, totalFrames - base);
        const wavePromises: Promise<Buffer>[] = [];
        for (let w = 0; w < waveSize; w++) {
          wavePromises.push(captureFrame(slots[w], base + w));
        }
        const buffers = await Promise.all(wavePromises);
        for (const buf of buffers) {
          if (!ff.stdin.write(buf)) {
            await once(ff.stdin, "drain");
          }
          captured++;
        }
        params.onProgress?.({ format, frame: captured, totalFrames });
      }

      ff.stdin.end();
      await ffDone;

      // Capture cover image at ~68% through the lesson (diagram + formulas visible behind overlay)
      const coverSlot = slots[0];
      const coverTimeMs = Math.round(lessonDurationMs * 0.68);
      await coverSlot.page.evaluate(
        async ({ t, c }) => {
          window.__PT__.seek(t);
          window.__PT__.showCover(c);
          if (document.fonts?.ready) await document.fonts.ready;
          void document.body.getBoundingClientRect();
        },
        { t: coverTimeMs, c: copy.cover }
      );
      const coverRes = (await coverSlot.cdp.send("Page.captureScreenshot", {
        format: "png",
      })) as { data: string };
      fs.writeFileSync(coverPath, Buffer.from(coverRes.data, "base64"));
    } finally {
      await context.close();
    }
  }
}
