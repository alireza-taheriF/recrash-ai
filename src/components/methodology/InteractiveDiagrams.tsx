"use client";

import { useMemo, useState } from "react";
import { calibrate, path, stop, type Box } from "../../core/math";

const fmt = (n: number, digits = 2) =>
  Number.isFinite(n) ? n.toFixed(digits) : "—";

/** Synthetic camera model from METHODOLOGY.md: u = 240 + 13X - 7.5Y, v = 135 + 5X + 9Y */
function projectSyntheticRoad(X: number, Y: number): [number, number] {
  return [240 + 13 * X - 7.5 * Y, 135 + 5 * X + 9 * Y];
}

/**
 * Computes real calibration sensitivity metrics using src/core/calibration.ts
 * for a square reference layout of half-span `spanM` meters and a query point
 * at `(queryDistanceM, 0)` under deterministic +/-1 px corner perturbation.
 */
export function evaluateReferenceSpreadDemo(
  spanM: number,
  queryDistanceM: number,
) {
  const nominalCorners: [number, number][] = [
    [-spanM, -spanM],
    [spanM, -spanM],
    [spanM, spanM],
    [-spanM, spanM],
  ];
  const nominalRefs = nominalCorners.map(([X, Y]) => [
    ...projectSyntheticRoad(X, Y),
    X,
    Y,
  ]);
  const nominalProj = calibrate(nominalRefs);

  // Apply deterministic +/- 1 px perturbation to the four image corners.
  const deltas: [number, number][] = [
    [1, -1],
    [-1, 1],
    [1, 1],
    [-1, -1],
  ];
  const perturbedRefs = nominalRefs.map(([u, v, X, Y], idx) => [
    u + deltas[idx][0],
    v + deltas[idx][1],
    X,
    Y,
  ]);
  const perturbedProj = calibrate(perturbedRefs);

  const [uQ, vQ] = projectSyntheticRoad(queryDistanceM, 0);
  const [xNom, yNom] = nominalProj ? nominalProj(uQ, vQ) : [NaN, NaN];
  const [xPert, yPert] = perturbedProj ? perturbedProj(uQ, vQ) : [NaN, NaN];
  const radialShiftM =
    Number.isFinite(xNom) && Number.isFinite(xPert)
      ? Math.hypot(xPert - xNom, yPert - yNom)
      : NaN;

  return {
    spanM,
    queryDistanceM,
    insideHull: Math.abs(queryDistanceM) <= spanM,
    condition: nominalProj?.diagnostics.condition ?? NaN,
    radialShiftM,
    nominalPoint: [xNom, yNom] as [number, number],
    perturbedPoint: [xPert, yPert] as [number, number],
  };
}

/**
 * Evaluates speed estimation on a deterministic decelerating track using the
 * actual path() implementation to show the window-width vs. noise trade-off.
 */
