"use client";

import { useEffect, useRef, useState } from "react";
import { useLocalSettings } from "./LocalSettings";
import { useRouter } from "next/navigation";
import {
  Send,
  Loader2,
  CirclePlay,
  Clock,
  ImagePlus,
  X,
  GraduationCap,
} from "lucide-react";
import type { Grade, LessonMode, StudentLevel } from "@chalkai-physics/dsl";
import { compressImageToDataUrl, type CompressedImage } from "@/lib/imageCompress";
import { getServerHttpUrl, resolveAudioUrl } from "@/lib/serverEndpoints";
import {
  getStudentLevelMeta,
  loadSavedStudentLevel,
  saveStudentLevel,
  STUDENT_LEVEL_OPTIONS,
  studentLevelActiveBtnClass,
  studentLevelBadgeClass,
} from "@/lib/studentLevel";
import { useShowUsage, withUsageParam } from "@/lib/usageMetrics";

const QUICK_PROBLEMS: { label: string; grade: Grade; text: string }[] = [
  {
    label: "斜面静摩擦",
    grade: "senior",
    text: "一个质量为 4 kg 的物块静止在倾角为 30° 的粗糙固定斜面上（g = 10 m/s²）。求斜面对物块的支持力 N 和静摩擦力 f 的大小。",
  },
  {
    label: "导体棒切割",
    grade: "senior",
    text: "水平光滑平行导轨间距 L = 0.5 m，左端接定值电阻 R = 3 Ω，处于竖直向下的匀强磁场 B = 0.8 T 中。质量 m = 0.2 kg、电阻 r = 1 Ω 的金属棒在水平外力 F 作用下以 v = 5 m/s 向右匀速运动，求感应电流大小、外力 F 大小及拉力的功率。",
  },
  {
    label: "平抛运动",
    grade: "senior",
    text: "从距地面高 20 m 的平台以初速度 15 m/s 水平抛出一个小球（g = 10 m/s²）。求飞行时间、水平射程以及落地时的速度大小。",
  },
  {
    label: "初中杠杆平衡",
    grade: "junior",
    text: "一根轻质水平杠杆，支点为 O，左端 A 距支点 0.8 m，挂一个重 15 N 的物体；右端 B 距支点 0.4 m。要使杠杆保持水平平衡，需要在 B 端竖直向下施加多大的力 F₂？",
  },
];

interface RecentLesson {
  id: string;
  title: string;
  grade: Grade;
  studentLevel?: StudentLevel;
  problemText: string;
  problemImageUrl?: string | null;
  stepCount: number;
  createdAt: number;
}

