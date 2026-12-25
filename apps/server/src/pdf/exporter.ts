import type { Lesson } from "@chalkai-physics/dsl";
import type { ThemeName } from "@chalkai-physics/board-engine";
import type { LessonStore, StoredLesson } from "../store.js";
import { getPdfBoardBundle } from "./bundle.js";
import { getPdfBrowser } from "./chromium.js";
import { BOARD_STAGE_URL, DOCUMENT_URL, installPdfRoutes } from "./fonts.js";
import { buildLessonPdfHtml, escapeHtml } from "./html.js";

export interface ExportLessonPdfOptions {
  /** Board theme for step snapshots. Defaults to `textbook` for crisp printing. */
  theme?: ThemeName;
}

export interface ExportedLessonPdf {
  buffer: Buffer;
  filename: string;
}

const VALID_THEMES = new Set<ThemeName>(["whiteboard", "blackboard", "textbook"]);

export function parsePdfTheme(raw?: string): ThemeName {
  if (raw && VALID_THEMES.has(raw as ThemeName)) {
    return raw as ThemeName;
  }
  return "textbook";
}

export function sanitizePdfFilename(title: string, fallbackId: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return `${cleaned || fallbackId}.pdf`;
}

/**
 * Renders a stored lesson into a vector-crisp A4 PDF handout containing:
 * 1. Original problem image / statement + extracted givens & unknowns
 * 2. Complete step-by-step LaTeX derivation + answers + mathjs verification + pitfalls
 * 3. Every whiteboard narration step with vector SVG snapshots & quiz explanations
 */
export async function exportLessonPdf(
  stored: StoredLesson,
  store: Pick<LessonStore, "readImageAsDataUrl">,
  options: ExportLessonPdfOptions = {}
): Promise<ExportedLessonPdf> {
  const theme = options.theme ?? "textbook";
  const lesson: Lesson = {
    id: stored.id,
    title: stored.title,
    meta: stored.meta,
    board: stored.board,
    steps: stored.steps.map((s) => s.step),
  };

  const problemImageDataUrl = stored.problemImage
    ? store.readImageAsDataUrl(stored.problemImage)
    : null;

  const [browser, boardBundle] = await Promise.all([getPdfBrowser(), getPdfBoardBundle()]);
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 2,
  });

  let documentHtml = "";
  try {
    await installPdfRoutes(context, () => documentHtml);
    const page = await context.newPage();

    // 1. Capture vector SVG snapshots of every step using the real board-engine
    await page.goto(BOARD_STAGE_URL, { waitUntil: "domcontentloaded" });
    await page.addScriptTag({ content: boardBundle });
    const snapshots = await page.evaluate(
      async ({ targetLesson, targetTheme }) => {
        return window.__PT_PDF__.captureSnapshots(targetLesson, targetTheme);
      },
      { targetLesson: lesson, targetTheme: theme }
    );

    // 2. Build printable A4 HTML and load it from the same virtual origin (loads self-hosted fonts)
    documentHtml = buildLessonPdfHtml({
      lesson,
      problemText: stored.problemText,
      problemImageDataUrl,
      verification: stored.verification,
      snapshots,
      theme,
      generatedAt: stored.createdAt > 0 ? stored.createdAt : Date.now(),
    });

    await page.goto(DOCUMENT_URL, { waitUntil: "load" });
    await page.evaluate(async () => {
      if (document.fonts) {
        await document.fonts.ready;
      }
      const imgs = Array.from(document.images);
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((res) => {
                img.onload = () => res();
                img.onerror = () => res();
              })
        )
      );
    });

    const headerTitle = escapeHtml(stored.title || stored.id);
    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      margin: {
        top: "14mm",
        right: "13mm",
        bottom: "16mm",
        left: "13mm",
      },
      headerTemplate: `<div style="width:100%;padding:0 13mm;font-size:8px;color:#8c989e;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;display:flex;justify-content:space-between;">
        <span>AI 物理板书讲义</span>
        <span>${headerTitle}</span>
      </div>`,
      footerTemplate: `<div style="width:100%;padding:0 13mm;font-size:8px;color:#8c989e;font-family:-apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif;display:flex;justify-content:space-between;">
        <span>ChalkAI Physics · 完整推导过程</span>
        <span>第 <span class="pageNumber"></span> / <span class="totalPages"></span> 页</span>
      </div>`,
    });

    return {
      buffer: Buffer.from(pdfBuffer),
      filename: sanitizePdfFilename(stored.title, stored.id),
    };
  } finally {
    await context.close();
  }
}
