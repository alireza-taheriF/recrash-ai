import { chromium } from "playwright";
import assert from "node:assert/strict";

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execSync } from "node:child_process";

const BASE_URL = (process.env.BASE_URL || "http://localhost:3000").replace(/\/+$/, "");
const OUT_DIR = path.resolve(
  process.env.OUT_DIR || path.join(os.tmpdir(), "recrash-qa-matrix"),
);
const REPORT_PATH = path.resolve(
  process.env.REPORT_PATH || path.join(OUT_DIR, "qa-report.json"),
);
const EXPECTED_MODEL_SHA256 =
  "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d";
const VIEWPORTS = [390, 768, 1280, 1440, 1920];
const DEEP_ROUTES = [
  "",
  "examples",
  "validation",
  "methodology",
  "research",
  "about",
  "documentation",
  "privacy",
  "demo",
  "multicamera",
  "workspace",
  "workspace/0",
  "workspace/1",
  "workspace/2",
  "workspace/3",
  "workspace/4",
  "workspace/5",
];

fs.mkdirSync(OUT_DIR, { recursive: true });

function gitSha() {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function resolveChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }
  for (const candidate of ["/usr/bin/chromium", "/usr/bin/google-chrome"]) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const results = [];
async function record(id, name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    const durationMs = Date.now() - started;
    const entry = { id, name, status: "PASS", durationMs, detail: detail ?? "ok" };
    results.push(entry);
    console.log(`[PASS] ${id} ${name} (${durationMs} ms)`);
    return entry;
  } catch (err) {
    const durationMs = Date.now() - started;
    const entry = {
      id,
      name,
      status: "FAIL",
      durationMs,
      error: err instanceof Error ? err.message : String(err),
    };
    results.push(entry);
    console.error(`[FAIL] ${id} ${name} (${durationMs} ms): ${entry.error}`);
    return entry;
  }
}

const executablePath = resolveChromium();
const browser = await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ["--no-sandbox", ...(process.env.SOFTWARE_VIEW ? ["--disable-webgl"] : [])],
});

const browserVersion = browser.version();
const context = await browser.newContext({
  viewport: { width: 1440, height: 960 },
  acceptDownloads: true,
});
const page = await context.newPage();
const cdp = await context.newCDPSession(page);
await cdp.send("Performance.enable");

const pageErrors = [];
const consoleErrors = [];
const networkViolations = [];
const workerAssetsSeen = new Set();

page.on("pageerror", (e) => pageErrors.push(e.stack || String(e)));
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text().slice(0, 300));
});
page.on("request", (req) => {
  const u = req.url();
  if (/^https?:/.test(u)) {
    if (!u.startsWith(BASE_URL + "/") && u !== BASE_URL) {
      networkViolations.push(`cross-origin: ${req.method()} ${u}`);
    } else if (req.method() !== "GET") {
      networkViolations.push(`non-GET: ${req.method()} ${u}`);
    }
    if (u.endsWith("/worker.mjs") || u.endsWith("/nano.onnx") || u.endsWith(".wasm")) {
      workerAssetsSeen.add(new URL(u).pathname);
    }
  }
});

async function go(routePath) {
  const url = routePath ? `${BASE_URL}/${routePath}` : `${BASE_URL}/`;
  const resp = await page.goto(url, { waitUntil: "networkidle" });
  assert(resp && resp.ok(), `HTTP ${resp?.status()} on ${url}`);
  return resp;
}

async function clickBtn(name) {
  await page.getByRole("button", { name, exact: true }).first().click();
}

async function heapBytes() {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
}

// AT-22: Deep links & all local routes
await record("AT-22", "Deep links and all application routes", async () => {
  const statuses = {};
  for (const r of DEEP_ROUTES) {
    const resp = await go(r);
    statuses["/" + r] = resp.status();
    const textLen = (await page.innerText("body")).trim().length;
    assert(textLen > 40, `Route /${r} rendered unexpectedly short body (${textLen} chars)`);
  }
  return { checkedRoutes: DEEP_ROUTES.length, statuses };
});

