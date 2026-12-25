import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENTRY_FILE = path.resolve(__dirname, "browser/entry.ts");

let cachedBundle: string | null = null;

/**
 * Bundles `src/browser/entry.ts` (including board-engine, all figure packs, roughjs,
 * gsap, and mathjax-full) into a single IIFE script for injection into headless Chromium.
 * Cached in memory for the lifetime of the process.
 */
export async function getBrowserBundle(): Promise<string> {
  if (cachedBundle) return cachedBundle;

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
    throw new Error("esbuild produced empty browser bundle");
  }
  cachedBundle = out;
  return cachedBundle;
}
