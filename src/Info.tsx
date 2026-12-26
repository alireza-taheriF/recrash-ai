import { useEffect, useState } from "react";
import { Box, calibrate, path, refs } from "./core/math";
export const names = [
  "Intersection collision",
  "Rear-end collision",
  "Lane-change sideswipe",
  "Emergency braking",
  "Occluded intersection",
  "Low-light collision",
];
export const about =
  "Alireza Taheri · M.Sc. Student in Artificial Intelligence, Shahrood University of Technology. With a background in psychology, machine learning and applied AI, Alireza studies computer vision, spatial reconstruction, simulation, uncertainty and human factors in transportation safety.";
export function save(name: string, data: Blob | string) {
  let a = document.createElement("a");
  a.href = URL.createObjectURL(
    typeof data === "string" ? new Blob([data]) : data,
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
export function Validation({ k, rows }: { k: number; rows: Box[] }) {
  let [truth, set] = useState<{ frames: [number, number[][]][] }>(),
    [bias, change] = useState(0);
  useEffect(() => {
    fetch("/truth" + k + ".json")
      .then((x) => x.json())
      .then(set);
  }, [k]);
  let f = calibrate(
    refs.map(([x, y, u, v], i) => [x + (i ? 0 : bias), y, u, v]),
  );
  let errors = [1, 2].flatMap((id) =>
    path(
      rows.filter((b) => b.id === id),
      f,
      0.16,
    ).flatMap((b) => {
      let frame = truth?.frames[Math.round(b.t * 20)];
      if (!frame || Math.abs(frame[0] - b.t) > 0.0001) return [];
      let [x, y] = frame[1][id - 1];
      return [[id, b.t, Math.hypot(x - b.X, y - b.Y)]];
    }),
  );
  let n = errors.length;
  return (
    <article>
      <h2>Position error · synthetic evaluation</h2>First reference offset{" "}
      {bias} px{" "}
      <input
        type="range"
        min="-30"
        max="30"
        value={bias}
        onChange={(e) => change(+e.target.value)}
      />
      {n ? (
        <>
          <h3>
            MAE {(errors.reduce((a, b) => a + b[2], 0) / n).toFixed(3)} m　 RMSE{" "}
            {Math.sqrt(errors.reduce((a, b) => a + b[2] ** 2, 0) / n).toFixed(
              3,
            )}{" "}
            m　 n = {n}
          </h3>
          <svg viewBox="0 0 640 100">
            {errors.map(([id, t, d], i) => (
              <circle
                key={i}
                cx={15 + t * 100}
                cy={95 - (90 * d) / Math.max(...errors.map((e) => e[2]), 0.01)}
                r="2"
                fill={id === 1 ? "#22d3ee" : "#ff674d"}
              />
            ))}
          </svg>
          <p>
            Radial error by time, 0–6 s. Vertical range 0–
            {Math.max(...errors.map((e) => e[2])).toFixed(2)} m. Color
            identifiers matched to synthetic centers at shared timestamps only.
            Misses excluded. Development scenes, no real-world accuracy claim.
          </p>
          <button
            onClick={() =>
              save("errors.csv", "id,time,error_m\n" + errors.join("\n"))
            }
          >
            Download errors CSV
          </button>
        </>
      ) : (
        "No matched samples"
      )}
    </article>
  );
}
export function Info({ route }: { route: string }) {
  return (
    <section>
      <h1>{route || "Reconstruction pipeline"}</h1>
      {route === "examples" ? (
        names.map((n, i) => (
          <article key={i}>
            <a href={"/workspace/" + i}>
              0{i + 1}　{n} ↗
            </a>
            <video controls preload="metadata" src={"/" + i + ".mp4"} />
            <p>
              Synthetic · 20 fps ·{" "}
              <a href={"/truth" + i + ".json"}>Ground truth JSON</a>
            </p>
          </article>
        ))
      ) : route === "privacy" ? (
        <article>
          Video stays on this device. Local save stores your source and
          measurements in IndexedDB until you delete them or clear site data. No
          analytics, facial or owner identification. Exports can contain private
          images.
        </article>
      ) : (
        <>
          <article>
            <h2>01　Observe</h2>How much motion can one fixed camera recover?
            Import a short, browser-decodable clip in the workspace. Run
            YOLOX-Nano on CPU or use the two-color detector for synthetic clips.
            The tracker associates nearest compatible boxes within a short time
            window. Crossings, camera motion and occlusion can break identity.
            Seek times approximate sample times, especially with variable frame
            rates.
          </article>
          <article>
            <h2>02　Project</h2>Enter four spread-out ground references in
            analysis pixels and meters. The projective mapping X = (au + bv + c)
            / (gu + hv + 1) and Y = (du + ev + f) / (gu + hv + 1) uses a linear
            solve. Four exact points give no independent residual check. Avoid
            extrapolation, slopes, distortion and camera movement. Ground
            contact uses box bottom center or 68% height for painted synthetic
            targets.
          </article>
          <article>
            <h2>03　Estimate</h2>Velocity uses endpoint displacement divided by
            elapsed time over a local window. Acceleration uses twice the
            difference in adjacent interval velocities divided by total
            duration. Wider windows suppress peaks. Distance minima between
            sampled proxies do not prove contact. Inspect{" "}
            <a href="/validation">synthetic validation</a> for measured errors.
          </article>
          <article>
            <h2>04　Test assumptions</h2>Seeded independent uniform
            perturbations of image references and boxes yield empirical speed
            quantiles. They omit systematic bias, time, identity and dimension
            errors. Stopping distance d = vτ + v²/(2μg) assumes straight motion,
            constant friction on level ground and g = 9.81 m/s². No force,
            injury or fault inference.
          </article>
          <article>
            <h2>Potential Research Contributions</h2>Study how error changes
            under perturbed calibration and how often synthetic targets
            disappear. Independent real-world testing remains essential.{" "}
            <a href="https://arxiv.org/abs/2107.08430">
              Ge et al., YOLOX, 2021
            </a>
          </article>
          <article>
            <h2>Independent research</h2>
            {about} The project explores affordable, transparent analysis with
            locally processed footage. Reconstruct the moment. Understand the
            impact.
          </article>
        </>
      )}
    </section>
  );
}
