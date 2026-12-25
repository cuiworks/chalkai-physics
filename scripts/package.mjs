// Package only the local runtime, compiled web app, fonts and checked-in samples.
// Never copy the checkout, a .env file or a previous run's data directory.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import notices from "./notices.cjs";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const require = createRequire(path.resolve("apps/server/package.json"));
const windows = process.platform === "win32";
const target = path.resolve("dist", "chalkai-physics-" + process.platform + "-" + process.arch);
const container = process.argv.includes("--container");
if (fs.existsSync(path.join(target, "data"))) {
  throw new Error("目标目录含本地用户数据，请先移走原发行包。");
}
if (!process.argv.includes("--reuse-web")) {
  execFileSync(process.execPath, ["scripts/start.mjs", "--build"], {
    stdio: "inherit", env: { ...process.env, PT_IGNORE_ENV: "1" },
  });
}
const { build } = require("esbuild");
fs.mkdirSync("dist", { recursive: true });
const stage = fs.mkdtempSync(path.resolve("dist", "stage-"));
const copy = (src, dest = src) => {
  fs.cpSync(src, path.join(stage, dest), { recursive: true, dereference: true });
};

for (const file of ["LICENSE", "NOTICE", "CONTENT_LICENSE.md", "TRADEMARKS.md", "THIRD_PARTY_NOTICES.md"]) {
  copy(file);
}
fs.writeFileSync(path.join(stage, "THIRD_PARTY_LICENSES.txt"), notices.collectNotices());
for (const asset of ["index.html", "index.txt", "licenses.html", "licenses.txt", "_next", "lesson", "dev", "404.html"]) {
  copy("apps/web/local-web/" + asset);
}
copy("scripts/start.mjs");
for (const file of fs.readdirSync("examples/lessons").filter(f => f.endsWith(".json"))) {
  copy("examples/lessons/" + file);
}
if (!container) {
  copy(process.execPath, windows ? "runtime/node.exe" : "runtime/node");
  copy(windows ? "start.cmd" : "start.command");
  fs.writeFileSync(path.join(stage, "使用说明.txt"), [
    "ChalkAI Physics · 本机版",
    "",
    "请把整个压缩包解压到可写目录，双击 " + (windows ? "start.cmd" : "start.command") + " 启动。",
    "保留启动窗口。浏览器没有自动打开时，请复制窗口中的本机地址。按 Ctrl+C 停止。",
    "第一次用？点首页黑板上的「播放示范课」，无需注册或设置。点「示范课」换课。",
    "讲自己的题：输入文字或粘贴截图，点「连接 AI 并讲解」。选服务并粘贴密钥，或选 Ollama 本机模型。",
    "点「保存并开始讲解」。下次只需输入题目，点「开始讲解」。学段和讲解难度可以按需调整。",
    "云模型会收到题目和图片，云语音会收到讲稿。使用前请确认服务商和费用。",
    "课程、图片和明文密钥保存在 data 目录。请妥善保管，升级时先备份，切勿分享。",
    "PDF 导出需要 Chrome 或 Chromium，浏览器朗读依赖系统语音支持。",
    "在首页底部打开「开源许可」查看授权说明。发行时请保留 LICENSE、NOTICE、相关说明和第三方许可文件。",
  ].join("\r\n"));
  const bin = path.dirname(process.execPath);
  const license = [process.env.NODE_LICENSE_PATH, path.resolve(bin, "LICENSE"), path.resolve(bin, "../LICENSE"),
    path.resolve(bin, "../n/versions/node", process.versions.node, "LICENSE")]
    .find(f => f && fs.existsSync(f) && fs.readFileSync(f, "utf8").includes("Node.js"));
  if (!license) throw new Error("请将 NODE_LICENSE_PATH 指向当前版本 Node.js 的 LICENSE 文件，然后重新打包。");
  copy(license, "runtime/LICENSE");
}
const serverDir = path.join(stage, "apps/server/src");
await build({
  entryPoints: ["apps/server/src/index.ts"],
  outfile: path.join(serverDir, "index.mjs"),
  bundle: true, platform: "node", target: "node22", format: "esm",
  external: ["playwright-core", "esbuild"],
  banner: { js: 'import {createRequire as __createRequire} from "node:module";import {fileURLToPath as __toPath} from "node:url";import {dirname as __dir} from "node:path";const require=__createRequire(import.meta.url), __filename=__toPath(import.meta.url), __dirname=__dir(__filename);' },
  legalComments: "linked",
});
await build({
  entryPoints: ["apps/server/src/pdf/boardEntry.ts"],
  outfile: path.join(serverDir, "pdf-board.js"),
  bundle: true, platform: "browser", format: "iife", target: "chrome120", minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
});
copy(path.dirname(require.resolve("playwright-core/package.json")), "node_modules/playwright-core");
for (const pkg of ["lxgw-wenkai-webfont", "@fontsource/noto-sans-sc", "@fontsource/noto-serif-sc"]) {
  const dir = path.dirname(require.resolve(pkg + "/package.json"));
  const dest = "node_modules/" + pkg + "/";
  for (const file of fs.readdirSync(dir).filter(f => /^(package.json|LICENSE.*|OFL.*)$/.test(f))) {
    copy(path.join(dir, file), dest + file);
  }
  for (const file of pkg.startsWith("@") ? ["400.css", "700.css"] : ["lxgwwenkai-regular.css", "lxgwwenkai-bold.css"]) {
    const css = path.join(dir, file);
    copy(css, dest + file);
    for (const [, font] of fs.readFileSync(css, "utf8").matchAll(/url\(['"]?\.\/(files\/[\w-]+\.woff2?)['"]?\)/g)) {
      copy(path.join(dir, font), dest + font);
    }
  }
}
if (fs.existsSync(target)) {
  const previous = fs.mkdtempSync(path.resolve("dist", "previous-"));
  fs.renameSync(target, path.join(previous, "app"));
}
fs.renameSync(stage, target);
console.log("本地版已打包", target);
