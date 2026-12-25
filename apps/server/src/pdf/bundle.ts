import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENTRY_FILE = path.resolve(__dirname, "boardEntry.ts");

let cachedBundle: string | null = null;

/**
 * Bundles `boardEntry.ts` (board-engine + all figure packs + roughjs + gsap + mathjax)
 * into a single browser IIFE cached in memory for fast repeated PDF exports.
 */
export async function getPdfBoardBundle(): Promise<string> {
  if (cachedBundle) return cachedBundle;

  const prebuilt = path.join(__dirname, "pdf-board.js");
  if (fs.existsSync(prebuilt)) {
    cachedBundle = fs.readFileSync(prebuilt, "utf8");
    return cachedBundle;
  }
  const { build } = await import("esbuild");
  const result = await build({
    entryPoints: [ENTRY_FILE],
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    target: ["chrome120"],
    minify: false,
    sourcemap: false,
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    logLevel: "silent",
  });

  const out = result.outputFiles?.[0]?.text;
  if (!out) {
    throw new Error("esbuild produced empty PDF board bundle");
  }
  cachedBundle = out;
  return cachedBundle;
}
