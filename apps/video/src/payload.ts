import type { Lesson, Phase, StepTiming } from "@chalkai-physics/dsl";
import type { ThemeName } from "@chalkai-physics/board-engine";
import type { VideoProfile } from "./profiles.js";
import type { SubtitleCue } from "./subtitles.js";

export interface BrandInfo {
  /** Account / channel name shown in the header, e.g. "@物理小王老师". */
  name: string;
  /** Small pill on the header right, e.g. "高中物理 · 受力分析". */
  tag: string;
  /** Footer call-to-action, e.g. "关注我，每天一道物理题". */
  cta: string;
}

/** Everything the in-browser renderer needs; must be JSON-serializable. */
export interface RenderPayload {
  lesson: Lesson;
  timings: StepTiming[];
  theme: ThemeName;
  profile: VideoProfile;
  subtitles: SubtitleCue[];
  showSubtitles: boolean;
  brand: BrandInfo;
  /** Hold the final board for this long after narration ends. */
  tailMs: number;
}

export interface CoverOptions {
  kicker: string;
  title: string;
  badge?: string;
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

/** API exposed on `window.__PT__` by the browser bundle. */
export interface BrowserRenderApi {
  init(payload: RenderPayload): Promise<{ durationMs: number }>;
  seek(ms: number): void;
  showCover(opts: CoverOptions): void;
}
