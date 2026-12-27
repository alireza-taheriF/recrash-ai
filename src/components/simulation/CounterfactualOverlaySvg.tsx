"use client";
import React from "react";
import {
  CounterfactualRunResult,
  DEFAULT_VEHICLE_DIMENSIONS,
  EvidenceSnapshot,
  getOrientedBoxCorners,
  sampleObservedTrackAtTime,
} from "../../core/simulation";

export interface CounterfactualOverlaySvgProps {
  readonly snapshot: EvidenceSnapshot;
  readonly activeResult: CounterfactualRunResult;
  readonly comparisonResults?: readonly CounterfactualRunResult[];
  readonly currentTimeSec?: number;
}

const SCENARIO_COLORS = ["#c084fc", "#38bdf8", "#34d399", "#fbbf24", "#f472b6"];
const TRACK_COLORS = ["#26d9ff", "#ff674d", "#faca46", "#b698ff"];

function trackColor(id: number): string {
  return TRACK_COLORS[(Math.max(1, id) - 1) % TRACK_COLORS.length];
}

function fmt(n: number): string {
  return Number.isFinite(n) ? n.toFixed(2) : "—";
}

export function CounterfactualOverlaySvg({
  snapshot,
  activeResult,
  comparisonResults = [],
  currentTimeSec,
}: CounterfactualOverlaySvgProps) {
  // Compute bounding box in world meters covering observed tracks and simulated points.
  const xs: number[] = [];
  const ys: number[] = [];

  for (const tr of snapshot.tracks) {
    for (const pt of tr.points) {
      if (Number.isFinite(pt.X) && Number.isFinite(pt.Y)) {
        xs.push(pt.X);
        ys.push(pt.Y);
      }
    }
  }

  const allResults = [activeResult, ...comparisonResults];
  for (const res of allResults) {
    xs.push(
      res.analytic.brakingOnsetPointM.xM,
      res.analytic.stopPointM.xM,
      res.scenario.parameters.initialPositionM.xM,
    );
    ys.push(
      res.analytic.brakingOnsetPointM.yM,
      res.analytic.stopPointM.yM,
      res.scenario.parameters.initialPositionM.yM,
    );
    for (const s of res.samples) {
      xs.push(s.xM);
      ys.push(s.yM);
    }
  }

  const minX = (xs.length ? Math.min(...xs) : -10) - 4;
  const maxX = (xs.length ? Math.max(...xs) : 10) + 4;
  const minY = (ys.length ? Math.min(...ys) : -10) - 4;
  const maxY = (ys.length ? Math.max(...ys) : 10) + 4;

  const spanX = Math.max(8, maxX - minX);
  const spanY = Math.max(8, maxY - minY);
  const W = 520;
  const H = 300;
  const pad = 22;
  const scale = Math.min((W - 2 * pad) / spanX, (H - 2 * pad) / spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  const toSvg = (xM: number, yM: number): [number, number] => [
    W / 2 + (xM - cx) * scale,
    H / 2 - (yM - cy) * scale,
  ];

  const evalTime =
    currentTimeSec !== undefined &&
    currentTimeSec >= activeResult.scenario.parameters.startTimeSec
      ? currentTimeSec
      : activeResult.closestInteraction?.minEdgeClearanceTimeSec ??
        activeResult.analytic.stopTimeSec;

  // Find closest simulated sample to evalTime.
  let activeSample = activeResult.samples[0];
  let bestDt = Infinity;
  for (const s of activeResult.samples) {
    const dt = Math.abs(s.tSec - evalTime);
    if (dt < bestDt) {
      bestDt = dt;
      activeSample = s;
    }
  }

  const simBoxPoints = activeSample
    ? getOrientedBoxCorners({
        xM: activeSample.xM,
        yM: activeSample.yM,
        headingRad: activeSample.headingRad,
        lengthM: activeResult.scenario.parameters.dimensions.lengthM,
        widthM: activeResult.scenario.parameters.dimensions.widthM,
      })
        .map((c) => toSvg(c.xM, c.yM).join(","))
        .join(" ")
    : "";

  const [brkX, brkY] = toSvg(
    activeResult.analytic.brakingOnsetPointM.xM,
    activeResult.analytic.brakingOnsetPointM.yM,
  );
  const [stopX, stopY] = toSvg(
    activeResult.analytic.stopPointM.xM,
    activeResult.analytic.stopPointM.yM,
  );

  const closest = activeResult.closestInteraction;

  return (
    <div style={{ position: "relative", marginTop: 10 }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Counterfactual planar road-plane overlay showing braking point, stop point, and minimum separation"
        style={{
          width: "100%",
          height: "auto",
          borderRadius: 10,
          border: "1px solid var(--line, #263240)",
          background: "#0d1722",
          display: "block",
        }}
      >
        {/* Subtle 5m road-plane reference grid */}
        {Array.from(
          { length: Math.ceil(spanX / 5) + 3 },
          (_, i) => Math.floor(minX / 5) * 5 + i * 5,
        ).map((gx) => {
          const [sx] = toSvg(gx, cy);
          return (
            <line
              key={`gx-${gx}`}
              x1={sx}
              y1={0}
              x2={sx}
              y2={H}
              stroke="#1e2f42"
              strokeWidth="0.7"
            />
          );
        })}
        {Array.from(
          { length: Math.ceil(spanY / 5) + 3 },
          (_, i) => Math.floor(minY / 5) * 5 + i * 5,
        ).map((gy) => {
          const [, sy] = toSvg(cx, gy);
          return (
            <line
              key={`gy-${gy}`}
              x1={0}
              y1={sy}
              x2={W}
              y2={sy}
              stroke="#1e2f42"
              strokeWidth="0.7"
            />
          );
        })}

        {/* Observed vehicle tracks */}
        {snapshot.tracks.map((tr) => {
          const pts = tr.points
            .map((p) => toSvg(p.X, p.Y).join(","))
            .join(" ");
          const col = trackColor(tr.trackId);
          const poseAtEval = sampleObservedTrackAtTime(
            tr,
            evalTime,
            snapshot.maxInterpolationGapSec,
          );
          const otherDims =
            activeResult.scenario.otherVehicleDimensions?.[tr.trackId] ??
            DEFAULT_VEHICLE_DIMENSIONS;
          const otherBoxPts = poseAtEval
            ? getOrientedBoxCorners({
                xM: poseAtEval.xM,
                yM: poseAtEval.yM,
                headingRad: poseAtEval.headingRad,
                lengthM: otherDims.lengthM,
                widthM: otherDims.widthM,
              })
                .map((c) => toSvg(c.xM, c.yM).join(","))
                .join(" ")
            : "";

          return (
            <g key={`obs-${tr.trackId}`}>
              <polyline
                points={pts}
                fill="none"
                stroke={col}
                strokeWidth="1.6"
                opacity="0.55"
              />
              {poseAtEval && tr.trackId !== activeResult.scenario.trackId && (
                <polygon
                  points={otherBoxPts}
                  fill={col}
                  fillOpacity="0.22"
                  stroke={col}
                  strokeWidth="1.2"
                />
              )}
            </g>
          );
        })}

        {/* Saved comparison scenario paths */}
        {comparisonResults.map((res, idx) => {
          const col = SCENARIO_COLORS[(idx + 1) % SCENARIO_COLORS.length];
          const pts = res.samples
            .map((s) => toSvg(s.xM, s.yM).join(","))
            .join(" ");
          const [sx, sy] = toSvg(
            res.analytic.stopPointM.xM,
            res.analytic.stopPointM.yM,
          );
          return (
            <g key={`cmp-${res.scenario.id}`} opacity="0.75">
              <polyline
                points={pts}
                fill="none"
                stroke={col}
                strokeWidth="1.8"
                strokeDasharray="5 4"
              />
              <circle cx={sx} cy={sy} r="3.5" fill={col} />
            </g>
          );
        })}

        {/* Active counterfactual path */}
        <polyline
          points={activeResult.samples
            .map((s) => toSvg(s.xM, s.yM).join(","))
            .join(" ")}
          fill="none"
          stroke={SCENARIO_COLORS[0]}
          strokeWidth="2.6"
          strokeDasharray="6 3"
        />

        {/* Active simulated vehicle oriented box */}
        {simBoxPoints && (
          <polygon
            points={simBoxPoints}
            fill="#c084fc"
            fillOpacity="0.3"
            stroke="#e9d5ff"
            strokeWidth="1.4"
          />
        )}

        {/* Braking onset marker */}
        <g>
          <circle
            cx={brkX}
            cy={brkY}
            r="4.5"
            fill="#f59e0b"
            stroke="#0b1220"
            strokeWidth="1.2"
          />
          <text
            x={brkX + 6}
            y={brkY - 5}
            fill="#fbbf24"
            fontSize="10"
            fontFamily="monospace"
          >
            BRK {fmt(activeResult.analytic.brakingOnsetTimeSec)}s
          </text>
        </g>

        {/* Stop point marker */}
        <g>
          <rect
            x={stopX - 4.5}
            y={stopY - 4.5}
            width="9"
            height="9"
            fill="#34d399"
            stroke="#0b1220"
            strokeWidth="1.2"
          />
          <text
            x={stopX + 7}
            y={stopY + 4}
            fill="#6ee7b7"
            fontSize="10"
            fontFamily="monospace"
          >
            STOP {fmt(activeResult.analytic.totalStopDistanceM)}m
          </text>
        </g>

        {/* Minimum separation segment */}
        {closest?.minSeparationSegment && (
          <g>
            {(() => {
              const [ax, ay] = toSvg(
                closest.minSeparationSegment.simulatedPointM.xM,
                closest.minSeparationSegment.simulatedPointM.yM,
              );
              const [bx, by] = toSvg(
                closest.minSeparationSegment.otherPointM.xM,
                closest.minSeparationSegment.otherPointM.yM,
              );
              return (
                <>
                  <line
                    x1={ax}
                    y1={ay}
                    x2={bx}
                    y2={by}
                    stroke={closest.proxyContact ? "#f43f5e" : "#38bdf8"}
                    strokeWidth="2"
                    strokeDasharray="3 2"
                  />
                  <text
                    x={(ax + bx) / 2 + 5}
                    y={(ay + by) / 2 - 4}
                    fill={closest.proxyContact ? "#fda4af" : "#7dd3fc"}
                    fontSize="10"
                    fontFamily="monospace"
                  >
                    {closest.proxyContact
                      ? `PROXY OVERLAP @ ${fmt(closest.firstContactTimeSec ?? 0)}s`
                      : `CLR ${fmt(closest.minEdgeClearanceM ?? NaN)}m`}
                  </text>
                </>
              );
            })()}
          </g>
        )}

        {/* First proxy contact marker if overlapping */}
        {closest?.proxyContact && closest.firstContactPointM && (
          <g>
            {(() => {
              const [px, py] = toSvg(
                closest.firstContactPointM.xM,
                closest.firstContactPointM.yM,
              );
              return (
                <circle
                  cx={px}
                  cy={py}
                  r="6"
                  fill="none"
                  stroke="#f43f5e"
                  strokeWidth="2"
                />
              );
            })()}
          </g>
        )}

        {/* Legend bar */}
        <text
          x="10"
          y={H - 8}
          fill="#94a3b8"
          fontSize="10"
          fontFamily="monospace"
        >
          Road plane (5 m grid) · Solid: observed evidence · Dashed: counterfactual simulation
        </text>
      </svg>
    </div>
  );
}
