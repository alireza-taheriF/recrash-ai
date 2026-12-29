import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox", "--disable-webgl", "--disable-gpu"],
});
try {
  const page = await browser.newPage();
  await page.goto(
    (process.env.BASE_URL || "http://localhost:3000") + "/workspace",
    { waitUntil: "networkidle" },
  );
  await page.locator("input[type=file]").first().setInputFiles("public/0.mp4");
  await page.waitForFunction(
    () =>
      document.querySelector("video")?.src.startsWith("blob:") &&
      document.querySelector("video").readyState >= 2,
  );
  await page.getByLabel("CPU only").check();
  await page.getByLabel("Hz", { exact: true }).fill("2");
  await page.getByRole("button", { name: "Run analysis", exact: true }).click();
  const result = page.getByText(/YOLOX · \d+ detections/).first();
  await result.waitFor({ timeout: 90000 });
  const text = await result.innerText();
  console.log(text);
  assert(Number(text.match(/YOLOX · (\d+) detections/)?.[1]) > 0);
} finally {
  await browser.close();
}
