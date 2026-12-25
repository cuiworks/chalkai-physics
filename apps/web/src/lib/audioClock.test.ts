import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StepAudioClock } from "./audioClock.js";

class FakeAudio {
  src = "";
  preload = "";
  playbackRate = 1;
  volume = 1;
  muted = false;
  currentTime = 0;
  duration = Number.NaN;
  paused = true;
  playCalls: Array<{ src: string; currentTime: number }> = [];
  private listeners = new Map<string, Set<() => void>>();

  addEventListener(event: string, fn: () => void): void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(fn);
  }

  removeEventListener(event: string, fn: () => void): void {
    this.listeners.get(event)?.delete(fn);
  }

  dispatch(event: string): void {
    this.listeners.get(event)?.forEach((fn) => fn());
  }

  play(): Promise<void> {
    this.paused = false;
    this.playCalls.push({ src: this.src, currentTime: this.currentTime });
    return Promise.resolve();
  }

  pause(): void {
    this.paused = true;
  }

  removeAttribute(attr: string): void {
    if (attr === "src") this.src = "";
  }

  load(): void {}
}

describe("StepAudioClock checkpoint synchronization", () => {
  let fakeAudio: FakeAudio;
  const origAudio = globalThis.Audio;

  beforeEach(() => {
    fakeAudio = new FakeAudio();
    globalThis.Audio = vi.fn(() => fakeAudio) as unknown as typeof Audio;
  });

  afterEach(() => {
    globalThis.Audio = origAudio;
    vi.restoreAllMocks();
  });

  it("holds before ask trigger while audio plays, snaps past trigger on ended without starting next step, then resumes cleanly into next step", () => {
    const onEnded = vi.fn();
    const clock = new StepAudioClock(onEnded);
    clock.appendStep({
      stepId: "s1",
      offsetSec: 0,
      durationSec: 10,
      endSec: 10,
      audioUrl: "http://localhost:8787/audio/s1.mp3",
      pauseAtEnd: true,
    });
    clock.appendStep({
      stepId: "s2",
      offsetSec: 10,
      durationSec: 6,
      endSec: 16,
      audioUrl: "http://localhost:8787/audio/s2.mp3",
      pauseAtEnd: false,
    });

    clock.play();
    expect(fakeAudio.src).toBe("http://localhost:8787/audio/s1.mp3");

    // Even if actual MP3 is slightly longer (10.15s) or right near end, clock stays <= 9.985 (< ask@9.995)
    fakeAudio.duration = 10.15;
    fakeAudio.currentTime = 10.1;
    expect(clock.getTimeSec()).toBeLessThan(9.995);

    // Even if actual MP3 is much longer (12.0s), proportional mapping still stays < 9.995
    fakeAudio.duration = 12.0;
    fakeAudio.currentTime = 11.99;
    expect(clock.getTimeSec()).toBeLessThan(9.995);

    // Audio finishes completely
    fakeAudio.dispatch("ended");

    // Snaps into (ask@9.995, stepEnd@10.0), pauses WITHOUT starting s2 audio
    expect(clock.getTimeSec()).toBeCloseTo(9.998, 6);
    expect(clock.getTimeSec()).toBeGreaterThan(9.995);
    expect(clock.getTimeSec()).toBeLessThan(10.0);
    expect(fakeAudio.paused).toBe(true);
    expect(fakeAudio.src).toBe("http://localhost:8787/audio/s1.mp3");
    expect(fakeAudio.playCalls).toHaveLength(1);
    expect(onEnded).not.toHaveBeenCalled();

    // Board checkpoint handler calls clock.pause(); resume state must stay intact
    clock.pause();
    expect(clock.getTimeSec()).toBeCloseTo(9.998, 6);

    // Student clicks "继续讲解" -> resumes directly at s2 (0s), zero replay of s1
    clock.play();
    expect(fakeAudio.src).toBe("http://localhost:8787/audio/s2.mp3");
    expect(fakeAudio.currentTime).toBe(0);
    expect(fakeAudio.playCalls).toHaveLength(2);
  });

  it("handles checkpoint on the last step and resumes if another streamed step arrives", () => {
    const onEnded = vi.fn();
    const clock = new StepAudioClock(onEnded);
    clock.appendStep({
      stepId: "s1",
      offsetSec: 0,
      durationSec: 8,
      endSec: 8,
      audioUrl: "http://localhost:8787/audio/s1.mp3",
      pauseAtEnd: true,
    });

    clock.play();
    fakeAudio.duration = 7.8;
    fakeAudio.currentTime = 7.75;
    expect(clock.getTimeSec()).toBeLessThan(7.995);

    fakeAudio.dispatch("ended");
    expect(clock.getTimeSec()).toBeCloseTo(7.998, 6);
    expect(clock.isAtEnd()).toBe(true);
    expect(onEnded).not.toHaveBeenCalled();

    // If lesson is still streaming and user clicks continue before s2 arrives, clock waits without replaying s1
    clock.play();
    expect(clock.isWaitingForMoreSteps()).toBe(true);
    expect(fakeAudio.playCalls).toHaveLength(1);

    // When s2 arrives, playback starts s2 immediately
    clock.appendStep({
      stepId: "s2",
      offsetSec: 8,
      durationSec: 5,
      endSec: 13,
      audioUrl: "http://localhost:8787/audio/s2.mp3",
      pauseAtEnd: false,
    });
    expect(clock.isWaitingForMoreSteps()).toBe(false);
    expect(fakeAudio.src).toBe("http://localhost:8787/audio/s2.mp3");
    expect(fakeAudio.playCalls).toHaveLength(2);
  });

  it("holds before ask trigger in silent fallback mode until full step duration elapses", () => {
    let nowMs = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => nowMs);

    const clock = new StepAudioClock();
    clock.appendStep({
      stepId: "s1",
      offsetSec: 0,
      durationSec: 5,
      endSec: 5,
      audioUrl: null,
      pauseAtEnd: true,
    });
    clock.appendStep({
      stepId: "s2",
      offsetSec: 5,
      durationSec: 4,
      endSec: 9,
      audioUrl: null,
      pauseAtEnd: false,
    });

    clock.play();

    // 4.996s elapsed -> still held at <= 4.985 (< ask@4.995) until full 5.0s elapses
    nowMs = 5996;
    expect(clock.getTimeSec()).toBeCloseTo(4.985, 6);

    // Full 5.0s elapsed -> snaps to 4.998 and pauses without starting s2
    nowMs = 6000;
    expect(clock.getTimeSec()).toBeCloseTo(4.998, 6);

    // Clicking continue starts s2 cleanly from 5.0s
    clock.play();
    nowMs = 6500;
    expect(clock.getTimeSec()).toBeCloseTo(5.5, 6);
  });
});