// AT-26: Worker, WASM MIME, ONNX model SHA-256 over HTTP, and security headers
await record("AT-26", "Worker, WASM MIME, model SHA-256 and HTTP headers", async () => {
  // Use Chromium's own network path, including any system proxy and origin policy.
  const {rootHeaders,wasmMime,modelBytes,sha256}=await page.evaluate(async()=>{
    async function read(path){
      const res=await fetch(path,{cache:"no-store"});
      if(res.status!==200)throw Error(path+" HTTP "+res.status);
      return res;
    }
    const rootHeaders=Object.fromEntries((await read("/")).headers.entries());
    await read("/worker.mjs");
    const wasmMime=(await read("/ort-wasm-simd-threaded.wasm")).headers.get("content-type")||"";
    const bytes=await (await read("/nano.onnx")).arrayBuffer();
    const digest=await crypto.subtle.digest("SHA-256",bytes);
    return {rootHeaders,wasmMime,modelBytes:bytes.byteLength,sha256:Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,"0")).join("")};
  });
  assert(wasmMime.includes("application/wasm"),"Invalid WASM MIME: "+wasmMime);
  assert.equal(sha256, EXPECTED_MODEL_SHA256, "Served nano.onnx SHA-256 mismatch");

  const isLocal = /^https?:\/\/(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:|\/|$)/.test(BASE_URL);
  const securityHeaders = {
    "x-content-type-options": rootHeaders["x-content-type-options"] || null,
    "referrer-policy": rootHeaders["referrer-policy"] || null,
    "content-security-policy": rootHeaders["content-security-policy"] || null,
  };
  if (!isLocal) {
    assert.equal(securityHeaders["x-content-type-options"], "nosniff");
    assert.equal(securityHeaders["referrer-policy"], "no-referrer");
    assert(
      securityHeaders["content-security-policy"]?.includes("connect-src 'self'"),
      "Missing connect-src 'self' in remote CSP header",
    );
  }
  return {
    origin: BASE_URL,
    isLocal,
    wasmMime,
    modelBytes,
    modelSha256: sha256,
    securityHeaders,
  };
});

// AT-27: Viewport screenshots (390, 768, 1280, 1440, 1920) & keyboard accessibility
await record("AT-27", "Responsive viewports (390..1920px), theme toggle and keyboard access", async () => {
  await go("");
  const viewportChecks = [];
  for (const width of VIEWPORTS) {
    await page.setViewportSize({ width, height: 950 });
    await page.waitForTimeout(150);
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.body.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert(
      overflow.scrollWidth <= overflow.innerWidth,
      `Horizontal overflow at ${width}px: scrollWidth=${overflow.scrollWidth} > innerWidth=${overflow.innerWidth}`,
    );
    const shotPath = path.join(OUT_DIR, `view${width}.png`);
    await page.screenshot({ path: shotPath });
    viewportChecks.push({ width, ...overflow, screenshot: path.basename(shotPath) });
  }

  await page.setViewportSize({ width: 1440, height: 960 });
  // Keyboard Tab traversal check on home
  await page.keyboard.press("Tab");
  const focusedTags = [];
  for (let i = 0; i < 6; i++) {
    const tag = await page.evaluate(() => document.activeElement?.tagName || "NONE");
    focusedTags.push(tag);
    await page.keyboard.press("Tab");
  }
  assert(
    focusedTags.some((t) => t === "A" || t === "BUTTON"),
    `Keyboard Tab did not focus interactive controls: ${focusedTags.join(",")}`,
  );

  // Theme toggle light/dark
  await clickBtn("Theme");
  const isLight = await page.evaluate(() =>
    document.querySelector("main")?.classList.contains("light"),
  );
  assert(isLight, "Theme toggle did not activate light theme");
  await page.screenshot({ path: path.join(OUT_DIR, "light.png") });
  await clickBtn("Theme");

  return { viewportChecks, focusedTags };
});

