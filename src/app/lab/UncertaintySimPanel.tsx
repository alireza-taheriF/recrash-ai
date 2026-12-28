"use client";
import { type Point, stop } from "../../core/math";
import type { UncertaintyConfig } from "../../types/session";
import { fmt } from "./format";

export function UncertaintySimPanel({
  uncertainty,
  interval,
  unit,
  canStartSim,
  simActive,
  simOrigin,
  simSpeed,
  simDelay,
  simMu,
  onChangeUncertainty,
  onStartSim,
  onChangeSimSpeed,
  onChangeSimDelay,
  onChangeSimMu,
  onResetSim,
}: {
  uncertainty: UncertaintyConfig;
  interval: number[];
  unit: "m" | "px";
  canStartSim: boolean;
  simActive: boolean;
  simOrigin?: Point;
  simSpeed: number;
  simDelay: number;
  simMu: number;
  onChangeUncertainty: (patch: Partial<UncertaintyConfig>) => void;
  onStartSim: () => void;
  onChangeSimSpeed: (speed: number) => void;
  onChangeSimDelay: (delay: number) => void;
  onChangeSimMu: (mu: number) => void;
  onResetSim: () => void;
}) {
  return (
    <article>
      <h3>Uncertainty · estimated speed</h3>
      <label>
        Pixel σ {uncertainty.noise}
        <input
          type="range"
          min="0"
          max="8"
          step=".25"
          value={uncertainty.noise}
          onChange={(e) => onChangeUncertainty({ noise: +e.target.value })}
        />
      </label>
      Seed{" "}
      <input
        type="number"
        value={uncertainty.seed}
        onChange={(e) => onChangeUncertainty({ seed: Math.trunc(+e.target.value) })}
      />{" "}
      Samples{" "}
      <input
        type="number"
        min={10}
        max={1000}
        value={uncertainty.samples}
        onChange={(e) =>
          onChangeUncertainty({
            samples: Math.max(10, Math.min(1000, Math.trunc(+e.target.value))),
          })
        }
      />
      <p>
        Empirical 5–95% ·{" "}
        {interval.length
          ? interval.slice(0, 2).map(fmt).join(" – ") +
            " " +
            unit +
            "/s · rejected " +
            interval[2]
          : "Pause on a track"}
      </p>
      <button disabled={!canStartSim} onClick={onStartSim}>
        What if? Start here
      </button>
      {simActive && simOrigin && (
        <>
          <p>
            Simulated straight braking · scrub forward from {fmt(simOrigin.t)} s
          </p>
          {(
            [
              ["Speed", simSpeed, onChangeSimSpeed, 50],
              ["Delay", simDelay, onChangeSimDelay, 3],
              ["Friction", simMu, onChangeSimMu, 1],
            ] as const
          ).map(([label, value, setter, max]) => (
            <label key={label}>
              {label} {fmt(value)}
              <input
                type="range"
                min=".05"
                max={max}
                step=".05"
                value={value}
                onChange={(e) => setter(+e.target.value)}
              />
            </label>
          ))}
          Stopping distance {fmt(stop(simSpeed, simDelay, simMu))} m{" "}
          <button onClick={onResetSim}>Reset</button>
        </>
      )}
    </article>
  );
}
