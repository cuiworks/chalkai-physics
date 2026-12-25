import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { preserveGsapNotices } from "../../scripts/notices.cjs";

/** Read simple KEY=VALUE entries from monorepo root `.env` so root `.env` drives web config too */
function readRootEnv(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), "../../.env");
  const out: Record<string, string> = {};
  if (!fs.existsSync(envPath)) return out;
  const content = fs.readFileSync(envPath, "utf-8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    // Strip inline comment outside quotes
    const hashIdx = val.indexOf(" #");
    if (hashIdx !== -1) val = val.slice(0, hashIdx).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

const local = process.env.PT_LOCAL_BUILD === "1";
const rootEnv = process.env.PT_IGNORE_ENV ? {} : readRootEnv();
const boardTheme = process.env.BOARD_THEME ?? process.env.NEXT_PUBLIC_BOARD_THEME ?? rootEnv.BOARD_THEME ?? "";
const defaultTheme =
  process.env.DEFAULT_THEME ?? process.env.NEXT_PUBLIC_DEFAULT_THEME ?? rootEnv.DEFAULT_THEME ?? "whiteboard";
const serverPort =
  process.env.SERVER_PORT ?? process.env.NEXT_PUBLIC_SERVER_PORT ?? rootEnv.SERVER_PORT ?? "8787";

const nextConfig: NextConfig = {
  ...(local ? { output: "export", distDir: "local-web" } : {}),
  env: {
    NEXT_PUBLIC_LOCAL_APP: local ? "1" : "0",
    NEXT_PUBLIC_BOARD_THEME: boardTheme,
    NEXT_PUBLIC_DEFAULT_THEME: defaultTheme,
    NEXT_PUBLIC_SERVER_PORT: serverPort,
  },
  transpilePackages: [
    "@chalkai-physics/dsl",
    "@chalkai-physics/board-engine",
    "@chalkai-physics/pack-core",
    "@chalkai-physics/pack-mechanics",
    "@chalkai-physics/pack-kinematics",
    "@chalkai-physics/pack-electricity",
    "@chalkai-physics/pack-electromagnetism",
    "@chalkai-physics/pack-optics",
    "@chalkai-physics/pack-thermal-waves",
  ],
  webpack: (config, { dev, isServer }) => {
    if (!dev && !isServer) config.plugins.push({ apply: preserveGsapNotices });
    config.resolve = config.resolve || {};
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias || {}),
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
