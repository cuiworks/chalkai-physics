export interface AudioStepEntry {
  stepId: string;
  offsetSec: number;
  durationSec: number;
  endSec?: number;
  audioUrl: string | null;
  pauseAtEnd?: boolean;
}

/**
 * Unified playback clock across streamed steps:
 * - Plays Doubao TTS MP3 audio for steps that have `audioUrl`
 * - Seamlessly falls back to a monotonic wall-clock timer for silent steps
 * - Holds steps marked `pauseAtEnd` (checkpoints) strictly before the `ask` trigger
 *   until the step's audio finishes, then pauses at the step boundary without leaking
 *   the next step's audio
 * - Exposes `getTimeSec()` for `board.attachClock(...)`
 */
export class StepAudioClock {
  private entries: AudioStepEntry[] = [];
  private audio: HTMLAudioElement;
  private playing = false;
  private rate = 1;
  private volume = 1;
  private muted = false;
  private currentIdx = -1;
  private currentSec = 0;
  private pausedAtStepEndIdx = -1;
  private waitingForMoreSteps = false;

  // Fallback timer state when current step has no audioUrl or audio fails to play
  private silentActive = false;
  private silentStartPerfMs = 0;
  private silentBaseSec = 0;
  private onEndedCb?: () => void;

  constructor(onEnded?: () => void) {
    this.onEndedCb = onEnded;
    this.audio = new Audio();
    this.audio.preload = "auto";
    this.audio.addEventListener("ended", () => {
      if (!this.playing) return;
      this.finishCurrentStep();
    });
  }

  private getEntryEndSec(entry: AudioStepEntry): number {
    return entry.endSec ?? entry.offsetSec + entry.durationSec;
  }

  setSteps(entries: AudioStepEntry[]): void {
    this.entries = entries;
  }

  reset(): void {
    this.pause();
    this.entries = [];
    this.currentIdx = -1;
    this.currentSec = 0;
    this.pausedAtStepEndIdx = -1;
    this.waitingForMoreSteps = false;
    this.silentBaseSec = 0;
    this.audio.removeAttribute("src");
    this.audio.load();
  }

  appendStep(entry: AudioStepEntry): void {
    this.entries = [...this.entries, entry];
    // If we were waiting at the end of previous steps while still playing, resume into new step
    if (
      this.playing &&
      (this.waitingForMoreSteps ||
        (this.currentIdx === this.entries.length - 2 && this.isCurrentStepFinished()))
    ) {
      this.waitingForMoreSteps = false;
      this.startStep(this.entries.length - 1, 0);
    }
  }

  private isCurrentStepFinished(): boolean {
    if (this.currentIdx < 0 || this.currentIdx >= this.entries.length) return true;
    const e = this.entries[this.currentIdx];
    return this.getTimeSec() >= this.getEntryEndSec(e) - 0.05;
  }

  getTotalDurationSec(): number {
    if (this.entries.length === 0) return 0;
    const last = this.entries[this.entries.length - 1];
    return this.getEntryEndSec(last);
  }

  isAtEnd(): boolean {
    if (this.entries.length === 0) return false;
    if (this.pausedAtStepEndIdx === this.entries.length - 1) return true;
    return this.currentSec >= this.getTotalDurationSec() - 0.02;
  }

  isWaitingForMoreSteps(): boolean {
    return this.waitingForMoreSteps;
  }

  setRate(rate: number): void {
    this.rate = Math.max(0.5, Math.min(2.5, rate));
    this.audio.playbackRate = this.rate;
    if (this.silentActive && this.playing) {
      this.silentBaseSec = this.getTimeSec();
      this.silentStartPerfMs = performance.now();
    }
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    this.audio.volume = this.volume;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.audio.muted = muted;
  }

  play(): void {
    if (this.entries.length === 0) return;
    if (this.pausedAtStepEndIdx >= 0) {
      const finishedIdx = this.pausedAtStepEndIdx;
      this.pausedAtStepEndIdx = -1;
      if (finishedIdx + 1 < this.entries.length) {
        this.playing = true;
        this.waitingForMoreSteps = false;
        this.currentSec = this.entries[finishedIdx + 1].offsetSec;
        this.startStep(finishedIdx + 1, 0);
      } else {
        this.playing = true;
        this.waitingForMoreSteps = true;
        this.currentIdx = finishedIdx;
        this.currentSec = this.getTotalDurationSec();
        this.silentActive = false;
        this.audio.pause();
      }
      return;
    }
    this.playing = true;
    this.waitingForMoreSteps = false;
    const idx = this.findStepIndex(this.currentSec);
    const entry = this.entries[idx];
    const localSec = Math.max(0, this.currentSec - entry.offsetSec);
    this.startStep(idx, localSec);
  }

  pause(): void {
    this.currentSec = this.getTimeSec();
    this.playing = false;
    this.waitingForMoreSteps = false;
    this.silentActive = false;
    this.audio.pause();
  }

  seek(timeSec: number): void {
    const total = this.getTotalDurationSec();
    this.currentSec = Math.max(0, Math.min(timeSec, total));
    this.pausedAtStepEndIdx = -1;
    this.waitingForMoreSteps = false;
    if (this.entries.length === 0) return;
    const idx = this.findStepIndex(this.currentSec);
    const entry = this.entries[idx];
    const localSec = Math.max(0, this.currentSec - entry.offsetSec);
    if (this.playing) {
      this.startStep(idx, localSec);
    } else {
      this.currentIdx = idx;
      this.silentActive = false;
      this.audio.pause();
    }
  }

