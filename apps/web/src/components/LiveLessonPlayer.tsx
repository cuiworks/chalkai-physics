"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useLocalSettings } from "./LocalSettings";
import { useRouter } from "next/navigation";
import {
  MessageSquare,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Loader2,
  Sparkles,
  ArrowLeft,
  Send,
  FileText,
  FileDown,
  X,
  GraduationCap,
  ChevronDown,
  Check,
} from "lucide-react";
import {
  estimateStepTiming,
  hasMeaningfulNumericVerification,
  type BoardLayout,
  type Grade,
  type LessonMeta,
  type LessonMode,
  type LessonUsageMetrics,
  type Step,
  type StepTiming,
  type StudentLevel,
} from "@chalkai-physics/dsl";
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
import { StepAudioClock } from "@/lib/audioClock";
import { ALLOW_THEME_SWITCH, INITIAL_BOARD_THEME } from "@/lib/themeConfig";
import { getServerWsUrl, resolveAudioUrl } from "@/lib/serverEndpoints";
import { downloadLessonPdf } from "@/lib/pdfExport";
import {
  getStudentLevelMeta,
  saveStudentLevel,
  STUDENT_LEVEL_OPTIONS,
  studentLevelBadgeClass,
} from "@/lib/studentLevel";
import { useShowUsage, withUsageParam } from "@/lib/usageMetrics";
import {
  PlayerCenterOverlay,
  PlayerControls,
  usePlayerChrome,
} from "./PlayerControls";
import { UsageMetricsStrip } from "./UsageMetricsBar";

const STAGE_ORDER = [
  { key: "parsing", label: "审题" },
  { key: "solving", label: "解题" },
  { key: "verifying", label: "数值复算" },
  { key: "planning", label: "教学设计" },
  { key: "lecturing", label: "边画边讲" },
] as const;

const IMAGE_STAGE_ORDER = [
  { key: "solving", label: "看图求解" },
  { key: "verifying", label: "数值复算" },
  { key: "planning", label: "教学设计" },
  { key: "lecturing", label: "边画边讲" },
] as const;

interface LiveStepItem {
  step: Step;
  timing: StepTiming;
  audioUrl: string | null;
}

interface VerificationSummary {
  passed: boolean;
  checkedCount: number;
  discrepancies: string[];
}

