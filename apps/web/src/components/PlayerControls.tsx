"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  Volume1,
  VolumeX,
  Captions,
  Maximize2,
  Minimize2,
  MessageSquare,
  ChevronRight,
  Check,
} from "lucide-react";
import type { TimelinePlan } from "@chalkai-physics/board-engine";
import { PHASE_LABELS } from "@/lib/sampleLessons";
import { SegmentedTimeline, type TimelineStepMeta } from "./SegmentedTimeline";

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export interface PlayerControlsProps {
  visible: boolean;
  playing: boolean;
  disabled?: boolean;
  timeSec: number;
  durationSec: number;
  steps: TimelineStepMeta[];
  plan: TimelinePlan | null;
  currentStepId: string | null;
  loadingMore?: boolean;
  rate: number;
  showSubtitle: boolean;
  isFullscreen: boolean;
  audioMode: "volume" | "ttsToggle";
  volume?: number;
  muted?: boolean;
  voiceEnabled?: boolean;
  onTogglePlay: () => void;
  onReplayStep: () => void;
  onSeek: (sec: number) => void;
  onRateChange: (rate: number) => void;
  onToggleSubtitle: () => void;
  onToggleFullscreen: () => void;
  onToggleMute?: () => void;
  onVolumeChange?: (volume: number) => void;
  onToggleVoice?: () => void;
  onInterrupt?: () => void;
  onInteractionChange?: (active: boolean) => void;
}