// AT-29: All six synthetic clips on /examples have valid duration > 6s
await record("AT-29", "All six synthetic clips decode metadata on /examples", async () => {
  await go("examples");
  await page.waitForFunction(
    () => {
      const vids = [...document.querySelectorAll("video")];
      return vids.length === 6 && vids.every((v) => v.readyState >= 1 && v.duration > 6);
    },
    null,
    { timeout: 15000 },
  );
  const clips = await page.evaluate(() =>
    [...document.querySelectorAll("video")].map((v, i) => ({
      index: i,
      duration: Number(v.duration.toFixed(3)),
      width: v.videoWidth,
      height: v.videoHeight,
    })),
  );
  assert.equal(clips.length, 6);
  for (const c of clips) {
    assert(c.duration > 6 && c.width > 0 && c.height > 0);
  }
  return { clips };
});

// AT-21: Guided 12-step demo flow (buttons + keyboard arrows)
await record("AT-21", "Guided 12-step demo flow with click and keyboard navigation", async () => {
  await go("demo");
  assert((await page.innerText("body")).includes("1/12"));
  await page.keyboard.press("ArrowRight");
  assert((await page.innerText("body")).includes("2/12"));
  await page.keyboard.press("ArrowLeft");
  assert((await page.innerText("body")).includes("1/12"));
  for (let i = 0; i < 11; i++) await clickBtn("Next");
  assert((await page.innerText("body")).includes("12/12"));
  await clickBtn("Restart");
  assert((await page.innerText("body")).includes("1/12"));
  await page.screenshot({ path: path.join(OUT_DIR, "demo.png") });
  return { stepsVerified: 12, keyboardArrowsVerified: true };
});

// AT-18: Synthetic validation view, bias slider and errors CSV export
await record("AT-18", "Synthetic validation view, bias response and errors CSV", async () => {
  await go("validation");
  const legacyValidation = page.locator("article").filter({ has: page.getByRole("heading", { name: "Position error · synthetic evaluation", exact: true }) });
  await legacyValidation.getByText(/MAE .* RMSE/).waitFor({ timeout: 15000 });
  assert(await page.getByRole("article", { name: "Synthetic validation dashboard" }).isVisible());
  const beforeText = await page.innerText("body");
  assert(beforeText.includes("matched of"), "Missing matched count on /validation");
  assert(beforeText.includes("missing"), "Missing missing-sample count on /validation");
  assert(beforeText.includes("excluded"), "Missing excluded-row count on /validation");

  const slider = legacyValidation.getByLabel("First reference horizontal offset in pixels");
  await slider.fill("15");
  await page.waitForTimeout(150);
  const afterText = await page.innerText("body");
  assert.notEqual(beforeText, afterText, "Reference bias slider did not update evaluation output");

  const dlPromise = page.waitForEvent("download");
  await legacyValidation.getByRole("button", { name: "Download errors CSV", exact: true }).click();
  const dl = await dlPromise;
  const csvPath = path.join(OUT_DIR, dl.suggestedFilename());
  await dl.saveAs(csvPath);
  const lines = fs.readFileSync(csvPath, "utf8").trim().split("\n");
  assert.equal(lines[0], "id,time,error_m");
  assert(lines.length > 100, `Expected >100 error rows, got ${lines.length - 1}`);
  await page.screenshot({ path: path.join(OUT_DIR, "validation.png") });
  return { errorRows: lines.length - 1 };
});

