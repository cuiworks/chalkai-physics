import { z } from "zod";
import type { Lesson, Vec2 } from "@chalkai-physics/dsl";
import {
  bboxOverlaps,
  computeWorldTransform,
  estimateTextWidthPx,
  placeLabels,
  regionToScreen,
  renderLatexToSvg,
  segmentToBBoxDist,
  solveScene,
  type FigureRegistry,
  type LabelCandidate,
} from "@chalkai-physics/board-engine";
import type { LlmClient } from "./llm.js";

export interface LayoutAuditResult {
  passed: boolean;
  score: number;
  sceneErrors: number;
  totalLabels: number;
  overlappingLabelPairs: number;
  outOfBoundsLabels: number;
  issues: string[];
}

/**
 * Deterministic Node-safe layout auditor: solves the lesson scene, runs the same
 * anti-overlap label placement as the SVG renderer, and flags any remaining overlaps
 * or out-of-bounds labels.
 */
export function auditLessonLayout(
  lesson: Lesson,
  registry: FigureRegistry
): LayoutAuditResult {
  const solved = solveScene(lesson, registry);
  const issues: string[] = [];

  for (const err of solved.errors) {
    issues.push(`场景求解失败 (${err.objectId ?? "scene"}): ${err.message}`);
  }

  const figRect = regionToScreen(lesson.board.regions.figure);
  const tf = computeWorldTransform(solved.worldBBox, figRect, lesson.board.figureWorld);

  const obstacleSegments: [Vec2, Vec2][] = [];
  const labelCandidates: LabelCandidate[] = [];

  for (const id of solved.order) {
    const obj = solved.objects.get(id);
    if (!obj) continue;
    for (const part of obj.parts) {
      const g = part.geometry;
      if (g.kind === "line") {
        obstacleSegments.push([tf.toScreen(g.from), tf.toScreen(g.to)]);
      } else if (g.kind === "polyline") {
        for (let i = 0; i < g.points.length - 1; i++) {
          obstacleSegments.push([tf.toScreen(g.points[i]), tf.toScreen(g.points[i + 1])]);
        }
        if (g.closed && g.points.length >= 3) {
          obstacleSegments.push([
            tf.toScreen(g.points[g.points.length - 1]),
            tf.toScreen(g.points[0]),
          ]);
        }
      } else if ((g.kind === "latex" || g.kind === "text") && g.avoidOverlap) {
        const anchorScreen = tf.toScreen(g.pos);
        if (g.kind === "latex") {
          const r = renderLatexToSvg(g.latex, g.scale ?? 0.95);
          labelCandidates.push({
            id: `${id}:${part.name}`,
            anchorScreen,
            width: r.widthPx,
            height: r.heightPx,
          });
        } else {
          const sz = g.size ?? 22;
          labelCandidates.push({
            id: `${id}:${part.name}`,
            anchorScreen,
            width: estimateTextWidthPx(g.text, sz),
            height: sz * 1.25,
          });
        }
      }
    }
  }

  const placed = Array.from(placeLabels(labelCandidates, obstacleSegments, figRect).values());
  let overlappingLabelPairs = 0;
  let outOfBoundsLabels = 0;
  let segmentCollisions = 0;

  for (let i = 0; i < placed.length; i++) {
    const b = placed[i].box;
    if (
      b.minX < figRect.x ||
      b.maxX > figRect.x + figRect.w ||
      b.minY < figRect.y ||
      b.maxY > figRect.y + figRect.h
    ) {
      outOfBoundsLabels += 1;
      issues.push(`标签越界：${placed[i].id}`);
    }
    for (const [a, segB] of obstacleSegments) {
      if (segmentToBBoxDist(a, segB, b) <= 0.5) {
        segmentCollisions += 1;
        issues.push(`标签与线段重叠：${placed[i].id}`);
        break;
      }
    }
    for (let j = i + 1; j < placed.length; j++) {
      if (bboxOverlaps(b, placed[j].box, 0)) {
        overlappingLabelPairs += 1;
        issues.push(`标签重叠：${placed[i].id} 与 ${placed[j].id}`);
      }
    }
  }

  const score = Math.max(
    0,
    100 -
      solved.errors.length * 40 -
      overlappingLabelPairs * 15 -
      outOfBoundsLabels * 10 -
      segmentCollisions * 10
  );

  return {
    passed: solved.errors.length === 0 && overlappingLabelPairs === 0 && segmentCollisions === 0,
    score,
    sceneErrors: solved.errors.length,
    totalLabels: placed.length,
    overlappingLabelPairs,
    outOfBoundsLabels,
    issues,
  };
}

export const VlmCritiqueSchema = z.object({
  ok: z.boolean(),
  issues: z.array(z.string()).default([]),
  suggestions: z.array(z.string()).default([]),
});
export type VlmCritique = z.infer<typeof VlmCritiqueSchema>;

/**
 * Optional VLM Critic (Code2Video pattern): inspects a rendered board screenshot
 * via the vision model to catch subtle visual overlap or physics diagram mistakes.
 */
export async function critiqueBoardSnapshot(
  llm: LlmClient,
  imageBase64: string,
  context: { title: string; stepSay: string },
  signal?: AbortSignal
): Promise<VlmCritique> {
  return llm.completeJson(
    "vision",
    [
      {
        role: "system",
        content: `你是物理板书视觉审查专家。检查这张白板截图是否存在以下问题：
1. 文字、公式或力标签互相重叠遮挡；
2. 物理矢量方向明显错误（如重力不竖直向下、支持力不垂直斜面）；
3. 画面超出边框或严重留白不均。
严格返回 JSON：{"ok": true/false, "issues": ["问题1"], "suggestions": ["修改建议1"]}。`,
      },
      {
        role: "user",
        content: [
          { type: "text", text: `课程：${context.title}\n当前步骤讲稿：${context.stepSay}` },
          { type: "image_url", image_url: { url: imageBase64 } },
        ],
      },
    ],
    VlmCritiqueSchema,
    undefined,
    signal
  );
}
