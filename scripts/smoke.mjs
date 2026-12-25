// Run against an isolated local launch with no keys or existing data.
import { fork } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import os from "node:os";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(new URL("../apps/server/package.json", import.meta.url));
const { chromium } = require("playwright-core");
const root = path.resolve(process.argv[2] || ".");
const runtime = path.join(root, "runtime", process.platform === "win32" ? "node.exe" : "node");
if (process.argv[2]) {
  assert.ok(fs.existsSync(runtime), "Missing bundled runtime");
  assert.ok(fs.existsSync(path.join(root, "使用说明.txt")));
  const read = file => fs.readFileSync(path.join(root, file), "utf8");
  assert.match(read("LICENSE"), /Version 2.0, January 2004/);
  assert.match(read("NOTICE"), /ChalkAI Physics/);
  assert.match(read("runtime/LICENSE"), /Node.js/);
  for (const doc of ["CONTENT_LICENSE.md", "TRADEMARKS.md", "THIRD_PARTY_NOTICES.md"]) {
    assert.ok(read(doc).includes("ChalkAI Physics"), doc);
  }
  const licenses = read("THIRD_PARTY_LICENSES.txt");
  for (const name of ["react@", "mathjax-full@", "fastify@", "gsap.com/standard-license", "CSSPlugin", "SIL OPEN FONT LICENSE"]) {
    assert.ok(licenses.includes(name), name);
  }
  const chunks = path.join(root, "apps/web/local-web/_next/static/chunks");
  const animations = fs.readdirSync(chunks, { recursive: true })
    .filter(file => file.endsWith(".js"))
    .map(file => fs.readFileSync(path.join(chunks, file), "utf8"))
    .filter(js => js.includes("gsap.com"));
  assert.ok(animations.length > 0 && animations.every(js => js.includes("gsap.com/standard-license") && js.includes("CSSPlugin")));
  assert.ok(!fs.existsSync(path.join(root, ".env")) && !fs.existsSync(path.join(root, "data")));
}
const data = fs.mkdtempSync(path.join(os.tmpdir(), "pt-browser-"));
// Occupy the preferred port with a loopback OpenAI-compatible fixture. Test real
// HTTP, streaming, WebSocket, SQLite and page reloads without an account or quota.
const title = "本地测试 · 牛顿第二定律";
const blocker = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks));
  if (req.url !== "/v1/chat/completions" || body.model !== "test-physics") {
    res.writeHead(400).end();
    return;
  }
  const step = {
    id: "s1", phase: "analyze", say: "根据牛顿第二定律，合力等于质量乘以加速度。",
    actions: [{ op: "write", region: "derivation", id: "formula", text: "F = ma" }],
  };
  if (body.stream) {
    res.writeHead(200, { "content-type": "text/event-stream" });
    const delta = { content: JSON.stringify(step) + "\n" };
    res.end("data: " + JSON.stringify({ choices: [{ index: 0, delta }] }) + "\n\ndata: [DONE]\n\n");
    return;
  }
  const prompt = body.messages[0].content;
  const result = prompt.includes("审题") ? {
    text: "质量2kg的物体受到6N的合力，求加速度", grade: "senior", scenario: "水平受力",
    givens: [{ symbol: "m", value: 2, unit: "kg", desc: "质量" }, { symbol: "F", value: 6, unit: "N", desc: "合力" }],
    unknowns: [{ symbol: "a", unit: "m/s^2", desc: "加速度" }], subQuestions: ["求加速度"],
    domains: ["mechanics"], knowledgePoints: ["牛顿第二定律"],
  } : prompt.includes("严谨解题") ? {
    approach: "直接求解", steps: [{ id: "sol1", reasoning: "利用牛顿第二定律", equations: ["a = F/m"], equationsExpr: ["a = F/m"] }],
    answers: [{ subQuestion: 1, symbol: "a", expr: "F/m", value: 3, unit: "m/s^2" }], pitfalls: [],
  } : { title, domains: ["mechanics"], boardLayout: "figure-left", outline: [{ phase: "analyze", goal: "分析" }, { phase: "solve", goal: "求解" }], checkpoints: [] };
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(result) } }] }));
});
await new Promise(resolve => blocker.listen(0, "127.0.0.1", resolve));
const port = blocker.address().port;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  !/^(LLM_|VOLC_|PT_|DATABASE_URL|AUDIO_STORAGE_DIR|IMAGE_STORAGE_DIR)/.test(k)));
const child = fork(path.join(root, "scripts/start.mjs"), ["--no-open"], {
  cwd: root, execPath: process.argv[2] ? runtime : process.execPath,
  env: { ...env, PT_IGNORE_ENV: "1", PT_DATA_DIR: data, WEB_PORT: String(port) },
});
let browser;
try {
  const { url } = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("message", resolve);
    child.once("exit", () => reject(new Error("Launcher failed")));
  });
  assert.notEqual(Number(new URL(url).port), port);
  for (const route of ["/lesson/les_test1", "/lesson/les_test1/review", "/lesson/incline-static-01", "/lesson/new"]) {
    const page = await fetch(url + route);
    assert.equal(page.status, 200, route);
    assert.match(page.headers.get("content-type"), /html/);
  }
  const health = await (await fetch(url + "/api/health")).json();
  assert.equal(health.llmConfigured, false, "Use an empty data directory and disable .env before running");
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  const page = await browser.newPage({ baseURL: url, viewport: { width: 1360, height: 920 } });
  const unexpected = [];
  page.on("websocket", socket => socket.on("framereceived", ({ payload }) => {
    const msg = JSON.parse(String(payload));
    if (msg.type === "error") console.error("Session error", msg.payload.message);
  }));
  page.on("pageerror", err => unexpected.push(err.message));
  page.on("console", m => { if (m.type() === "error") console.error(m.text().slice(0, 180)); });
  await page.route("**/*", route => {
    if (new URL(route.request().url()).origin === url) return route.continue();
    unexpected.push("unexpected external request");
    return route.abort();
  });
  page.setDefaultTimeout(10000);
  await page.goto("/");
  assert.match(await page.title(), /ChalkAI Physics/);
  await page.getByRole("banner").getByText("ChalkAI Physics", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "边画边讲，让物理看得懂、听得明。" }).waitFor();
  await page.getByRole("link", { name: "开源许可" }).click();
  await page.getByRole("heading", { name: "开源许可" }).waitFor();
  assert.match(await page.locator("main").textContent(), /Version 2.0, January 2004/);
  await page.reload();
  await page.getByRole("heading", { name: "开源许可" }).waitFor();
  await page.goto("/");
  const button = name => page.getByRole("button", { name, exact: true }).first();
  await button("配置模型").waitFor();
  const problem = page.locator("textarea").first();
  await problem.fill("已知速度和时间，如何计算路程？");
  await button("开始板书推演").click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  if (process.env.PT_SHOTS) await page.screenshot({ path: process.env.PT_SHOTS + "/desktop.png" });
  await page.keyboard.press("Escape");
  assert.match(await problem.inputValue(), /路程/);
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 812 });
    assert.equal(await page.getByRole("banner").evaluate(el => el.scrollWidth <= el.clientWidth), true);
  }
  await button("设置").click();
  await dialog.waitFor();
  if (process.env.PT_SHOTS) await page.screenshot({ path: process.env.PT_SHOTS + "/mobile.png" });
  assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  await dialog.getByLabel("模型服务").selectOption("ollama");
  await button("保存设置").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal((await (await fetch(url + "/api/health")).json()).llmConfigured, true);
  await page.reload();
  await button("设置").click();
  await dialog.getByLabel("模型服务").waitFor();
  assert.equal(await dialog.getByLabel("模型服务").inputValue(), "ollama");
  page.on("dialog", d => d.accept());
  await button("恢复默认").click();
  await button("配置模型").waitFor();
  await page.setViewportSize({ width: 1360, height: 920 });
  await page.getByRole("link", { name: "示范微课", exact: true }).first().click();
  await page.getByText("经典示范课").first().waitFor();
  await page.locator(".pt-board-svg").first().waitFor({ state: "attached" });
  const progress = page.getByRole("slider", { name: "播放进度" });
  await page.locator('[aria-label="暂停 (Space)"]').click();
  const track = await progress.boundingBox();
  await progress.click({ position: { x: track.width * 0.78, y: track.height / 2 } });
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => {
    const bar = document.querySelector('[aria-label="播放进度"]');
    return Number(bar?.getAttribute("aria-valuenow")) > Number(bar?.getAttribute("aria-valuemax")) * 0.7;
  });
  await page.evaluate(() => document.fonts.ready);
  if (process.env.PT_SHOTS) await page.screenshot({ path: process.env.PT_SHOTS + "/lesson.png" });
  assert.ok(await page.locator(".pt-board-svg text, .pt-board-svg path").count());
  await page.goto("/");
  await problem.fill("质量2kg的物体受到6N的合力，求加速度");
  await button("配置模型").waitFor();
  await button("开始板书推演").click();
  await dialog.getByLabel("模型服务").selectOption("custom");
  await dialog.getByLabel("接口地址").fill("http://127.0.0.1:" + port + "/v1");
  await dialog.getByLabel("主模型", { exact: true }).fill("test-physics");
  await button("测试连接").click();
  await dialog.getByText(/主模型已响应/).waitFor();
  await button("保存并开始讲解").click();
  await page.getByRole("heading", { name: title }).waitFor();
  await page.getByRole("link", { name: "老师审阅" }).waitFor();
  assert.match(page.url(), /\/lesson\/les_/);
  await page.reload();
  await page.getByRole("heading", { name: title }).waitFor();
  await page.getByRole("link", { name: "老师审阅" }).click();
  await page.getByRole("heading", { name: "老师审阅视图 · " + title }).waitFor();
  assert.deepEqual(unexpected, []);
  if (process.env.CHROMIUM_EXECUTABLE_PATH) {
    const pdf = await fetch(url + "/api/lessons/incline-static-01/pdf");
    assert.equal(pdf.status, 200, pdf.ok ? "" : await pdf.text());
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  }
  console.log("Local browser smoke test passed");
} finally {
  await browser?.close();
  blocker.close();
  if (child.exitCode === null && child.signalCode === null) {
    child.kill();
    await once(child, "exit");
  }
  fs.rmSync(data, { recursive: true, force: true });
}