// AT-11, AT-13, AT-14: Workspace initial sync, overlays, counterfactual sim & immutability
await record("AT-11", "Initial media time synchronization (2.6s), SVG overlay and 3D scene", async () => {
  await go("workspace/0");
  await page.waitForFunction(
    () => {
      const v = document.querySelector("video");
      return v && v.readyState >= 1 && Math.abs(v.currentTime - 2.6) < 0.01;
    },
    null,
    { timeout: 15000 },
  );
  const currentTime = await page.locator("video").evaluate((v) => v.currentTime);
  const overlayRects = await page.locator(".media svg rect").count();
  await page.waitForFunction(() => {
    const scene = document.querySelector(".scene");
    const canvas = scene?.querySelector("canvas");
    return (canvas && canvas.width > 0 && canvas.height > 0) ||
      (scene?.querySelectorAll("svg polygon").length ?? 0) > 10;
  }, null, { timeout: 15000 });
  const scenePolygons = await page.locator(".scene svg polygon").count();
  const sceneCanvas = await page.locator(".scene canvas").count();
  assert(Math.abs(currentTime - 2.6) < 0.01, `Expected ~2.6s, got ${currentTime}`);
  assert(overlayRects >= 2, `Expected >=2 overlay rects, got ${overlayRects}`);
  assert(scenePolygons > 10 || sceneCanvas > 0, "Expected software polygons or a WebGL canvas");

  // Accessible timeline & rate controls
  assert(await page.getByLabel("Time", { exact: true }).isVisible());
  assert(await page.getByLabel("Rate", { exact: true }).isVisible());
  await page.screenshot({ path: path.join(OUT_DIR, "workspace.png") });
  return { currentTime, overlayRects, scenePolygons, sceneCanvas };
});

await record("AT-13/14", "Counterfactual braking simulation and original evidence preservation", async () => {
  await clickBtn("Closest approach");
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(OUT_DIR, "closest.png") });
  const beforeTrackBtn = await page.getByRole("button", { name: /^V-1 \(\d+\)$/ }).innerText();

  await clickBtn("What if? Start here");
  await page.getByText(/Stopping distance/).waitFor();
  await page.screenshot({ path: path.join(OUT_DIR, "simulation.png") });
  await clickBtn("Reset");

  const afterTrackBtn = await page.getByRole("button", { name: /^V-1 \(\d+\)$/ }).innerText();
  assert.equal(afterTrackBtn, beforeTrackBtn, "Simulation mutated original track observation count");
  return { trackCountPreserved: afterTrackBtn };
});

// AT-19: IndexedDB local storage round-trip (Save -> Mutate -> Restore -> Delete)
await record("AT-19", "Local IndexedDB project save, restore and delete round-trip", async () => {
  await clickBtn("Save locally");
  await page.getByText(/Saved locally/).waitFor({ timeout: 10000 });

  // Mutate state by toggling calibration clear
  await clickBtn("Pick four image points");
  assert((await page.innerText("body")).includes("pixel space"));

  // Restore saved project
  await clickBtn("Restore");
  await page.getByText(/Restored local tracks/).waitFor({ timeout: 10000 });
  assert((await page.innerText("body")).includes("estimated meters"));

  // Delete saved copy and confirm empty
  await clickBtn("Delete saved copy");
  await page.getByText(/Deleted saved copy/).waitFor({ timeout: 10000 });
  await clickBtn("Restore");
  await page.getByText(/No saved project/).waitFor({ timeout: 10000 });
  return { roundTrip: "saved -> mutated -> restored -> deleted -> empty" };
});

// AT-30: Actual browser re-run of analysis from video (Color mode on intersection)
await record("AT-30", "Live browser Re-run Analysis From Video on intersection clip", async () => {
  await clickBtn("Re-run Analysis From Video");
  await page.getByText(/Color · \d+ detections/).first().waitFor({ timeout: 90000 });
  const body = await page.innerText("body");
  const match = body.match(/Color · (\d+) detections/);
  assert(match, "Did not find Color detection count message");
  const detections = Number(match[1]);
  assert(detections >= 100, `Expected >=100 detections on intersection clip, got ${detections}`);
  return { detections };
});

