"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Flag,
  Printer,
  FileDown,
  Loader2,
  Code2,
  Play,
  Send,
  GraduationCap,
} from "lucide-react";
import {
  formatSolutionAnswers,
  hasMeaningfulNumericVerification,
  parseCues,
  type Lesson,
  type LessonUsageMetrics,
  type Step,
} from "@chalkai-physics/dsl";
import {
  createBoard,
  renderLatexToSvg,
  THEMES,
  type ThemeName,
} from "@chalkai-physics/board-engine";
import { getRegistry } from "@/lib/registry";
import { PHASE_LABELS, SAMPLE_LESSONS } from "@/lib/sampleLessons";
import { ALLOW_THEME_SWITCH, LOCKED_BOARD_THEME } from "@/lib/themeConfig";
import { getServerHttpUrl, resolveAudioUrl } from "@/lib/serverEndpoints";
import { downloadLessonPdf } from "@/lib/pdfExport";
import { getStudentLevelMeta, studentLevelBadgeClass } from "@/lib/studentLevel";
import { useShowUsage, withUsageParam } from "@/lib/usageMetrics";
import { UsageMetricsCard } from "./UsageMetricsBar";

interface VerificationInfo {
  passed: boolean;
  checkedCount: number;
  verifiedValues?: Record<string, number>;
  discrepancies: string[];
}

interface FeedbackItem {
  id: number;
  stepId: string | null;
  rating: number | null;
  comment: string;
  createdAt: number;
}

interface ReviewData {
  id: string;
  isOfflineSample: boolean;
  lesson: Lesson;
  problemImageUrl?: string | null;
  verification: VerificationInfo | null;
  usage: LessonUsageMetrics | null;
}

/** Captures static SVG snapshots of the whiteboard at the end of every step */
function useStepSnapshots(lesson: Lesson | null, theme: ThemeName): Record<string, string> {
  const [snapshots, setSnapshots] = useState<Record<string, string>>({});
  const hiddenHostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!lesson || typeof document === "undefined") return;
    let cancelled = false;
    const host = document.createElement("div");
    host.style.position = "fixed";
    host.style.left = "-9999px";
    host.style.top = "-9999px";
    host.style.width = "1280px";
    host.style.height = "720px";
    document.body.appendChild(host);
    hiddenHostRef.current = host;

    const board = createBoard(host, { registry: getRegistry(), theme, interactive: false });
    const plan = board.load(lesson);

    const capture = () => {
      if (cancelled) return;
      const out: Record<string, string> = {};
      for (const step of lesson.steps) {
        const seg = plan.stepOffsetsSec[step.id];
        if (!seg) continue;
        board.seek(Math.max(0, seg.endSec - 0.02));
        out[step.id] = board.snapshot();
      }
      setSnapshots(out);
    };

    void board.ensureFontsLoaded().then(() => {
      capture();
      if (!cancelled) {
        board.destroy();
        host.remove();
        hiddenHostRef.current = null;
      }
    });

    return () => {
      cancelled = true;
      board.destroy();
      host.remove();
      hiddenHostRef.current = null;
    };
  }, [lesson, theme]);

  return snapshots;
}