export function ProblemStarter() {
  const router = useRouter();
  const showUsage = useShowUsage();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [text, setText] = useState("");
  const [grade, setGrade] = useState<Grade>("senior");
  const [studentLevel, setStudentLevel] = useState<StudentLevel>("standard");
  const [mode, setMode] = useState<LessonMode>("problem");
  const [image, setImage] = useState<CompressedImage | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const { profile, open } = useLocalSettings();

  useEffect(() => {
    setStudentLevel(loadSavedStudentLevel());
  }, []);

  async function attachImageFile(file: File | Blob) {
    setImageError(null);
    try {
      const compressed = await compressImageToDataUrl(file);
      setImage(compressed);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : "图片处理失败");
    }
  }

  function handlePaste(e: React.ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith("image/")) {
        const blob = item.getAsFile();
        if (blob) {
          e.preventDefault();
          void attachImageFile(blob);
          return;
        }
      }
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && file.type.startsWith("image/")) {
      void attachImageFile(file);
    }
  }

  function handleSelectLevel(next: StudentLevel) {
    setStudentLevel(next);
    saveStudentLevel(next);
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = text.trim();
    if (!cleaned && !image) return;
    if (!profile?.configured) {
      open(startLesson);
      return;
    }
    startLesson();
  }

  function startLesson() {
    const cleaned = text.trim();
    setSubmitting(true);
    sessionStorage.setItem(
      "pt_pending_session",
      JSON.stringify({
        text: cleaned || undefined,
        imageBase64: image?.dataUrl,
        grade,
        studentLevel,
        mode,
        ts: Date.now(),
      })
    );
    router.push(withUsageParam("/lesson/new", showUsage));
  }

  const activeLevelMeta = getStudentLevelMeta(studentLevel);

  return (
    <div className="mt-6">
      <form
        onSubmit={handleSubmit}
        onPaste={handlePaste}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`rounded-xl border bg-white p-4 shadow-[0_8px_30px_-18px_rgba(22,38,46,0.22)] transition sm:p-5 ${
          dragging
            ? "border-[#1b4d7e] ring-2 ring-[#1b4d7e]/15"
            : "border-[#d4dbdc]"
        }`}
      >
        {/* Top segmented switches */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[#dce1e1] bg-[#faf9f5] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setGrade("junior")}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  grade === "junior"
                    ? "bg-[#1f6f54] text-white"
                    : "text-[#526066] hover:text-[#16262e]"
                }`}
              >
                初中物理
              </button>
              <button
                type="button"
                onClick={() => setGrade("senior")}
                className={`rounded-md px-3 py-1 font-medium transition ${
                  grade === "senior"
                    ? "bg-[#1b4d7e] text-white"
                    : "text-[#526066] hover:text-[#16262e]"
                }`}
              >
                高中物理
              </button>
            </div>

            <div className="inline-flex rounded-lg border border-[#dce1e1] bg-[#faf9f5] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMode("problem")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mode === "problem"
                    ? "bg-[#16262e] text-white"
                    : "text-[#526066] hover:text-[#16262e]"
                }`}
              >
                解题推演
              </button>
              <button
                type="button"
                onClick={() => setMode("concept")}
                className={`rounded-md px-2.5 py-1 font-medium transition ${
                  mode === "concept"
                    ? "bg-[#16262e] text-white"
                    : "text-[#526066] hover:text-[#16262e]"
                }`}
              >
                知识点精讲
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4dbdc] bg-[#faf9f5] px-2.5 py-1 text-xs font-medium text-[#16262e] transition hover:border-[#1b4d7e] hover:text-[#1b4d7e]"
          >
            <ImagePlus className="h-3.5 w-3.5" />
            上传或粘贴题图
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void attachImageFile(f);
              e.target.value = "";
            }}
          />
        </div>

        {/* Student Level selector bar */}
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-[#e7ebeb] bg-[#faf9f5]/80 px-3 py-2 text-xs">
          <div className="flex items-center gap-1.5 font-medium text-[#3b4a52]">
            <GraduationCap className="h-3.5 w-3.5 text-[#1b4d7e]" />
            <span>学生水平</span>
          </div>
          <div
            className="inline-flex rounded-md border border-[#dce1e1] bg-white p-0.5"
            role="radiogroup"
            aria-label="学生水平设置"
          >
            {STUDENT_LEVEL_OPTIONS.map((opt) => {
              const active = studentLevel === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleSelectLevel(opt.value)}
                  className={`rounded px-2.5 py-0.5 font-medium transition ${
                    active
                      ? studentLevelActiveBtnClass(opt.value)
                      : "text-[#526066] hover:text-[#16262e]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <span className="text-[#69777d]">{activeLevelMeta.description}</span>
        </div>

        {/* Main Input */}
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder={
            mode === "problem"
              ? "输入物理题目文字，或直接粘贴截图（Ctrl+V / Cmd+V）、拖拽题图至此..."
              : "输入需要精讲的物理概念或规律，例如：楞次定律与感应电流方向、牛顿第二定律..."
          }
          className="w-full resize-none rounded-lg border border-[#e3e7e7] bg-[#faf9f5]/55 px-3.5 py-2.5 text-sm leading-relaxed text-[#16262e] placeholder:text-[#8c989e] outline-none transition focus:border-[#1b4d7e] focus:bg-white focus:ring-2 focus:ring-[#1b4d7e]/10"
        />

        {/* Attached Problem Photo Preview */}
        {image && (
          <div className="mt-2.5 flex items-center gap-3 rounded-lg border border-[#1b4d7e]/25 bg-[#f4f8fb] p-2.5">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={image.dataUrl}
              alt="待识别题目图片"
              className="h-14 w-20 rounded border border-[#dce1e1] bg-white object-cover"
            />
            <div className="min-w-0 flex-1 text-xs">
              <div className="font-medium text-[#16262e]">已附加题目图片</div>
              <div className="mt-0.5 text-[#7b888e]">
                {image.width} × {image.height} px，约 {image.sizeKB} KB
              </div>
            </div>
            <button
              type="button"
              onClick={() => setImage(null)}
              className="rounded-md p-1 text-[#7b888e] hover:bg-white hover:text-[#16262e]"
              title="移除图片"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
        {imageError && <p className="mt-1.5 text-xs font-medium text-[#b83b2e]">{imageError}</p>}

        {/* Bottom row: quick examples + primary action */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-[#7b888e]">试一题：</span>
            {QUICK_PROBLEMS.map((q) => (
              <button
                key={q.label}
                type="button"
                onClick={() => {
                  setGrade(q.grade);
                  setMode("problem");
                  setImage(null);
                  setText(q.text);
                }}
                className="rounded-md border border-[#e3e7e7] bg-[#faf9f5] px-2.5 py-1 text-xs text-[#526066] transition hover:border-[#1b4d7e]/40 hover:bg-white hover:text-[#1b4d7e]"
              >
                {q.label}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={(!text.trim() && !image) || submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1b4d7e] px-5 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-[#143c63] disabled:cursor-not-allowed disabled:bg-[#c5ced1]"
          >
            {submitting ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            开始板书推演
          </button>
        </div>

        {profile !== undefined && !profile?.configured && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e3e7e7] pt-3 text-xs">
            <a href="/lesson/incline-static-01" className="inline-flex items-center gap-1.5 font-medium text-[#1f6f54] hover:underline">
              <CirclePlay size={16} />免配置试看 · 斜面受力
            </a>
            <span className="text-[#526066]">
              {profile ? "讲自己的题需连接模型" : "本地服务未连接"}
              <button type="button" onClick={() => open()} className="ml-2 font-semibold text-[#1b4d7e] hover:underline">
                {profile ? "配置模型" : "重试"}
              </button>
            </span>
          </div>
        )}
      </form>
    </div>
  );
}

export function RecentLessonsShelf() {
  const showUsage = useShowUsage();
  const [recent, setRecent] = useState<RecentLesson[]>([]);

  useEffect(() => {
    fetch(`${getServerHttpUrl()}/api/lessons`)
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.lessons)) setRecent(d.lessons.slice(0, 6));
      })
      .catch(() => {});
  }, []);

  if (recent.length === 0) return null;

  return (
    <section className="mx-auto max-w-7xl px-4 pt-10 sm:px-6">
      <div className="mb-4 flex items-baseline justify-between border-b border-[#dce1e1] pb-2.5">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#1b4d7e]" />
          <h2 className="font-academic text-lg font-semibold text-[#16262e]">
            最近推演记录
          </h2>
        </div>
        <span className="text-xs text-[#7b888e]">已自动保存，点击直接回放</span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {recent.map((r) => (
          <a
            key={r.id}
            href={withUsageParam(`/lesson/${r.id}`, showUsage)}
            className="group flex flex-col justify-between rounded-lg border border-[#dce1e1] bg-white p-4 transition hover:border-[#1b4d7e]/50"
          >
            <div>
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span
                    className={
                      r.grade === "junior"
                        ? "font-medium text-[#1f6f54]"
                        : "font-medium text-[#1b4d7e]"
                    }
                  >
                    {r.grade === "junior" ? "初中物理" : "高中物理"}
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.2 text-[10px] font-medium ${studentLevelBadgeClass(
                      r.studentLevel ?? "standard"
                    )}`}
                  >
                    {getStudentLevelMeta(r.studentLevel).label}
                  </span>
                </div>
                <span className="text-[#7b888e]">{r.stepCount} 步推演</span>
              </div>
              <h3 className="mt-1.5 line-clamp-1 text-sm font-semibold text-[#16262e] group-hover:text-[#1b4d7e]">
                {r.title}
              </h3>
              {r.problemImageUrl ? (
                <div className="mt-2 flex items-center gap-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={resolveAudioUrl(r.problemImageUrl) ?? r.problemImageUrl}
                    alt={r.title}
                    className="h-11 w-16 shrink-0 rounded border border-[#e3e7e7] bg-[#faf9f5] object-cover"
                  />
                  <p className="line-clamp-2 text-xs leading-relaxed text-[#526066]">
                    {r.problemText || "图片题目（点击查看原图并回放讲解）"}
                  </p>
                </div>
              ) : (
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#526066]">
                  {r.problemText || "物理板书讲解"}
                </p>
              )}
            </div>
          </a>
        ))}
      </div>
    </section>
  );
}
