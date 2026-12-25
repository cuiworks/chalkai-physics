import type { Lesson, LessonUsageMetrics } from "@chalkai-physics/dsl";
import type { VerificationResult } from "@chalkai-physics/orchestrator";
import type { BrandInfo, CoverOptions } from "./payload.js";

const DOMAIN_LABELS: Record<string, string> = {
  mechanics: "力学",
  kinematics: "运动学",
  electricity: "电学",
  electromagnetism: "电磁学",
  optics: "光学",
  "thermal-waves": "热学与波",
};

export interface PublishCopy {
  /** Short punchy title suitable for Douyin / 视频号 / 小红书 / B站. */
  videoTitle: string;
  /** Ready-to-paste description body. */
  description: string;
  /** Hashtags without leading `#`. */
  hashtags: string[];
  /** Cover text layers rendered into cover.png. */
  cover: CoverOptions;
  /** Default brand tag pill for header. */
  tag: string;
}

function gradeLabel(grade: Lesson["meta"]["grade"]): string {
  return grade === "junior" ? "初中物理" : "高中物理";
}

function examLabel(grade: Lesson["meta"]["grade"]): string {
  return grade === "junior" ? "中考物理" : "高考物理";
}

function cleanLessonTitle(raw: string): string {
  return raw
    .replace(/^(初中物理|高中物理)(知识点)?\s*[·・\-:：]\s*/u, "")
    .trim();
}

function truncate(text: string, maxChars: number): string {
  const chars = Array.from(text.trim());
  if (chars.length <= maxChars) return chars.join("");
  return `${chars.slice(0, maxChars - 1).join("")}…`;
}

export function generatePublishCopy(params: {
  lesson: Lesson;
  problemText?: string;
  verification?: VerificationResult;
  overrideTitle?: string;
  overrideCoverTitle?: string;
  overrideTag?: string;
}): PublishCopy {
  const { lesson, problemText, overrideTitle, overrideCoverTitle, overrideTag } = params;
  const gLabel = gradeLabel(lesson.meta.grade);
  const eLabel = examLabel(lesson.meta.grade);
  const domains = lesson.meta.domains.map((d) => DOMAIN_LABELS[d] ?? d).filter(Boolean);
  const primaryDomain = domains[0] ?? "物理";
  const kps = lesson.meta.knowledgePoints.slice(0, 3);

  const baseTitle = cleanLessonTitle(
    overrideTitle ?? lesson.title ?? lesson.meta.title ?? `${primaryDomain}经典题精讲`
  );
  const tag = overrideTag ?? `${gLabel} · ${primaryDomain}`;

  const videoTitle = `${eLabel}必会｜${baseTitle}`;
  const coverTitle = overrideCoverTitle ?? truncate(baseTitle, 24);
  const coverKicker = `${eLabel} · ${primaryDomain}`;
  const coverBadge = kps.length > 0 ? kps.slice(0, 2).join(" / ") : "一题讲透解题模型";

  const hashtags = Array.from(
    new Set([
      eLabel,
      gLabel,
      `${primaryDomain}题型`,
      "物理讲题",
      "边画边讲",
      ...kps.map((k) => k.replace(/[\s#，,。；;]/g, "")).filter((k) => k.length >= 2 && k.length <= 12),
    ])
  ).slice(0, 8);

  const lines: string[] = [];
  lines.push(`【${gLabel} · ${baseTitle}】`);
  if (problemText && problemText.trim()) {
    lines.push("");
    lines.push(`原题：${truncate(problemText.replace(/\s+/g, " "), 140)}`);
  }
  if (kps.length > 0) {
    lines.push("");
    lines.push(`核心考点：${kps.join("、")}`);
  }
  const pitfalls = lesson.meta.solution?.pitfalls ?? [];
  if (pitfalls.length > 0) {
    lines.push(`易错提醒：${pitfalls[0]}`);
  }
  lines.push("");
  lines.push("还有哪道物理题卡壳？评论区发出来，下期画给你看！");
  lines.push("");
  lines.push(hashtags.map((h) => `#${h}`).join(" "));

  return {
    videoTitle,
    description: lines.join("\n"),
    hashtags,
    cover: {
      kicker: coverKicker,
      title: coverTitle,
      badge: coverBadge,
    },
    tag,
  };
}

export function formatPublishMarkdown(params: {
  slug: string;
  lessonId: string;
  copy: PublishCopy;
  brand: BrandInfo;
  durationSec: number;
  outputs: Array<{ format: string; videoFile: string; coverFile: string }>;
  srtFile: string;
  verification?: VerificationResult;
  usage?: LessonUsageMetrics | null;
}): string {
  const { slug, lessonId, copy, brand, durationSec, outputs, srtFile, verification, usage } = params;
  const rows: string[] = [
    `# ${copy.videoTitle}`,
    "",
    `- **Slug**: \`${slug}\``,
    `- **Lesson ID**: \`${lessonId}\``,
    `- **时长**: ${durationSec.toFixed(1)}s`,
    `- **账号名**: ${brand.name}`,
    `- **数值复算**: ${
      verification
        ? verification.passed
          ? `✅ 通过 (校验 ${verification.checkedCount} 项)`
          : `⚠️ 存在偏差 (${verification.discrepancies.join("; ")})`
        : "未执行（示例脚本）"
    }`,
  ];
  if (usage) {
    rows.push(
      `- **LLM Tokens**: ${usage.totalTokens} (prompt=${usage.promptTokens}, completion=${usage.completionTokens}, cached=${usage.cached})`
    );
  }
  rows.push("", "## 输出文件", "");
  for (const o of outputs) {
    rows.push(`- **${o.format}**: \`${o.videoFile}\` / 封面 \`${o.coverFile}\``);
  }
  rows.push(`- **字幕**: \`${srtFile}\``);
  rows.push(
    "",
    "## 封面文案",
    "",
    `- 顶部标签：\`${copy.cover.kicker}\``,
    `- 主标题：\`${copy.cover.title}\``,
    ...(copy.cover.badge ? [`- 副标：\`${copy.cover.badge}\``] : []),
    "",
    "## 发布文案（直接复制）",
    "",
    "```text",
    copy.description,
    "```",
    ""
  );
  return rows.join("\n");
}
