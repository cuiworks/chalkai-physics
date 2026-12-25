/**
 * Minimal browser-side entry bundled by esbuild to capture deterministic
 * vector SVG snapshots of every step on the whiteboard for PDF export.
 */
import {
  createBoard,
  FigureRegistry,
  setBoardSize,
  type ThemeName,
} from "@chalkai-physics/board-engine";
import type { Lesson } from "@chalkai-physics/dsl";
import { corePack } from "@chalkai-physics/pack-core";
import { mechanicsPack } from "@chalkai-physics/pack-mechanics";
import { kinematicsPack } from "@chalkai-physics/pack-kinematics";
import { electricityPack } from "@chalkai-physics/pack-electricity";
import { electromagnetismPack } from "@chalkai-physics/pack-electromagnetism";
import { opticsPack } from "@chalkai-physics/pack-optics";
import { thermalWavesPack } from "@chalkai-physics/pack-thermal-waves";

interface PdfBoardApi {
  captureSnapshots(lesson: Lesson, theme: ThemeName): Promise<Record<string, string>>;
}

declare global {
  interface Window {
    __PT_PDF__: PdfBoardApi;
  }
}

function buildRegistry(): FigureRegistry {
  return new FigureRegistry()
    .register(corePack)
    .register(mechanicsPack)
    .register(kinematicsPack)
    .register(electricityPack)
    .register(electromagnetismPack)
    .register(opticsPack)
    .register(thermalWavesPack);
}

async function captureSnapshots(
  lesson: Lesson,
  theme: ThemeName
): Promise<Record<string, string>> {
  const host = document.getElementById("board-host") as HTMLDivElement;
  host.innerHTML = "";
  setBoardSize(1280, 720);

  const board = createBoard(host, {
    registry: buildRegistry(),
    theme,
    interactive: false,
  });
  const plan = board.load(lesson);
  await board.ensureFontsLoaded();

  const snapshots: Record<string, string> = {};
  for (let i = 0; i < lesson.steps.length; i++) {
    const step = lesson.steps[i];
    const seg = plan.stepOffsetsSec[step.id];
    if (!seg) continue;

    // Pick a seek instant after all of this step's own actions finish,
    // while staying just before the next step's potential 0.15s page-flip fade-out.
    let lastOwnActionEnd = seg.startSec;
    for (const item of plan.items) {
      if (item.stepId === step.id && item.action.op !== "ask") {
        lastOwnActionEnd = Math.max(lastOwnActionEnd, item.startSec + item.durationSec);
      }
    }
    const isLast = i === lesson.steps.length - 1;
    let captureSec: number;
    if (isLast) {
      captureSec = Math.max(seg.endSec, lastOwnActionEnd);
    } else {
      const beforeNextFade = Math.max(seg.startSec, seg.endSec - 0.16);
      captureSec =
        lastOwnActionEnd <= beforeNextFade
          ? Math.max(lastOwnActionEnd + 0.01, beforeNextFade)
          : Math.max(seg.startSec, seg.endSec - 0.02);
    }

    board.seek(Math.max(0, Math.min(captureSec, plan.totalDurationSec)));
    snapshots[step.id] = board.snapshot();
  }

  board.destroy();
  return snapshots;
}

window.__PT_PDF__ = { captureSnapshots };