// AT-20: Exports integrity (JSON, CSV, PDF text verification)
await record("AT-20", "JSON, CSV and PDF exports download and content integrity", async () => {
  const downloaded = {};
  for (const label of ["JSON", "CSV", "PDF report"]) {
    const dlPromise = page.waitForEvent("download");
    await clickBtn(label);
    const dl = await dlPromise;
    const target = path.join(OUT_DIR, dl.suggestedFilename());
    await dl.saveAs(target);
    downloaded[label] = target;
  }

  const jsonObj = JSON.parse(fs.readFileSync(downloaded["JSON"], "utf8"));
  assert.equal(jsonObj.version, "2.0");
  assert.equal(jsonObj.session.schemaVersion, "2.0");
  assert(Array.isArray(jsonObj.rows) && jsonObj.rows.length > 0);
  assert(jsonObj.calibrationFit && typeof jsonObj.calibrationFit.rmsePx === "number");

  const csvLines = fs.readFileSync(downloaded["CSV"], "utf8").trim().split("\n");
  assert.equal(csvLines[0], "id,time,X,Y,speed,unit");
  const flatPathCount = jsonObj.paths.flat().length;
  assert.equal(
    csvLines.length,
    flatPathCount + 1,
    `CSV line count ${csvLines.length} != paths count ${flatPathCount} + 1`,
  );

  const pdfBuf = fs.readFileSync(downloaded["PDF report"]);
  assert(pdfBuf.subarray(0, 5).toString("ascii") === "%PDF-", "Invalid PDF header");
  const pdfLatin1 = pdfBuf.toString("latin1");
  assert(pdfLatin1.includes("ReCrash AI"), "PDF missing ReCrash AI title");
  assert(
    pdfLatin1.includes("Research prototype. Results require independent verification."),
    "PDF missing mandatory research verification warning",
  );

  return {
    jsonRows: jsonObj.rows.length,
    csvRows: csvLines.length - 1,
    pdfBytes: pdfBuf.length,
  };
});

// AT-23: Cancellation during analysis
await record("AT-23", "Analysis cancellation aborts worker cleanly", async () => {
  await clickBtn("Run analysis");
  await clickBtn("Cancel");
  await page.getByText(/Cancelled/).waitFor({ timeout: 15000 });
  return { status: "Cancelled" };
});

// AT-02: Invalid / malformed media rejection
await record("AT-02", "Malformed media file rejected with decode error", async () => {
  await page.locator("input[type=file]").setInputFiles({
    name: "bad.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("invalid-media-payload"),
  });
  await page.getByText(/Cannot decode/).waitFor({ timeout: 15000 });
  return { errorShown: "Cannot decode" };
});

// AT-01: Native codecs (H.264 MP4 + VP9 WebM) local import & uncalibrated pixel-space fallback (AT-08)
await record("AT-01/08", "Native H.264 MP4 and VP9 WebM local decode with pixel-space fallback", async () => {
  // H.264 MP4
  await page.locator("input[type=file]").setInputFiles("public/1.mp4");
  await page.waitForFunction(
    () => {
      const v = document.querySelector("video");
      return v && v.readyState >= 1 && v.duration > 6 && v.videoWidth > 0;
    },
    null,
    { timeout: 15000 },
  );
  const mp4Meta = await page.locator("video").evaluate((v) => ({
    duration: Number(v.duration.toFixed(3)),
    width: v.videoWidth,
    height: v.videoHeight,
  }));
  assert((await page.innerText("body")).includes("pixel space"));

  // VP9 WebM
  const webmPath = path.resolve("tests/agents/15/fixtures/synthetic-vp9.webm");
  assert(fs.existsSync(webmPath), "Missing synthetic-vp9.webm fixture");
  await page.locator("input[type=file]").setInputFiles(webmPath);
  await page.waitForFunction(
    () => {
      const v = document.querySelector("video");
      return v && v.readyState >= 1 && v.duration >= 0.9 && v.videoWidth === 480;
    },
    null,
    { timeout: 15000 },
  );
  const webmMeta = await page.locator("video").evaluate((v) => ({
    duration: Number(v.duration.toFixed(3)),
    width: v.videoWidth,
    height: v.videoHeight,
  }));
  return { mp4Meta, webmMeta };
});

