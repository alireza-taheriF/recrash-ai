import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const baseUrl = process.env.BASE_URL || "http://localhost:3048";
const shotDir = process.env.SHOT_DIR || "/tmp/agent08-shots";
fs.mkdirSync(shotDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: [
    "--no-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
  ],
});

const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e)));

await page.goto(`${baseUrl}/workspace/0`, { waitUntil: "networkidle" });
await page.waitForSelector("[data-scene-backend]", { timeout: 15000 });
await page.waitForTimeout(800);

const scene = page.locator("[data-scene-backend]").first();
const initialBackend = await scene.getAttribute("data-scene-backend");
console.log("Initial scene backend:", initialBackend);

// Verify provenance badge is visible
const bodyText = await page.innerText("body");
assert(
  bodyText.includes("Illustrative scenery · Estimated poses (m)"),
  "Missing illustrative scenery & estimated poses provenance label",
);

await page.screenshot({ path: path.join(shotDir, "01-workspace-initial.png") });

// Test all 8 camera views
const camSelect = page.getByLabel("Camera view");
for (const cam of [
  "orthographic",
  "source",
  "follow",
  "driver",
  "free",
  "focus",
  "bird",
  "orbit",
]) {
  await camSelect.selectOption(cam);
  const activeCam = await scene.getAttribute("data-scene-camera");
  assert.equal(activeCam, cam, `Camera preset mismatch for ${cam}`);
}

// Test all 4 display modes
const modeSelect = page.getByLabel("Display mode");
for (const mode of ["wireframe", "uncertainty", "comparison", "trajectory"]) {
  await modeSelect.selectOption(mode);
  const activeMode = await scene.getAttribute("data-scene-mode");
  assert.equal(activeMode, mode, `Display mode mismatch for ${mode}`);
}

// Test vehicle proxy type selector (7 types)
const vehicleSelect = page.getByLabel("Vehicle proxy type");
for (const vt of ["suv", "hatchback", "pickup", "van", "bus", "truck", "sedan"]) {
  await vehicleSelect.selectOption(vt);
  assert.equal(await vehicleSelect.inputValue(), vt);
}

// Enable overlays: Frustum, Ruler, Bounds
await page.getByRole("button", { name: "Frustum", exact: true }).click();
await page.getByRole("button", { name: "Ruler", exact: true }).click();
await page.getByRole("button", { name: "Bounds", exact: true }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(shotDir, "02-workspace-overlays.png") });

// Switch to Bird's-eye + Wireframe for visual check
await camSelect.selectOption("bird");
await modeSelect.selectOption("wireframe");
await page.waitForTimeout(400);
await page.screenshot({ path: path.join(shotDir, "03-bird-wireframe.png") });

// Verify software SVG fallback toggle and linked ID click
await camSelect.selectOption("orbit");
await modeSelect.selectOption("trajectory");
const backendBtn = scene.locator("button").filter({ hasText: /^(3D · |SVG)/ }).first();
if ((await scene.getAttribute("data-scene-backend")) === "webgl") {
  await backendBtn.click();
  await page.waitForTimeout(300);
}
assert.equal(await scene.getAttribute("data-scene-backend"), "software");
await page.waitForSelector('[data-testid="software-scene-svg"]');
await page.screenshot({ path: path.join(shotDir, "04-software-fallback.png") });

// Click V-02 in software fallback and confirm linked track selection updates
const v2 = page.locator('[data-testid="software-vehicle-V-02"]').first();
if (await v2.count()) {
  await v2.click();
  await page.waitForTimeout(200);
  const activeTrackBtn = page.locator("article button.active").first();
  const trackLabel = await activeTrackBtn.innerText();
  assert(
    trackLabel.includes("V-2"),
    `Expected linked track V-2 after scene click, got: ${trackLabel}`,
  );
}

// Check responsive widths on home route for zero horizontal overflow
await page.goto(`${baseUrl}/`, { waitUntil: "networkidle" });
for (const width of [390, 768, 1280, 1920]) {
  await page.setViewportSize({ width, height: 900 });
  await page.waitForTimeout(150);
  const noOverflow = await page.evaluate(
    () => document.body.scrollWidth <= window.innerWidth,
  );
  assert(noOverflow, `Horizontal overflow detected at width ${width}`);
}

assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);
console.log("Agent 08 browser verification passed! Screenshots saved to", shotDir);
await browser.close();
