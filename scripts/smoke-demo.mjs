import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { demoPath } from "./package-demo.mjs";

const require = createRequire(new URL("../apps/server/package.json", import.meta.url));
const { chromium } = require("playwright-core");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1280, height: 800 } });
  const unexpected = [];
  page.on("request", req => { if (req.url() !== pathToFileURL(demoPath).href) unexpected.push(req.url()); });
  page.on("websocket", ws => unexpected.push(ws.url()));
  page.on("pageerror", err => { unexpected.push(err.message); console.error(err); });
  page.setDefaultTimeout(7000);
  await page.goto(pathToFileURL(demoPath).href);
  const lessons = page.getByLabel("选择示范课");
  const bar = page.getByRole("slider", { name: "播放进度" });
  await lessons.waitFor();
  assert.equal(await lessons.locator("option").count(), 12);
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="播放进度"]')?.getAttribute("aria-valuenow")) > 0);
  await page.getByLabel("暂停 (Space)").click();
  const track = await bar.boundingBox();
  await bar.click({ position: { x: track.width * 0.78, y: track.height / 2 } });
  await page.mouse.move(0, 0);
  assert.ok(Number(await bar.getAttribute("aria-valuenow")) > Number(await bar.getAttribute("aria-valuemax")) * 0.7);
  if (process.env.PT_SHOTS) await page.screenshot({ path: process.env.PT_SHOTS + "/demo.png" });
  await page.getByRole("button", { name: "使用说明" }).click();
  const terms = await page.locator("dialog pre").textContent();
  for (const required of ["ChalkAI Physics", "Version 2.0, January 2004", "gsap.com/standard-license", "CSSPlugin"]) {
    assert.ok(terms.includes(required), required);
  }
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  for (const width of [320, 375]) {
    await page.setViewportSize({ width, height: 812 });
    const board = await page.locator(".lesson-board").boundingBox();
    const captions = await page.locator(".lesson-captions").boundingBox();
    assert.ok(captions.y >= board.y + board.height - 1);
    assert.ok(await bar.isVisible());
    if (process.env.PT_SHOTS) await page.screenshot({ path: process.env.PT_SHOTS + "/demo-mobile.png" });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  for (let index = 1; index < 12; index++) {
    await lessons.selectOption({ index });
    await page.getByLabel("暂停 (Space)").click();
    assert.ok(await page.locator(".pt-board-svg text, .pt-board-svg path").count());
  }
  assert.equal(await page.locator("a[href]").count(), 0);
  assert.deepEqual(unexpected, []);
  console.log("Standalone demo passed offline");
} finally {
  await browser.close();
}
