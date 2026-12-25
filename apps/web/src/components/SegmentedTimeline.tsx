"use client";

import { useMemo, useRef, useState } from "react";
import type { Step, Phase } from "@chalkai-physics/dsl";
import type { TimelinePlan } from "@chalkai-physics/board-engine";
import { PHASE_LABELS } from "@/lib/sampleLessons";

export interface TimelineStepMeta {
  id: string;
  phase: Phase;
}

interface SegmentedTimelineProps {
  steps: TimelineStepMeta[];
  plan: TimelinePlan | null;
  timeSec: number;
  durationSec: number;
  currentStepId: string | null;
  loadingMore?: boolean;
  onSeek: (sec: number) => void;
  onScrubChange?: (scrubbing: boolean) => void;
}

function formatScrubTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Video-player-style chapter-segmented scrub bar with hover time/chapter preview,
 * smooth track expansion, circular scrubber thumb, and pointer-drag seeking.
 */
export function SegmentedTimeline({
  steps,
  plan,
  timeSec,
  durationSec,
  currentStepId,
  loadingMore = false,
  onSeek,
  onScrubChange,
}: SegmentedTimelineProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);

  const overallPct = useMemo(() => {
    if (durationSec <= 0) return 0;
    return Math.max(0, Math.min(100, (timeSec / durationSec) * 100));
  }, [timeSec, durationSec]);

  const hoverInfo = useMemo(() => {
    if (hoverFrac === null || !plan || durationSec <= 0) return null;
    const sec = Math.max(0, Math.min(durationSec, hoverFrac * durationSec));
    let phaseLabel = "";
    let stepIndex = -1;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const seg = plan.stepOffsetsSec[s.id];
      if (!seg) continue;
      if (sec >= seg.startSec && (sec <= seg.endSec || i === steps.length - 1)) {
        phaseLabel = PHASE_LABELS[s.phase];
        stepIndex = i + 1;
        break;
      }
    }
    return {
      sec,
      pct: hoverFrac * 100,
      phaseLabel,
      stepIndex,
    };
  }, [hoverFrac, plan, durationSec, steps]);

  if (!plan || durationSec <= 0) {
    return (
      <div className="relative py-2 select-none">
        <div className="h-[3.5px] w-full overflow-hidden rounded-full bg-white/20" />
        <div
          style={{ left: "0%" }}
          className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 scale-90 rounded-full bg-white/75 shadow-[0_0_8px_rgba(56,189,248,0.45)]"
        />
      </div>
    );
  }

  function fracFromClientX(clientX: number): number {
    const el = trackRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  }

  function seekFromClientX(clientX: number) {
    if (durationSec <= 0) return;
    const frac = fracFromClientX(clientX);
    setHoverFrac(frac);
    onSeek(frac * durationSec);
  }

  const expanded = dragging || hoverFrac !== null;

  return (
    <div className="relative select-none">
      {/* Floating hover time & chapter preview tooltip */}
      {hoverInfo && (
        <div
          style={{
            left: `${Math.max(7, Math.min(93, hoverInfo.pct))}%`,
          }}
          className="pointer-events-none absolute -top-8 z-20 -translate-x-1/2 whitespace-nowrap rounded-md border border-white/12 bg-[#0d1715]/95 px-2 py-0.5 text-[11px] font-medium text-white shadow-lg backdrop-blur-md"
        >
          {hoverInfo.phaseLabel && (
            <span className="mr-1.5 text-sky-300">
              {hoverInfo.stepIndex > 0 ? `${hoverInfo.stepIndex}. ` : ""}
              {hoverInfo.phaseLabel}
            </span>
          )}
          <span className="font-mono tabular-nums text-white/90">
            {formatScrubTime(hoverInfo.sec)}
          </span>
        </div>
      )}

      {/* Interactive scrubbable chapter track */}
      <div
        ref={trackRef}
        role="slider"
        aria-label="播放进度"
        aria-valuemin={0}
        aria-valuemax={Math.round(durationSec)}
        aria-valuenow={Math.round(timeSec)}
        tabIndex={0}
        onPointerEnter={(e) => {
          setHoverFrac(fracFromClientX(e.clientX));
        }}
        onPointerMove={(e) => {
          const frac = fracFromClientX(e.clientX);
          setHoverFrac(frac);
          if (draggingRef.current) {
            onSeek(frac * durationSec);
          }
        }}
        onPointerLeave={() => {
          if (!draggingRef.current) {
            setHoverFrac(null);
          }
        }}
        onPointerDown={(e) => {
          e.stopPropagation();
          draggingRef.current = true;
          setDragging(true);
          onScrubChange?.(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          seekFromClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          if (!draggingRef.current) return;
          draggingRef.current = false;
          setDragging(false);
          onScrubChange?.(false);
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => {
          draggingRef.current = false;
          setDragging(false);
          setHoverFrac(null);
          onScrubChange?.(false);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            e.stopPropagation();
            onSeek(Math.max(0, timeSec - 5));
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            e.stopPropagation();
            onSeek(Math.min(durationSec, timeSec + 5));
          } else if (e.key === "Home") {
            e.preventDefault();
            e.stopPropagation();
            onSeek(0);
          } else if (e.key === "End") {
            e.preventDefault();
            e.stopPropagation();
            onSeek(durationSec);
          }
        }}
        className="group relative flex w-full cursor-pointer items-center gap-[3px] py-2 outline-none focus-visible:ring-1 focus-visible:ring-sky-400/70"
      >
        {steps.map((step) => {
          const seg = plan.stepOffsetsSec[step.id];
          if (!seg) return null;
          const segDur = Math.max(0.01, seg.endSec - seg.startSec);
          const widthPct = (segDur / durationSec) * 100;
          const isActive = step.id === currentStepId;
          const playedPct = Math.max(0, Math.min(1, (timeSec - seg.startSec) / segDur)) * 100;

          const hoveredSec = hoverFrac !== null ? hoverFrac * durationSec : -1;
          const hoverPct =
            hoveredSec >= seg.startSec
              ? Math.max(0, Math.min(1, (hoveredSec - seg.startSec) / segDur)) * 100
              : 0;

          return (
            <div
              key={step.id}
              style={{ width: `${widthPct}%` }}
              className={`relative overflow-hidden rounded-full bg-white/24 transition-[height] duration-150 ${
                expanded ? "h-[6px]" : "h-[3.5px]"
              }`}
            >
              {/* Hover ghost preview fill */}
              {hoverPct > playedPct && (
                <div
                  className="absolute inset-y-0 left-0 rounded-full bg-white/32"
                  style={{ width: `${hoverPct}%` }}
                />
              )}
              {/* Played fill */}
              <div
                className={`relative h-full rounded-full ${
                  isActive ? "bg-sky-400" : "bg-sky-400/90"
                }`}
                style={{ width: `${playedPct}%` }}
              />
            </div>
          );
        })}

        {loadingMore && (
          <div
            className={`w-10 shrink-0 animate-pulse rounded-full border border-dashed border-sky-300/60 bg-sky-400/20 transition-[height] duration-150 ${
              expanded ? "h-[6px]" : "h-[3.5px]"
            }`}
            title="后续步骤生成中"
          />
        )}

        {/* Scrubber playhead thumb */}
        <div
          style={{ left: `${overallPct}%` }}
          className={`pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_8px_rgba(56,189,248,0.65)] transition-transform duration-150 ${
            dragging
              ? "h-3.5 w-3.5 scale-110 ring-2 ring-sky-400/50"
              : expanded
                ? "h-3 w-3 scale-100"
                : "h-2.5 w-2.5 scale-90 opacity-90"
          }`}
        />
      </div>
    </div>
  );
}

export type { Step };
