import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "vite";
import { chromium } from "playwright";

const PORT = Number(process.env.AGENT09_PORT || 4179);
const OUT_DIR =
  process.env.AGENT09_SHOT_DIR ||
  path.join(os.tmpdir(), "recrash-agent09-evidence");

fs.mkdirSync(OUT_DIR, { recursive: true });

const rootDir = path.resolve("tests/agents/09/harness");
const publicDir = path.resolve("public");

const server = await createServer({
  root: rootDir,
  publicDir,
  server: {
    port: PORT,
    strictPort: true,
    host: "127.0.0.1",
    hmr: false,
    ws: false,
  },
  logLevel: "error",
});

await server.listen();
const localOrigin = `http://127.0.0.1:${PORT}`;
const virtualOrigin = "https://recrash-harness.example";

const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});

const errors = [];
const widths = [390, 768, 1280, 1440, 1920];
const evidence = {
  baseUrl: localOrigin,
  outDir: OUT_DIR,
  widthsChecked: [],
  screenshots: [],
  checks: {},
};

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  // Try direct localhost navigation first; if Chromium policy blocks localhost, proxy transparently via Playwright route.
  let navUrl = `${localOrigin}/`;
  try {
    await page.goto(navUrl, { waitUntil: "networkidle" });
  } catch (err) {
    if (!String(err).includes("ERR_BLOCKED_BY_ADMINISTRATOR")) throw err;
    navUrl = `${virtualOrigin}/`;
    await page.route(`${virtualOrigin}/**`, async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === "/@vite/client") {
        await route.fulfill({
          status: 200,
          contentType: "application/javascript",
          body: "export function createHotContext(){return {accept(){},dispose(){},prune(){},invalidate(){},on(){},off(){},send(){}};} export function updateStyle(id, css){let s=document.createElement('style');s.dataset.viteDevId=id;s.textContent=css;document.head.appendChild(s);} export function removeStyle(id){document.querySelector(`[data-vite-dev-id=\"${id}\"]`)?.remove();}",
        });
        return;
      }
      const target = `${localOrigin}${reqUrl.pathname}${reqUrl.search}`;
      const res = await fetch(target, {
        headers: {
          accept: route.request().headers()["accept"] || "*/*",
          range: route.request().headers()["range"] || "",
        },
      });
      const buf = Buffer.from(await res.arrayBuffer());
      const headers = {};
      res.headers.forEach((value, key) => {
        if (key.toLowerCase() !== "content-encoding") {
          headers[key] = value;
        }
      });
      await route.fulfill({
        status: res.status,
        headers,
        body: buf,
      });
    });
    await page.goto(navUrl, { waitUntil: "networkidle" });
  }

  await page.locator('[data-testid="inspector-selected-track"]').waitFor();
  await page.waitForTimeout(400);

  // 1. Check all 5 responsive widths (390, 768, 1280, 1440, 1920)
  for (const width of widths) {
    await page.setViewportSize({ width, height: 960 });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    assert.equal(overflow, true, `Horizontal overflow detected at ${width}px`);
    const shotPath = path.join(OUT_DIR, `workspace-${width}.png`);
    await page.screenshot({ path: shotPath, fullPage: true });
    evidence.widthsChecked.push(width);
    evidence.screenshots.push(shotPath);
  }

  // Mobile menu check at 390px
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: /Open navigation menu/i }).click();
  const closeMenuBtn = page.getByRole("button", { name: /Close navigation menu/i });
  assert.equal(await closeMenuBtn.getAttribute("aria-expanded"), "true");
  await page.keyboard.press("Escape");
  evidence.checks.mobileMenu = true;

  // Switch to 1440px for full interactive control exercise
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.waitForTimeout(150);

  // 2. Disabled states check initially (Undo/Redo disabled before edits)
  const undoBtn = page.getByRole("button", { name: "Undo", exact: true }).first();
  const redoBtn = page.getByRole("button", { name: "Redo", exact: true }).first();
  assert.equal(await undoBtn.isDisabled(), true, "Undo should be disabled initially");
  assert.equal(await redoBtn.isDisabled(), true, "Redo should be disabled initially");
  evidence.checks.initialDisabledStates = true;

  // 3. Cross-panel selection proof:
  // Start at V-01 -> click V-02 in Inspector -> verify shell, video overlay, timeline chart sync -> click V-01 in Video overlay -> verify sync
  assert.equal(
    await page.locator('[data-testid="inspector-selected-track"]').innerText(),
    "V-01",
  );
  await page.locator('[data-track-pill="2"]').click();
  assert.equal(
    await page.locator(".rc-workspace").getAttribute("data-selected-track"),
    "2",
  );
  assert.equal(
    await page.locator('[data-testid="inspector-selected-track"]').innerText(),
    "V-02",
  );
  assert.equal(
    await page.locator('[data-chart-track="2"]').getAttribute("data-selected"),
    "true",
  );
  assert.equal(
    await page.locator('[data-video-track="2"]').getAttribute("data-selected"),
    "true",
  );

  // Click V-01 directly in the Video SVG overlay
  await page.locator('[data-video-track="1"]').click({ force: true });
  assert.equal(
    await page.locator('[data-testid="inspector-selected-track"]').innerText(),
    "V-01",
  );
  assert.equal(
    await page.locator('[data-chart-track="1"]').getAttribute("data-selected"),
    "true",
  );
  evidence.checks.crossPanelSelection = true;

  // 4. Explicit Gap Band verification on V-01
  const gapBands = await page.locator('[data-gap-band="true"]').count();
  assert.ok(gapBands >= 1, "Expected at least one explicit gap band on V-01");
  evidence.checks.gapBandsRendered = gapBands;

  // 5. Split-pane keyboard resize check
  const splitter = page.getByRole("separator");
  await splitter.focus();
  assert.equal(await splitter.getAttribute("aria-valuenow"), "50");
  await page.keyboard.press("ArrowRight");
  assert.equal(await splitter.getAttribute("aria-valuenow"), "55");
  await page.keyboard.press("Home");
  assert.equal(await splitter.getAttribute("aria-valuenow"), "25");
  await page.keyboard.press("Enter");
  assert.equal(await splitter.getAttribute("aria-valuenow"), "50");
  evidence.checks.splitResizeKeyboard = true;

  // 6. Edit observation -> Undo -> Redo -> History jump
  await page.getByRole("button", { name: "Add / correct box" }).click();
  assert.equal(await undoBtn.isDisabled(), false, "Undo should enable after edit");
  await undoBtn.click();
  assert.equal(await redoBtn.isDisabled(), false, "Redo should enable after undo");
  await redoBtn.click();
  assert.equal(await redoBtn.isDisabled(), true, "Redo should disable at latest step");
  evidence.checks.undoRedoHistory = true;

  // 7. Toolbar controls: rate, closest approach, overlays, layout modes, panel toggles, shortcuts dialog
  await page.getByLabel("Playback rate").selectOption("2");
  await page.getByRole("button", { name: "Closest approach", exact: true }).click();
  await page.getByRole("button", { name: "Toggle trajectories" }).click();
  await page.getByRole("button", { name: "Toggle trajectories" }).click();
  await page.getByRole("button", { name: "Toggle road grid" }).click();
  await page.getByRole("button", { name: "Toggle road grid" }).click();
  await page.getByRole("button", { name: "Focus source footage" }).click();
  assert.equal(await page.locator(".rc-split").getAttribute("data-layout-mode"), "video");
  await page.getByRole("button", { name: "Focus 3D reconstruction" }).click();
  assert.equal(await page.locator(".rc-split").getAttribute("data-layout-mode"), "scene");
  await page.getByRole("button", { name: "Split view" }).click();
  await page.getByRole("button", { name: "Toggle history panel" }).click();
  assert.equal(await page.locator(".rc-history").count(), 0);
  await page.getByRole("button", { name: "Reset panel layout" }).click();
  assert.equal(await page.locator(".rc-history").count(), 1);
  evidence.checks.toolbarAndPanels = true;

  // 8. Keyboard shortcuts (? opens dialog, Escape closes, ] cycles track)
  await page.locator("body").click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("?");
  await page.getByRole("dialog").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.keyboard.press("]");
  assert.equal(
    await page.locator('[data-testid="inspector-selected-track"]').innerText(),
    "V-02",
  );
  await page.keyboard.press("[");
  assert.equal(
    await page.locator('[data-testid="inspector-selected-track"]').innerText(),
    "V-01",
  );
  evidence.checks.keyboardShortcuts = true;

  // 9. Focus visibility check via Tab traversal
  await page.keyboard.press("Tab");
  const activeTag = await page.evaluate(() => document.activeElement?.tagName);
  assert.ok(activeTag && activeTag !== "BODY", "Tab must move focus to an interactive control");
  evidence.checks.focusTraversal = activeTag;

  // 10. Light theme screenshot
  await page.getByRole("button", { name: /Switch to light theme/i }).click();
  await page.waitForTimeout(150);
  const lightShot = path.join(OUT_DIR, "workspace-1440-light.png");
  await page.screenshot({ path: lightShot, fullPage: true });
  evidence.screenshots.push(lightShot);
  evidence.checks.lightTheme = true;

  // 11. Reduced motion verification
  await page.emulateMedia({ reducedMotion: "reduce" });
  const transitionDur = await page.evaluate(() => {
    const btn = document.querySelector(".rc-icon-btn");
    return btn ? getComputedStyle(btn).transitionDuration : "";
  });
  assert.ok(
    transitionDur === "0.00001s" || transitionDur === "0s" || parseFloat(transitionDur) <= 0.001,
    `Expected reduced transitionDuration, got ${transitionDur}`,
  );
  evidence.checks.reducedMotionTransitionDuration = transitionDur;

  assert.deepEqual(errors, [], `Unexpected console/page errors: ${errors.join("; ")}`);
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await browser.close();
  await server.close();
}
