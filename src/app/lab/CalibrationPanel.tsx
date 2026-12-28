"use client";
import type { Projector, Ref } from "../../core/math";
import { fmt } from "./format";

export function CalibrationPanel({
  points,
  project,
  calibrating,
  onStartPicking,
  onToggleReferences,
  onUpdatePoint,
}: {
  points: Ref;
  project: Projector;
  calibrating: boolean;
  onStartPicking: () => void;
  onToggleReferences: () => void;
  onUpdatePoint: (index: number, coordIndex: number, value: number) => void;
}) {
  return (
    <article>
      <h3>
        Road-plane calibration · {project ? "estimated meters" : "pixel space"}
      </h3>
      <button onClick={onStartPicking}>Pick four image points</button>{" "}
      <button onClick={onToggleReferences}>Toggle references</button>
      {calibrating && (
        <>
          <p>
            Click four road points on the footage. Enter known ground X and Y in
            meters. Use a fixed camera and a flat road.
          </p>
          {points.map((a, i) => (
            <div key={i}>
              {i + 1}　
              {a.map((v, j) => (
                <label key={j}>
                  {["u", "v", "X", "Y"][j]}{" "}
                  <input
                    type="number"
                    value={v}
                    onChange={(e) => onUpdatePoint(i, j, +e.target.value)}
                  />
                </label>
              ))}
            </div>
          ))}
          {project && project.diagnostics.mode==="surveyed_plane" && (
            <p>
              Normalized DLT · fit RMSE {fmt(project.diagnostics.rmsePx)} px /{" "}
              {fmt(project.diagnostics.rmseM)} m · condition ratio{" "}
              {fmt(project.diagnostics.condition)}. Fit error alone cannot independently verify accuracy.
            </p>
          )}
          {points.length === 4 && !project && "Geometry or camera support unavailable"}
        </>
      )}
    </article>
  );
}
