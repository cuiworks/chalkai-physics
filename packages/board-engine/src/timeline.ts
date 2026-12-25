import type { Action, Lesson, Step, StepTiming } from "@chalkai-physics/dsl";
import { estimateLessonTimings } from "@chalkai-physics/dsl";

export interface ScheduledAction {
  stepId: string;
  stepIndex: number;
  actionIndex: number;
  action: Action;
  startSec: number;
  durationSec: number;
  layer: "main" | "qa";
}

export interface TimelinePlan {
  totalDurationSec: number;
  stepOffsetsSec: Record<string, { startSec: number; endSec: number; phase: Step["phase"] }>;
  timings: StepTiming[];
  items: ScheduledAction[];
}

function defaultActionDuration(action: Action): number {
  switch (action.op) {
    case "create":
      return action.hidden ? 0 : 0.65;
    case "draw":
      return 0.7;
    case "write": {
      const len = (action.latex ?? action.text ?? "").length;
      return Math.min(2.2, Math.max(0.55, len * 0.055));
    }
    case "highlight":
      return 0.4;
    case "focus":
      return 0.35;
    case "indicate":
      return 1.15;
    case "emphasize":
      return 0.55;
    case "circle":
    case "underline":
      return 0.55;
    case "annotate":
      return 0.45;
    case "update":
      return 0.5;
    case "animate":
      return 2.0;
    case "erase":
    case "clearRegion":
      return 0.35;
    case "camera":
      return 0.6;
    case "ask":
      return 0;
  }
}

/**
 * Pure deterministic compilation from Lesson + StepTiming[] into scheduled actions.
 * Testable in Node without DOM or GSAP.
 */
export function compileTimelinePlan(
  lesson: Pick<Lesson, "steps">,
  providedTimings?: StepTiming[]
): TimelinePlan {
  const timings = providedTimings ?? estimateLessonTimings(lesson.steps);
  const timingByStep = new Map(timings.map((t) => [t.stepId, t]));

  const stepOffsetsSec: TimelinePlan["stepOffsetsSec"] = {};
  const items: ScheduledAction[] = [];
  let totalDurationSec = 0;

  lesson.steps.forEach((step, stepIndex) => {
    const timing = timingByStep.get(step.id);
    if (!timing) return;
    const stepStartSec = timing.offsetMs / 1000;
    const stepEndSec = (timing.offsetMs + timing.durationMs) / 1000;
    const stepDurSec = Math.max(0, stepEndSec - stepStartSec);
    stepOffsetsSec[step.id] = { startSec: stepStartSec, endSec: stepEndSec, phase: step.phase };
    totalDurationSec = Math.max(totalDurationSec, stepEndSec);

    // Sorted unique cue start times inside this step for adaptive duration capping
    const cueTimes = Object.values(timing.cueTimesMs).sort((a, b) => a - b);

    step.actions.forEach((action, actionIndex) => {
      const isAsk = action.op === "ask";
      const localStartMs = action.cue ? (timing.cueTimesMs[action.cue] ?? 0) : 0;
      // Always trigger multiple-choice checkpoints after the step's narration finishes,
      // placed 5ms before stepEndSec so currentStepId stays on this step and next-step
      // visuals never leak before the student answers.
      const askOffsetFromEndSec = Math.min(0.005, stepDurSec * 0.25);
      const startSec = isAsk
        ? Math.max(stepStartSec, stepEndSec - askOffsetFromEndSec)
        : (timing.offsetMs + localStartMs) / 1000;

      const baseDur = isAsk ? 0 : (action.duration ?? defaultActionDuration(action));
      let durationSec = baseDur;

      if (!isAsk && !action.duration && action.op !== "animate" && action.op !== "indicate" && baseDur > 0) {
        const nextCueMs = cueTimes.find((t) => t > localStartMs + 50);
        const gapMs = (nextCueMs ?? timing.durationMs) - localStartMs;
        const maxAdaptiveSec = Math.max(0.24, (gapMs / 1000) * 0.92);
        durationSec = Math.min(baseDur, maxAdaptiveSec);
      }

      items.push({
        stepId: step.id,
        stepIndex,
        actionIndex,
        action,
        startSec,
        durationSec,
        layer: step.layer ?? "main",
      });
    });
  });

  return {
    totalDurationSec,
    stepOffsetsSec,
    timings,
    items,
  };
}
