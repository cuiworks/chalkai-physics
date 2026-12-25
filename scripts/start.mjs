import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fork, spawn, spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../", import.meta.url));
process.chdir(root);
const web = path.resolve("apps/web/local-web");
const bundled = fs.existsSync("apps/server/src/index.mjs");
const next = path.resolve("apps/web/node_modules/next/dist/bin/next");
const hasDeps = () => fs.existsSync(next) && fs.existsSync("node_modules/tsx") &&
  fs.existsSync("apps/server/node_modules/fastify") && fs.existsSync("node_modules/@chalkai-physics/dsl");
const flags = new Set(process.argv.slice(2));

function run(bin, args, options = {}) {
  const result = spawnSync(bin, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(args.includes("--frozen-lockfile")
      ? "下载依赖失败。请确认网络可用、文件夹可以写入，再次启动即可重试。"
      : "页面准备失败。请确认已完整解压到可写目录并有足够的磁盘空间，再次启动重试。");
  }
}

function install() {
  console.log("首次启动需要联网下载文件，请保留此窗口。下载完成后会自动继续…");
  const pm = JSON.parse(fs.readFileSync("package.json", "utf8")).packageManager;
  const args = ["exec", "--yes", "--package=" + pm, "--", "pnpm", "install", "--frozen-lockfile"];
  if (process.env.npm_execpath?.endsWith("npm-cli.js")) {
    run(process.execPath, [process.env.npm_execpath, ...args]);
  } else {
    run("npm", args, { shell: process.platform === "win32" });
  }
}

function needsBuild() {
  const index = path.join(web, "index.html");
  if (!fs.existsSync(index) || !fs.existsSync(path.join(web, "lesson/saved.html"))) return true;
  const built = fs.statSync(index).mtimeMs;
  function changed(file) {
    const stat = fs.statSync(file);
    if (!stat.isDirectory()) return stat.mtimeMs > built;
    return fs.readdirSync(file).some(name => !name.startsWith(".") && name !== "node_modules" &&
      name !== "dist" && !name.endsWith(".tsbuildinfo") && changed(path.join(file, name)));
  }
  return ["apps/web/src", "apps/web/next.config.ts", "packages", "examples/lessons", "pnpm-lock.yaml",
    "scripts/notices.cjs", "LICENSE", "NOTICE", "CONTENT_LICENSE.md", "TRADEMARKS.md", "THIRD_PARTY_NOTICES.md"].some(changed);
}

function available(port) {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", e => e.code === "EADDRINUSE" ? resolve(false) : reject(e));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });
}

function openBrowser(url) {
  const [command, args] = process.platform === "darwin" ? ["open", [url]] :
    process.platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler", url]] : ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => console.log("请在浏览器打开 " + url));
  child.unref();
}

async function main() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 22 || (major === 22 && minor < 13) || major === 23 && minor < 4) {
    throw new Error("当前 Node.js " + process.versions.node + " 版本过低。请从 https://nodejs.org/ 安装 Node.js 24 后重新启动，或使用本机版。");
  }
  await import("node:sqlite");
  if (flags.has("--doctor")) {
    console.log("ChalkAI Physics · Node.js " + process.versions.node + " · SQLite 可用");
    console.log("依赖", bundled || hasDeps() ? "就绪" : "首次启动时安装");
    console.log("本地网页", fs.existsSync(path.join(web, "index.html")) ? "就绪" : "首次启动时构建");
    console.log("示范课", fs.readdirSync("examples/lessons").filter(f => f.endsWith(".json")).length);
    console.log("FFmpeg", spawnSync("ffmpeg", ["-version"]).status === 0 ? "可用" : "未安装，仅视频导出需要");
    return;
  }
  if (!flags.has("--build")) console.log("正在启动 ChalkAI Physics…");
  if (!bundled) {
    if (!hasDeps()) install();
    if (flags.has("--build") || needsBuild()) {
      console.log("正在准备页面，请稍候。下次启动可跳过此步骤…");
      run(process.execPath, [next, "build"], {
        cwd: path.resolve("apps/web"),
        env: { ...process.env, PT_LOCAL_BUILD: "1", NEXT_TELEMETRY_DISABLED: "1" },
      });
    }
  }
  if (flags.has("--build")) return;
  const fileEnv = !process.env.PT_IGNORE_ENV && fs.existsSync(".env")
    ? (await import("node:util")).parseEnv(fs.readFileSync(".env", "utf8")) : {};
  const preferred = Number(process.env.WEB_PORT || fileEnv.WEB_PORT || 3000);
  if (!Number.isInteger(preferred) || preferred < 1 || preferred > 65535) throw new Error("WEB_PORT 端口无效");
  let port = preferred;
  while (!(await available(port))) {
    if (port === 65535 || port - preferred >= 50) throw new Error("未找到可用端口，请设置 WEB_PORT。");
    port++;
  }
  const child = fork("apps/server/src/index." + (bundled ? "mjs" : "ts"), [], {
    execArgv: bundled ? [] : ["--import", "tsx"],
    env: {
      ...process.env, PT_WEB_DIR: web, SERVER_PORT: String(port),
      LOG_LEVEL: process.env.LOG_LEVEL || "warn",
    },
  });
  child.on("message", msg => {
    if (!msg.ready) return;
    const url = "http://127.0.0.1:" + port;
    console.log("\nChalkAI Physics 已启动，浏览器访问 " + url);
    console.log("点击「播放示范课」即可看课，无需设置。请保留此窗口，按 Ctrl+C 停止。\n");
    process.send?.({ ready: true, url });
    if (!flags.has("--no-open") && !process.env.PT_NO_OPEN) openBrowser(url);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => child.kill(signal));
  }
  child.on("exit", code => { process.exitCode = code ?? 0; });
}
main().catch(err => {
  console.error("启动失败", err.message);
  process.exitCode = 1;
});