// AT-05: Manual track addition & correction
await record("AT-05", "Manual track observation addition and replacement", async () => {
  page.once("dialog", (d) => d.accept("3,0.1,10,20,30,40"));
  await clickBtn("Add / correct box");
  await page.getByText("V-3 (1)").waitFor({ timeout: 10000 });

  // Invalid manual input should be rejected cleanly
  page.once("dialog", (d) => d.accept("0,-1,10,20,-5,40"));
  await clickBtn("Add / correct box");
  await page.getByText(/Invalid observation/).waitFor({ timeout: 10000 });
  return { manualTrack: "V-3 (1)", invalidRejected: true };
});

// AT-03: Actual CPU YOLOX-Nano ONNX inference in browser worker
await record("AT-03", "Actual CPU YOLOX-Nano ONNX worker inference on local video", async () => {
  await page.locator("input[type=file]").setInputFiles("public/0.mp4");
  await page.waitForFunction(
    () => {
      const v = document.querySelector("video");
      return v && v.readyState >= 1 && v.duration > 6;
    },
    null,
    { timeout: 15000 },
  );
  await page.getByLabel("Start", { exact: true }).fill("0");
  await page.getByLabel("End", { exact: true }).fill("0.3");
  await page.getByLabel("Hz", { exact: true }).fill("10");
  await clickBtn("Run analysis");
  await page.getByText(/YOLOX · \d+ detections/).first().waitFor({ timeout: 90000 });
  const body = await page.innerText("body");
  const match = body.match(/YOLOX · (\d+) detections/);
  assert(match, "Missing YOLOX completion message");
  await page.screenshot({ path: path.join(OUT_DIR, "upload-yolox.png") });
  return {
    yoloxDetections: Number(match[1]),
    workerAssetsSeen: [...workerAssetsSeen].sort(),
  };
});

// AT-24/25: Privacy network egress & memory stability across repeated source switches
await record("AT-24/25", "Zero third-party egress, privacy page and memory retention check", async () => {
  const heapSamplesMb = [];
  for (const clip of ["public/1.mp4", "public/2.mp4", "public/3.mp4", "public/0.mp4"]) {
    await page.locator("input[type=file]").setInputFiles(clip);
    await page.waitForTimeout(350);
    heapSamplesMb.push(Number(((await heapBytes()) / (1024 * 1024)).toFixed(2)));
  }
  const heapDeltaMb = Number((heapSamplesMb.at(-1) - heapSamplesMb[0]).toFixed(2));
  assert(
    heapDeltaMb < 150,
    `Excessive JS heap growth across source switches: +${heapDeltaMb} MB`,
  );

  await go("privacy");
  const privacyText = await page.innerText("body");
  assert(privacyText.includes("Video stays on this device"));
  assert(privacyText.includes("IndexedDB"));

  assert.deepEqual(networkViolations, [], `Network egress violations: ${networkViolations.join("; ")}`);
  assert.deepEqual(pageErrors, [], `Unhandled page errors: ${pageErrors.join("; ")}`);
  assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join("; ")}`);

  return {
    heapSamplesMb,
    heapDeltaMb,
    networkViolations: networkViolations.length,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
  };
});

await browser.close();

const passed = results.filter((r) => r.status === "PASS").length;
const failed = results.filter((r) => r.status === "FAIL").length;
const report = {
  timestamp: new Date().toISOString(),
  runnerCommit: gitSha(),
  commit: process.env.BUILD_SHA || gitSha(),
  webglDisabled: !!process.env.SOFTWARE_VIEW,
  baseUrl: BASE_URL,
  environment: {
    node: process.version,
    chromium: browserVersion,
    platform: `${os.platform()} ${os.release()} (${os.arch()})`,
    cpus: os.cpus().length,
    cpuModel: os.cpus()[0]?.model || "unknown",
    totalMemGb: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
  },
  summary: { total: results.length, passed, failed },
  results,
};

fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2) + "\n");
console.log(`\nQA E2E Matrix complete: ${passed}/${results.length} passed, ${failed} failed.`);
console.log(`Report written to: ${REPORT_PATH}`);
if (failed > 0) process.exit(1);