export function evaluateDerivativeWindowDemo(
  noisePx: number,
  wideWindow: boolean,
) {
  const hz = 10;
  const gap = 1.55 / hz;
  const nominalRefs = [
    [-8, -8],
    [8, -8],
    [8, 8],
    [-8, 8],
  ].map(([X, Y]) => [...projectSyntheticRoad(X, Y), X, Y]);
  const project = calibrate(nominalRefs);

  // Deterministic LCG for reproducible diagram noise.
  let seed = 1337;
  const jitter = () =>
    (((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) -
      0.5) *
    2 *
    noisePx;

  const cleanRows: Box[] = [];
  const noisyRows: Box[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / hz;
    // Constant acceleration: X(t) = -8 + 10 t - 1.5 t^2 => true speed = 10 - 3 t (m/s)
    const X = -8 + 10 * t - 1.5 * t * t;
    const Y = 0;
    const [u, v] = projectSyntheticRoad(X, Y);
    cleanRows.push({ id: 1, t, x: u - 10, y: v - 10, w: 20, h: 10, label: "car" });
    noisyRows.push({
      id: 1,
      t,
      x: u - 10 + jitter(),
      y: v - 10 + jitter(),
      w: 20,
      h: 10,
      label: "car",
    });
  }

  const cleanPath = path(cleanRows, project, gap, wideWindow);
  const noisyPath = path(noisyRows, project, gap, wideWindow);

  const pairs = cleanPath
    .map((c, i) => ({
      t: c.t,
      trueSpeed: Math.max(0, 10 - 3 * c.t),
      cleanSpeed: c.speed,
      noisySpeed: noisyPath[i]?.speed ?? NaN,
    }))
    .filter((p) => Number.isFinite(p.noisySpeed));

  const maeSpeed =
    pairs.reduce((sum, p) => sum + Math.abs(p.noisySpeed - p.trueSpeed), 0) /
    Math.max(1, pairs.length);

  return { pairs, maeSpeed };
}

export function InteractiveDiagrams() {
  const [spanM, setSpanM] = useState(6);
  const [queryDistanceM, setQueryDistanceM] = useState(10);
  const [noisePx, setNoisePx] = useState(1.5);
  const [wideWindow, setWideWindow] = useState(true);
  const [speedMs, setSpeedMs] = useState(15);
  const [delaySec, setDelaySec] = useState(0.8);
  const [frictionMu, setFrictionMu] = useState(0.65);

  const spreadResult = useMemo(
    () => evaluateReferenceSpreadDemo(spanM, queryDistanceM),
    [spanM, queryDistanceM],
  );

  const windowResult = useMemo(
    () => evaluateDerivativeWindowDemo(noisePx, wideWindow),
    [noisePx, wideWindow],
  );

  const brakingCurve = useMemo(() => {
    const stopDist = stop(speedMs, delaySec, frictionMu);
    const reactionDist = speedMs * delaySec;
    const brakingDist = Math.max(0, stopDist - reactionDist);
    const tStop = delaySec + speedMs / (9.81 * frictionMu);
    const maxT = Math.max(4, Math.ceil(tStop));
    const samples = Array.from({ length: 41 }, (_, i) => {
      const t = (i / 40) * maxT;
      return { t, d: stop(speedMs, delaySec, frictionMu, t) };
    });
    return { stopDist, reactionDist, brakingDist, tStop, maxT, samples };
  }, [speedMs, delaySec, frictionMu]);

  // Coordinate mapping for Diagram 1 (-16..16 m -> SVG 20..300)
  const mapX = (x: number) => 160 + (x / 16) * 130;
  const mapY = (y: number) => 90 - (y / 12) * 70;

  return (
    <div aria-label="Interactive methodology diagrams">
      <figure>
        <figcaption>
          <strong>Diagram 1 · Reference spread vs. extrapolation error</strong>{" "}
          (live normalized DLT with ±1 px corner perturbation)
        </figcaption>
        <div className="bar">
          <label>
            Reference half-span {spanM} m
            <input
              aria-label="Reference half-span in meters"
              type="range"
              min="2"
              max="10"
              step="1"
              value={spanM}
              onChange={(e) => setSpanM(+e.target.value)}
            />
          </label>
          <label>
            Target distance {queryDistanceM} m
            <input
              aria-label="Target distance from origin in meters"
              type="range"
              min="0"
              max="14"
              step="1"
              value={queryDistanceM}
              onChange={(e) => setQueryDistanceM(+e.target.value)}
            />
          </label>
        </div>
        <svg
          viewBox="0 0 320 180"
          role="img"
          aria-labelledby="diag1-title diag1-desc"
        >
          <title id="diag1-title">
            Road-plane reference hull and perturbed projection shift
          </title>
          <desc id="diag1-desc">
            Shows the four surveyed reference corners forming a square of
            half-span {spanM} meters and the radial shift of a target at{" "}
            {queryDistanceM} meters under 1 pixel corner error.
          </desc>
          <rect x="0" y="0" width="320" height="180" fill="#0b1320" rx="8" />
          <rect
            x={mapX(-spanM)}
            y={mapY(spanM)}
            width={mapX(spanM) - mapX(-spanM)}
            height={mapY(-spanM) - mapY(spanM)}
            fill="#38bdf822"
            stroke="#38bdf8"
            strokeWidth="1.5"
          />
          {[
            [-spanM, -spanM],
            [spanM, -spanM],
            [spanM, spanM],
            [-spanM, spanM],
          ].map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={mapX(cx)}
              cy={mapY(cy)}
              r="4"
              fill="#38bdf8"
            />
          ))}
          <circle
            cx={mapX(spreadResult.nominalPoint[0])}
            cy={mapY(spreadResult.nominalPoint[1])}
            r="4.5"
            fill="#35cd99"
          />
          {Number.isFinite(spreadResult.perturbedPoint[0]) && (
            <>
              <line
                x1={mapX(spreadResult.nominalPoint[0])}
                y1={mapY(spreadResult.nominalPoint[1])}
                x2={mapX(spreadResult.perturbedPoint[0])}
                y2={mapY(spreadResult.perturbedPoint[1])}
                stroke="#fb7185"
                strokeWidth="2"
              />
              <circle
                cx={mapX(spreadResult.perturbedPoint[0])}
                cy={mapY(spreadResult.perturbedPoint[1])}
                r="4"
                fill="#fb7185"
              />
            </>
          )}
        </svg>
        <p>
          Region: {spreadResult.insideHull ? "Inside reference hull" : "Extrapolated outside hull"} ·
          Condition ratio {fmt(spreadResult.condition)} · Radial shift under ±1 px corner error:{" "}
          <strong>{fmt(spreadResult.radialShiftM, 3)} m</strong>.
        </p>
      </figure>

      <figure>
        <figcaption>
          <strong>Diagram 2 · Derivative window vs. image noise</strong>{" "}
          (live local divided differences on a decelerating 10 Hz track)
        </figcaption>
        <div className="bar">
          <label>
            Pixel noise ±{fmt(noisePx, 1)} px
            <input
              aria-label="Simulated image pixel noise"
              type="range"
              min="0"
              max="4"
              step="0.5"
              value={noisePx}
              onChange={(e) => setNoisePx(+e.target.value)}
            />
          </label>
          <button
            type="button"
            className={wideWindow ? "active" : ""}
            onClick={() => setWideWindow(!wideWindow)}
          >
            Window: {wideWindow ? "Wide (±3 samples)" : "Short (±1 sample)"}
          </button>
        </div>
        <svg
          viewBox="0 0 320 140"
          role="img"
          aria-labelledby="diag2-title diag2-desc"
        >
          <title id="diag2-title">
            True speed versus noisy divided-difference speed estimate
          </title>
          <desc id="diag2-desc">
            Plots true speed from 10 to 4 meters per second alongside the noisy
            estimate using a {wideWindow ? "wide" : "short"} window.
          </desc>
          <rect x="0" y="0" width="320" height="140" fill="#0b1320" rx="8" />
          <polyline
            fill="none"
            stroke="#35cd99"
            strokeWidth="2"
            points={windowResult.pairs
              .map((p) => `${20 + (p.t / 2) * 280},${125 - (p.trueSpeed / 14) * 105}`)
              .join(" ")}
          />
          <polyline
            fill="none"
            stroke="#38bdf8"
            strokeWidth="2"
            points={windowResult.pairs
              .map(
                (p) =>
                  `${20 + (p.t / 2) * 280},${Math.max(10, Math.min(130, 125 - (p.noisySpeed / 14) * 105))}`,
              )
              .join(" ")}
          />
        </svg>
        <p>
          Green: true speed (m/s). Blue: estimated speed. Mean absolute speed error:{" "}
          <strong>{fmt(windowResult.maeSpeed, 3)} m/s</strong>. Wider windows damp pixel noise but smooth sharp peaks.
        </p>
      </figure>

      <figure>
        <figcaption>
          <strong>Diagram 3 · Counterfactual straight-line braking envelope</strong>{" "}
          (live stop() calculation, counterfactual assumption only)
        </figcaption>
        <div className="bar">
          <label>
            Speed {speedMs} m/s
            <input
              aria-label="Assumed initial speed in meters per second"
              type="range"
              min="5"
              max="30"
              step="1"
              value={speedMs}
              onChange={(e) => setSpeedMs(+e.target.value)}
            />
          </label>
          <label>
            Delay {fmt(delaySec, 2)} s
            <input
              aria-label="Assumed reaction delay in seconds"
              type="range"
              min="0.1"
              max="2.0"
              step="0.05"
              value={delaySec}
              onChange={(e) => setDelaySec(+e.target.value)}
            />
          </label>
          <label>
            Friction μ {fmt(frictionMu, 2)}
            <input
              aria-label="Assumed road friction coefficient"
              type="range"
              min="0.2"
              max="1.0"
              step="0.05"
              value={frictionMu}
              onChange={(e) => setFrictionMu(+e.target.value)}
            />
          </label>
        </div>
        <svg
          viewBox="0 0 320 140"
          role="img"
          aria-labelledby="diag3-title diag3-desc"
        >
          <title id="diag3-title">
            Counterfactual stopping distance over elapsed time
          </title>
          <desc id="diag3-desc">
            Travel distance curve with {fmt(brakingCurve.reactionDist)} meters during reaction delay and {fmt(brakingCurve.brakingDist)} meters during braking, totaling {fmt(brakingCurve.stopDist)} meters.
          </desc>
          <rect x="0" y="0" width="320" height="140" fill="#0b1320" rx="8" />
          <line
            x1={20 + (delaySec / brakingCurve.maxT) * 280}
            y1="15"
            x2={20 + (delaySec / brakingCurve.maxT) * 280}
            y2="125"
            stroke="#fb7185"
            strokeDasharray="4 3"
          />
          <polyline
            fill="none"
            stroke="#a78bfa"
            strokeWidth="2.2"
            points={brakingCurve.samples
              .map(
                (s) =>
                  `${20 + (s.t / brakingCurve.maxT) * 280},${125 - (s.d / Math.max(1, brakingCurve.stopDist)) * 105}`,
              )
              .join(" ")}
          />
        </svg>
        <p>
          Reaction travel {fmt(brakingCurve.reactionDist)} m + braking travel{" "}
          {fmt(brakingCurve.brakingDist)} m ={" "}
          <strong>{fmt(brakingCurve.stopDist)} m</strong> total stopping distance
          (stop time {fmt(brakingCurve.tStop)} s, g = 9.81 m/s²). Counterfactual model only — never infers driver reaction or fault.
        </p>
      </figure>
    </div>
  );
}
