import { chromium } from "playwright";
import { spawn } from "node:child_process";
let browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
let page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
let go = (s) =>
  page.goto("http://localhost:3000/" + s, { waitUntil: "networkidle" });
await go("");
let ff = spawn(
  "ffmpeg",
  [
    "-y",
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
    "2",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    "veryfast",
    "-movflags",
    "faststart",
    "docs/walkthrough.mp4",
  ],
  { stdio: ["pipe", "inherit", "inherit"] },
);
let capture = (async () => {
  let start = Date.now();
  for (let i = 0; i < 800; i++) {
    await page.waitForTimeout(Math.max(0, start + i * 125 - Date.now()));
    ff.stdin.write(
      await page.screenshot({ type: "jpeg", quality: 85, timeout: 5000 }),
    );
  }
  ff.stdin.end();
})();
let wait = (t) => page.waitForTimeout(t * 1000),
  click = (name) =>
    page
      .getByRole("button", { name, exact: true })
      .first()
      .click({ timeout: 3000 });
try {
  await wait(3);
  await click("Play");
  await wait(4);
  await go("demo");
  for (let i = 0; i < 11; i++) {
    await wait(5);
    await click("Next");
    if (i === 2) await click("Play");
    if (i === 4) {
      let r = await page.locator(".scene svg").boundingBox();
      await page.mouse.move(r.x + 150, r.y + 150);
      await page.mouse.down();
      await page.mouse.move(r.x + 350, r.y + 180, { steps: 45 });
      await page.mouse.up();
    }
    if (i === 6 || i === 8) await page.mouse.wheel(0, 420);
    if (i === 9) await page.mouse.wheel(0, -700);
  }
  await go("workspace");
  await click("Re-run Analysis From Video");
  await wait(9);
  await page.mouse.wheel(0, 580);
  await wait(5);
  await go("validation");
  await page.mouse.wheel(0, 510);
  await wait(6);
  await go("methodology");
} catch (e) {
  console.log(e);
}
await capture;
await browser.close();
