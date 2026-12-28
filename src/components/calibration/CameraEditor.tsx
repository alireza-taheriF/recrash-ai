"use client";
import { useMemo, useState } from "react";
import type { Box, Ref } from "../../core/math";
import type { SurveyedReferencePoint } from "../../core/camera";
import { CalibrationPanel } from "./CalibrationPanel";
import type { useCamera } from "./useCamera";

export function CameraEditor({
  camera,
  points,
  rows,
  onApply,
}: {
  camera: ReturnType<typeof useCamera>;
  points: Ref;
  rows: Box[];
  onApply: (points: Ref) => void;
}) {
  const [draft, setDraft] = useState<SurveyedReferencePoint[]>();
  const refs = useMemo(
    () => points.map(([u, v, X, Y]) => ({ u, v, X, Y })),
    [points],
  );
  const contacts = useMemo(
    () =>
      rows.map(
        (b) =>
          [
            b.x + b.w / 2,
            b.y + b.h * (["red", "blue"].includes(b.label) ? 0.68 : 1),
          ] as const,
      ),
    [rows],
  );
  return (
    <article>
      <strong>
        Active geometry · {camera.result.provenance.replaceAll("_", " ")}
      </strong>
      {camera.gate && (
        <p>
          Camera screen · {camera.gate.classification.replaceAll("_", " ")} ·{" "}
          {camera.report.pairs ?? 0} sampled pairs.{" "}
          {camera.gate.metricAllowed
            ? "Verify the camera is fixed throughout. Sampling can miss motion."
            : "Metric outputs locked. Run analysis on a fixed, textured view. Jitter is not corrected."}
        </p>
      )}
      {!camera.canSample && (
        <p>
          Uncertainty unavailable for this calibration. Use a standard
          four-point fit to sample reference errors.
        </p>
      )}
      <details>
        <summary>Advanced calibration · preview and apply</summary>
        <p>
          Image coordinates use a 480 × {camera.size[1].toFixed(1)} analysis
          raster. Enter your own measurements. Initial pose and line values are
          illustrative assumptions. The preview affects measurements only after
          applying.
        </p>
        <button onClick={() => setDraft(refs)}>
          Copy current reference points
        </button>
        <CalibrationPanel
          points={draft ?? refs}
          onPointsChange={setDraft}
          imageSize={camera.size}
          queryPoints={contacts}
          motion={camera.gate}
          onApply={(config) => {
            camera.apply(config);
            onApply(config.mode === "surveyed_plane" ? config.points : []);
          }}
        />
      </details>
    </article>
  );
}
