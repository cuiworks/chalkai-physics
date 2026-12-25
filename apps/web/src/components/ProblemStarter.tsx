"use client";

import { useEffect, useRef, useState } from "react";
import { useLocalSettings } from "./LocalSettings";
import { useRouter } from "next/navigation";
import {
  Send,
  Loader2,
  ChevronDown,
  Clock,
  ImagePlus,
  X,
  SlidersHorizontal,
} from "lucide-react";
import type { Grade, LessonMode, StudentLevel } from "@chalkai-physics/dsl";
import { compressImageToDataUrl, type CompressedImage } from "@/lib/imageCompress";
import { getServerHttpUrl, resolveAudioUrl } from "@/lib/serverEndpoints";
import {
  getStudentLevelMeta,
  loadSavedStudentLevel,
  saveStudentLevel,
  STUDENT_LEVEL_OPTIONS,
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
  const textRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState("");
  const [processing, setProcessing] = useState(false);
  const [submitError, setSubmitError] = useState("");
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
    if (processing) return;
    setImageError(null);
    setProcessing(true);
    try {
      const compressed = await compressImageToDataUrl(file);
      setImage(compressed);
    } catch (err) {
      setImageError(err instanceof Error ? err.message : "图片处理失败，请换一张清晰的截图。");
    } finally {
      setProcessing(false);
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
    if (!file) return;
    if (file.type.startsWith("image/")) void attachImageFile(file);
    else setImageError("请拖入图片文件，或直接粘贴题目文字。");
  }

  function handleSelectLevel(next: StudentLevel) {
    setStudentLevel(next);
    saveStudentLevel(next);
  }

  const hasQuestion = Boolean(text.trim() || image);
  const concept = mode === "concept";
  const activeLevel = getStudentLevelMeta(studentLevel);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (processing || submitting) return;
    if (!profile?.configured) {
      open(hasQuestion ? { action: "开始讲解", resume: startLesson } : undefined);
    } else if (hasQuestion) {
      startLesson();
    } else {
      textRef.current?.focus();
    }
  }

  function startLesson() {
    try {
      sessionStorage.setItem("pt_pending_session", JSON.stringify({
        text: text.trim() || undefined, imageBase64: image?.dataUrl,
        grade, studentLevel, mode, ts: Date.now(),
      }));
    } catch {
      setSubmitError("暂时无法保存题目。请允许浏览器存储，或换一张小一点的截图后重试。");
      return;
    }
    setSubmitting(true);
    router.push(withUsageParam("/lesson/new", showUsage));
  }

  return (
    <form
      id="problem"
      aria-label="我的题目"
      onSubmit={handleSubmit}
      onPaste={handlePaste}
      onDragOver={e => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={handleDrop}
      className="min-w-0 scroll-mt-20 rounded-xl border border-[#d4dbdc] bg-white p-4 shadow-[0_8px_30px_-18px_rgba(22,38,46,0.22)] sm:p-5 xl:p-6"
    >
      <div className="mb-4 flex items-center gap-5" role="group" aria-label="讲解内容">
        {(["problem", "concept"] as const).map(value => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
            className="border-b-2 border-transparent pb-1.5 text-sm font-medium text-[#526066] hover:text-[#1b4d7e] aria-pressed:border-[#1b4d7e] aria-pressed:font-semibold aria-pressed:text-[#1b4d7e] sm:text-base"
          >
            {value === "problem" ? "讲我的题" : "讲知识点"}
          </button>
        ))}
      </div>

      <div className={`rounded-lg border bg-[#faf9f5]/50 p-3 focus-within:border-[#1b4d7e] focus-within:ring-2 focus-within:ring-[#1b4d7e]/10 ${dragging ? "border-[#1b4d7e] ring-2 ring-[#1b4d7e]/15" : "border-[#d4dbdc]"}`}>
        <textarea
          ref={textRef}
          aria-label={concept ? "知识点" : "物理题目"}
          value={text}
          onChange={e => setText(e.target.value)}
          rows={3}
          placeholder={concept ? "想听哪个知识点？比如，为什么坐车急刹时身体会往前倾？" : "把题目打在这里，或直接粘贴、拖入截图。"}
          className="block w-full resize-y text-base leading-relaxed placeholder:text-[#637177] focus:outline-none sm:text-sm xl:min-h-24"
        />
        {image && (
          <div className="mt-2 flex items-center gap-3 text-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={image.dataUrl} alt="待讲解的题图" className="h-14 w-20 rounded border border-[#dce1e1] bg-white object-contain" />
            <span className="flex-1 text-[#526066]">已添加题图，可补充文字</span>
            <button type="button" disabled={processing} onClick={() => setImage(null)}
              className="rounded-md p-2 text-[#526066] hover:bg-white" aria-label="移除图片">
              <X size={16} />
            </button>
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={e => {
            const file = e.target.files?.[0];
            if (file) void attachImageFile(file);
            e.target.value = "";
          }} />
          <button type="button" disabled={processing} onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#d4dbdc] bg-white px-2.5 py-1.5 text-sm font-medium hover:border-[#1b4d7e] hover:text-[#1b4d7e]">
            <ImagePlus size={16} />{processing ? "正在处理…" : image ? "换一张" : "上传题图"}
          </button>
          {profile?.configured && !hasQuestion && !processing && (
            concept ? (
              <button type="button" className="py-1.5 text-sm text-[#1b4d7e] hover:underline" onClick={() => {
                setText(grade === "junior" ? "惯性" : "牛顿第二定律");
                textRef.current?.focus();
              }}>填入示例</button>
            ) : (
              <select aria-label="填入例题" value="" className="py-1.5 text-sm text-[#1b4d7e]" onChange={e => {
                const example = QUICK_PROBLEMS[Number(e.target.value)];
                setText(example.text);
                setGrade(example.grade);
                textRef.current?.focus();
              }}>
                <option value="" disabled>填入例题</option>
                {QUICK_PROBLEMS.map((q, i) => <option key={q.label} value={i}>{q.label}</option>)}
              </select>
            )
          )}
        </div>
        {imageError && <p role="alert" className="mt-2 text-xs text-[#b83b2e]">{imageError}</p>}
      </div>

      <details className="group my-3 text-sm text-[#526066]">
        <summary className="inline-flex cursor-pointer list-none items-center gap-2 py-1.5 hover:text-[#1b4d7e]">
          <SlidersHorizontal size={15} />
          {grade === "junior" ? "初中物理" : "高中物理"} · {activeLevel.label}
          <ChevronDown size={15} className="group-open:rotate-180" />
        </summary>
        <div className="mt-1 grid grid-cols-2 gap-2 rounded-lg bg-[#f4f7f8] p-3">
          <label>学段
            <select className="mt-1 block w-full rounded-md border border-[#d4dbdc] bg-white p-2" value={grade}
              onChange={e => setGrade(e.target.value as Grade)}>
              <option value="junior">初中物理</option>
              <option value="senior">高中物理</option>
            </select>
          </label>
          <label>学生水平
            <select className="mt-1 block w-full rounded-md border border-[#d4dbdc] bg-white p-2" value={studentLevel}
              onChange={e => handleSelectLevel(e.target.value as StudentLevel)}>
              {STUDENT_LEVEL_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
            </select>
          </label>
          <p className="col-span-2 text-xs leading-relaxed">{activeLevel.description}</p>
        </div>
      </details>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e3e7e7] pt-4">
        <p className="min-w-24 flex-1 text-xs leading-relaxed text-[#526066]">
          {profile === undefined ? "正在读取设置…" : profile === null ? "本地服务未连接，请检查启动窗口。" :
            profile.configured ? (image ? "图片题需要支持看图的模型。" : "讲解会自动保存在本机。") :
            "首次讲题需连接 AI。"}
        </p>
        <button type="submit" disabled={profile === undefined || processing || submitting || (profile?.configured && !hasQuestion)}
          className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-[#1b4d7e] px-3 py-2.5 text-sm font-medium text-white hover:bg-[#143c63] disabled:cursor-not-allowed disabled:bg-[#627a8e] sm:px-4">
          {submitting ? <Loader2 className="animate-spin" size={16} /> : <Send size={15} />}
          {submitting ? "正在打开…" : profile === null ? "重新连接" : profile?.configured ? "开始讲解" : hasQuestion ? "连接 AI 并讲解" : "连接 AI"}
        </button>
      </div>
      {submitError && <p role="alert" className="mt-2 text-sm text-[#b83b2e]">{submitError}</p>}
    </form>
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
