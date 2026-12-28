import { chromium } from "playwright";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
  args: ["--no-sandbox", "--disable-gpu","--disable-webgl"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto(
    new URL("/workspace/0", process.env.BASE_URL || "http://localhost:3000")
      .href,
    { timeout: 120000, waitUntil: "domcontentloaded" },
  );
  await page
    .getByText("Precomputed · color segmentation", { exact: false })
    .first()
    .waitFor();
  await page.getByRole("button", { name: /Open track editor/ }).click();
  await click("Load current");
  const x = page.getByLabel("Observation x", { exact: true });
  const amendedX = Number(await x.inputValue()) + 1;
  await x.fill(String(amendedX));
  await click("Correct");
  await page.getByText(/current sample: corrected/).waitFor();
  await page.getByLabel("New track name").fill("Lead car");
  await click("Rename");
  await click("Save locally");
  await page
    .getByText(/Saved locally/)
    .first()
    .waitFor();
  await click("Undo (2)");
  await click("Restore");
  await page
    .getByText(/Restored local tracks/)
    .first()
    .waitFor();
  await page.getByText(/Selected V-.*Lead car/).waitFor();
  const waiting = page.waitForEvent("download");
  await click("JSON");
  const report = JSON.parse(
    await readFile(await (await waiting).path(), "utf8"),
  );
  const audit = report.session.trackAudit;
  assert.deepEqual(
    audit.operations.map((o) => o.operation.type),
    ["correct", "rename"],
  );
  const correction = audit.operations[0].operation;
  const original =
    audit.baseRows[Number(correction.observationId.split("-")[1]) - 1];
  assert.equal(original.x + 1, amendedX);
  assert.equal(
    report.rows.find((r) => r.id === original.id && r.t === original.t).x,
    amendedX,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: corrected actual sample, renamed, undid, restored and verified JSON audit",
  );
} finally {
  await browser.close();
}