export function TeacherReview({ lessonId }: { lessonId: string }) {
  const showUsage = useShowUsage();
  const [data, setData] = useState<ReviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeName>(LOCKED_BOARD_THEME ?? "textbook");
  const [feedbackList, setFeedbackList] = useState<FeedbackItem[]>([]);
  const [openJsonStep, setOpenJsonStep] = useState<string | null>(null);
  const [flagStepId, setFlagStepId] = useState<string | null>(null);
  const [comment, setComment] = useState("");
  const [rating, setRating] = useState<number>(3);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const offline = SAMPLE_LESSONS.find((l) => l.id === lessonId);
    if (offline) {
      setData({
        id: offline.id,
        isOfflineSample: true,
        lesson: offline,
        verification: null,
        usage: null,
      });
      setLoading(false);
    }

    const serverHttp = getServerHttpUrl();
    fetch(`${serverHttp}/api/lessons/${lessonId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("not found"))))
      .then((d) => {
        if (!active) return;
        const lesson: Lesson = {
          id: d.id,
          title: d.title,
          meta: d.meta,
          board: d.board,
          steps: (d.steps as { step: Step }[]).map((s) => s.step),
        };
        setData({
          id: d.id,
          isOfflineSample: false,
          lesson,
          problemImageUrl: resolveAudioUrl(d.problemImageUrl),
          verification: d.verification ?? null,
          usage: (d.usage as LessonUsageMetrics | null | undefined) ?? null,
        });
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        if (!offline) {
          setError("未找到该讲解记录（请确认后端服务已启动，或该课程已生成完成）。");
          setLoading(false);
        }
      });

    fetch(`${serverHttp}/api/lessons/${lessonId}/feedback`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d && Array.isArray(d.feedback)) setFeedbackList(d.feedback);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [lessonId]);

  const snapshots = useStepSnapshots(data?.lesson ?? null, theme);
  const problem = data?.lesson.meta.problem;
  const solution = data?.lesson.meta.solution;

  const feedbackByStep = useMemo(() => {
    const map = new Map<string, FeedbackItem[]>();
    for (const f of feedbackList) {
      const k = f.stepId ?? "__all";
      const arr = map.get(k) ?? [];
      arr.push(f);
      map.set(k, arr);
    }
    return map;
  }, [feedbackList]);

  async function submitFeedback(stepId: string | null) {
    const text = comment.trim();
    if (!text) return;
    setSaving(true);
    try {
      const res = await fetch(`${getServerHttpUrl()}/api/lessons/${lessonId}/feedback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stepId: stepId ?? undefined, rating, comment: text }),
      });
      if (res.ok) {
        const d = await res.json();
        if (Array.isArray(d.feedback)) setFeedbackList(d.feedback);
        setComment("");
        setFlagStepId(null);
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleExportPdf() {
    if (!data || exportingPdf) return;
    if (data.isOfflineSample) {
      window.print();
      return;
    }
    setExportingPdf(true);
    setPdfError(null);
    try {
      await downloadLessonPdf(data.id, {
        title: data.lesson.title ?? data.id,
        theme,
      });
    } catch (err) {
      setPdfError(err instanceof Error ? err.message : "PDF 导出失败");
    } finally {
      setExportingPdf(false);
    }
  }

  if (loading) {
    return <div className="mx-auto max-w-7xl p-8 text-sm text-slate-500">正在加载审阅视图...</div>;
  }
  if (error || !data) {
    return (
      <div className="mx-auto max-w-4xl p-8">
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          {error ?? "加载失败"}
        </div>
        <Link href="/" className="mt-4 inline-block text-sm font-medium text-blue-600 hover:underline">
          ← 返回首页
        </Link>
      </div>
    );
  }

  const playHref = withUsageParam(`/lesson/${data.id}`, showUsage);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex items-center gap-3">
          <a
            href={playHref}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-stone-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回播放
          </a>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-bold text-slate-900">
                老师审阅视图 · {data.lesson.title ?? data.id}
              </h1>
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${studentLevelBadgeClass(
                  data.lesson.meta.studentLevel ?? "standard"
                )}`}
              >
                <GraduationCap className="h-3 w-3" />
                {getStudentLevelMeta(data.lesson.meta.studentLevel).label}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              核对题目识别、方程复算结果、每步讲稿与白板终态截图，可标记有误步骤
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {ALLOW_THEME_SWITCH && (
            <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-xs">
              {(["textbook", "whiteboard", "blackboard"] as ThemeName[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  className={`rounded-md px-2.5 py-1 font-medium ${
                    theme === t ? "bg-slate-900 text-white" : "text-slate-600"
                  }`}
                >
                  {THEMES[t].label}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={exportingPdf}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1b4d7e]/35 bg-[#f4f8fb] px-3 py-1.5 text-xs font-semibold text-[#1b4d7e] hover:bg-[#e8f1f8] disabled:cursor-wait disabled:opacity-65"
          >
            {exportingPdf ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <FileDown className="h-3.5 w-3.5" />
            )}
            {exportingPdf ? "正在生成 PDF..." : "导出 PDF"}
          </button>
          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-stone-50"
          >
            <Printer className="h-3.5 w-3.5" />
            打印讲义
          </button>
          <a
            href={playHref}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
          >
            <Play className="h-3.5 w-3.5" />
            播放动画
          </a>
        </div>
      </div>

      {pdfError && (
        <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 print:hidden">
          <span>PDF 导出失败：{pdfError}（可使用右侧「打印讲义」另存为 PDF）</span>
          <button
            type="button"
            onClick={() => setPdfError(null)}
            className="font-medium underline"
          >
            关闭
          </button>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Usage (when ?usage=true) + Structured Problem + Solution + mathjs Verification */}
        <aside className="space-y-4 lg:col-span-4">
          {showUsage && <UsageMetricsCard usage={data.usage} />}

          {/* Verification Status */}
          {data.verification &&
            hasMeaningfulNumericVerification(solution?.answers, data.verification) && (
            <div
              className={`rounded-2xl border p-4 ${
                data.verification.passed
                  ? "border-emerald-200 bg-emerald-50/70"
                  : "border-red-200 bg-red-50/70"
              }`}
            >
              <div className="flex items-center gap-2 text-sm font-bold">
                {data.verification.passed ? (
                  <>
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <span className="text-emerald-900">
                      mathjs 数值复算通过（校验 {data.verification.checkedCount} 项）
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-4 w-4 text-red-600" />
                    <span className="text-red-900">数值复算发现偏差，请老师重点核对</span>
                  </>
                )}
              </div>
              {data.verification.verifiedValues &&
                Object.keys(data.verification.verifiedValues).length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                    {Object.entries(data.verification.verifiedValues).map(([k, v]) => (
                      <span key={k} className="rounded bg-white/80 px-2 py-0.5 font-mono text-slate-800">
                        {k} = {v}
                      </span>
                    ))}
                  </div>
                )}
              {data.verification.discrepancies.length > 0 && (
                <ul className="mt-2 list-disc pl-4 text-xs text-red-800">
                  {data.verification.discrepancies.map((d, i) => (
                    <li key={i}>{d}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Problem */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4">
            <h2 className="text-sm font-bold text-slate-900">
              {data.problemImageUrl ? "一、原题图片与情景" : "一、结构化题干"}
            </h2>
            {data.problemImageUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={data.problemImageUrl}
                alt="原题图片"
                className="mt-2 max-h-56 w-auto rounded-lg border border-stone-200 object-contain"
              />
            )}
            {(problem?.text || problem?.scenario) && (
              <p className="mt-2 text-xs leading-relaxed text-slate-700">
                {problem?.text || problem?.scenario}
              </p>
            )}
            {!data.problemImageUrl && !problem?.text && !problem?.scenario && (
              <p className="mt-2 text-xs leading-relaxed text-slate-500">（无题干文本）</p>
            )}
            {problem && problem.givens.length > 0 && (
              <div className="mt-3">
                <div className="text-[11px] font-semibold text-slate-400">提取已知量</div>
                <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                  {problem.givens.map((g, idx) => (
                    <span key={idx} className="rounded-md bg-stone-100 px-2 py-0.5 text-slate-700">
                      <code>{g.symbol}</code>
                      {g.value !== undefined ? ` = ${g.value}` : ""}
                      {g.unit ? ` ${g.unit}` : ""}
                      {g.desc ? ` (${g.desc})` : ""}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Solution */}
          {solution && (
            <div className="rounded-2xl border border-stone-200 bg-white p-4">
              <h2 className="text-sm font-bold text-slate-900">二、模型解题与标准答案</h2>
              <p className="mt-2 text-xs leading-relaxed text-slate-600">{solution.approach}</p>
              <div className="mt-3 space-y-2">
                {solution.steps.map((st, idx) => (
                  <div key={st.id} className="rounded-lg bg-stone-50 p-2.5 text-xs">
                    <div className="font-semibold text-slate-800">
                      步骤 {idx + 1}：{st.reasoning}
                    </div>
                    {st.equations && st.equations.length > 0 ? (
                      <div className="mt-1.5 space-y-1 overflow-x-auto">
                        {st.equations.map((eq, eIdx) => (
                          <div
                            key={eIdx}
                            className="[&_svg]:max-h-9 [&_svg]:max-w-full"
                            dangerouslySetInnerHTML={{
                              __html: renderLatexToSvg(eq, 0.85).svgString,
                            }}
                          />
                        ))}
                      </div>
                    ) : (
                      st.equationsExpr.length > 0 && (
                        <div className="mt-1 font-mono text-[11px] text-blue-700">
                          {st.equationsExpr.join(" ; ")}
                        </div>
                      )
                    )}
                  </div>
                ))}
              </div>
              {solution.answers.length > 0 && (
                <div className="mt-3 border-t border-stone-100 pt-2.5">
                  <div className="text-[11px] font-semibold text-slate-400">最终答案</div>
                  <div className="mt-1 space-y-1 text-xs font-semibold text-slate-900">
                    {formatSolutionAnswers(solution.answers).map((item, idx) => (
                      <div key={idx} className="flex flex-wrap items-center gap-1.5">
                        {item.showSubIndex && <span>({item.subQuestion})</span>}
                        {item.kind === "choice" ? (
                          <>
                            <span className="text-emerald-700">{item.label}：</span>
                            {(item.choices ?? [item.display]).map((ch) => (
                              <span
                                key={ch}
                                className="inline-flex min-w-5 items-center justify-center rounded bg-emerald-600 px-1.5 py-0.5 text-xs font-bold text-white"
                              >
                                {ch}
                              </span>
                            ))}
                          </>
                        ) : item.kind === "text" ? (
                          <span>
                            {item.label}：{item.display}
                          </span>
                        ) : (
                          <span>
                            {item.label} = {item.display}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {solution.pitfalls.length > 0 && (
                <div className="mt-3 border-t border-stone-100 pt-2.5">
                  <div className="text-[11px] font-semibold text-red-500">易错点</div>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-slate-600">
                    {solution.pitfalls.map((p, i) => (
                      <li key={i}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {/* Overall Feedback */}
          <div className="rounded-2xl border border-stone-200 bg-white p-4 print:hidden">
            <h2 className="text-sm font-bold text-slate-900">三、整节审阅意见</h2>
            <div className="mt-2 flex items-center gap-1 text-xs">
              <span className="text-slate-500">评分：</span>
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  onClick={() => setRating(n)}
                  className={`h-6 w-6 rounded font-semibold ${
                    rating >= n ? "bg-amber-400 text-white" : "bg-stone-100 text-slate-400"
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                value={flagStepId === null ? comment : ""}
                onFocus={() => setFlagStepId(null)}
                onChange={(e) => {
                  setFlagStepId(null);
                  setComment(e.target.value);
                }}
                placeholder="填写整节讲解评价或修改建议..."
                className="flex-1 rounded-lg border border-stone-200 px-3 py-1.5 text-xs outline-none focus:border-blue-500"
              />
              <button
                onClick={() => void submitFeedback(null)}
                disabled={saving || flagStepId !== null || !comment.trim()}
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:bg-slate-300"
              >
                <Send className="h-3.5 w-3.5" />
                提交
              </button>
            </div>
            {feedbackList.length > 0 && (
              <div className="mt-3 space-y-1.5">
                {feedbackList.map((f) => (
                  <div key={f.id} className="rounded-lg bg-amber-50/80 p-2 text-xs text-amber-950">
                    <div className="flex items-center justify-between text-[11px] text-amber-700">
                      <span>{f.stepId ? `步骤 ${f.stepId}` : "整节意见"}</span>
                      {f.rating && <span>评分 {f.rating}/5</span>}
                    </div>
                    <p className="mt-0.5">{f.comment}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Right Column: Step-by-Step Narration + Whiteboard SVG Snapshots */}
        <section className="space-y-4 lg:col-span-8">
          {data.lesson.steps.map((step, idx) => {
            const plainSay = parseCues(step.say).plainText;
            const snap = snapshots[step.id];
            const stepFeedbacks = feedbackByStep.get(step.id) ?? [];
            return (
              <article
                key={step.id}
                className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 bg-stone-50/70 px-4 py-2.5">
                  <div className="flex items-center gap-2 text-xs">
                    <span className="rounded-md bg-slate-900 px-2 py-0.5 font-mono font-bold text-white">
                      #{idx + 1}
                    </span>
                    <span className="rounded-full bg-blue-100 px-2.5 py-0.5 font-semibold text-blue-800">
                      {PHASE_LABELS[step.phase]}
                    </span>
                    <span className="font-mono text-slate-400">{step.id}</span>
                  </div>
                  <div className="flex items-center gap-2 print:hidden">
                    <button
                      onClick={() => setOpenJsonStep((cur) => (cur === step.id ? null : step.id))}
                      className="inline-flex items-center gap-1 rounded-md border border-stone-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-stone-50"
                    >
                      <Code2 className="h-3 w-3" />
                      动作 ({step.actions.length})
                    </button>
                    <button
                      onClick={() => {
                        setFlagStepId((cur) => (cur === step.id ? null : step.id));
                        setComment("");
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100"
                    >
                      <Flag className="h-3 w-3" />
                      标记有误
                    </button>
                  </div>
                </div>

                <div className="p-4">
                  <p className="text-sm leading-relaxed font-medium text-slate-800">{plainSay}</p>

                  {snap && (
                    <div
                      className="mt-3 overflow-hidden rounded-xl border border-stone-200 bg-white"
                      dangerouslySetInnerHTML={{ __html: snap }}
                    />
                  )}

                  {openJsonStep === step.id && (
                    <pre className="mt-3 max-h-60 overflow-auto rounded-xl bg-slate-900 p-3 text-xs text-slate-100">
                      {JSON.stringify(step.actions, null, 2)}
                    </pre>
                  )}

                  {flagStepId === step.id && (
                    <div className="mt-3 flex gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 print:hidden">
                      <input
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        placeholder={`指出步骤 ${step.id} 的错误或改进意见（例如：受力方向不对 / 讲稿口误）...`}
                        className="flex-1 rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-xs outline-none focus:border-amber-500"
                      />
                      <button
                        onClick={() => void submitFeedback(step.id)}
                        disabled={saving || !comment.trim()}
                        className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:bg-slate-300"
                      >
                        保存标记
                      </button>
                    </div>
                  )}

                  {stepFeedbacks.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {stepFeedbacks.map((f) => (
                        <div key={f.id} className="rounded-lg bg-red-50 px-3 py-1.5 text-xs text-red-800">
                          <strong>老师标记：</strong>
                          {f.comment}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      </div>
    </div>
  );
}
