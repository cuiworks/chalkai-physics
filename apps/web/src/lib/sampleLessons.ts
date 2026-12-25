import type { Lesson, Phase } from "@chalkai-physics/dsl";
import inclineStatic from "../../../../examples/lessons/incline-static.json";
import inclineSlide from "../../../../examples/lessons/incline-slide.json";
import pulleyConnected from "../../../../examples/lessons/pulley-connected.json";
import springEquilibrium from "../../../../examples/lessons/spring-equilibrium.json";
import leverJunior from "../../../../examples/lessons/lever-junior.json";
import projectileMotion from "../../../../examples/lessons/projectile-motion.json";
import vtGraphBraking from "../../../../examples/lessons/vt-graph-braking.json";
import circuitOhmJunior from "../../../../examples/lessons/circuit-ohm-junior.json";
import magneticDeflection from "../../../../examples/lessons/magnetic-deflection.json";
import convexLensImaging from "../../../../examples/lessons/convex-lens-imaging.json";
import waveformShm from "../../../../examples/lessons/waveform-shm.json";
import conceptNewtonsSecondLaw from "../../../../examples/lessons/concept-newtons-second-law.json";

export const SAMPLE_LESSONS: Lesson[] = [
  inclineStatic as unknown as Lesson,
  inclineSlide as unknown as Lesson,
  pulleyConnected as unknown as Lesson,
  springEquilibrium as unknown as Lesson,
  leverJunior as unknown as Lesson,
  projectileMotion as unknown as Lesson,
  vtGraphBraking as unknown as Lesson,
  circuitOhmJunior as unknown as Lesson,
  magneticDeflection as unknown as Lesson,
  convexLensImaging as unknown as Lesson,
  waveformShm as unknown as Lesson,
  conceptNewtonsSecondLaw as unknown as Lesson,
];

export function getSampleLesson(id?: string | null): Lesson {
  if (!id) return SAMPLE_LESSONS[0];
  return SAMPLE_LESSONS.find((l) => l.id === id) ?? SAMPLE_LESSONS[0];
}

export const PHASE_LABELS: Record<Phase, string> = {
  read: "读题",
  model: "建模",
  analyze: "分析",
  equation: "列式",
  solve: "求解",
  check: "检验",
  summary: "总结",
  pitfall: "易错",
  checkpoint: "思考",
  qa: "插讲",
};
