import { describe, expect, it } from "vitest";
import type { Lesson, StepTiming } from "@chalkai-physics/dsl";
import { compileTimelinePlan } from "./timeline.js";

describe("compileTimelinePlan ask checkpoint scheduling", () => {
  it("schedules ask actions after step narration finishes regardless of early [[q]] cue", () => {
    const lesson: Pick<Lesson, "steps"> = {
      steps: [
        {
          id: "s1",
          phase: "solve",
          say: "[[e]]水平合力为一千牛。[[q]]你来想想，一万牛是汽车所受的总合力吗？",
          actions: [
            { op: "write", id: "eq1", region: "derivation", text: "F_t = 1000 N", cue: "e" },
            {
              op: "ask",
              cue: "q",
              question: "一万牛是汽车所受的总合力吗？",
              choices: ["不是", "是"],
              answer: 0,
            },
          ],
        },
        {
          id: "s2",
          phase: "summary",
          say: "[[c1]]总合力要用勾股定理合成。",
          actions: [{ op: "write", id: "sum", region: "derivation", text: "合成", cue: "c1" }],
        },
      ],
    };

    const timings: StepTiming[] = [
      {
        stepId: "s1",
        offsetMs: 0,
        durationMs: 10_000,
        cueTimesMs: { e: 0, q: 4_000 },
        words: [],
        plainText: "水平合力为一千牛。你来想想，一万牛是汽车所受的总合力吗？",
      },
      {
        stepId: "s2",
        offsetMs: 10_000,
        durationMs: 5_000,
        cueTimesMs: { c1: 0 },
        words: [],
        plainText: "总合力要用勾股定理合成。",
      },
    ];

    const plan = compileTimelinePlan(lesson, timings);
    const writeItem = plan.items.find((i) => i.stepId === "s1" && i.action.op === "write")!;
    const askItem = plan.items.find((i) => i.stepId === "s1" && i.action.op === "ask")!;
    const nextWriteItem = plan.items.find((i) => i.stepId === "s2" && i.action.op === "write")!;

    // Regular write stays at its cue (0s)
    expect(writeItem.startSec).toBeCloseTo(0, 6);
    // Ask is deferred to the end of s1 (10s - 0.005s = 9.995s), strictly after speech cue (4s)
    // and strictly before s2 starts (10s) so s2 visuals never leak before the student answers
    expect(askItem.startSec).toBeCloseTo(9.995, 6);
    expect(askItem.durationSec).toBe(0);
    expect(askItem.startSec).toBeGreaterThan(9.985);
    expect(askItem.startSec).toBeLessThan(nextWriteItem.startSec);
  });

  it("defers ask even when [[q]] is placed at char 0 (cueTimesMs.q === 0) on the final step", () => {
    const lesson: Pick<Lesson, "steps"> = {
      steps: [
        {
          id: "s_last",
          phase: "checkpoint",
          say: "[[q]]检验一下：如果碰撞时动能损失百分之七十五，反弹高度是多少？",
          actions: [
            {
              op: "ask",
              cue: "q",
              question: "反弹高度是多少？",
              choices: ["0.75h", "0.25h"],
              answer: 1,
            },
          ],
        },
      ],
    };

    const timings: StepTiming[] = [
      {
        stepId: "s_last",
        offsetMs: 20_000,
        durationMs: 8_040,
        cueTimesMs: { q: 0 },
        words: [],
        plainText: "检验一下：如果碰撞时动能损失百分之七十五，反弹高度是多少？",
      },
    ];

    const plan = compileTimelinePlan(lesson, timings);
    const askItem = plan.items[0];
    expect(askItem.startSec).toBeCloseTo(28.035, 6);
    expect(askItem.startSec).toBeLessThan(plan.totalDurationSec);
  });
});
