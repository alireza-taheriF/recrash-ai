"use client";
import { useEffect, useMemo, useState } from "react";
import type { Point } from "../../core/math";

export function SampleTransport({
  paths,
  time,
  rate,
  playing,
  onPause,
  onSeek,
  split,
  setSplit,
}: {
  paths: Point[][];
  time: number;
  rate: number;
  playing: boolean;
  onPause: () => void;
  onSeek: (t: number) => void;
  split: number;
  setSplit: (n: number) => void;
}) {
  const times = useMemo(
    () =>
      Array.from(new Set(paths.flatMap((path) => path.map((p) => p.t)))).sort(
        (a, b) => a - b,
      ),
    [paths],
  );
  const [reverse, setReverse] = useState(false);
  const [loop, setLoop] = useState(false);
  const [bounds, setBounds] = useState<[number, number]>([0, Infinity]);
  const start = Math.max(bounds[0], times[0] ?? 0),
    end = Math.min(bounds[1], times.at(-1) ?? 0);
  const prev = times.findLast((t) => t < time - 0.0001 && t >= start);
  useEffect(() => {
    setReverse(false);
    setBounds([0, Infinity]);
    setLoop(false);
  }, [times]);
  useEffect(() => {
    if (playing) {
      setReverse(false);
      if (loop && end > start && (time >= end || time < start)) onSeek(start);
      return;
    }
    if (!reverse) return;
    if (prev == null && !loop) {
      setReverse(false);
      return;
    }
    const timer = setTimeout(
      () => onSeek(prev ?? end),
      Math.max(32, (prev == null ? 100 : (time - prev) * 1000) / rate),
    );
    return () => clearTimeout(timer);
  }, [time, playing, reverse, loop, start, end, rate, prev, onSeek]);
  return (
    <details>
      <summary>Observation playback and layout</summary>
      <div className="bar">
        <button
          disabled={!times.length}
          onClick={() => {
            onPause();
            setReverse(false);
            onSeek(times[0]);
          }}
        >
          First observation
        </button>
        <button
          disabled={!times.length}
          onClick={() => {
            onPause();
            setReverse(false);
            onSeek(times[times.length - 1]);
          }}
        >
          Last observation
        </button>
        <button
          disabled={end <= start}
          onClick={() => {
            onPause();
            setReverse(!reverse);
          }}
        >
          {reverse ? "Stop reverse" : "Reverse observations"}
        </button>
        <button disabled={time >= end} onClick={() => setBounds([time, end])}>
          Mark in
        </button>
        <button
          disabled={time <= start}
          onClick={() => setBounds([start, time])}
        >
          Mark out
        </button>
        <label>
          <input
            disabled={end <= start}
            type="checkbox"
            checked={loop}
            onChange={(e) => setLoop(e.target.checked)}
          />{" "}
          Loop {start.toFixed(2)}–{end.toFixed(2)} s
        </label>
        <button
          onClick={() => {
            setBounds([0, Infinity]);
            setLoop(false);
            setReverse(false);
            setSplit(50);
          }}
        >
          Reset range and layout
        </button>
        <label className="widthControl">
          Source width{" "}
          <input
            aria-label="Source width"
            type="range"
            min="0"
            max="100"
            step="10"
            value={split}
            onChange={(e) => setSplit(+e.target.value)}
          />
        </label>
      </div>
      <small>
        Reverse visits observed timestamps only. Gaps are skipped without
        inventing frames.
      </small>
    </details>
  );
}
