import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 940 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto((process.env.BASE_URL || "http://localhost:3000") + "/demo", {
    waitUntil: "networkidle",
    timeout: 90000,
  });
  const bar = page.locator(".lab > article.bar").first();
  await page
    .getByText(/Precomputed · color segmentation/)
    .first()
    .waitFor();
  const encoder = spawn(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-f",
      "image2pipe",
      "-framerate",
      "8",
      "-i",
      "-",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-pix_fmt",
      "yuv420p",
      "-preset",
      "veryfast",
      "-movflags",
      "faststart",
      process.env.MOVIE || "/tmp/recrash-guide.mp4",
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  const done = once(encoder, "close");
  try {
    const start = Date.now();
    let index = 0,
      stage = 0;
    await page.getByRole("button", { name: "Auto guide", exact: true }).click();
    while (Date.now() - start < 113000) {
      const next = Number((await bar.innerText()).split("/")[0]);
      if (next !== stage) {
        console.log(next, Date.now() - start);
        assert.equal(next, stage + 1);
        stage = next;
        if (stage === 7 || stage === 8)
          await page
            .getByText("Uncertainty · estimated speed", { exact: true })
            .scrollIntoViewIfNeeded();
        if (stage === 10)
          await page
            .getByRole("button", { name: "Download errors CSV" })
            .scrollIntoViewIfNeeded();
        if (stage === 11) await page.evaluate(() => window.scrollBy(0, 420));
        if ([9, 12].includes(stage))
          await page.evaluate(() => window.scrollTo(0, 0));
      }
      const frame = await page.screenshot({
        type: "jpeg",
        quality: 86,
        timeout: 15000,
      });
      const target = Math.min(
        904,
        Math.ceil(((Date.now() - start) * 8) / 1000),
      );
      while (index < target) {
        if (!encoder.stdin.write(frame)) await once(encoder.stdin, "drain");
        index++;
      }
      if (stage === 12 && index >= 836) break;
      await page.waitForTimeout(70);
    }
    assert.equal(stage, 12);
    assert.deepEqual(errors, []);
    console.log("Guide complete", index / 8, "seconds");
  } finally {
    encoder.stdin.end();
    const [code] = await done;
    assert.equal(code, 0);
  }
} finally {
  await browser.close();
}
