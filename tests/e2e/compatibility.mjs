import { firefox, webkit } from "playwright";
import assert from "node:assert/strict";
const engine = process.env.BROWSER === "webkit" ? webkit : firefox;
const browser = await engine.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 768, height: 960 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(60000);
  const base = process.env.BASE_URL || "http://127.0.0.1:3323";
  await page.goto(base + "/workspace", { waitUntil: "networkidle" });
  const codecs = await page.evaluate(() => {
    const v = document.querySelector("video");
    return {
      mp4: v.canPlayType('video/mp4; codecs="avc1.42E01E"'),
      webm: v.canPlayType('video/webm; codecs="vp9"'),
      width: document.documentElement.scrollWidth,
      webcodecs: typeof VideoDecoder,
    };
  });
  console.log(engine.name(), browser.version(), codecs);
  await page
    .locator("input[type=file]")
    .first()
    .setInputFiles("tests/agents/15/fixtures/synthetic-vp9.webm");
  await page.waitForFunction(
    () => document.querySelector("video").videoWidth === 480,
  );
  await page.getByLabel("Detector", { exact: true }).selectOption("Color");
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  await page
    .getByText(/Color · \d+ detections/)
    .first()
    .waitFor();
  console.log(await page.locator("article p[role=status]").first().innerText());
  assert.deepEqual(errors, []);
  console.log("PASS local WebM import and color analysis");
} finally {
  await browser.close();
}