export function PlayerControls({
  visible,
  playing,
  disabled = false,
  timeSec,
  durationSec,
  steps,
  plan,
  currentStepId,
  loadingMore = false,
  rate,
  showSubtitle,
  isFullscreen,
  audioMode,
  volume = 1,
  muted = false,
  voiceEnabled = false,
  onTogglePlay,
  onReplayStep,
  onSeek,
  onRateChange,
  onToggleSubtitle,
  onToggleFullscreen,
  onToggleMute,
  onVolumeChange,
  onToggleVoice,
  onInterrupt,
  onInteractionChange,
}: PlayerControlsProps) {
  const [speedOpen, setSpeedOpen] = useState(false);
  const [chaptersOpen, setChaptersOpen] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const anyMenuOpen = speedOpen || chaptersOpen;

  useEffect(() => {
    onInteractionChange?.(hovering || scrubbing || anyMenuOpen);
  }, [hovering, scrubbing, anyMenuOpen, onInteractionChange]);

  // Close popovers when clicking outside controls or when controls hide
  useEffect(() => {
    if (!visible && anyMenuOpen) {
      setSpeedOpen(false);
      setChaptersOpen(false);
    }
  }, [visible, anyMenuOpen]);

  useEffect(() => {
    if (!anyMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setSpeedOpen(false);
        setChaptersOpen(false);
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [anyMenuOpen]);

  const currentStepIdx = steps.findIndex((s) => s.id === currentStepId);
  const currentPhase = currentStepId ? plan?.stepOffsetsSec[currentStepId]?.phase : undefined;

  const effectiveMuted = muted || volume <= 0.001;

  return (
    <div
      ref={rootRef}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`lesson-controls pointer-events-none absolute inset-x-0 bottom-0 z-20 transition-all duration-200 ease-out ${
        visible ? "translate-y-0 opacity-100" : "translate-y-1.5 opacity-0"
      }`}
    >
      {/* Non-blocking gradient scrim */}
      <div className="bg-gradient-to-t from-[#070f0d]/92 via-[#070f0d]/60 to-transparent px-3 pt-12 pb-2 sm:px-4 sm:pb-2.5">
        <div
          onPointerEnter={() => setHovering(true)}
          onPointerLeave={() => setHovering(false)}
          className={visible ? "pointer-events-auto" : "pointer-events-none"}
        >
          {/* Row 1: Segmented video scrub bar */}
          <SegmentedTimeline
            steps={steps}
            plan={plan}
            timeSec={timeSec}
            durationSec={durationSec}
            currentStepId={currentStepId}
            loadingMore={loadingMore}
            onSeek={onSeek}
            onScrubChange={setScrubbing}
          />

          {/* Row 2: Video player controls */}
          <div className="mt-0.5 flex items-center justify-between gap-2 text-white">
            {/* Left controls: Play, Replay step, Volume, Timecode, Current chapter */}
            <div className="flex min-w-0 items-center gap-0.5 sm:gap-1">
              <button
                type="button"
                onClick={onTogglePlay}
                disabled={disabled}
                aria-label={playing ? "暂停 (Space)" : "播放 (Space)"}
                title={playing ? "暂停 (Space)" : "播放 (Space)"}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white transition hover:bg-white/15 active:scale-95 disabled:opacity-40"
              >
                {playing ? (
                  <Pause className="h-[18px] w-[18px] fill-current" />
                ) : (
                  <Play className="ml-0.5 h-[18px] w-[18px] fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={onReplayStep}
                disabled={!currentStepId}
                aria-label="重讲本步"
                title="重讲本步"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white active:scale-95 disabled:opacity-35"
              >
                <RotateCcw className="h-4 w-4" />
              </button>

              {/* Volume control */}
              {audioMode === "volume" ? (
                <div className="group/vol flex shrink-0 items-center">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    aria-label={effectiveMuted ? "取消静音 (M)" : "静音 (M)"}
                    title={effectiveMuted ? "取消静音 (M)" : "静音 (M)"}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white"
                  >
                    {effectiveMuted ? (
                      <VolumeX className="h-4 w-4 text-white/60" />
                    ) : volume < 0.5 ? (
                      <Volume1 className="h-4 w-4" />
                    ) : (
                      <Volume2 className="h-4 w-4" />
                    )}
                  </button>
                  <div className="hidden w-0 items-center overflow-hidden transition-[width] duration-150 group-hover/vol:w-16 focus-within:w-16 sm:flex">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={effectiveMuted ? 0 : volume}
                      onChange={(e) => onVolumeChange?.(Number(e.target.value))}
                      aria-label="音量"
                      className="mx-1 h-1 w-14 cursor-pointer accent-sky-400"
                    />
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onToggleVoice}
                  aria-label={voiceEnabled ? "关闭浏览器朗读" : "开启浏览器朗读"}
                  title={
                    voiceEnabled
                      ? "关闭浏览器朗读"
                      : "开启浏览器朗读（部分系统语音需要联网）"
                  }
                  className={`relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition hover:bg-white/15 ${
                    voiceEnabled ? "text-white" : "text-white/65 hover:text-white"
                  }`}
                >
                  {voiceEnabled ? (
                    <Volume2 className="h-4 w-4" />
                  ) : (
                    <VolumeX className="h-4 w-4" />
                  )}
                  {voiceEnabled && (
                    <span className="absolute bottom-1 h-[2px] w-3.5 rounded-full bg-sky-400" />
                  )}
                </button>
              )}

              {/* Timecode */}
              <div className={`ml-1 shrink-0 font-mono text-[11px] tabular-nums sm:text-xs ${onInterrupt ? "max-[419px]:hidden" : "max-[345px]:hidden"}`}>
                <span className="text-white/95">{formatTime(timeSec)}</span>
                <span className="mx-1 text-white/40">/</span>
                <span className="text-white/60">{formatTime(durationSec)}</span>
              </div>

              {/* Current chapter trigger + upward chapter popover */}
              {steps.length > 0 && currentPhase && (
                <div className="relative ml-1 hidden min-w-0 sm:block">
                  <button
                    type="button"
                    onClick={() => {
                      setSpeedOpen(false);
                      setChaptersOpen((v) => !v);
                    }}
                    title="点击展开板书章节列表"
                    className={`inline-flex max-w-[160px] items-center gap-0.5 rounded-md px-2 py-1 text-xs font-medium transition ${
                      chaptersOpen
                        ? "bg-white/16 text-white"
                        : "text-white/75 hover:bg-white/12 hover:text-white"
                    }`}
                  >
                    <span className="mr-1 text-white/35">·</span>
                    <span className="truncate">
                      {currentStepIdx >= 0 ? `${currentStepIdx + 1}/${steps.length} ` : ""}
                      {PHASE_LABELS[currentPhase]}
                    </span>
                    <ChevronRight
                      className={`h-3 w-3 shrink-0 opacity-70 transition-transform ${
                        chaptersOpen ? "-rotate-90" : ""
                      }`}
                    />
                  </button>

                  {chaptersOpen && plan && (
                    <div className="absolute bottom-10 left-0 z-30 w-56 overflow-hidden rounded-xl border border-white/12 bg-[#0d1715]/95 p-1.5 shadow-2xl backdrop-blur-md">
                      <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-white/50">
                        <span>讲解章节</span>
                        <span>{steps.length} 步</span>
                      </div>
                      <div className="max-h-52 space-y-0.5 overflow-y-auto pr-0.5">
                        {steps.map((step, idx) => {
                          const seg = plan.stepOffsetsSec[step.id];
                          if (!seg) return null;
                          const active = step.id === currentStepId;
                          return (
                            <button
                              key={step.id}
                              type="button"
                              onClick={() => {
                                onSeek(seg.startSec + 0.02);
                                setChaptersOpen(false);
                              }}
                              className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                                active
                                  ? "bg-sky-400/20 font-semibold text-sky-300"
                                  : "text-white/80 hover:bg-white/10 hover:text-white"
                              }`}
                            >
                              <span className="truncate pr-2">
                                <span className="mr-1.5 font-mono text-[10px] opacity-60">
                                  {idx + 1}.
                                </span>
                                {PHASE_LABELS[step.phase]}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] tabular-nums opacity-65">
                                {formatTime(seg.startSec)}
                              </span>
                            </button>
                          );
                        })}
                        {loadingMore && (
                          <div className="px-2.5 py-1.5 text-[11px] text-sky-300/75">
                            后续步骤生成中...
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Right controls: Interrupt Q&A, Subtitle CC, Speed menu, Fullscreen */}
            <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
              {onInterrupt && (
                <button
                  type="button"
                  onClick={onInterrupt}
                  disabled={disabled}
                  title="随时暂停并向老师提问（也可直接点击黑板上的力或公式）"
                  className="mr-0.5 inline-flex h-7 items-center gap-1 rounded-full border border-sky-300/30 bg-sky-400/18 px-2.5 text-xs font-medium text-sky-100 transition hover:bg-sky-400/28 hover:text-white disabled:opacity-35"
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  <span>提问</span>
                </button>
              )}

              {/* Subtitle CC toggle with classic player active underline */}
              <button
                type="button"
                onClick={onToggleSubtitle}
                aria-label={showSubtitle ? "隐藏字幕 (C)" : "显示字幕 (C)"}
                aria-pressed={showSubtitle}
                title={showSubtitle ? "隐藏字幕 (C)" : "显示字幕 (C)"}
                className={`relative inline-flex h-8 w-8 items-center justify-center rounded-full transition hover:bg-white/15 ${
                  showSubtitle ? "text-white" : "text-white/55 hover:text-white"
                }`}
              >
                <Captions className="h-[18px] w-[18px]" />
                {showSubtitle && (
                  <span className="absolute bottom-1 h-[2px] w-3.5 rounded-full bg-sky-400" />
                )}
              </button>

              {/* Playback rate popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setChaptersOpen(false);
                    setSpeedOpen((v) => !v);
                  }}
                  aria-label="播放倍速"
                  title="播放倍速"
                  className={`inline-flex h-8 min-w-[38px] items-center justify-center rounded-full px-2 font-mono text-xs font-semibold tabular-nums transition ${
                    speedOpen
                      ? "bg-white/18 text-white"
                      : rate !== 1
                        ? "text-sky-300 hover:bg-white/15"
                        : "text-white/85 hover:bg-white/15 hover:text-white"
                  }`}
                >
                  {rate === 1 ? "1x" : `${rate}x`}
                </button>

                {speedOpen && (
                  <div className="absolute right-0 bottom-10 z-30 w-28 overflow-hidden rounded-xl border border-white/12 bg-[#0d1715]/95 p-1 shadow-2xl backdrop-blur-md">
                    <div className="px-2 py-1 text-[10px] font-medium text-white/45">播放倍速</div>
                    {PLAYBACK_RATES.map((r) => {
                      const active = rate === r;
                      return (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            onRateChange(r);
                            setSpeedOpen(false);
                          }}
                          className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition ${
                            active
                              ? "bg-sky-400/20 font-semibold text-sky-300"
                              : "text-white/85 hover:bg-white/10 hover:text-white"
                          }`}
                        >
                          <span className="font-mono tabular-nums">
                            {r === 1 ? "1.0x" : `${r}x`}
                          </span>
                          {active && <Check className="h-3.5 w-3.5 text-sky-300" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Fullscreen button */}
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label={isFullscreen ? "退出全屏 (F)" : "全屏观看 (F)"}
                title={isFullscreen ? "退出全屏 (F)" : "全屏观看 (F)"}
                className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white/85 transition hover:bg-white/15 hover:text-white active:scale-95"
              >
                {isFullscreen ? (
                  <Minimize2 className="h-4 w-4" />
                ) : (
                  <Maximize2 className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Auto-hide video player chrome controller:
 * - Always visible when paused or interacting with controls / popovers / scrubbing
 * - Reveals on pointer move or keyboard interaction while playing, then fades after idle
 * - Provides a brief center play/pause HUD feedback pulse
 */
export function usePlayerChrome({
  playing,
  modalOpen,
}: {
  playing: boolean;
  modalOpen: boolean;
}) {
  const [pointerActive, setPointerActive] = useState(true);
  const [portrait, setPortrait] = useState(false);
  useEffect(() => {
    const media = window.matchMedia("(max-width: 639px) and (orientation: portrait)");
    const sync = () => setPortrait(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const [controlsInteracting, setControlsInteracting] = useState(false);
  const [hudPulse, setHudPulse] = useState<{ kind: "play" | "pause"; key: number } | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const pulseTimerRef = useRef<number | null>(null);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(
    (delayMs = 2400) => {
      clearHideTimer();
      hideTimerRef.current = window.setTimeout(() => {
        setPointerActive(false);
      }, delayMs);
    },
    [clearHideTimer]
  );

  const pokeControls = useCallback(() => {
    setPointerActive(true);
    if (playing && !controlsInteracting) {
      scheduleHide(2400);
    } else {
      clearHideTimer();
    }
  }, [playing, controlsInteracting, scheduleHide, clearHideTimer]);

  const handleStageLeave = useCallback(() => {
    if (playing && !controlsInteracting) {
      scheduleHide(280);
    }
  }, [playing, controlsInteracting, scheduleHide]);

  const triggerHudPulse = useCallback((kind: "play" | "pause") => {
    if (pulseTimerRef.current !== null) {
      window.clearTimeout(pulseTimerRef.current);
    }
    setHudPulse({ kind, key: Date.now() });
    pulseTimerRef.current = window.setTimeout(() => {
      setHudPulse(null);
    }, 420);
  }, []);

  useEffect(() => {
    if (!playing) {
      clearHideTimer();
      setPointerActive(true);
    } else if (!controlsInteracting) {
      scheduleHide(2200);
    } else {
      clearHideTimer();
    }
    return clearHideTimer;
  }, [playing, controlsInteracting, scheduleHide, clearHideTimer]);

  useEffect(() => {
    return () => {
      clearHideTimer();
      if (pulseTimerRef.current !== null) {
        window.clearTimeout(pulseTimerRef.current);
      }
    };
  }, [clearHideTimer]);

  const controlsVisible = !modalOpen && (portrait || !playing || pointerActive || controlsInteracting);

  return {
    controlsVisible,
    setControlsInteracting,
    pokeControls,
    handleStageLeave,
    hudPulse,
    triggerHudPulse,
  };
}

/**
 * Center player overlay:
 * - Shows a restrained Play / Replay trigger before start or at lesson end (never blocks formulas when paused mid-lesson)
 * - Shows a brief play/pause pulse icon when toggling playback
 */
export function PlayerCenterOverlay({
  ready,
  playing,
  timeSec,
  durationSec,
  modalOpen,
  hudPulse,
  onTogglePlay,
}: {
  ready: boolean;
  playing: boolean;
  timeSec: number;
  durationSec: number;
  modalOpen: boolean;
  hudPulse: { kind: "play" | "pause"; key: number } | null;
  onTogglePlay: () => void;
}) {
  if (!ready || modalOpen) return null;

  const atStart = !playing && timeSec < 0.08;
  const atEnd = !playing && durationSec > 0.2 && timeSec >= durationSec - 0.12;

  return (
    <>
      {(atStart || atEnd) && (
        <div className="pointer-events-none absolute inset-0 z-[15] flex items-center justify-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onTogglePlay();
            }}
            aria-label={atEnd ? "重新播放" : "开始播放"}
            className="pointer-events-auto group flex h-16 w-16 items-center justify-center rounded-full border border-white/25 bg-[#0b1613]/72 text-white shadow-[0_12px_36px_rgba(0,0,0,0.45)] backdrop-blur-md transition duration-200 hover:scale-105 hover:border-sky-300/60 hover:bg-[#0b1613]/88 active:scale-95 sm:h-[72px] sm:w-[72px]"
          >
            {atEnd ? (
              <RotateCcw className="h-7 w-7 transition-transform duration-300 group-hover:-rotate-45 sm:h-8 sm:w-8" />
            ) : (
              <Play className="ml-1 h-7 w-7 fill-current sm:h-8 sm:w-8" />
            )}
          </button>
        </div>
      )}

      {hudPulse && !atStart && !atEnd && (
        <div
          key={hudPulse.key}
          className="pointer-events-none absolute inset-0 z-[15] flex items-center justify-center"
        >
          <div className="flex h-14 w-14 animate-[playerPulse_0.42s_ease-out_forwards] items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-xs">
            {hudPulse.kind === "play" ? (
              <Play className="ml-0.5 h-6 w-6 fill-current" />
            ) : (
              <Pause className="h-6 w-6 fill-current" />
            )}
          </div>
        </div>
      )}
    </>
  );
}

