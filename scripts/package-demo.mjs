// A single browser file for students. Only the bundled examples and player
// are inputs. No local settings, history, web server or platform runtime.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import notices from "./notices.cjs";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const web = path.resolve("apps/web");
const requireWeb = createRequire(path.join(web, "package.json"));
const postcss = requireWeb("postcss");
const tailwind = requireWeb("@tailwindcss/postcss");
const { build } = createRequire(path.resolve("apps/server/package.json"))("esbuild");
const { outputFiles } = await build({
  entryPoints: ["apps/web/src/demo.tsx"],
  tsconfig: "apps/web/tsconfig.json",
  write: false, bundle: true, platform: "browser", format: "iife",
  jsx: "automatic", target: "es2022", minify: true, legalComments: "inline",
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_BOARD_THEME": '""',
    "process.env.NEXT_PUBLIC_DEFAULT_THEME": '"blackboard"',
  },
});
const from = path.join(web, "src/app/globals.css");
const { css } = await postcss([tailwind({ base: path.join(web, "src"), optimize: true })])
  .process(fs.readFileSync(from, "utf8"), { from });
const terms = ["NOTICE", "LICENSE", "CONTENT_LICENSE.md", "TRADEMARKS.md", "THIRD_PARTY_NOTICES.md"]
  .map(file => fs.readFileSync(file, "utf8")).concat(notices.collectNotices()).join("\n\n");
const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>ChalkAI Physics · 物理示范课</title>
<style>${css}</style>
</head>
<body>
<noscript>请用支持 JavaScript 的浏览器打开此文件。</noscript>
<div id="root"></div>
<template id="notices">${terms.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</template>
<script>${outputFiles[0].text}</script>
</body>
</html>`;
fs.mkdirSync("dist", { recursive: true });
export const demoPath = path.resolve("dist/ChalkAI-Physics.html");
fs.writeFileSync(demoPath, html);
console.log("双击即可看示范课", demoPath);
