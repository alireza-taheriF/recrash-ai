import { chromium } from "playwright";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
const browser = await chromium.launch({
  executablePath:
    process.env.CHROMIUM_PATH ||
    (existsSync("/usr/bin/chromium") ? "/usr/bin/chromium" : undefined),
  args: ["--no-sandbox", "--disable-gpu", "--disable-webgl"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const urls = new Set(),
      workers = new Set();
    const create = URL.createObjectURL,
      revoke = URL.revokeObjectURL;
    URL.createObjectURL = (blob) => {
      const url = create.call(URL, blob);
      if (blob instanceof File) urls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      urls.delete(url);
      revoke.call(URL, url);
    };
    window.Worker = class extends Worker {
      constructor(url, options) {
        super(url, options);
        if (String(url).endsWith("/worker.mjs")) workers.add(this);
      }
      terminate() {
        workers.delete(this);
        super.terminate();
      }
    };
    window.resources = () => ({ files: urls.size, workers: workers.size });
  });
  await page.goto(
    (process.env.BASE_URL || "http://localhost:3000") + "/workspace",
    { waitUntil: "networkidle", timeout: 90000 },
  );
  const load = async (name) =>
    page
      .locator("input[type=file]")
      .first()
      .setInputFiles("tests/agents/01/fixtures/" + name);
  await load("prores.mov");
  await page
    .getByText(/Cannot decode.*H.264 MP4 or VP9 WebM/)
    .first()
    .waitFor();
  console.log("02 PASS ProRes MOV rejected with transcoding advice");
  for (let i = 0; i < 6; i++) {
    await load(i % 2 ? "vfr.mp4" : "sample.webm");
    await page.waitForFunction(
      (vfr) => {
        const v = document.querySelector("video");
        return (
          v.readyState >= 2 && v.videoWidth === 160 && v.duration > 1.05 === vfr
        );
      },
      Boolean(i % 2),
    );
    await page.getByLabel("Detector", { exact: true }).selectOption("Color");
    await page
      .getByRole("button", { name: "Run analysis", exact: true })
      .click();
    await page
      .getByText(/Color · \d+ detections/)
      .first()
      .waitFor();
    assert.deepEqual(await page.evaluate(() => window.resources()), {
      files: 1,
      workers: 0,
    });
  }
  console.log(
    "24 PASS 6 imports + runs, one active file and zero detector workers after each",
  );
  console.log(
    "Indexed fixture",
    await page.locator("article p[role=status]").first().innerText(),
  );
  await page
    .getByText(/webcodecs.*VFR/)
    .first()
    .waitFor();
  await page.getByLabel("Rate", { exact: true }).selectOption("0.25");
  const times = await page.evaluate(async () => {
    const v = document.querySelector("video");
    const result = [];

    await new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Playback timeout")),
        15000,
      );
      const tick = (_, m) => {
        if (m.mediaTime >= 0.15 && m.mediaTime < 1.12) {
          v.pause();
          setTimeout(() => {
            result.push([
              m.mediaTime,
              Number(document.querySelector('[aria-label="Time"]').value),
              Number(
                document.querySelector("[data-scene-time]").dataset.sceneTime,
              ),
            ]);
            v.requestVideoFrameCallback(tick);
            v.play().catch(reject);
          }, 150);
        } else v.requestVideoFrameCallback(tick);
      };
      v.requestVideoFrameCallback(tick);
      v.addEventListener(
        "ended",
        () => {
          clearTimeout(timeout);
          resolve();
        },
        { once: true },
      );
      document.querySelector('[title="Play"]').click();
    });
    return result;
  });
  console.log("11 VFR [PTS, timeline, scene]", times);
  assert(times.length >= 3);
  assert(
    times.every(
      ([pts, t, s]) => Math.abs(pts - t) < 0.001 && Math.abs(pts - s) < 0.001,
    ),
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
