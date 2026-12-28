"use client";
import type { PositionErrorSample } from "../../core/evaluation";

export type ErrorScatterPlotProps = {
  samples: PositionErrorSample[];
  thresholdM?: number;
  width?: number;
  height?: number;
};

export function ErrorScatterPlot({
  samples,
  thresholdM = 1.0,
  width = 640,
  height = 180,
}: ErrorScatterPlotProps) {
  if (!samples.length) {
    return (
      <div role="status" style={{ color: "var(--muted)", padding: "12px 0" }}>
        No matched samples available for scatter plot.
      </div>
    );
  }

  const padL = 48;
  const padR = 18;
  const padT = 16;
  const padB = 30;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxT = Math.max(...samples.map((s) => s.timeS), 6);
  const maxErr = Math.max(...samples.map((s) => s.errorM), thresholdM, 0.1);

  const sx = (t: number) => padL + (t / maxT) * plotW;
  const sy = (e: number) => padT + plotH - (e / maxErr) * plotH;

  const yTicks = [0, maxErr * 0.5, maxErr];
  const xTicks = [0, maxT * 0.25, maxT * 0.5, maxT * 0.75, maxT];

  return (
    <figure style={{ margin: "12px 0" }}>
      <svg
        role="img"
        aria-label="Radial position error over time scatter plot"
        viewBox={`0 0 ${width} ${height}`}
        style={{
          width: "100%",
          height: "auto",
          background: "var(--bg)",
          border: "1px solid var(--line)",
          borderRadius: 8,
        }}
      >
        {yTicks.map((val, i) => (
          <g key={`y-${i}`}>
            <line
              x1={padL}
              y1={sy(val)}
              x2={width - padR}
              y2={sy(val)}
              stroke="var(--line)"
              strokeDasharray="3 3"
            />
            <text
              x={padL - 6}
              y={sy(val) + 4}
              textAnchor="end"
              fontSize="10"
              fill="var(--muted)"
            >
              {val.toFixed(2)}m
            </text>
          </g>
        ))}
        {xTicks.map((val, i) => (
          <text
            key={`x-${i}`}
            x={sx(val)}
            y={height - 10}
            textAnchor="middle"
            fontSize="10"
            fill="var(--muted)"
          >
            {val.toFixed(1)}s
          </text>
        ))}
        {thresholdM <= maxErr && (
          <line
            x1={padL}
            y1={sy(thresholdM)}
            x2={width - padR}
            y2={sy(thresholdM)}
            stroke="#f59e0b"
            strokeWidth="1"
            strokeDasharray="5 4"
          />
        )}
        {samples.map((s, i) => (
          <circle
            key={`${s.targetId}-${s.timeS}-${i}`}
            cx={sx(s.timeS)}
            cy={sy(s.errorM)}
            r="3"
            fill={s.targetId === 1 ? "#22d3ee" : "#ff674d"}
            opacity="0.88"
          >
            <title>
              {`Target ${s.targetId} · t=${s.timeS.toFixed(2)}s · err=${s.errorM.toFixed(3)}m`}
            </title>
          </circle>
        ))}
      </svg>
      <figcaption style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
        Radial position error (m) vs time (s). Cyan = target 1, Coral = target
        2, dashed amber = {thresholdM.toFixed(1)} m alert threshold.
      </figcaption>
    </figure>
  );
}
