import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Lesson, StepTiming } from "@chalkai-physics/dsl";
import {
  DEFAULT_BOARD_HEIGHT,
  DEFAULT_BOARD_WIDTH,
  RegionLayouter,
  setBoardSize,
} from "@chalkai-physics/board-engine";
import { buildAudioMixArgs } from "./audio.js";
import { parseBatchFile, slugify } from "./batch.js";
import { formatPublishMarkdown, generatePublishCopy } from "./copy.js";
import { getProfile, parseFormats } from "./profiles.js";
import { buildSubtitleCues, toSrt } from "./subtitles.js";

describe("video profiles", () => {
  it("parses format flags and returns expected dimensions", () => {
    expect(parseFormats(undefined)).toEqual(["vertical"]);
    expect(parseFormats("both")).toEqual(["vertical", "landscape"]);
    expect(parseFormats("16:9,9:16")).toEqual(["landscape", "vertical"]);
    expect(() => parseFormats("square")).toThrow();

    const v = getProfile("vertical");
    expect(v.width).toBe(1080);
    expect(v.height).toBe(1920);
    expect(v.board.regions?.figure.y).toBeLessThan(v.board.regions!.derivation.y);

    const l = getProfile("landscape");
    expect(l.width).toBe(1920);
    expect(l.height).toBe(1080);
  });
});

describe("subtitles", () => {
  it("chunks word timings on punctuation and formats valid SRT", () => {
    const text = "画出倾角三十度的粗糙固定斜面，再对物块进行受力分析。";
    const chars = Array.from(text);
    const timing: StepTiming = {
      stepId: "s1",
      offsetMs: 1000,
      durationMs: 5000,
      cueTimesMs: { c1: 0 },
      plainText: text,
      words: chars.map((ch, i) => ({
        word: ch,
        startMs: i * 180,
        endMs: (i + 1) * 180,
      })),
    };

    const cues = buildSubtitleCues([timing], 18);
    expect(cues.length).toBeGreaterThanOrEqual(2);
    expect(cues[0].startMs).toBeGreaterThanOrEqual(1000);
    expect(cues[0].text).toContain("粗糙固定斜面");
    expect(cues[1].text).toContain("受力分析");

    const srt = toSrt(cues);
    expect(srt).toContain("1\n00:00:01,000 -->");
    expect(srt).toContain("受力分析");
  });

  it("falls back to plainText when word timings are empty", () => {
    const timing: StepTiming = {
      stepId: "s1",
      offsetMs: 0,
      durationMs: 4000,
      cueTimesMs: {},
      plainText: "根据牛顿第二定律，合力等于质量乘以加速度。",
      words: [],
    };
    const cues = buildSubtitleCues([timing], 14);
    expect(cues.length).toBe(2);
    expect(cues[0].endMs).toBeLessThanOrEqual(cues[1].startMs);
  });
});

describe("audio mix args", () => {
  it("builds silent track when no narration files exist", () => {
    const args = buildAudioMixArgs([], 5000, "/tmp/out.m4a");
    expect(args).toContain("anullsrc=r=44100:cl=stereo");
    expect(args).toContain("/tmp/out.m4a");
  });

  it("adds adelay per step, supports raw pcm, and layers bgm", () => {
    const args = buildAudioMixArgs(
      [
        { file: "/tmp/s1.mp3", offsetMs: 0 },
        { file: "/tmp/s2.pcm", offsetMs: 3250 },
      ],
      10000,
      "/tmp/out.m4a",
      { bgmFile: "/tmp/bgm.mp3", bgmVolume: 0.1, pcmSampleRate: 24000 }
    );
    expect(args).toContain("s16le");
    expect(args).toContain("24000");
    expect(args).toContain("-stream_loop");
    const fc = args[args.indexOf("-filter_complex") + 1];
    expect(fc).toContain("adelay=delays=3250:all=1");
    expect(fc).toContain("volume=0.1");
    expect(fc).toContain("afade=t=out");
  });
});

describe("publish copy & batch parser", () => {
  const sampleLesson: Lesson = {
    id: "les_test",
    title: "高中物理 · 斜面静止物块受力分析",
    meta: {
      grade: "senior",
      studentLevel: "standard",
      mode: "problem",
      domains: ["mechanics"],
      knowledgePoints: ["受力分析", "正交分解", "静摩擦力"],
      solution: {
        approach: "沿斜面建立直角坐标系正交分解",
        steps: [],
        answers: [],
        pitfalls: ["静摩擦力不能直接用 μN 计算"],
      },
    },
    board: {
      regions: {
        title: { x: 0, y: 0, w: 1, h: 0.085 },
        figure: { x: 0, y: 0.085, w: 0.54, h: 0.915 },
        derivation: { x: 0.54, y: 0.085, w: 0.46, h: 0.915 },
      },
    },
    steps: [{ id: "s1", phase: "read", say: "测试", actions: [] }],
  };

  it("generates social copy and publish markdown", () => {
    const copy = generatePublishCopy({
      lesson: sampleLesson,
      problemText: "质量为2kg的物块静止在30度斜面上",
    });
    expect(copy.videoTitle).toContain("高考物理");
    expect(copy.videoTitle).toContain("斜面静止物块受力分析");
    expect(copy.hashtags).toContain("高考物理");
    expect(copy.description).toContain("静摩擦力不能直接用 μN 计算");

    const md = formatPublishMarkdown({
      slug: "001_incline",
      lessonId: "les_test",
      copy,
      brand: { name: "每日一题", tag: copy.tag, cta: "关注我" },
      durationSec: 42.5,
      outputs: [{ format: "vertical", videoFile: "001.mp4", coverFile: "cover.png" }],
      srtFile: "001.srt",
    });
    expect(md).toContain("## 发布文案");
    expect(md).toContain("42.5s");
  });

  it("parses JSON, JSONL, and TXT batch files", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pt-batch-test-"));
    try {
      const jsonPath = path.join(dir, "list.json");
      fs.writeFileSync(
        jsonPath,
        JSON.stringify({
          defaults: { grade: "junior" },
          items: ["第一题内容", { id: "q2", text: "第二题内容", grade: "senior" }],
        })
      );
      const parsedJson = parseBatchFile(jsonPath);
      expect(parsedJson.defaults?.grade).toBe("junior");
      expect(parsedJson.items).toHaveLength(2);
      expect(parsedJson.items[1].id).toBe("q2");

      const txtPath = path.join(dir, "list.txt");
      fs.writeFileSync(txtPath, "1. 题目一：斜面物块。\n\n2. 题目二：平抛运动。\n");
      const parsedTxt = parseBatchFile(txtPath);
      expect(parsedTxt.items.map((i) => i.text)).toEqual([
        "题目一：斜面物块。",
        "题目二：平抛运动。",
      ]);

      expect(slugify("斜面静止物块 30°", "fallback")).toBe("斜面静止物块-30");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("board portrait layout & text wrapping", () => {
  it("wraps long Chinese text into multiple lines in portrait board size", () => {
    try {
      setBoardSize(900, 1150);
      const v = getProfile("vertical");
      const layouter = new RegionLayouter({ regions: v.board.regions! });
      const item = layouter.placeWrite({
        id: "w1",
        region: "derivation",
        text: "这是一段非常长的物理分析结论文字用来验证竖屏白板下能够自动换行而不会被左右裁切掉内容",
      });
      expect(item.lines && item.lines.length).toBeGreaterThanOrEqual(2);
      expect(item.width).toBeLessThanOrEqual(900 - 68);
    } finally {
      setBoardSize(DEFAULT_BOARD_WIDTH, DEFAULT_BOARD_HEIGHT);
    }
  });
});
