import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";

function newestPlaywrightBinary(cacheDir: string): string | null {
  if (!fs.existsSync(cacheDir)) return null;
  let entries: string[];
  try {
    entries = fs.readdirSync(cacheDir);
  } catch {
    return null;
  }

  const patterns: Array<{ prefix: string; relCandidates: string[] }> = [
    {
      prefix: "chromium_headless_shell-",
      relCandidates: [
        "chrome-headless-shell-mac-arm64/chrome-headless-shell",
        "chrome-headless-shell-mac-x64/chrome-headless-shell",
        "chrome-linux/headless_shell",
        "chrome-headless-shell-linux64/chrome-headless-shell",
      ],
    },
    {
      prefix: "chromium-",
      relCandidates: [
        "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
        "chrome-linux/chrome",
      ],
    },
  ];

  for (const { prefix, relCandidates } of patterns) {
    const matching = entries
      .filter((name) => name.startsWith(prefix))
      .sort((a, b) => {
        const na = Number(a.slice(prefix.length)) || 0;
        const nb = Number(b.slice(prefix.length)) || 0;
        return nb - na;
      });
    for (const dir of matching) {
      for (const rel of relCandidates) {
        const full = path.join(cacheDir, dir, rel);
        if (fs.existsSync(full)) return full;
      }
    }
  }
  return null;
}

/**
 * Resolves an installed Chromium / Chrome binary without triggering a download.
 */
export function resolveChromiumExecutable(): string | undefined {
  const fromEnv = process.env.CHROMIUM_EXECUTABLE_PATH?.trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) return defaultPath;
  } catch {
    // ignore
  }

  const cacheDirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    path.join(os.homedir(), "Library/Caches/ms-playwright"),
    path.join(os.homedir(), ".cache/ms-playwright"),
  ].filter((d): d is string => Boolean(d));

  for (const dir of cacheDirs) {
    const found = newestPlaywrightBinary(dir);
    if (found) return found;
  }

  const systemCandidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ];
  for (const candidate of systemCandidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  return undefined;
}

let sharedBrowserPromise: Promise<Browser> | null = null;

export async function getPdfBrowser(): Promise<Browser> {
  if (sharedBrowserPromise) {
    try {
      const existing = await sharedBrowserPromise;
      if (existing.isConnected()) return existing;
    } catch {
      // fall through and relaunch
    }
    sharedBrowserPromise = null;
  }

  const executablePath = resolveChromiumExecutable();
  if (!executablePath) {
    throw new Error(
      "未找到可用的 Chromium / Chrome 浏览器，无法在服务端生成 PDF。请安装 Chrome 或设置 CHROMIUM_EXECUTABLE_PATH。"
    );
  }

  sharedBrowserPromise = chromium
    .launch({
      headless: true,
      executablePath,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--font-render-hinting=none",
      ],
    })
    .then((browser) => {
      browser.on("disconnected", () => {
        sharedBrowserPromise = null;
      });
      return browser;
    })
    .catch((err) => {
      sharedBrowserPromise = null;
      throw err;
    });

  return sharedBrowserPromise;
}

export async function closePdfBrowser(): Promise<void> {
  if (!sharedBrowserPromise) return;
  const p = sharedBrowserPromise;
  sharedBrowserPromise = null;
  try {
    const browser = await p;
    await browser.close();
  } catch {
    // ignore cleanup errors
  }
}
