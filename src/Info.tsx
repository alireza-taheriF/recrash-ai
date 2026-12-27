import { useEffect, useMemo, useState } from "react";
import type { Box } from "./core/math";
import { evaluatePaintedTracks, type TruthFrame } from "./core/evaluation";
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
  const [truth, set] = useState<{ k: number; frames: TruthFrame[] } | null>();
  const [bias, change] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/truth" + k + ".json", { signal: controller.signal })
      .then((x) => {
        if (!x.ok) throw Error();
        return x.json();
      })
      .then(({ frames }) => set({ k, frames }))
      .catch(() => {
        if (!controller.signal.aborted) set(null);
      });
    return () => controller.abort();
  }, [k]);
  const result = useMemo(
    () =>
      truth?.k === k ? evaluatePaintedTracks(rows, truth.frames, bias) : null,
    [truth, k, rows, bias],
  );
  if (truth === null) return <article>Reference data unavailable.</article>;
  if (truth?.k !== k) return <article>Loading reference data…</article>;
  const errors = result?.errors ?? [];
  const scale = Math.max(...errors.map((e) => e[2]), 0.01);
  return (
    <article>
      <h2>Position error · synthetic evaluation</h2>First reference offset{" "}
      {bias} px{" "}
      <input
        aria-label="First reference horizontal offset in pixels"
        type="range"
        min="-30"
        max="30"
        value={bias}
        onChange={(e) => change(+e.target.value)}
      />
      {result ? (
        <p>
          {result.matched} matched of {result.total} eligible target samples ·{" "}
          {result.missing} missing · {result.excluded} input rows excluded
        </p>
      ) : (
        <p>Invalid calibration. Adjust the reference offset.</p>
      )}
      <p>
        10 Hz over the full clip, including off-screen targets. Each blue ID 1
        or red ID 2 sample uses the first valid projection within 0.1 ms of its
        reference time. Unmatched inputs and duplicates are excluded. Only
        matched samples contribute to errors.
      </p>
      {result && result.mae !== null && result.rmse !== null ? (
        <>
          <h3>
            MAE {result.mae.toFixed(3)} m　 RMSE {result.rmse.toFixed(3)} m　 n
            = {result.matched}
          </h3>
          <svg viewBox="0 0 640 100">
            {errors.map(([id, t, d], i) => (
              <circle
                key={i}
                cx={15 + t * 100}
                cy={95 - (90 * d) / scale}
                r="2"
                fill={id === 1 ? "#22d3ee" : "#ff674d"}
              />
            ))}
          </svg>
          <p>
            Radial error by time, 0–6 s. Vertical range 0–
            {scale.toFixed(2)} m. Development scenes, no real-world accuracy
            claim.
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
            YOLOX observations use Hungarian assignment with predicted centers
            and box overlap. Tracks expire after 0.6 seconds. Painted targets
            use color IDs. Crossings, camera motion and occlusion can break
            identity. Seek times approximate sample times, especially with
            variable frame rates.
          </article>
          <article>
            <h2>02　Project</h2>Enter four spread-out ground references in
            analysis pixels and meters. The projective mapping X = (au + bv + c)
            / (gu + hv + 1) and Y = (du + ev + f) / (gu + hv + 1) uses
            normalized DLT with singular value decomposition. Four exact points
            give no independent residual check. Avoid extrapolation, slopes,
            distortion and camera movement. Ground contact uses box bottom
            center or 68% height for painted synthetic targets.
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
