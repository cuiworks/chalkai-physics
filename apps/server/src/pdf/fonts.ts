import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { BrowserContext } from "playwright-core";

const require = createRequire(import.meta.url);

export const PDF_ORIGIN = "http://pt-pdf.local";
export const BOARD_STAGE_URL = `${PDF_ORIGIN}/board.html`;
export const DOCUMENT_URL = `${PDF_ORIGIN}/document.html`;

export const FONT_LINK_TAGS = [
  `<link rel="stylesheet" href="/fonts/lxgw-wenkai/lxgwwenkai-regular.css" />`,
  `<link rel="stylesheet" href="/fonts/lxgw-wenkai/lxgwwenkai-bold.css" />`,
  `<link rel="stylesheet" href="/fonts/noto-serif-sc/400.css" />`,
  `<link rel="stylesheet" href="/fonts/noto-serif-sc/700.css" />`,
  `<link rel="stylesheet" href="/fonts/noto-sans-sc/400.css" />`,
  `<link rel="stylesheet" href="/fonts/noto-sans-sc/700.css" />`,
].join("\n");

const BOARD_STAGE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
${FONT_LINK_TAGS}
<style>
  html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; }
  * { box-sizing: border-box; }
</style>
</head>
<body><div id="board-host" style="width:1280px;height:720px;"></div></body>
</html>`;

interface FontMount {
  prefix: string;
  rootDir: string;
}

let cachedMounts: FontMount[] | null = null;
const fileCache = new Map<string, Buffer>();

function resolvePackageDir(pkgName: string): string {
  const pkgJsonPath = require.resolve(`${pkgName}/package.json`);
  return path.dirname(pkgJsonPath);
}

function getFontMounts(): FontMount[] {
  if (cachedMounts) return cachedMounts;
  cachedMounts = [
    { prefix: "/fonts/lxgw-wenkai/", rootDir: resolvePackageDir("lxgw-wenkai-webfont") },
    { prefix: "/fonts/noto-serif-sc/", rootDir: resolvePackageDir("@fontsource/noto-serif-sc") },
    { prefix: "/fonts/noto-sans-sc/", rootDir: resolvePackageDir("@fontsource/noto-sans-sc") },
  ];
  return cachedMounts;
}

function contentTypeFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".css") return "text/css; charset=utf-8";
  if (ext === ".woff2") return "font/woff2";
  if (ext === ".woff") return "font/woff";
  if (ext === ".ttf") return "font/ttf";
  return "application/octet-stream";
}

function readCachedFile(absPath: string): Buffer | null {
  const hit = fileCache.get(absPath);
  if (hit) return hit;
  if (!fs.existsSync(absPath)) return null;
  const buf = fs.readFileSync(absPath);
  fileCache.set(absPath, buf);
  return buf;
}

/**
 * Installs virtual same-origin routes serving self-hosted CJK webfonts,
 * the board capture stage, and the printable HTML document without binding any port.
 */
export async function installPdfRoutes(
  context: BrowserContext,
  getDocumentHtml: () => string
): Promise<void> {
  const mounts = getFontMounts();

  await context.route(`${PDF_ORIGIN}/**`, async (route) => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;

    if (pathname === "/board.html") {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: BOARD_STAGE_HTML,
      });
      return;
    }

    if (pathname === "/document.html") {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: getDocumentHtml(),
      });
      return;
    }

    for (const mount of mounts) {
      if (!pathname.startsWith(mount.prefix)) continue;
      const rel = pathname.slice(mount.prefix.length);
      const abs = path.resolve(mount.rootDir, rel);
      if (abs !== mount.rootDir && !abs.startsWith(mount.rootDir + path.sep)) {
        await route.fulfill({ status: 403, body: "Forbidden" });
        return;
      }
      const buf = readCachedFile(abs);
      if (!buf) {
        await route.fulfill({ status: 404, body: "Not Found" });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: contentTypeFor(abs),
        headers: { "Cache-Control": "public, max-age=31536000, immutable" },
        body: buf,
      });
      return;
    }

    await route.fulfill({ status: 404, body: "Not Found" });
  });
}
