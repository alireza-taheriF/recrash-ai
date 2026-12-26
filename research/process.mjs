import { detect } from "../src/core/color.mjs";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
for (let k = 0; k < 6; k++) {
  let data = spawnSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      "public/" + k + ".mp4",
      "-vf",
      "scale=480:270",
      "-pix_fmt",
      "rgba",
      "-f",
      "rawvideo",
      "-",
    ],
    { maxBuffer: 80000000 },
  ).stdout;
  let rows = [],
    size = 480 * 270 * 4;
  for (let n = 0; n * size < data.length; n += 2)
    for (let b of detect(data.subarray(n * size, (n + 1) * size), 480, 270))
      rows.push({ ...b, t: n / 20 });
  console.log(
    k,
    rows.length,
    rows.filter((b) => b.t === 2.5),
  );
  writeFileSync("public/run" + k + ".json", JSON.stringify(rows));
}