  getTimeSec(): number {
    if (
      !this.playing ||
      this.waitingForMoreSteps ||
      this.currentIdx < 0 ||
      this.currentIdx >= this.entries.length
    ) {
      return this.currentSec;
    }
    const entry = this.entries[this.currentIdx];
    const end = this.getEntryEndSec(entry);
    const holdMargin = Math.min(0.015, entry.durationSec * 0.5);
    if (this.silentActive) {
      const elapsed = ((performance.now() - this.silentStartPerfMs) / 1000) * this.rate;
      const t = this.silentBaseSec + elapsed;
      if (t >= end) {
        this.finishCurrentStep();
        return this.currentSec;
      }
      const maxDuringStep = entry.pauseAtEnd ? Math.max(entry.offsetSec, end - holdMargin) : end;
      this.currentSec = Math.min(t, maxDuringStep);
      return this.currentSec;
    }

    const rawCurrent = this.audio.currentTime || 0;
    const audioDur = this.audio.duration;
    const maxLocal = Math.max(0, entry.durationSec - holdMargin);
    let localSec = rawCurrent;

    // If real audio duration differs noticeably from scheduled step duration,
    // map progress proportionally so subtitle & board stay locked to the voiceover
    // and never switch to the next step before this step's audio finishes.
    if (
      Number.isFinite(audioDur) &&
      audioDur > 0.2 &&
      Math.abs(audioDur - entry.durationSec) > 0.2
    ) {
      const progress = Math.max(0, Math.min(1, rawCurrent / audioDur));
      localSec = progress * maxLocal;
    }

    const t = entry.offsetSec + Math.min(localSec, maxLocal);
    this.currentSec = t;
    return this.currentSec;
  }

  private findStepIndex(sec: number): number {
    for (let i = 0; i < this.entries.length; i++) {
      const e = this.entries[i];
      if (sec < this.getEntryEndSec(e)) return i;
    }
    return Math.max(0, this.entries.length - 1);
  }

  private startStep(idx: number, localSec: number): void {
    const entry = this.entries[idx];
    if (!entry) return;
    this.currentIdx = idx;

    if (entry.audioUrl) {
      this.silentActive = false;
      const absUrl =
        typeof window !== "undefined"
          ? new URL(entry.audioUrl, window.location.href).href
          : entry.audioUrl;
      if (this.audio.src !== absUrl) {
        this.audio.src = entry.audioUrl;
      }
      this.audio.playbackRate = this.rate;
      this.audio.volume = this.volume;
      this.audio.muted = this.muted;
      const computeAudioSeekSec = () => {
        const audioDur = this.audio.duration;
        if (
          Number.isFinite(audioDur) &&
          audioDur > 0.2 &&
          entry.durationSec > 0.2 &&
          Math.abs(audioDur - entry.durationSec) > 0.2
        ) {
          const frac = Math.max(0, Math.min(1, localSec / entry.durationSec));
          return Math.min(frac * audioDur, Math.max(0, audioDur - 0.05));
        }
        return Math.min(localSec, Math.max(0, (Number.isFinite(audioDur) ? audioDur : entry.durationSec) - 0.05));
      };
      try {
        this.audio.currentTime = computeAudioSeekSec();
      } catch {
        // metadata not ready yet; seek after loadedmetadata
        const onMeta = () => {
          this.audio.removeEventListener("loadedmetadata", onMeta);
          this.audio.currentTime = computeAudioSeekSec();
        };
        this.audio.addEventListener("loadedmetadata", onMeta);
      }
      this.audio.play().catch(() => {
        if (!this.playing || this.currentIdx !== idx) return;
        // Autoplay blocked or network error -> fall back to silent clock
        this.startSilent(entry.offsetSec + localSec);
      });
    } else {
      this.audio.pause();
      this.startSilent(entry.offsetSec + localSec);
    }
  }

  private startSilent(baseSec: number): void {
    this.silentActive = true;
    this.silentBaseSec = baseSec;
    this.silentStartPerfMs = performance.now();
  }

  private finishCurrentStep(): void {
    const entry = this.entries[this.currentIdx];
    if (!entry) return;
    const end = this.getEntryEndSec(entry);
    if (entry.pauseAtEnd) {
      // Snap strictly past the step's `ask` trigger (end - 0.005s) while remaining before
      // the next step's start (`end`), so the checkpoint opens right after speech ends
      // without starting the next step's audio or visuals.
      const pauseOffset = Math.min(0.002, entry.durationSec * 0.1);
      this.currentSec = Math.max(entry.offsetSec, end - pauseOffset);
      this.playing = false;
      this.silentActive = false;
      this.waitingForMoreSteps = false;
      this.pausedAtStepEndIdx = this.currentIdx;
      this.audio.pause();
      return;
    }
    this.currentSec = end;
    this.advanceToNext();
  }

  private advanceToNext(): void {
    if (this.currentIdx + 1 < this.entries.length) {
      this.startStep(this.currentIdx + 1, 0);
    } else {
      this.playing = false;
      this.waitingForMoreSteps = false;
      this.silentActive = false;
      this.onEndedCb?.();
    }
  }

  destroy(): void {
    this.pause();
    this.audio.src = "";
  }
}
