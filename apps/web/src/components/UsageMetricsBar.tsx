"use client";

import { useState } from "react";
import { Activity, ChevronDown, ChevronUp, Clock, Cpu, Volume2 } from "lucide-react";
import type { LessonUsageMetrics } from "@chalkai-physics/dsl";
import { formatDurationMs, formatTokens } from "@/lib/usageMetrics";

interface UsageMetricsStripProps {
  usage: LessonUsageMetrics | null;
  liveElapsedMs?: number;
  loading?: boolean;
  dark?: boolean;
}

export function UsageMetricsStrip({
  usage,
  liveElapsedMs = 0,
  loading = false,
  dark = false,
}: UsageMetricsStripProps) {
  const [expanded, setExpanded] = useState(false);

  const totalDurationMs =
    loading && liveElapsedMs > (usage?.totalDurationMs ?? 0)
      ? liveElapsedMs
      : usage?.totalDurationMs ?? liveElapsedMs;

  return (
    <div
      className={`shrink-0 border-b text-[11px] ${
        dark
          ? "border-slate-800 bg-slate-900/90 text-slate-300"
          : "border-stone-200/80 bg-[#f6f8fa] text-slate-600"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          <span
            className={`inline-flex items-center gap-1 font-semibold ${
              dark ? "text-cyan-300" : "text-[#1b4d7e]"
            }`}
          >
            <Activity className="h-3 w-3" />
            用量监控
          </span>

          {usage ? (
            <>
              <span className="inline-flex items-center gap-1 font-mono">
                <Cpu className="h-3 w-3 opacity-70" />
                <span>Token:</span>
                <strong className={dark ? "text-white" : "text-slate-900"}>
                  {formatTokens(usage.totalTokens)}
                </strong>
                <span className="opacity-75">
                  (入 {formatTokens(usage.promptTokens)} / 出 {formatTokens(usage.completionTokens)}
                  {usage.reasoningTokens > 0
                    ? ` / 思考 ${formatTokens(usage.reasoningTokens)}`
                    : ""}
                  )
                </span>
              </span>

              <span className="inline-flex items-center gap-1 font-mono">
                <Clock className="h-3 w-3 opacity-70" />
                <span>总耗时:</span>
                <strong className={dark ? "text-white" : "text-slate-900"}>
                  {formatDurationMs(totalDurationMs)}
                </strong>
                {usage.ttfsMs !== undefined && (
                  <span className="opacity-75">· 首步 {formatDurationMs(usage.ttfsMs)}</span>
                )}
              </span>

              {usage.ttsSteps > 0 && (
                <span className="inline-flex items-center gap-1 font-mono">
                  <Volume2 className="h-3 w-3 opacity-70" />
                  <span>
                    TTS {formatDurationMs(usage.ttsDurationMs)} ({usage.ttsSteps}步)
                  </span>
                </span>
              )}

              {usage.cached && (
                <span
                  className={`rounded px-1.5 py-0.2 text-[10px] font-medium ${
                    dark
                      ? "bg-emerald-500/20 text-emerald-300"
                      : "bg-emerald-100/80 text-emerald-800"
                  }`}
                >
                  缓存记录的生成用量
                </span>
              )}
            </>
          ) : (
            <span className="font-mono opacity-80">
              {loading
                ? `正在统计中… 已耗时 ${formatDurationMs(liveElapsedMs)}`
                : "该历史记录生成时尚未采集 Token 与耗时数据"}
            </span>
          )}
        </div>

        {usage && usage.stages.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium transition ${
              dark ? "hover:bg-slate-800 text-slate-200" : "hover:bg-stone-200/70 text-slate-700"
            }`}
          >
            <span>分阶段明细 ({usage.stages.length})</span>
            {expanded ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        )}
      </div>

      {expanded && usage && usage.stages.length > 0 && (
        <div
          className={`max-h-44 overflow-auto border-t px-3 py-2 sm:px-4 ${
            dark ? "border-slate-800 bg-slate-950/70" : "border-stone-200/80 bg-white/90"
          }`}
        >
          <table className="w-full min-w-[520px] border-collapse font-mono text-[11px]">
            <thead>
              <tr
                className={`border-b text-left ${
                  dark ? "border-slate-800 text-slate-400" : "border-stone-200 text-slate-500"
                }`}
              >
                <th className="py-1 pr-3 font-medium">阶段</th>
                <th className="py-1 pr-3 font-medium">模型 / 服务</th>
                <th className="py-1 pr-3 text-right font-medium">耗时</th>
                <th className="py-1 pr-3 text-right font-medium">输入 Token</th>
                <th className="py-1 pr-3 text-right font-medium">输出 Token</th>
                <th className="py-1 text-right font-medium">合计 Token</th>
              </tr>
            </thead>
            <tbody>
              {usage.stages.map((st, idx) => (
                <tr
                  key={`${st.stage}-${idx}`}
                  className={`border-b last:border-b-0 ${
                    dark ? "border-slate-800/60" : "border-stone-100"
                  }`}
                >
                  <td className="py-1 pr-3 font-sans font-medium">{st.label}</td>
                  <td className="py-1 pr-3 opacity-80">{st.model ?? "—"}</td>
                  <td className="py-1 pr-3 text-right">{formatDurationMs(st.durationMs)}</td>
                  <td className="py-1 pr-3 text-right">
                    {st.totalTokens > 0 || st.promptTokens > 0 ? formatTokens(st.promptTokens) : "—"}
                  </td>
                  <td className="py-1 pr-3 text-right">
                    {st.totalTokens > 0 || st.completionTokens > 0
                      ? `${formatTokens(st.completionTokens)}${
                          st.reasoningTokens ? ` (思 ${formatTokens(st.reasoningTokens)})` : ""
                        }`
                      : "—"}
                  </td>
                  <td className="py-1 text-right font-semibold">
                    {st.totalTokens > 0 ? formatTokens(st.totalTokens) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function UsageMetricsCard({ usage }: { usage: LessonUsageMetrics | null }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4">
      <div className="flex items-center justify-between">
        <h2 className="inline-flex items-center gap-1.5 text-sm font-bold text-slate-900">
          <Activity className="h-4 w-4 text-[#1b4d7e]" />
          Token 用量与耗时
        </h2>
        {usage?.cached && (
          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
            历史生成记录
          </span>
        )}
      </div>

      {!usage ? (
        <p className="mt-2 text-xs text-slate-500">
          该课程记录生成时尚未采集 Token 与耗时统计。
        </p>
      ) : (
        <>
          <div className="mt-2.5 grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
              <div className="text-[11px] text-slate-500">总 Token</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                {formatTokens(usage.totalTokens)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                入 {formatTokens(usage.promptTokens)} / 出 {formatTokens(usage.completionTokens)}
              </div>
            </div>
            <div className="rounded-lg border border-stone-200 bg-white px-2.5 py-2">
              <div className="text-[11px] text-slate-500">总耗时</div>
              <div className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                {formatDurationMs(usage.totalDurationMs)}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                {usage.ttfsMs !== undefined ? `首步 ${formatDurationMs(usage.ttfsMs)}` : `调用 ${usage.llmCalls} 次`}
              </div>
            </div>
          </div>

          {usage.stages.length > 0 && (
            <div className="mt-2.5 space-y-1">
              {usage.stages.map((st, idx) => (
                <div
                  key={`${st.stage}-${idx}`}
                  className="flex items-center justify-between rounded bg-white/80 px-2 py-1 text-[11px] text-slate-700"
                >
                  <span className="truncate pr-2 font-medium">{st.label}</span>
                  <span className="shrink-0 font-mono text-slate-500">
                    {formatDurationMs(st.durationMs)}
                    {st.totalTokens > 0 ? ` · ${formatTokens(st.totalTokens)} tok` : ""}
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