export function LiveLessonPlayer({ lessonId }: { lessonId: string }) {
  const router = useRouter();
  const showUsage = useShowUsage();
  const builtinSample = useMemo(
    () => SAMPLE_LESSONS.find((l) => l.id === lessonId) ?? null,
    [lessonId]
  );
  const playerViewportRef = useRef<HTMLDivElement | null>(null);
  const boardContainerRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<BoardController | null>(null);
  const audioClockRef = useRef<StepAudioClock | null>(null);
  const qaAudioRef = useRef<HTMLAudioElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);

  const [theme, setTheme] = useState<ThemeName>(INITIAL_BOARD_THEME);
  const [stage, setStage] = useState<string>("connecting");
  const [stageDetail, setStageDetail] = useState<string>("正在连接讲解服务...");
  const [cachedHit, setCachedHit] = useState(false);
  const [isSampleLesson, setIsSampleLesson] = useState<boolean>(Boolean(builtinSample));
  const [offlineSampleMode, setOfflineSampleMode] = useState(false);
  const { profile, open: openSettings } = useLocalSettings();
  const [lessonComplete, setLessonComplete] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ttsWarning, setTtsWarning] = useState<string | null>(null);
  const [showSubtitle, setShowSubtitle] = useState(true);
  const [showProblemPopover, setShowProblemPopover] = useState(false);
  const [levelMenuOpen, setLevelMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [resolvedLessonId, setResolvedLessonId] = useState<string>(lessonId);
  const [title, setTitle] = useState<string>("ChalkAI Physics · 物理讲解");
  const [meta, setMeta] = useState<LessonMeta | null>(null);
  const [studentLevel, setStudentLevel] = useState<StudentLevel>("standard");
  const [sourceText, setSourceText] = useState<string>("");
  const [sourceGrade, setSourceGrade] = useState<Grade>("senior");
  const [sourceMode, setSourceMode] = useState<LessonMode>("problem");
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);
  const [verification, setVerification] = useState<VerificationSummary | null>(null);
  const [usage, setUsage] = useState<LessonUsageMetrics | null>(null);
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const runStartAtRef = useRef<number | null>(null);
  const [steps, setSteps] = useState<LiveStepItem[]>([]);
  const [plan, setPlan] = useState<TimelinePlan | null>(null);

  const [playing, setPlaying] = useState(false);
  const [timeSec, setTimeSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [currentStepId, setCurrentStepId] = useState<string | null>(null);
  const [rate, setRate] = useState(1);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(profile?.speech === "off");
  const [speechRevision, setSpeechRevision] = useState(0);
  useEffect(() => setMuted(profile?.speech === "off"), [profile?.speech]);

  const [checkpoint, setCheckpoint] = useState<CheckpointEvent | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<number | null>(null);

  // Interrupt Q&A state
  const [qaOpen, setQaOpen] = useState(false);
  const [qaObjectId, setQaObjectId] = useState<string | undefined>(undefined);
  const [qaInput, setQaInput] = useState("");
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const [qaMessages, setQaMessages] = useState<{ role: "student" | "teacher"; text: string }[]>([]);
  const qaMessagesEndRef = useRef<HTMLDivElement | null>(null);
  const qaQueueRef = useRef<Array<{ step: Step; timing: StepTiming; audioUrl: string | null }>>([]);
  const qaPlayingRef = useRef(false);
  const qaFallbackTimerRef = useRef<number | null>(null);

  const stopQaPlayback = () => {
    qaQueueRef.current = [];
    qaPlayingRef.current = false;
    if (qaFallbackTimerRef.current !== null) {
      window.clearTimeout(qaFallbackTimerRef.current);
      qaFallbackTimerRef.current = null;
    }
    if (qaAudioRef.current) {
      qaAudioRef.current.onended = null;
      qaAudioRef.current.onerror = null;
      qaAudioRef.current.pause();
      qaAudioRef.current = null;
    }
  };

  const playNextQaStep = () => {
    const next = qaQueueRef.current.shift();
    if (!next) {
      qaPlayingRef.current = false;
      return;
    }
    qaPlayingRef.current = true;
    const normalizedTiming: StepTiming = { ...next.timing, offsetMs: 0 };
    boardRef.current?.playQaSteps([next.step], [normalizedTiming]);

    const scheduleFallbackAdvance = () => {
      const waitMs = Math.max(800, normalizedTiming.durationMs || 2500);
      qaFallbackTimerRef.current = window.setTimeout(() => {
        qaFallbackTimerRef.current = null;
        playNextQaStep();
      }, waitMs);
    };

    if (next.audioUrl) {
      const a = new Audio(next.audioUrl);
      a.volume = audioPrefsRef.current.volume;
      a.muted = audioPrefsRef.current.muted;
      a.onended = () => {
        if (qaAudioRef.current === a) qaAudioRef.current = null;
        playNextQaStep();
      };
      a.onerror = () => {
        if (qaAudioRef.current === a) qaAudioRef.current = null;
        scheduleFallbackAdvance();
      };
      qaAudioRef.current = a;
      a.play().catch(() => {
        if (qaAudioRef.current === a) qaAudioRef.current = null;
        scheduleFallbackAdvance();
      });
    } else {
      scheduleFallbackAdvance();
    }
  };

  const autoStartedRef = useRef(false);
  const pendingStepsRef = useRef<LiveStepItem[]>([]);
  const stepFlushTimerRef = useRef<number | null>(null);

  // Mount board engine + StepAudioClock once
  useEffect(() => {
    if (!boardContainerRef.current) return;
    const board = createBoard(boardContainerRef.current, {
      registry: getRegistry(),
      theme,
    });
    const clock = new StepAudioClock(() => {
      setPlaying(false);
    });
    board.attachClock(() => clock.getTimeSec());
    boardRef.current = board;
    audioClockRef.current = clock;

    const unsubTime = board.on("timeUpdate", ({ timeSec: t, durationSec: d, stepId }) => {
      setTimeSec(t);
      setDurationSec(d);
      setCurrentStepId(stepId);
    });
    const unsubCheckpoint = board.on("checkpoint", (cp) => {
      clock.pause();
      board.pause();
      setPlaying(false);
      setCheckpoint(cp);
      setSelectedChoice(null);
    });
    const unsubClick = board.on("objectClick", ({ id }) => {
      clock.pause();
      board.pause();
      setPlaying(false);
      setQaOpen(true);
      setQaObjectId(id);
      board.playQaSteps([
        {
          id: "qa-click-ring",
          phase: "qa",
          layer: "qa",
          say: "",
          actions: [{ op: "circle", target: id, color: "applied" }],
        },
      ]);
    });

    return () => {
      unsubTime();
      unsubCheckpoint();
      unsubClick();
      clock.destroy();
      board.destroy();
      stopQaPlayback();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    boardRef.current?.setTheme(theme);
  }, [theme]);

  useEffect(() => {
    boardRef.current?.setRate(rate);
    audioClockRef.current?.setRate(rate);
  }, [rate]);

  const audioPrefsRef = useRef({ volume: 1, muted: false });

  useEffect(() => {
    audioPrefsRef.current.volume = volume;
    audioClockRef.current?.setVolume(volume);
    if (qaAudioRef.current) qaAudioRef.current.volume = volume;
  }, [volume]);

  useEffect(() => {
    audioPrefsRef.current.muted = muted;
    audioClockRef.current?.setMuted(muted);
    if (qaAudioRef.current) qaAudioRef.current.muted = muted;
  }, [muted]);

  // Connect WebSocket session (StrictMode-safe: defers open by 1 tick & ignores closed-socket errors)
  useEffect(() => {
    let disposed = false;
    let ws: WebSocket | null = null;
    let receivedServerContent = false;

    const clearPendingSteps = () => {
      pendingStepsRef.current = [];
      if (stepFlushTimerRef.current !== null) {
        window.clearTimeout(stepFlushTimerRef.current);
        stepFlushTimerRef.current = null;
      }
    };

    // Reset state cleanly whenever lessonId changes (e.g. switching curated sample lessons)
    clearPendingSteps();
    stopQaPlayback();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    audioClockRef.current?.reset();
    boardRef.current?.pause();
    boardRef.current?.clearQaLayer();
    autoStartedRef.current = false;
    runStartAtRef.current = null;

    setResolvedLessonId(lessonId);
    setIsSampleLesson(Boolean(builtinSample));
    setOfflineSampleMode(false);
    setCachedHit(false);
    setLessonComplete(false);
    setExportingPdf(false);
    setPdfNotice(null);
    setErrorMsg(null);
    setTtsWarning(null);
    setPlaying(false);
    setSteps([]);
    setPlan(null);
    setTimeSec(0);
    setDurationSec(0);
    setCurrentStepId(null);
    setCheckpoint(null);
    setSelectedChoice(null);
    setQaOpen(false);
    setQaError(null);
    setQaObjectId(undefined);
    setQaMessages([]);
    setQaLoading(false);
    setShowProblemPopover(false);
    setVerification(null);
    setUsage(null);
    setLiveElapsedMs(0);
    setUploadedImage(null);
    setSourceText("");
    setTitle(builtinSample?.title ?? "ChalkAI Physics · 物理讲解");
    setStage("connecting");
    setStageDetail(builtinSample ? "正在加载示范微课与语音..." : "正在连接讲解服务...");

    const loadOfflineBuiltinSample = () => {
      if (!builtinSample || disposed) return;
      clearPendingSteps();
      audioClockRef.current?.reset();
      boardRef.current?.pause();
      boardRef.current?.clearQaLayer();

      let offsetMs = 0;
      const items: LiveStepItem[] = builtinSample.steps.map((step) => {
        const timing = estimateStepTiming(step, offsetMs);
        offsetMs += timing.durationMs;
        return { step, timing, audioUrl: null };
      });

      const sampleTitle = builtinSample.title ?? builtinSample.meta.title ?? builtinSample.id;
      setTitle(sampleTitle);
      setMeta(builtinSample.meta);
      setStudentLevel(builtinSample.meta.studentLevel ?? "standard");
      setSourceGrade(builtinSample.meta.grade);
      setSourceMode(builtinSample.meta.mode ?? "problem");
      setSourceText(builtinSample.meta.problem?.text ?? sampleTitle);
      setVerification(null);
      setIsSampleLesson(true);
      setOfflineSampleMode(true);
      setErrorMsg(null);
      setTtsWarning(
        "当前使用内置示范课，连接本地服务后可配置模型并追问。"
      );

      boardRef.current?.initStream({
        id: builtinSample.id,
        title: sampleTitle,
        meta: builtinSample.meta,
        board: builtinSample.board,
      });
      const updatedPlan = boardRef.current?.appendSteps(
        items.map(({ step, timing }) => ({ step, timing }))
      );
      for (const item of items) {
        audioClockRef.current?.appendStep({
          stepId: item.step.id,
          offsetSec: item.timing.offsetMs / 1000,
          durationSec: item.timing.durationMs / 1000,
          endSec: (item.timing.offsetMs + item.timing.durationMs) / 1000,
          audioUrl: null,
          pauseAtEnd: item.step.actions.some((a) => a.op === "ask"),
        });
      }
      setSteps(items);
      if (updatedPlan) {
        setPlan(updatedPlan);
        setDurationSec(updatedPlan.totalDurationSec);
      }
      setCurrentStepId(items[0]?.step.id ?? null);
      setLessonComplete(true);
      setStage("done");
      autoStartedRef.current = true;
      audioClockRef.current?.play();
      boardRef.current?.play();
      setPlaying(true);
    };

    const flushPendingSteps = () => {
      if (stepFlushTimerRef.current !== null) {
        window.clearTimeout(stepFlushTimerRef.current);
        stepFlushTimerRef.current = null;
      }
      if (disposed) {
        pendingStepsRef.current = [];
        return;
      }
      const batch = pendingStepsRef.current;
      if (batch.length === 0) return;
      pendingStepsRef.current = [];

      setSteps((prev) => [...prev, ...batch]);

      const updatedPlan = boardRef.current?.appendSteps(
        batch.map(({ step, timing }) => ({ step, timing }))
      );
      if (updatedPlan) {
        setPlan(updatedPlan);
        setDurationSec(updatedPlan.totalDurationSec);
      }

      for (const item of batch) {
        audioClockRef.current?.appendStep({
          stepId: item.step.id,
          offsetSec: item.timing.offsetMs / 1000,
          durationSec: item.timing.durationMs / 1000,
          endSec: (item.timing.offsetMs + item.timing.durationMs) / 1000,
          audioUrl: item.audioUrl,
          pauseAtEnd: item.step.actions.some((a) => a.op === "ask"),
        });
      }

      // Auto-start playback as soon as the first step batch is ready!
      if (!autoStartedRef.current) {
        autoStartedRef.current = true;
        audioClockRef.current?.play();
        boardRef.current?.play();
        setPlaying(true);
      }
    };

    const timer = window.setTimeout(() => {
      if (disposed) return;
      const wsUrl = getServerWsUrl();
      ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed || !ws) return;
        setErrorMsg(null);
        if (lessonId === "new") {
          const raw = sessionStorage.getItem("pt_pending_session");
          if (!raw) {
            setErrorMsg("未找到待讲解题目，请返回首页重新输入。");
            return;
          }
          const pending = JSON.parse(raw) as {
            text?: string;
            imageBase64?: string;
            grade: Grade;
            studentLevel?: StudentLevel;
            mode: LessonMode;
          };
          const initLevel: StudentLevel = pending.studentLevel ?? "standard";
          setStudentLevel(initLevel);
          setSourceGrade(pending.grade);
          setSourceMode(pending.mode);
          if (pending.text) setSourceText(pending.text);
          if (pending.imageBase64) setUploadedImage(pending.imageBase64);
          runStartAtRef.current = Date.now();
          setLiveElapsedMs(0);
          setUsage(null);
          setStage(pending.imageBase64 ? "solving" : "parsing");
          setStageDetail(
            pending.imageBase64 ? "已上传题目图片，正在直接看图求解..." : "已连接，正在提交题目..."
          );
          ws.send(
            JSON.stringify({
              type: "session.start",
              payload: { ...pending, studentLevel: initLevel },
            })
          );
        } else {
          runStartAtRef.current = null;
          setLiveElapsedMs(0);
          setUsage(null);
          setStage("loading");
          setStageDetail(builtinSample ? "正在加载示范微课与语音..." : "正在加载历史讲解...");
          ws.send(JSON.stringify({ type: "session.load", payload: { lessonId } }));
        }
      };

      ws.onerror = () => {
        if (disposed) return;
        if (builtinSample && !receivedServerContent) {
          loadOfflineBuiltinSample();
          return;
        }
        setErrorMsg(`无法连接到后端服务 ${wsUrl}，请重新启动本地 ChalkAI Physics。`);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        const msg = JSON.parse(String(event.data)) as {
          type: string;
          payload: Record<string, unknown>;
        };

        if (msg.type === "session.created") {
          receivedServerContent = true;
          setCachedHit(Boolean(msg.payload.cached));
          if (typeof msg.payload.isSample === "boolean") {
            setIsSampleLesson(msg.payload.isSample);
          }
          if (msg.payload.cached) {
            runStartAtRef.current = null;
          }
          const realId = typeof msg.payload.lessonId === "string" ? msg.payload.lessonId : null;
          if (realId) {
            setResolvedLessonId(realId);
            window.history.replaceState(null, "", `/lesson/${realId}${window.location.search}`);
          }
        } else if (msg.type === "status") {
          setStage(String(msg.payload.stage));
          setStageDetail(String(msg.payload.detail ?? ""));
        } else if (msg.type === "usage.update") {
          const u = msg.payload.usage as LessonUsageMetrics | undefined;
          if (u) setUsage(u);
        } else if (msg.type === "lesson.meta") {
          receivedServerContent = true;
          const p = msg.payload as {
            id: string;
            title: string;
            problemText?: string;
            problemImageUrl?: string | null;
            meta: LessonMeta;
            board: BoardLayout;
            verification: VerificationSummary;
          };
          clearPendingSteps();
          setTitle(p.title);
          setMeta(p.meta);
          setStudentLevel(p.meta.studentLevel ?? "standard");
          setSourceGrade(p.meta.grade);
          setSourceMode(p.meta.mode ?? "problem");
          const resolvedText = (p.problemText || p.meta.problem?.text || "").trim();
          if (resolvedText) setSourceText(resolvedText);
          const resolvedImgUrl = resolveAudioUrl(p.problemImageUrl);
          if (resolvedImgUrl) {
            setUploadedImage((prev) => (prev && prev.startsWith("data:") ? prev : resolvedImgUrl));
          }
          setVerification(p.verification);
          boardRef.current?.initStream({
            id: p.id,
            title: p.title,
            meta: p.meta,
            board: p.board,
          });
        } else if (msg.type === "step.ready") {
          receivedServerContent = true;
          const p = msg.payload as {
            step: Step;
            timing: StepTiming;
            audioUrl: string | null;
            ttsWarning?: string;
          };
          const audioUrl = resolveAudioUrl(p.audioUrl);
          if (p.ttsWarning) setTtsWarning(p.ttsWarning);

          pendingStepsRef.current.push({ step: p.step, timing: p.timing, audioUrl });
          if (stepFlushTimerRef.current === null) {
            stepFlushTimerRef.current = window.setTimeout(flushPendingSteps, 16);
          }
        } else if (msg.type === "lesson.complete") {
          flushPendingSteps();
          const u = msg.payload.usage as LessonUsageMetrics | null | undefined;
          if (u) setUsage(u);
          runStartAtRef.current = null;
          setLessonComplete(true);
          setStage("done");
          if (audioClockRef.current?.isWaitingForMoreSteps()) {
            const endSec = audioClockRef.current.getTotalDurationSec();
            audioClockRef.current.pause();
            boardRef.current?.pause();
            audioClockRef.current.seek(endSec);
            boardRef.current?.seek(endSec);
            setPlaying(false);
          }
        } else if (msg.type === "qa.step.ready") {
          const p = msg.payload as { step: Step; timing: StepTiming; audioUrl: string | null };
          setQaError(null);
          setQaMessages((prev) => [...prev, { role: "teacher", text: p.timing.plainText }]);
          const qaAudioUrl = resolveAudioUrl(p.audioUrl);
          qaQueueRef.current.push({ step: p.step, timing: p.timing, audioUrl: qaAudioUrl });
          if (!qaPlayingRef.current) {
            playNextQaStep();
          }
        } else if (msg.type === "qa.complete") {
          setQaLoading(false);
        } else if (msg.type === "error") {
          setQaLoading(false);
          const code = typeof msg.payload.code === "string" ? msg.payload.code : "";
          const message = String(msg.payload.message ?? "发生未知错误");
          if (code === "QA_FAILED" || code === "QA_EMPTY" || code === "NO_SESSION" || code === "LLM_NOT_CONFIGURED" && !!builtinSample) {
            setQaError(message);
          } else {
            setErrorMsg(message);
          }
        }
      };
    }, 0);

    return () => {
      disposed = true;
      window.clearTimeout(timer);
      clearPendingSteps();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (ws) {
        ws.onopen = null;
        ws.onerror = null;
        ws.onmessage = null;
        ws.close();
      }
      wsRef.current = null;
    };
  }, [lessonId, builtinSample]);

  const currentStep = useMemo(
    () => steps.find(s => s.step.id === currentStepId),
    [steps, currentStepId]
  );
  const currentTiming = currentStep?.timing;
  // Use the browser only for steps without a recording. Appending new steps must
  // not interrupt the sentence currently being read.
  useEffect(() => {
    if (!playing || muted || !currentStep || currentStep.audioUrl || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    const utter = new SpeechSynthesisUtterance(currentStep.timing.plainText);
    utter.lang = "zh-CN";
    utter.volume = volume;
    utter.rate = Math.min(1.8, Math.max(0.7, rate * 1.05));
    synth.speak(utter);
    return () => synth.cancel();
  }, [currentStep, playing, muted, rate, volume, speechRevision]);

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

  const modalBlocking = Boolean(checkpoint || qaOpen);
  const {
    controlsVisible,
    setControlsInteracting,
    pokeControls,
    handleStageLeave,
    hudPulse,
    triggerHudPulse,
  } = usePlayerChrome({ playing, modalOpen: modalBlocking });

  function togglePlay(withHud = false) {
    if (!boardRef.current || !audioClockRef.current || steps.length === 0) return;
    if (checkpoint) return;
    if (playing) {
      audioClockRef.current.pause();
      boardRef.current.pause();
      setPlaying(false);
      if (withHud) triggerHudPulse("pause");
    } else {
      if (timeSec >= durationSec - 0.1) {
        audioClockRef.current.seek(0);
        boardRef.current.seek(0);
      }
      audioClockRef.current.play();
      boardRef.current.play();
      setPlaying(true);
      if (withHud) triggerHudPulse("play");
    }
    pokeControls();
  }

  function handleSeek(sec: number) {
    setSpeechRevision(n => n + 1);
    audioClockRef.current?.seek(sec);
    boardRef.current?.seek(sec);
    pokeControls();
  }

  function handleToggleMute() {
    setMuted((prev) => {
      if (prev && volume <= 0.001) {
        setVolume(0.8);
      }
      return !prev;
    });
    pokeControls();
  }

  function handleVolumeChange(nextVol: number) {
    const clamped = Math.max(0, Math.min(1, nextVol));
    setVolume(clamped);
    setMuted(clamped <= 0.001);
    pokeControls();
  }

  function handleBoardBackgroundClick(e: React.MouseEvent<HTMLDivElement>) {
    if (steps.length === 0 || checkpoint || qaOpen || showProblemPopover) return;
    const target = e.target as Element | null;
    if (target?.closest(".pt-object, .pt-write")) return;
    togglePlay(true);
  }

  function handleBoardBackgroundDoubleClick(e: React.MouseEvent<HTMLDivElement>) {
    if (checkpoint || qaOpen || showProblemPopover) return;
    const target = e.target as Element | null;
    if (target?.closest(".pt-object, .pt-write")) return;
    toggleFullscreen();
  }

  function replayCurrentStep() {
    if (!currentStepId || !plan) return;
    const seg = plan.stepOffsetsSec[currentStepId];
    if (!seg) return;
    handleSeek(seg.startSec + 0.01);
    audioClockRef.current?.play();
    boardRef.current?.play();
    setPlaying(true);
  }

  function openInterrupt() {
    audioClockRef.current?.pause();
    boardRef.current?.pause();
    setPlaying(false);
    setQaError(null);
    setQaOpen(true);
    setQaObjectId(undefined);
  }

  function submitQuestion(qText: string) {
    const cleaned = qText.trim();
    if (!cleaned) return;
    if (offlineSampleMode) {
      setQaError("现在只能看示范课。请启动本机服务并刷新页面后再提问。");
      return;
    }
    if (!profile?.configured) {
      setQaInput(cleaned);
      return openSettings({ action: "提问", resume: () => sendQuestion(cleaned) });
    }
    sendQuestion(cleaned);
  }

  function sendQuestion(cleaned: string) {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setQaError("讲解连接已断开，请刷新页面后重试。");
      return;
    }
    setQaError(null);
    setQaMessages((prev) => [...prev, { role: "student", text: cleaned }]);
    setQaInput("");
    setQaLoading(true);
    wsRef.current.send(
      JSON.stringify({
        type: "question.text",
        payload: {
          text: cleaned,
          objectId: qaObjectId,
          currentStepId: currentStepId ?? undefined,
        },
      })
    );
  }

  function resumeFromQa() {
    stopQaPlayback();
    boardRef.current?.clearQaLayer();
    setQaOpen(false);
    setQaError(null);
    setQaObjectId(undefined);
    audioClockRef.current?.play();
    boardRef.current?.play();
    setPlaying(true);
  }

  const isCheckpointAtLessonEnd = Boolean(
    checkpoint &&
      lessonComplete &&
      steps.length > 0 &&
      steps[steps.length - 1]?.step.id === checkpoint.stepId
  );

  function continueAfterCheckpoint() {
    const finishAtEnd = isCheckpointAtLessonEnd;
    setCheckpoint(null);
    setSelectedChoice(null);
    const clock = audioClockRef.current;
    const board = boardRef.current;
    if (!clock || !board) return;
    if (finishAtEnd || (lessonComplete && clock.isAtEnd())) {
      const endSec = clock.getTotalDurationSec();
      clock.seek(endSec);
      board.seek(endSec);
      setPlaying(false);
      return;
    }
    clock.play();
    board.play();
    setPlaying(true);
  }

  function switchStudentLevel(nextLevel: StudentLevel) {
    setLevelMenuOpen(false);
    if (nextLevel === studentLevel) return;
    if (!profile?.configured) {
      return openSettings({ action: "重新讲解", resume: () => restartLesson(nextLevel) });
    }
    restartLesson(nextLevel);
  }

  function restartLesson(nextLevel: StudentLevel) {
    const textForRestart = sourceText.trim() || meta?.problem?.text?.trim() || "";
    if (!textForRestart && !uploadedImage) return;

    saveStudentLevel(nextLevel);
    setStudentLevel(nextLevel);

    const isInlineImage = Boolean(uploadedImage && uploadedImage.startsWith("data:"));
    const hasServerImage = Boolean(uploadedImage && !isInlineImage && resolvedLessonId !== "new");
    const restartPayload = {
      text: textForRestart || undefined,
      imageBase64: isInlineImage ? (uploadedImage ?? undefined) : undefined,
      sourceLessonId: hasServerImage ? resolvedLessonId : undefined,
      grade: meta?.grade ?? sourceGrade,
      studentLevel: nextLevel,
      mode: meta?.mode ?? sourceMode,
    };

    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      sessionStorage.setItem(
        "pt_pending_session",
        JSON.stringify({ ...restartPayload, ts: Date.now() })
      );
      window.location.href = withUsageParam("/lesson/new", showUsage);
      return;
    }

    // Reset playback and stream a fresh explanation tailored to the chosen student level
    pendingStepsRef.current = [];
    if (stepFlushTimerRef.current !== null) {
      window.clearTimeout(stepFlushTimerRef.current);
      stepFlushTimerRef.current = null;
    }
    stopQaPlayback();
    audioClockRef.current?.reset();
    boardRef.current?.pause();
    boardRef.current?.clearQaLayer();
    autoStartedRef.current = false;
    runStartAtRef.current = Date.now();

    setPlaying(false);
    setSteps([]);
    setPlan(null);
    setUsage(null);
    setLiveElapsedMs(0);
    setTimeSec(0);
    setDurationSec(0);
    setCurrentStepId(null);
    setCheckpoint(null);
    setSelectedChoice(null);
    setQaOpen(false);
    setQaError(null);
    setQaObjectId(undefined);
    setQaMessages([]);
    setQaLoading(false);
    setCachedHit(false);
    setIsSampleLesson(false);
    setOfflineSampleMode(false);
    setLessonComplete(false);
    setExportingPdf(false);
    setPdfNotice(null);
    setErrorMsg(null);
    setTtsWarning(null);
    setStage(uploadedImage ? "solving" : "parsing");
    setStageDetail(`正在按「${getStudentLevelMeta(nextLevel).label}」水平重新备课...`);

    ws.send(JSON.stringify({ type: "session.start", payload: restartPayload }));
  }

  async function handleExportPdf() {
    if (exportingPdf || resolvedLessonId === "new") return;
    setExportingPdf(true);
    setPdfNotice(null);
    try {
      await downloadLessonPdf(resolvedLessonId, { title, theme: "textbook" });
    } catch (err) {
      setPdfNotice(err instanceof Error ? err.message : "PDF 导出失败");
    } finally {
      setExportingPdf(false);
    }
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
    if (qaOpen) {
      qaMessagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [qaOpen, qaMessages, qaLoading, qaError]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!showUsage || lessonComplete || errorMsg) return;
    const id = window.setInterval(() => {
      if (runStartAtRef.current !== null) {
        setLiveElapsedMs(Date.now() - runStartAtRef.current);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [showUsage, lessonComplete, errorMsg]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest("dialog")) return;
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
      } else if (e.key === "m" || e.key === "M") {
        handleToggleMute();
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
    () => steps.map(({ step }) => ({ id: step.id, phase: step.phase })),
    [steps]
  );
  const canSwitchLevel = Boolean(
    !offlineSampleMode && (sourceText.trim() || meta?.problem?.text?.trim() || uploadedImage)
  );
  const canRetry = Boolean(errorMsg && !isSampleLesson && !steps.length && canSwitchLevel);

  const isDarkBoard = theme === "blackboard";

  return (
    <div className="flex h-[calc(100dvh-56px)] flex-col overflow-hidden bg-[#faf9f5]">
      {/* Compact Top Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#dce1e1] bg-white/92 lg:flex-nowrap px-3 py-1.5 text-[#16262e] backdrop-blur-sm sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href={withUsageParam("/", showUsage)}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#dce1e1] bg-white px-2 py-1 text-xs font-medium text-[#526066] transition hover:bg-[#faf9f5] hover:text-[#16262e]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回
          </Link>
          {isSampleLesson ? (
            <select
              value={resolvedLessonId}
              onChange={(e) => router.push(withUsageParam(`/lesson/${e.target.value}`, showUsage))}
              aria-label="切换经典示范课"
              className="min-w-0 max-w-[240px] truncate rounded-lg border border-[#dce1e1] bg-white px-2.5 py-1 text-xs font-semibold text-[#16262e] outline-none focus:border-[#1b4d7e] sm:max-w-md sm:text-sm"
            >
              {SAMPLE_LESSONS.map((item) => (
                <option key={item.id} value={item.id}>
                  [{item.meta.grade === "junior" ? "初中" : "高中"}]{" "}
                  {(item.title ?? item.id).replace(/^.+?·\s*/, "")}
                </option>
              ))}
            </select>
          ) : (
            <h1 className="truncate text-sm font-bold text-[#16262e] sm:text-base">{title}</h1>
          )}

          {isSampleLesson ? (
            <span className="hidden shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 sm:inline-flex">
              {offlineSampleMode ? "离线板书" : "经典示范课"}
            </span>
          ) : (
            cachedHit && (
              <span className="hidden shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 sm:inline-flex">
                缓存回放
              </span>
            )
          )}
          {verification &&
            hasMeaningfulNumericVerification(meta?.solution?.answers, verification) && (
            <span
              className={`hidden shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium md:inline-flex ${
                verification.passed
                  ? "bg-sky-50 text-[#1b4d7e]"
                  : "bg-amber-100 text-amber-800"
              }`}
            >
              {verification.passed ? (
                <>
                  <CheckCircle2 className="h-3 w-3" />
                  复算通过
                </>
              ) : (
                <>
                  <AlertTriangle className="h-3 w-3" />
                  建议核对
                </>
              )}
            </span>
          )}
          {!lessonComplete && !errorMsg && (
            <div className="hidden items-center gap-1.5 rounded-full bg-sky-50 px-2.5 py-0.5 text-[11px] font-medium text-[#1b4d7e] lg:inline-flex">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{stageDetail}</span>
              <span className="text-sky-400">·</span>
              {(uploadedImage ? IMAGE_STAGE_ORDER : STAGE_ORDER).map((s, myIdx, list) => {
                const curIdx = list.findIndex((x) => x.key === stage);
                const active = s.key === stage;
                const done = curIdx > myIdx;
                return (
                  <span
                    key={s.key}
                    className={
                      active
                        ? "font-bold text-[#1b4d7e]"
                        : done
                          ? "text-[#1b4d7e]/75"
                          : "text-[#1b4d7e]/35"
                    }
                  >
                    {s.label}
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 max-sm:[&>button]:px-1.5">
          <div className="relative">
            <button
              type="button"
              onClick={() => canSwitchLevel && setLevelMenuOpen((v) => !v)}
              disabled={!canSwitchLevel}
              title="点击切换学生水平并重新讲解"
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${studentLevelBadgeClass(
                studentLevel,
                false
              )} ${canSwitchLevel ? "cursor-pointer hover:opacity-90" : "cursor-default"}`}
            >
              <GraduationCap className="h-3.5 w-3.5" />
              <span>{getStudentLevelMeta(studentLevel).label}</span>
              {canSwitchLevel && <ChevronDown className="h-3 w-3 opacity-75" />}
            </button>

            {levelMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setLevelMenuOpen(false)}
                />
                <div className="absolute left-0 z-40 mt-1.5 w-64 rounded-xl border border-[#dce1e1] bg-white p-1.5 text-[#16262e] shadow-xl lg:right-0 lg:left-auto">
                  <div className="px-2.5 py-1.5 text-[11px] font-medium text-[#7b888e]">
                    听不懂或想拔高？切换水平重新讲解
                  </div>
                  {STUDENT_LEVEL_OPTIONS.map((opt) => {
                    const active = opt.value === studentLevel;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => switchStudentLevel(opt.value)}
                        className={`flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-left transition ${
                          active ? "bg-stone-100/90" : "hover:bg-stone-50"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-semibold">
                            <span>{opt.label}</span>
                            {active && (
                              <span className="rounded bg-sky-100 px-1.5 py-0.2 text-[10px] font-medium text-[#1b4d7e]">
                                当前
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11px] leading-snug text-[#526066]">
                            {opt.description}
                          </p>
                        </div>
                        {active && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1b4d7e]" />}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>

          {(uploadedImage || meta?.problem?.text) && (
            <button
              type="button"
              onClick={() => setShowProblemPopover((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                showProblemPopover
                  ? "border-[#1b4d7e]/40 bg-sky-50 text-[#1b4d7e]"
                  : "border-[#dce1e1] bg-white text-[#526066] hover:bg-[#faf9f5] hover:text-[#16262e]"
              }`}
            >
              <FileText className="h-3.5 w-3.5" />
              原题
            </button>
          )}
          {lessonComplete && resolvedLessonId !== "new" && !offlineSampleMode && (
            <button
              type="button"
              onClick={() => void handleExportPdf()}
              disabled={exportingPdf}
              title="一键导出包含完整推导过程与白板矢量图的 A4 PDF 讲义"
              className="inline-flex items-center gap-1 rounded-lg border border-[#1b4d7e]/30 bg-[#f4f8fb] px-2.5 py-1 text-xs font-medium text-[#1b4d7e] transition hover:border-[#1b4d7e]/60 hover:bg-[#e8f1f8] disabled:cursor-wait disabled:opacity-65"
            >
              {exportingPdf ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <FileDown className="h-3.5 w-3.5" />
              )}
              {exportingPdf ? "导出中..." : "导出 PDF"}
            </button>
          )}
          {lessonComplete && resolvedLessonId !== "new" && (
            <a
              href={withUsageParam(`/lesson/${resolvedLessonId}/review`, showUsage)}
              className="rounded-lg border border-[#dce1e1] bg-white px-2.5 py-1 text-xs font-medium text-[#526066] transition hover:bg-[#faf9f5] hover:text-[#16262e]"
            >
              老师审阅
            </a>
          )}
          {ALLOW_THEME_SWITCH && (
            <div className="inline-flex rounded-lg border border-[#dce1e1] bg-white p-0.5 text-xs">
              {(Object.keys(THEMES) as ThemeName[]).map((t) => (
                <button
                  key={t}
                  onClick={() => setTheme(t)}
                  className={`rounded-md px-2 py-0.5 font-medium transition ${
                    theme === t ? "bg-[#16262e] text-white" : "text-[#526066]"
                  }`}
                >
                  {THEMES[t].label}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {pdfNotice && (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-4 py-1.5 text-xs text-red-800">
          <span>PDF 导出失败：{pdfNotice}</span>
          <button
            type="button"
            onClick={() => setPdfNotice(null)}
            className="rounded p-0.5 text-red-600 hover:bg-red-100"
            aria-label="关闭提示"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Optional token usage & latency strip (controlled by ?usage=true) */}
      {showUsage && (
        <UsageMetricsStrip
          usage={usage}
          liveElapsedMs={liveElapsedMs}
          loading={!lessonComplete && !errorMsg}
          dark={false}
        />
      )}

      {/* Optional compact alert strip */}
      {(errorMsg || ttsWarning) && (
        <div
          className={`flex shrink-0 items-center justify-between gap-2 px-4 py-1.5 text-xs ${
            errorMsg
              ? "border-b border-red-200 bg-red-50 text-red-800"
              : "border-b border-amber-200 bg-amber-50 text-amber-900"
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span className="line-clamp-3 break-all">
              {canRetry && "讲解未能开始，题目已保留。"}
              {errorMsg ??
                (offlineSampleMode
                  ? ttsWarning
                  : `云端语音不可用，已切换到浏览器朗读。`)}
            </span>
          </div>
          {canRetry && (
            <button type="button" className="shrink-0 rounded border border-red-300 bg-white px-2 py-1"
              onClick={() => openSettings({ action: "重试", resume: () => restartLesson(studentLevel) })}>
              检查设置并重试
            </button>
          )}
          {!errorMsg && ttsWarning && (
            <button
              type="button"
              onClick={() => setTtsWarning(null)}
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}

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
            onPointerMove={pokeControls}
            onPointerLeave={handleStageLeave}
            onClick={handleBoardBackgroundClick}
            onDoubleClick={handleBoardBackgroundDoubleClick}
            className={`lesson-frame relative isolate overflow-hidden select-none ${
              isFullscreen
                ? "rounded-none shadow-none"
                : "rounded-2xl shadow-[0_22px_54px_-18px_rgba(16,28,34,0.48)] ring-1 ring-[#16262e]/25"
            }`}
          >
            {/* Board Canvas */}
            <div ref={boardContainerRef} style={{ backgroundColor: THEMES[theme].background }} className="lesson-board h-full w-full" />

            {/* Fullscreen Auto-Hiding Top Title Overlay */}
            {isFullscreen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className={`pointer-events-none absolute inset-x-0 top-0 z-20 transition-all duration-200 ease-out ${
                  controlsVisible ? "translate-y-0 opacity-100" : "-translate-y-1.5 opacity-0"
                }`}
              >
                <div className="flex items-center justify-between gap-3 bg-gradient-to-b from-[#070f0d]/85 via-[#070f0d]/45 to-transparent px-4 pt-3 pb-8 text-white">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-semibold text-white/95 sm:text-base">
                      {title}
                    </span>
                    {!lessonComplete && !errorMsg && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/12 px-2 py-0.5 text-[11px] text-sky-200">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {stageDetail}
                      </span>
                    )}
                  </div>
                  {(uploadedImage || meta?.problem?.text) && (
                    <button
                      type="button"
                      onClick={() => setShowProblemPopover((v) => !v)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium backdrop-blur-sm transition ${
                        controlsVisible ? "pointer-events-auto" : "pointer-events-none"
                      } ${
                        showProblemPopover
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

            {/* Original Problem Overlay Card */}
            {showProblemPopover && (uploadedImage || meta?.problem?.text) && (
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="absolute top-3 right-3 left-3 z-30 mx-auto max-h-[90%] max-w-3xl overflow-y-auto rounded-xl border border-stone-200 bg-white/95 p-3.5 text-slate-900 shadow-2xl backdrop-blur"
              >
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="rounded bg-sky-50 px-2 py-0.5 text-xs font-semibold text-[#1b4d7e]">
                    {uploadedImage ? "原题图片" : "原题内容"}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowProblemPopover(false)}
                    className="rounded-md p-0.5 text-slate-400 hover:bg-stone-100 hover:text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex flex-wrap items-start gap-3">
                  {uploadedImage && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={uploadedImage}
                      alt="原题截图"
                      className="max-h-60 w-auto rounded-lg border border-stone-200 object-contain"
                    />
                  )}
                  {(meta?.problem?.text || (!uploadedImage && "正在读取题目内容...")) && (
                    <p className="min-w-0 flex-1 text-xs leading-relaxed text-slate-700 sm:text-sm">
                      {meta?.problem?.text || "正在读取题目内容..."}
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* Loading Overlay */}
            {steps.length === 0 && !errorMsg && (
              <div
                className={`pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center backdrop-blur-[1px] ${
                  isDarkBoard ? "bg-[#12241e]/85 text-slate-100" : "bg-stone-50/80 text-slate-700"
                }`}
              >
                <Loader2
                  className={`h-8 w-8 animate-spin ${isDarkBoard ? "text-sky-300" : "text-[#1b4d7e]"}`}
                />
                <p className="mt-3 text-sm font-medium">{stageDetail}</p>
                <p
                  className={`mt-1 text-xs ${isDarkBoard ? "text-slate-400" : "text-slate-500"}`}
                >
                  第 1 步生成后将立即自动开始边画边讲
                </p>
              </div>
            )}

            {/* Center Play/Replay Button & Brief Play/Pause Pulse */}
            <PlayerCenterOverlay
              ready={steps.length > 0}
              playing={playing}
              timeSec={timeSec}
              durationSec={durationSec}
              modalOpen={modalBlocking || showProblemPopover}
              hudPulse={hudPulse}
              onTogglePlay={() => togglePlay(true)}
            />

            {/* Video-Style Floating Word-by-Word Subtitle (shifts cleanly above visible controls) */}
            {showSubtitle && !checkpoint && !qaOpen && (currentTiming || steps.length > 0) && (
              <div
                className={`lesson-captions pointer-events-none absolute inset-x-3 z-10 flex justify-center transition-[bottom] duration-200 ease-out sm:inset-x-6 ${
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
                          className={
                            idx <= activeWordIndex ? "text-white" : "text-slate-300/65"
                          }
                        >
                          {w.word}
                        </span>
                      ))
                    : meta?.problem?.text || "等待讲解开始..."}
                </div>
              </div>
            )}

            {/* Integrated Video-Player Bottom Controls Overlay */}
            <PlayerControls
              visible={controlsVisible}
              playing={playing}
              disabled={steps.length === 0}
              timeSec={timeSec}
              durationSec={durationSec}
              steps={stepMetaList}
              plan={plan}
              currentStepId={currentStepId}
              loadingMore={!lessonComplete}
              rate={rate}
              showSubtitle={showSubtitle}
              isFullscreen={isFullscreen}
              audioMode={currentStep?.audioUrl ? "volume" : "ttsToggle"}
              volume={volume}
              muted={muted}
              voiceEnabled={!muted}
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
              onToggleMute={handleToggleMute}
              onVolumeChange={handleVolumeChange}
              onToggleVoice={handleToggleMute}
              onInterrupt={openInterrupt}
              onInteractionChange={setControlsInteracting}
            />

            {/* Checkpoint Overlay */}
            {checkpoint && (
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]"
              >
                <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl">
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
                        let cls = "border-stone-200 bg-stone-50 text-slate-800 hover:border-blue-400";
                        if (selectedChoice !== null) {
                          if (isRight) cls = "border-green-500 bg-green-50 text-green-900";
                          else if (picked) cls = "border-red-400 bg-red-50 text-red-900";
                        }
                        return (
                          <button
                            key={idx}
                            onClick={() => setSelectedChoice(idx)}
                            className={`flex w-full items-center justify-between rounded-xl border px-4 py-2 text-left text-sm font-medium ${cls}`}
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
                  <div className="mt-4 flex justify-end">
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

            {/* Interrupt Q&A Panel */}
            {qaOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                onDoubleClick={(e) => e.stopPropagation()}
                className="absolute right-3 bottom-3 z-30 flex max-h-[90%] w-[calc(100%-1.5rem)] max-w-md flex-col overflow-y-auto rounded-2xl border border-sky-200 bg-white/95 p-4 text-slate-900 shadow-2xl backdrop-blur"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                    <MessageSquare className="h-4 w-4 text-[#1b4d7e]" />
                    向老师提问
                    {qaObjectId && (
                      <code className="rounded bg-sky-50 px-1.5 text-xs text-[#1b4d7e]">
                        {qaObjectId}
                      </code>
                    )}
                  </div>
                  <button
                    onClick={resumeFromQa}
                    className="rounded-lg bg-stone-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-stone-200"
                  >
                    继续听课
                  </button>
                </div>

                {qaObjectId && qaMessages.length === 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {["为什么是这个方向？", "这个力是谁施加的？", "这里怎么列式？"].map((q) => (
                      <button
                        key={q}
                        onClick={() => submitQuestion(q)}
                        className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-slate-700 hover:border-[#1b4d7e]"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                )}

                <div className="mt-2.5 max-h-44 space-y-2 overflow-y-auto text-xs">
                  {qaMessages.map((m, idx) => (
                    <div
                      key={idx}
                      className={`rounded-xl px-3 py-2 leading-relaxed ${
                        m.role === "student"
                          ? "ml-6 bg-[#1b4d7e] text-white"
                          : "mr-6 bg-stone-100 text-slate-800"
                      }`}
                    >
                      {m.text}
                    </div>
                  ))}
                  {qaLoading && (
                    <div className="flex items-center gap-1.5 text-slate-500">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      老师正在思考并画辅助标注...
                    </div>
                  )}
                  {qaError && (
                    <div className="flex items-start gap-1.5 rounded-xl bg-red-50 px-3 py-2 text-red-700">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{qaError}</span>
                    </div>
                  )}
                  <div ref={qaMessagesEndRef} />
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    submitQuestion(qaInput);
                  }}
                  className="mt-3 flex gap-2"
                >
                  <input
                    value={qaInput}
                    onChange={(e) => setQaInput(e.target.value)}
                    placeholder="输入哪里没听懂..."
                    className="min-w-0 flex-1 rounded-lg border border-stone-200 px-3 py-1.5 text-sm outline-none focus:border-[#1b4d7e]"
                  />
                  <button
                    type="submit"
                    disabled={qaLoading || !qaInput.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1b4d7e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#143c63] disabled:bg-slate-300"
                  >
                    <Send className="h-3.5 w-3.5" />
                    {profile?.configured ? "问老师" : "连接 AI 并提问"}
                  </button>
                </form>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
