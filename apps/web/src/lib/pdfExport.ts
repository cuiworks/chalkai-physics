import type { ThemeName } from "@chalkai-physics/board-engine";
import { getServerHttpUrl } from "./serverEndpoints";

function extractFilenameFromHeader(header: string | null): string | null {
  if (!header) return null;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      // ignore malformed encoding
    }
  }
  const plainMatch = header.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1]?.trim() ?? null;
}

function fallbackFilename(title: string | undefined, lessonId: string): string {
  const cleaned = (title ?? "")
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return `${cleaned || lessonId}.pdf`;
}

/**
 * Triggers a one-click vector PDF download from the backend server.
 */
export async function downloadLessonPdf(
  lessonId: string,
  options: { title?: string; theme?: ThemeName } = {}
): Promise<void> {
  const theme = options.theme ?? "textbook";
  const url = `${getServerHttpUrl()}/api/lessons/${encodeURIComponent(lessonId)}/pdf?theme=${encodeURIComponent(theme)}`;

  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error("无法连接后端导出服务，请确认后端 8787 端口已启动。");
  }

  if (!res.ok) {
    let msg = `PDF 导出失败（HTTP ${res.status}）`;
    try {
      const data = (await res.json()) as { error?: string };
      if (data?.error) msg = data.error;
    } catch {
      // ignore non-json body
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const filename =
    extractFilenameFromHeader(res.headers.get("Content-Disposition")) ||
    fallbackFilename(options.title, lessonId);

  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}
