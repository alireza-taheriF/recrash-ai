import { chromium } from "playwright";
import assert from "node:assert/strict";
import fs from "node:fs";
let browser = await chromium.launch({
  executablePath: "/usr/bin/chromium",
  args: ["--no-sandbox"],
});
let page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("request", (req) => {
  if (
    /^https?:/.test(req.url()) &&
    (!req.url().startsWith("http://localhost:3000/") || req.method() !== "GET")
  )
    errors.push(req.url());
});
let go = async (path) => {
  assert(
    (
      await page.goto("http://localhost:3000/" + path, {
        waitUntil: "networkidle",
      })
    ).ok(),
  );
};
let click = (name) =>
  page.getByRole("button", { name, exact: true }).first().click();
let shot = (name) =>
  page.screenshot({ path: "docs/" + name + ".png", fullPage: true });
await go("examples");
assert(
  await page.evaluate(() =>
    [...document.querySelectorAll("video")].every((v) => v.duration > 6),
  ),
);
await go("demo");
for (let i = 0; i < 11; i++) await click("Next");
assert((await page.innerText("body")).includes("12/12"));
await go("workspace/0");
assert(
  Math.abs((await page.locator("video").evaluate((v) => v.currentTime)) - 2.6) <
    0.01,
);
await click("Closest approach");
await page.waitForTimeout(300);
await shot("closest");
await click("What if? Start here");
await shot("simulation");
await click("Toggle references");
await shot("calibration");
await click("Theme");
await shot("light");
await click("Run analysis");
await click("Cancel");
await page.getByText(/Cancelled/).waitFor();
await page
  .locator("input[type=file]")
  .setInputFiles({
    name: "bad.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("invalid"),
  });
await page.getByText(/Cannot decode/).waitFor();
await page.locator("input[type=file]").setInputFiles("public/1.mp4");
await page.waitForTimeout(500);
page.once("dialog", (d) => d.accept("3,0,10,20,30,40"));
await click("Add / correct box");
await page.getByText("V-3 (1)").waitFor();
assert((await page.innerText("body")).includes("pixel space"));
assert.equal(
  JSON.parse(fs.readFileSync("docs/analysis.json")).rows.length + 1,
  fs.readFileSync("docs/tracks.csv", "utf8").trim().split("\n").length,
);
assert.deepEqual(errors, []);
console.log("Checks passed");
await browser.close();
