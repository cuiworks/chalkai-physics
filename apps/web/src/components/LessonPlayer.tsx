"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  MessageSquare,
  CheckCircle2,
  XCircle,
  Code2,
  Sparkles,
  FileText,
  X,
} from "lucide-react";
import type { Lesson, StepTiming } from "@chalkai-physics/dsl";
import {
  createBoard,
  THEMES,
  type BoardController,
  type CheckpointEvent,
  type ThemeName,
  type TimelinePlan,
} from "@chalkai-physics/board-engine";
import { getRegistry } from "@/lib/registry";
import { PHASE_LABELS, SAMPLE_LESSONS } from "@/lib/sampleLessons";
import { ALLOW_THEME_SWITCH, INITIAL_BOARD_THEME } from "@/lib/themeConfig";
import {
  PlayerCenterOverlay,
  PlayerControls,
  usePlayerChrome,
} from "./PlayerControls";

interface LessonPlayerProps {
  initialLessonId?: string;
}

export function LessonPlayer({ initialLessonId }: LessonPlayerProps) {
  const [lessonId, setLessonId] = useState(
    initialLessonId && SAMPLE_LESSONS.some((l) => l.id === initialLessonId)
      ? initialLessonId
      : SAMPLE_LESSONS[0].id
  );
  const lesson: Lesson = useMemo(
    () => SAMPLE_LESSONS.find((l) => l.id === lessonId) ?? SAMPLE_LESSONS[0],
    [lessonId]
  );

  const playerViewportRef = useRef<HTMLDivElement | null>(null);
  const boardContainerRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<BoardController | null>(null);

  const [theme, setTheme] = useState<ThemeName>(INITIAL_BOARD_THEME);
  const [plan, setPlan] = useState<TimelinePlan | null>(null);
  const [playing, setPlaying] = useState(false);
  const [timeSec, setTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [currentStepId, setCurrentStepId] = useState<string | null>(null);
  const [rate, setRate] = useState(1);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [showProblem, setShowProblem] = useState(false);
  const [showSubtitle, setShowSubtitle] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showInspector, setShowInspector] = useState(false);

  const [checkpoint, setCheckpoint] = useState<CheckpointEvent | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);

  const [clickedObject, setClickedObject] = useState<{ id: string; type?: string } | null>(null);
  const [qaInput, setQaInput] = useState("");
  const [qaAnswer, setQaAnswer] = useState<string | null>(null);

  const lastSpokenStepRef = useRef<string | null>(null);

  // Mount board engine once
  useEffect(() => {
    if (!boardContainerRef.current) return;
    const board = createBoard(boardContainerRef.current, {
      registry: getRegistry(),
      theme,
    });
    boardRef.current = board;

    const unsubTime = board.on("timeUpdate", ({ timeSec: t, durationSec: d, stepId }) => {
      setTimeSec(t);
      setDurationSec(d);
      setCurrentStepId(stepId);
    });
    const unsubCheckpoint = board.on("checkpoint", (cp) => {
      setPlaying(false);
      setCheckpoint(cp);
      setSelectedChoice(null);
    });
    const unsubClick = board.on("objectClick", ({ id, type }) => {
      board.pause();
      setPlaying(false);
      setClickedObject({ id, type });
      setQaAnswer(null);
      board.playQaSteps([
        {
          id: "qa-focus",
          phase: "qa",
          layer: "qa",
          say: "关注这个对象",
          actions: [{ op: "circle", target: id, color: "applied" }],
        },
      ]);
    });
    const unsubEnded = board.on("ended", () => {
      setPlaying(false);
    });

    return () => {
      unsubTime();
      unsubCheckpoint();
      unsubClick();
      unsubEnded();
      board.destroy();
      boardRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load lesson whenever lesson changes
  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    lastSpokenStepRef.current = null;
    setCheckpoint(null);
    setClickedObject(null);
    setQaAnswer(null);
    setPlaying(false);
    const compiled = board.load(lesson);
    setPlan(compiled);
    setDurationSec(compiled.totalDurationSec);
    setTimeSec(0);
    setCurrentStepId(lesson.steps[0]?.id ?? null);
  }, [lesson]);

  // Sync theme
  useEffect(() => {
    boardRef.current?.setTheme(theme);
  }, [theme]);

  // Sync playback rate
  useEffect(() => {
    boardRef.current?.setRate(rate);
  }, [rate]);

  // Optional browser Web Speech API narration for M1 demo (replaced by Volcengine TTS in M2)
  useEffect(() => {
    if (!voiceEnabled || !playing || !currentStepId || !plan) return;
    if (lastSpokenStepRef.current === currentStepId) return;
    const timing = plan.timings.find((t) => t.stepId === currentStepId);
    if (!timing || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    lastSpokenStepRef.current = currentStepId;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(timing.plainText);
    utter.lang = "zh-CN";
    utter.rate = Math.min(1.8, Math.max(0.7, rate * 1.05));
    window.speechSynthesis.speak(utter);
  }, [voiceEnabled, playing, currentStepId, plan, rate]);

  const currentTiming: StepTiming | undefined = useMemo(
    () => plan?.timings.find((t) => t.stepId === currentStepId),
    [plan, currentStepId]
  );

  const activeWordIndex = useMemo(() => {
    if (!currentTiming) return -1;
    const localMs = timeSec * 1000 - currentTiming.offsetMs;
    if (localMs < 0) return -1;
    let active = -1;
    for (let i = 0; i < currentTiming.words.length; i++) {
      if (localMs >= currentTiming.words[i].startMs) active = i;
      else break;
    }
    return active;
  }, [currentTiming, timeSec]);

  const modalBlocking = Boolean(checkpoint || clickedObject || showInspector);
  const {
    controlsVisible,
    setControlsInteracting,
    pokeControls,
    handleStageLeave,
    hudPulse,
    triggerHudPulse,
  } = usePlayerChrome({ playing, modalOpen: modalBlocking });

  function togglePlay(withHud = false) {
    const board = boardRef.current;
    if (!board) return;
    if (checkpoint) return;
    if (clickedObject) {
      board.clearQaLayer();
      setClickedObject(null);
      setQaAnswer(null);
    }
    if (playing) {
      board.pause();
      setPlaying(false);
      if (withHud) triggerHudPulse("pause");
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    } else {
      if (timeSec >= durationSec - 0.1) {
        board.seek(0);
        lastSpokenStepRef.current = null;
      }
      board.play();
      setPlaying(true);
      if (withHud) triggerHudPulse("play");
    }
    pokeControls();
  }

  function replayCurrentStep() {
    if (!currentStepId || !boardRef.current) return;
    lastSpokenStepRef.current = null;
    boardRef.current.seekToStep(currentStepId);
    boardRef.current.play();
    setPlaying(true);
    pokeControls();
  }

  function handleSeek(sec: number) {
    lastSpokenStepRef.current = null;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    boardRef.current?.seek(sec);
    pokeControls();
  }

  function handleToggleVoice() {
    if (voiceEnabled && typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setVoiceEnabled((v) => !v);
    pokeControls();
  }

  function handleBoardBackgroundClick(e: React.MouseEvent<HTMLDivElement>) {
    if (checkpoint || clickedObject || showInspector || showProblem) return;
    const target = e.target as Element | null;
    if (target?.closest(".pt-object, .pt-write")) return;
    togglePlay(true);
  }

  function handleBoardBackgroundDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (checkpoint || clickedObject || showInspector || showProblem) return;
    const target = e.target as Element | null;
    if (target?.closest(".pt-object, .pt-write")) return;
    toggleFullscreen();
  }

  function handleAskDemo(questionText: string) {
    if (!clickedObject || !boardRef.current) return;
    const q = questionText.trim();
    if (!q) return;
    const reply = `离线预览模式下已为你高亮「${clickedObject.id}」，问题：“${q}”。如需老师语音与辅助板书实时答疑，请前往完整课程播放器体验。`;
    setQaAnswer(reply);
    boardRef.current.playQaSteps([
      {
        id: "qa-demo",
        phase: "qa",
        layer: "qa",
        say: reply,
        actions: [
          { op: "circle", target: clickedObject.id, color: "applied" },
          { op: "annotate", target: clickedObject.id, text: "已选中提问", side: "top", color: "applied" },
        ],
      },
    ]);
  }

  function closeQaAndResume() {
    boardRef.current?.clearQaLayer();
    setClickedObject(null);
    setQaAnswer(null);
    setQaInput("");
    boardRef.current?.play();
    setPlaying(true);
  }

  const isCheckpointAtLessonEnd = Boolean(
    checkpoint &&
      lesson.steps.length > 0 &&
      lesson.steps[lesson.steps.length - 1]?.id === checkpoint.stepId
  );

  function continueAfterCheckpoint() {
    const finishAtEnd = isCheckpointAtLessonEnd;
    setCheckpoint(null);
    setSelectedChoice(null);
    if (finishAtEnd) {
      if (durationSec > 0) boardRef.current?.seek(durationSec);
      setPlaying(false);
      return;
    }
    boardRef.current?.play();
    setPlaying(true);
  }

  function toggleFullscreen() {
    const el = playerViewportRef.current;
    if (!el || typeof document === "undefined") return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  }

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space" || e.key === "k" || e.key === "K") {
        e.preventDefault();
        togglePlay(true);
      } else if (e.key === "ArrowLeft" && durationSec > 0) {
        e.preventDefault();
        handleSeek(Math.max(0, timeSec - 5));
      } else if (e.key === "ArrowRight" && durationSec > 0) {
        e.preventDefault();
        handleSeek(Math.min(durationSec, timeSec + 5));
      } else if (e.key === "c" || e.key === "C") {
        setShowSubtitle((v) => !v);
        pokeControls();
      } else if (e.key === "f" || e.key === "F") {
        toggleFullscreen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const currentPhase = currentStepId ? plan?.stepOffsetsSec[currentStepId]?.phase : undefined;
  const stepMetaList = useMemo(
    () => lesson.steps.map((s) => ({ id: s.id, phase: s.phase })),
    [lesson.steps]
  );

  return (
    <div className="flex h-[calc(100dvh-56px)] flex-col overflow-hidden bg-[#faf9f5]">
      {/* Compact Top Lesson Selector & Actions */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#dce1e1] bg-white/92 px-3 py-1.5 text-[#16262e] backdrop-blur-sm sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <select
            value={lesson.id}
            onChange={(e) => setLessonId(e.target.value)}
            aria-label="选择示范课"
            className="max-w-[260px] truncate rounded-lg border border-[#dce1e1] bg-white px-2.5 py-1 text-xs font-semibold text-[#16262e] outline-none focus:border-[#1b4d7e] sm:max-w-sm sm:text-sm"
          >
            {SAMPLE_LESSONS.map((item) => (
              <option key={item.id} value={item.id}>
                [{item.meta.grade === "junior" ? "初中" : "高中"}]{" "}
                {(item.title ?? item.id).replace(/^.+?·\s*/, "")}
              </option>
            ))}
          </select>
          <span className="hidden text-xs text-[#7b888e] lg:inline">
            点击黑板上的力或公式可打断提问
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {lesson.meta.problem && (
            <button
              type="button"
              onClick={() => setShowProblem((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                showProblem
                  ? "border-[#1b4d7e]/40 bg-sky-50 text-[#1b4d7e]"
                  : "border-[#dce1e1] bg-white text-[#526066] hover:bg-[#faf9f5] hover:text-[#16262e]"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              原题
            </button>
          )}
          {ALLOW_THEME_SWITCH && (
            <div className="hidden rounded-lg border border-[#dce1e1] bg-white p-0.5 text-xs sm:inline-flex">
              {(Object.keys(THEMES) as ThemeName[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  className={`rounded-md px-2 py-0.5 font-medium transition ${
                    theme === t ? "bg-[#16262e] text-white" : "text-[#526066] hover:text-[#16262e]"
                  }`}
                >
                  {THEMES[t].label}
                </button>
              ))}
            </div>
          )}
          <Link
            href={`/lesson/${lesson.id}/review`}
            className="hidden items-center gap-1 rounded-lg border border-[#dce1e1] bg-white px-2.5 py-1 text-xs font-medium text-[#526066] transition hover:bg-[#faf9f5] hover:text-[#16262e] sm:inline-flex"
          >
            老师审阅
          </Link>
          <button
            onClick={() => setShowInspector((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              showInspector
                ? "border-[#1b4d7e]/40 bg-sky-50 text-[#1b4d7e]"
                : "border-[#dce1e1] bg-white text-[#526066] hover:bg-[#faf9f5] hover:text-[#16262e]"
            }`}
          >
            <Code2 className="h-3.5 w-3.5" />
            脚本
          </button>
        </div>
      </div>

      {/* Cinema 16:9 Chalkboard Player Stage */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-2.5 py-2.5 sm:px-5 sm:py-3.5">
        <div
          ref={playerViewportRef}
          className={`relative flex h-full w-full items-center justify-center ${
            isFullscreen ? "bg-black" : ""
          }`}
          style={{ containerType: "size" }}
        >
          <div
            style={{
              width: "min(100cqw, calc(100cqh * 16 / 9))",
              height: "min(100cqh, calc(100cqw * 9 / 16))",
              backgroundColor: THEMES[theme].background,
            }}
            onPointerMove={pokeControls}
            onPointerLeave={handleStageLeave}
            onClick={handleBoardBackgroundClick}
            onDoubleClick={handleBoardBackgroundDoubleClick}
            className={`relative isolate overflow-hidden select-none ${
              isFullscreen
                ? "rounded-none shadow-none"
                : "rounded-2xl shadow-[0_22px_54px_-18px_rgba(16,28,34,0.48)] ring-1 ring-[#16262e]/25"
            }`}
          >
            <div ref={boardContainerRef} className="h-full w-full" />

            {/* Fullscreen Auto-Hiding Top Title Overlay */}
            {isFullscreen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className={`pointer-events-none absolute inset-x-0 top-0 z-20 transition-all duration-200 ease-out ${
                  controlsVisible ? "translate-y-0 opacity-100" : "-translate-y-1.5 opacity-0"
                }`}
              >
                <div className="flex items-center justify-between gap-3 bg-gradient-to-b from-[#070f0d]/85 via-[#070f0d]/45 to-transparent px-4 pt-3 pb-8 text-white">
                  <span className="truncate text-sm font-semibold text-white/95 sm:text-base">
                    {lesson.title ?? lesson.id}
                  </span>
                  {lesson.meta.problem && (
                    <button
                      type="button"
                      onClick={() => setShowProblem((v) => !v)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium backdrop-blur-sm transition ${
                        controlsVisible ? "pointer-events-auto" : "pointer-events-none"
                      } ${
                        showProblem
                          ? "border-sky-300/50 bg-sky-400/25 text-sky-100"
                          : "border-white/15 bg-black/35 text-white/90 hover:bg-black/55"
                      }`}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      原题
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Original Problem Popover */}
            {showProblem && lesson.meta.problem && (
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="absolute top-3 right-3 left-3 z-30 mx-auto max-w-3xl rounded-xl border border-stone-200 bg-white/95 p-3.5 text-slate-900 shadow-2xl backdrop-blur"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="rounded bg-sky-50 px-2 py-0.5 text-xs font-semibold text-[#1b4d7e]">
                    原题与知识点
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowProblem(false)}
                    className="rounded-md p-0.5 text-slate-400 hover:bg-stone-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="text-xs leading-relaxed text-slate-800 sm:text-sm">
                  {lesson.meta.problem.text}
                </p>
                {lesson.meta.knowledgePoints.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                    {lesson.meta.knowledgePoints.map((kp) => (
                      <span
                        key={kp}
                        className="rounded-full bg-stone-100 px-2.5 py-0.5 text-slate-700"
                      >
                        {kp}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Center Play/Replay Button & Brief Play/Pause Pulse */}
            <PlayerCenterOverlay
              ready={lesson.steps.length > 0}
              playing={playing}
              timeSec={timeSec}
              durationSec={durationSec}
              modalOpen={modalBlocking || showProblem}
              hudPulse={hudPulse}
              onTogglePlay={() => togglePlay(true)}
            />

            {/* Video-Style Floating Word-by-Word Subtitle (shifts cleanly above visible controls) */}
            {showSubtitle && !checkpoint && !clickedObject && !showInspector && (
              <div
                className={`pointer-events-none absolute inset-x-3 z-10 flex justify-center transition-[bottom] duration-200 ease-out sm:inset-x-6 ${
                  controlsVisible ? "bottom-[72px] sm:bottom-[78px]" : "bottom-3 sm:bottom-4"
                }`}
              >
                <div className="max-w-[90%] rounded-lg border border-white/10 bg-[#08100e]/82 px-3.5 py-1.5 text-center text-xs leading-snug font-medium text-slate-300 shadow-lg backdrop-blur-sm sm:text-sm md:text-[15px]">
                  {currentPhase && (
                    <span className="mr-2 inline-block rounded bg-white/14 px-1.5 py-0.5 align-middle text-[10px] font-semibold text-sky-200">
                      {PHASE_LABELS[currentPhase]}
                    </span>
                  )}
                  {currentTiming
                    ? currentTiming.words.map((w, idx) => (
                        <span
                          key={idx}
                          className={idx <= activeWordIndex ? "text-white" : "text-slate-300/65"}
                        >
                          {w.word}
                        </span>
                      ))
                    : "点击播放按钮，开始边画边讲"}
                </div>
              </div>
            )}

            {/* Integrated Video-Player Bottom Controls Overlay */}
            <PlayerControls
              visible={controlsVisible}
              playing={playing}
              disabled={lesson.steps.length === 0}
              timeSec={timeSec}
              durationSec={durationSec}
              steps={stepMetaList}
              plan={plan}
              currentStepId={currentStepId}
              rate={rate}
              showSubtitle={showSubtitle}
              isFullscreen={isFullscreen}
              audioMode="ttsToggle"
              voiceEnabled={voiceEnabled}
              onTogglePlay={() => togglePlay(false)}
              onReplayStep={replayCurrentStep}
              onSeek={handleSeek}
              onRateChange={(r) => {
                setRate(r);
                pokeControls();
              }}
              onToggleSubtitle={() => {
                setShowSubtitle((v) => !v);
                pokeControls();
              }}
              onToggleFullscreen={toggleFullscreen}
              onToggleVoice={handleToggleVoice}
              onInteractionChange={setControlsInteracting}
            />

            {/* Checkpoint Modal Overlay */}
            {checkpoint && (
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
              >
                <div className="w-full max-w-lg rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl">
                  <div className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
                    <Sparkles className="h-3.5 w-3.5" />
                    老师小提问
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{checkpoint.question}</h3>
                  {checkpoint.choices && (
                    <div className="mt-3 space-y-2">
                      {checkpoint.choices.map((c, idx) => {
                        const picked = selectedChoice === idx;
                        const isRight = checkpoint.answer === idx;
                        let cls =
                          "border-stone-200 bg-stone-50/70 text-slate-800 hover:border-blue-400 hover:bg-blue-50/50";
                        if (selectedChoice !== null) {
                          if (isRight) cls = "border-green-500 bg-green-50 text-green-900";
                          else if (picked) cls = "border-red-400 bg-red-50 text-red-900";
                        }
                        return (
                          <button
                            key={idx}
                            onClick={() => setSelectedChoice(idx)}
                            className={`flex w-full items-center justify-between rounded-xl border px-4 py-2 text-left text-sm font-medium transition ${cls}`}
                          >
                            <span>
                              {String.fromCharCode(65 + idx)}. {c}
                            </span>
                            {selectedChoice !== null && isRight && (
                              <CheckCircle2 className="h-4 w-4 text-green-600" />
                            )}
                            {selectedChoice !== null && picked && !isRight && (
                              <XCircle className="h-4 w-4 text-red-500" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {selectedChoice !== null && checkpoint.explain && (
                    <div className="mt-3 rounded-xl bg-blue-50 p-3 text-sm text-blue-900">
                      <strong>解析：</strong>
                      {checkpoint.explain}
                    </div>
                  )}
                  <div className="mt-4 flex justify-end gap-2">
                    <button
                      onClick={continueAfterCheckpoint}
                      className="rounded-xl bg-[#1b4d7e] px-4 py-2 text-sm font-semibold text-white hover:bg-[#143c63]"
                    >
                      {isCheckpointAtLessonEnd ? "完成讲解" : "继续讲解"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Click-to-Ask Interrupt Overlay */}
            {clickedObject && (
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="absolute right-3 bottom-3 z-30 w-full max-w-md rounded-2xl border border-sky-200 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <MessageSquare className="h-4 w-4 text-[#1b4d7e]" />
                    点选打断提问 ·{" "}
                    <code className="rounded bg-sky-50 px-1.5 text-[#1b4d7e]">
                      {clickedObject.id}
                    </code>
                  </div>
                  <button
                    onClick={closeQaAndResume}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800"
                  >
                    关闭并继续
                  </button>
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {["为什么是这个方向？", "这个力是谁施加的？", "这一步没听懂，再讲一遍"].map(
                    (q) => (
                      <button
                        key={q}
                        onClick={() => handleAskDemo(q)}
                        className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-slate-700 hover:border-[#1b4d7e] hover:bg-sky-50"
                      >
                        {q}
                      </button>
                    )
                  )}
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleAskDemo(qaInput);
                  }}
                  className="mt-2.5 flex gap-2"
                >
                  <input
                    value={qaInput}
                    onChange={(e) => setQaInput(e.target.value)}
                    placeholder="输入你的疑问..."
                    className="flex-1 rounded-lg border border-stone-200 px-3 py-1.5 text-sm outline-none focus:border-[#1b4d7e]"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-[#1b4d7e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#143c63]"
                  >
                    提问
                  </button>
                </form>
                {qaAnswer && (
                  <div className="mt-3 rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">
                    <p>{qaAnswer}</p>
                    <Link
                      href={`/lesson/${lesson.id}`}
                      className="mt-2 inline-block font-semibold text-[#1b4d7e] hover:underline"
                    >
                      在正式播放器中体验豆包语音与实时答疑 →
                    </Link>
                  </div>
                )}
              </div>
            )}

            {/* DSL Script Inspector Overlay Drawer */}
            {showInspector && (
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="absolute inset-3 z-30 flex flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur"
              >
                <div className="mb-2.5 flex shrink-0 items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-800">
                    讲解脚本与步骤拆解（DSL 原始数据）
                  </h3>
                  <div className="flex items-center gap-3">
                    <Link
                      href="/dev/figures"
                      className="text-xs font-medium text-[#1b4d7e] hover:underline"
                    >
                      去图元调试台 →
                    </Link>
                    <button
                      type="button"
                      onClick={() => setShowInspector(false)}
                      className="rounded-md p-1 text-slate-400 hover:bg-stone-100 hover:text-slate-700"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-2">
                  <div className="space-y-2 overflow-y-auto pr-1">
                    {lesson.steps.map((s, idx) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          const seg = plan?.stepOffsetsSec[s.id];
                          if (seg) handleSeek(seg.startSec + 0.02);
                        }}
                        className={`w-full rounded-lg border p-2.5 text-left text-xs transition ${
                          s.id === currentStepId
                            ? "border-[#1b4d7e]/50 bg-sky-50/70"
                            : "border-stone-200 hover:bg-stone-50"
                        }`}
                      >
                        <div className="flex items-center justify-between font-semibold text-slate-700">
                          <span>
                            #{idx + 1} [{PHASE_LABELS[s.phase]}] ({s.id})
                          </span>
                          <span className="text-slate-400">{s.actions.length} 动作</span>
                        </div>
                        <p className="mt-1 text-slate-600">{s.say}</p>
                      </button>
                    ))}
                  </div>
                  <pre className="overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
                    {JSON.stringify(
                      lesson.steps.find((s) => s.id === currentStepId) ?? lesson.steps[0],
                      null,
                      2
                    )}
                  </pre>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
