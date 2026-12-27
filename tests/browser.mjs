import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const OUT_DIR = process.env.OUT_DIR || "docs";
fs.mkdirSync(OUT_DIR, { recursive: true });

const executablePath =
  process.env.CHROMIUM_PATH ||
  (fs.existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined);

let browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ["--no-sandbox"],
});
let page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
page.on("pageerror", (e) => console.log("ERROR", e.message));
page.on("console", (e) => {
  if (e.type() === "error") console.log(e.text().slice(0, 200));
});
async function go(routePath) {
  await page.goto(BASE_URL + "/" + routePath, {
    waitUntil: "networkidle",
  });
}
async function shot(name) {
  await page.screenshot({ path: path.join(OUT_DIR, name + ".png") });
}
await go("");
await shot("home");
console.log((await page.innerText("body")).slice(0, 650));
for (let width of [390, 768, 1280, 1440, 1920]) {
  await page.setViewportSize({ width, height: 950 });
  await shot("view" + width);
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
}
await page.setViewportSize({ width: 1280, height: 960 });
for (let route of [
  "validation",
  "methodology",
  "examples",
  "demo",
  "workspace",
]) {
  await go(route);
  await shot(route);
}
let btn = (name) => page.getByRole("button", { name, exact: true }).click();
await btn("Re-run Analysis From Video");
await page
  .getByText(/Color · .*detections/)
  .first()
  .waitFor({ timeout: 60000 });
console.log((await page.innerText("body")).slice(0, 500));
for (let name of ["PDF report", "CSV", "JSON"]) {
  let file = page.waitForEvent("download");
  await btn(name);
  let download = await file;
  await download.saveAs(path.join(OUT_DIR, download.suggestedFilename()));
}
await page
  .locator("[type=file]")
  .setInputFiles(process.env.FIXTURE || "public/0.mp4");
await page.waitForTimeout(500);
await page.getByLabel("End", { exact: true }).fill("0.4");
await btn("Run analysis");
await page.waitForTimeout(5000);
console.log((await page.innerText("body")).slice(0, 650));
await shot("upload");
await browser.close();
