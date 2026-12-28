import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
const base = process.env.BASE_URL || "http://127.0.0.1:3322";
const out = process.env.OUT_DIR || "/tmp/release";
await fs.mkdir(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox", "--disable-gpu", "--disable-webgl"],
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 },
  });
  const page = await context.newPage(),
    errors = [],
    network = [];
  page.setDefaultTimeout(90000);
  page.on("pageerror", (e) => errors.push(String(e)));
  context.on("request", (r) => {
    if (
      /^https?:/.test(r.url()) &&
      (new URL(r.url()).origin !== base || r.method() !== "GET")
    )
      network.push(r.method() + " " + new URL(r.url()).pathname);
  });
  page.on("response", (r) => {
    if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
  });
  const go = async (path) =>
    assert.equal(
      (
        await page.goto(base + path, { waitUntil: "domcontentloaded" })
      ).status(),
      200,
    );
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).first().click();
  await go("/workspace/0");
  await page
    .getByText(/Precomputed · color segmentation/)
    .first()
    .waitFor();
  const result = await page.evaluate(async () => {
    const results = {};
    await Promise.all(
      [
        "/",
        "/worker.mjs",
        "/nano.onnx",
        "/ort-wasm-simd-threaded.wasm",
        "/ort-wasm-simd-threaded.asyncify.wasm",
      ].map(async (path) => {
        const r = await fetch(path);
        const b = await r.arrayBuffer();
        results[path] = {
          status: r.status,
          bytes: b.byteLength,
          mime: r.headers.get("content-type"),
          csp: r.headers.get("content-security-policy"),
          sha256: Array.from(
            new Uint8Array(await crypto.subtle.digest("SHA-256", b)),
            (v) => v.toString(16).padStart(2, "0"),
          ).join(""),
        };
      }),
    );
    return results;
  });
  console.log("Assets", JSON.stringify(result));
  assert.equal(
    result["/nano.onnx"].sha256,
    "c789161ed43c8269fcd4e67c67eeeb4e80c622da2eb296a20bc6007bd18a0b7d",
  );
  for (const [path, r] of Object.entries(result)) {
    assert.equal(r.status, 200);
    if (path.endsWith(".wasm")) assert.match(r.mime, /application\/wasm/);
  }
  if (base.startsWith("https"))
    assert.match(result["/"].csp, /connect-src 'self'/);
  await page.getByText("Charts, 3D and recording", { exact: true }).click();
  for (const [type, signature] of [
    ["Speed SVG", "<svg"],
    ["Trajectory PNG", "PNG"],
    ["GLB", "glTF"],
  ]) {
    const pending = page.waitForEvent("download");
    await click(type);
    const blob = await fs.readFile(await (await pending).path());
    assert(blob.subarray(0, 150).includes(signature));
    console.log(type, blob.length);
  }
  await page.getByText("Observation playback and layout").click();
  await click("Last observation");
  await click("Reverse observations");
  await page.waitForFunction(
    () => +document.querySelector("[aria-label=Time]").value < 5.4,
  );
  await click("Stop reverse");
  await page.locator("input[type=file]").first().setInputFiles("public/0.mp4");
  await page.waitForFunction(
    () =>
      document.querySelector("video").src.startsWith("blob:") &&
      document.querySelector("video").readyState >= 2,
  );
  await page.getByLabel("CPU only").check();
  await page.getByLabel("End", { exact: true }).fill("0.3");
  await click("Run analysis");
  const msg = page.getByText(/YOLOX · \d+ detections/).first();
  await msg.waitFor();
  console.log(await msg.innerText());
  assert.match(await msg.innerText(), /cpu.*verified/i);
  const download=page.waitForEvent("download");
  await click("JSON");
  const report=JSON.parse(await fs.readFile(await (await download).path(),"utf8"));
  assert.equal(report.run.inference.executionProvider,"wasm");
  assert.equal(report.run.frames.length,3);
  assert.equal(report.unit,"px");
  console.log("Verified provider",report.run.inference.executionProvider);
  const pendingFile=page.waitForEvent("filechooser");
  await click("Import analysis JSON");
  await (await pendingFile).setFiles({name:"analysis.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(report))});
  await page.getByText(/Imported unverified measurements/).first().waitFor();
  console.log("Network violations", network, "Errors", errors);
  assert.deepEqual(network, []);
  assert.deepEqual(errors, []);
  await page.screenshot({ path: out + "/local-input.png" });
  await go("/demo");
  await page
    .getByText(/Precomputed · color segmentation/)
    .first()
    .waitFor();
  for (let i = 0; i < 11; i++) await click("Next");
  assert.match(await page.innerText("body"), /12\/12/);
  await click("Restart");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: out + "/mobile.png" });
  assert(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log("PASS release");
} finally {
  await browser.close();
}
