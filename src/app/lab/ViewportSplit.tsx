"use client";
import { SampleTransport } from "./SampleTransport";
import { useState, type RefObject } from "react";
import {
  Box as Cube,
  Crosshair,
  Grid2x2,
  Maximize,
  Pause,
  Play,
  Route,
  SkipBack,
  SkipForward,
  Video,
} from "lucide-react";
import { Scene, color } from "../../Scene";
import type { Point, Ref } from "../../core/math";

export function ViewportSplit({
  workspace,
  guideStage,
  selectedId,
  autoOrbit,
  videoRef,
  url,
  isLocal,
  aspect,
  busy,
  time,
  duration,
  playing,
  rate,
  actualHz,
  lines,
  grid,
  calibrating,
  points,
  metric,
  paths,
  current,
  ghost,
  gap,
  closest,
  onSelectTrack,
  onAddCalibrationPoint,
  onEnded,
  onError,
  onLoadedMetadata,
  onSeek,
  onPause,
  onTogglePlay,
  onChangeRate,
  onToggleLines,
  onToggleGrid,
}: {
  workspace?: boolean;
  guideStage?: number;
  selectedId?: number;
  autoOrbit?: boolean;
  videoRef: RefObject<HTMLVideoElement | null>;
  url: string;
  isLocal: boolean;
  aspect: number;
  busy: boolean;
  time: number;
  duration: number;
  playing: boolean;
  rate: number;
  actualHz: number;
  lines: boolean;
  grid: boolean;
  calibrating: boolean;
  points: Ref;
  metric: boolean;
  paths: Point[][];
  current: Point[];
  ghost?: Point;
  gap: number;
  closest?: { t: number; d: number };
  onSelectTrack: (id: number) => void;
  onAddCalibrationPoint: (u: number, v: number) => void;
  onEnded: () => void;
  onError: () => void;
  onLoadedMetadata: (video: HTMLVideoElement) => void;
  onSeek: (t: number) => void;
  onPause: () => void;
  onTogglePlay: () => void;
  onChangeRate: (rate: number) => void;
  onToggleLines: () => void;
  onToggleGrid: () => void;
}) {
  const [split, setSplit] = useState(50);
  const width = guideStage !== undefined && guideStage < 2 ? 100 : split;
  const safeDuration = duration > 0 ? duration : 1;
  return (
    <div className="panel" inert={busy}>
      <div
        className="split viewer"
        style={{ "--source": width + "%" } as React.CSSProperties}
      >
        <div hidden={width === 0}>
          <div className="title">
            <Video />
            Source footage <span>{isLocal ? "LOCAL" : "SYNTHETIC"}</span>
          </div>
          <div className="media" style={{ aspectRatio: aspect }}>
            <video
              muted
              playsInline
              src={url}
              ref={videoRef}
              onEnded={onEnded}
              onError={onError}
              onLoadedMetadata={(e) => onLoadedMetadata(e.currentTarget)}
            />
            <svg
              viewBox={"0 0 480 " + 480 / aspect}
              onClick={(e) => {
                if (calibrating && points.length < 4) {
                  const r = e.currentTarget.getBoundingClientRect();
                  onAddCalibrationPoint(
                    ((e.clientX - r.left) * 480) / r.width,
                    ((e.clientY - r.top) * 480) / r.width,
                  );
                }
              }}
            >
              {lines &&
                current.map((b) => (
                  <g
                    key={b.id}
                    onClick={() => onSelectTrack(b.id)}
                    style={{ cursor: "pointer" }}
                  >
                    <polyline
                      points={paths
                        .find((a) => a[0]?.id === b.id)
                        ?.filter((a) => a.t <= b.t && a.t > b.t - 1.6)
                        .reduce<Point[]>((seq, p) => {
                          if (seq.length && p.t - seq[seq.length - 1].t > gap)
                            seq.length = 0;
                          seq.push(p);
                          return seq;
                        }, [])
                        .map((a) => [
                          a.x + a.w / 2,
                          a.y +
                            a.h *
                              (["blue", "red"].includes(a.label) ? 0.68 : 1),
                        ])
                        .join(" ")}
                      fill="none"
                      stroke={color(b.id)}
                      strokeWidth="2"
                    />
                    <rect
                      x={b.x - 3}
                      y={b.y - 3}
                      width={b.w + 6}
                      height={b.h + 6}
                      fill="transparent"
                      stroke={color(b.id)}
                      strokeWidth="1.6"
                    />
                    <rect
                      x={b.x - 4}
                      y={Math.max(0, b.y - 19)}
                      width="37"
                      height="16"
                      fill={color(b.id)}
                    />
                    <text
                      x={b.x + 2}
                      y={Math.max(12, b.y - 7)}
                      fontSize="10"
                      fontWeight="bold"
                    >
                      V-{String(b.id).padStart(2, "0")}
                    </text>
                  </g>
                ))}
              {calibrating &&
                points.map(([x, y], i) => (
                  <text key={i} x={x} y={y} fill="yellow">
                    {i + 1}
                  </text>
                ))}
            </svg>
            <small>CAM 01　·　{time.toFixed(3)} s</small>
          </div>
        </div>
        <div hidden={width === 100}>
          <div className="title">
            <Cube />
            3D reconstruction{" "}
            <span className="cyan">{metric ? "ESTIMATED" : "PIXELS"}</span>
          </div>
          <Scene
            selectedId={selectedId}
            autoOrbit={autoOrbit}
            paths={paths}
            current={current}
            t={time}
            lines={lines}
            grid={grid}
            synthetic={!isLocal && metric}
            metric={metric}
            choose={onSelectTrack}
            ghost={ghost}
            gap={gap}
          />
        </div>
      </div>
      <div className="transport">
        {workspace && (
          <SampleTransport
            {...{
              paths,
              time,
              rate,
              playing,
              onPause,
              onSeek,
              split,
              setSplit,
            }}
          />
        )}
        <div className="timeline">
          <input
            aria-label="Time"
            type="range"
            min="0"
            max={duration}
            step=".001"
            value={time}
            style={{
              background:
                "linear-gradient(to right,#38bdf8 " +
                (time / safeDuration) * 100 +
                "%,#384454 0)",
            }}
            onChange={(e) => {
              onPause();
              onSeek(+e.target.value);
            }}
          />
          {closest && (
            <i style={{ left: (closest.t / safeDuration) * 100 + "%" }} />
          )}
        </div>
        <div className="bar">
          <button
            title="Previous sample"
            onClick={() => {
              onPause();
              onSeek(time - 1 / actualHz);
            }}
          >
            <SkipBack />
          </button>
          <button
            className="primary round"
            title={playing ? "Pause" : "Play"}
            onClick={onTogglePlay}
          >
            {playing ? <Pause /> : <Play fill="currentColor" />}
          </button>
          <button
            title="Next sample"
            onClick={() => {
              onPause();
              onSeek(time + 1 / actualHz);
            }}
          >
            <SkipForward />
          </button>
          <code>
            {time.toFixed(3)} / {duration.toFixed(2)} s
          </code>
          <select
            aria-label="Rate"
            value={rate}
            onChange={(e) => onChangeRate(+e.target.value)}
          >
            {[0.1, 0.25, 0.5, 1, 2, 4].map((v) => (
              <option key={v} value={v}>
                {v}×
              </option>
            ))}
          </select>
          <button
            className="event"
            disabled={!closest}
            onClick={() => {
              if (!closest) return;
              onPause();
              onSeek(closest.t);
            }}
          >
            <Crosshair />
            Closest approach
          </button>
          <button
            title="Trajectories"
            className={lines ? "active" : ""}
            onClick={onToggleLines}
          >
            <Route />
          </button>
          <button
            title="Grid"
            className={grid ? "active" : ""}
            onClick={onToggleGrid}
          >
            <Grid2x2 />
          </button>
          <button
            title="Fullscreen"
            onClick={(e) =>
              document.fullscreenElement
                ? document.exitFullscreen()
                : e.currentTarget
                    .closest(".panel")
                    ?.requestFullscreen?.()
                    .catch(() =>
                      alert("Fullscreen unavailable in this browser."),
                    )
            }
          >
            <Maximize />
          </button>
        </div>
      </div>
    </div>
  );
}
