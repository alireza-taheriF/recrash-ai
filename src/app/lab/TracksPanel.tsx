"use client";
import { color } from "../../Scene";
import type { Point } from "../../core/math";
import { fmt } from "./format";

export function TracksPanel({
  paths,
  selectedTrackId,
  selectedObservation,
  track,
  unit,
  engine,
  actualHz,
  smooth,
  time,
  duration,
  closest,
  onSelectTrack,
  onToggleSmooth,
  onEditObservation,
}: {
  paths: Point[][];
  selectedTrackId: number;
  selectedObservation: Point | undefined;
  track: Point[];
  unit: "m" | "px";
  engine: string;
  actualHz: number;
  smooth: boolean;
  time: number;
  duration: number;
  closest?: { t: number; d: number };
  onSelectTrack: (id: number) => void;
  onToggleSmooth: () => void;
  onEditObservation: () => void;
}) {
  const safeDuration = duration > 0 ? duration : 1;
  const peakSpeed = Math.max(0.1, ...track.map((p) => p.speed || 0));
  return (
    <article>
      <h3>Vehicle tracks · {unit}</h3>
      {paths.map((a) =>
        a.length ? (
          <button
            key={a[0].id}
            className={selectedTrackId === a[0].id ? "active" : ""}
            onClick={() => onSelectTrack(a[0].id)}
          >
            V-{a[0].id} ({a.length})
          </button>
        ) : null,
      )}
      <p>
        Evidence · {engine} · {actualHz} Hz
      </p>
      <p>
        {selectedObservation
          ? selectedObservation.label +
            (selectedObservation.score
              ? " · detector " + fmt(selectedObservation.score)
              : "") +
            " · " +
            fmt(selectedObservation.X) +
            ", " +
            fmt(selectedObservation.Y) +
            " · speed " +
            fmt(selectedObservation.speed) +
            " " +
            unit +
            "/s · acceleration " +
            fmt(selectedObservation.acc) +
            " " +
            unit +
            "/s²"
          : "Observation unavailable"}
      </p>
      <button onClick={onToggleSmooth}>
        {smooth ? "Wide" : "Short"} derivative window
      </button>{" "}
      <button onClick={onEditObservation}>Add / correct box</button>
      <svg viewBox="0 0 360 95">
        {track.map(
          (a) =>
            isFinite(a.speed) && (
              <circle
                key={a.t}
                cx={(a.t / safeDuration) * 354 + 3}
                cy={90 - (85 * a.speed) / peakSpeed}
                r="2"
                fill={color(selectedTrackId)}
              />
            ),
        )}
        <path d={"M" + (time / safeDuration) * 354 + " 0v95"} stroke="#ff6677" />
      </svg>
      Speed · 0 to {fmt(duration)} s
      <p>
        First pair minimum {fmt(closest?.d ?? NaN)} {unit} · sampled proxies
        only, contact unconfirmed.
      </p>
    </article>
  );
}
