"use client";
import type { HistogramBin } from "../../core/evaluation";

export type ErrorHistogramProps = {
  bins: HistogramBin[];
  width?: number;
  height?: number;
};

export function ErrorHistogram({
  bins,
  width = 640,
  height = 170,
}: ErrorHistogramProps) {
  if (!bins.length) {
    return (
      <div role="status" style={{ color: "var(--muted)", padding: "12px 0" }}>
        No error distribution available for histogram.
      </div>
    );
  }

  const padL = 40;
  const padR = 16;
  const padT = 18;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const maxCount = Math.max(...bins.map((b) => b.count), 1);
  const barW = plotW / bins.length;

  return (
    <figure style={{ margin: "12px 0" }}>
      <svg
        role="img"
        aria-label="Radial position error distribution histogram"
        viewBox={`0 0 ${width} ${height}`}
        style={{
          width: "100%",
          height: "auto",
          background: "var(--bg)",
          border: "1px solid var(--line)",
          borderRadius: 8,
        }}
      >
        <line
          x1={padL}
          y1={padT + plotH}
          x2={width - padR}
          y2={padT + plotH}
          stroke="var(--line)"
        />
        {bins.map((bin, idx) => {
          const barH = (bin.count / maxCount) * plotH;
          const x = padL + idx * barW + 2;
          const y = padT + plotH - barH;
          const w = Math.max(2, barW - 4);
          return (
            <g key={idx}>
              <rect
                x={x}
                y={y}
                width={w}
                height={barH}
                rx="2"
                fill="var(--blue)"
                opacity="0.85"
              >
                <title>
                  {`${bin.minM.toFixed(2)}–${bin.maxM.toFixed(2)} m: ${bin.count} samples (${(bin.frequency * 100).toFixed(1)}%)`}
                </title>
              </rect>
              {bin.count > 0 && (
                <text
                  x={x + w / 2}
                  y={Math.max(12, y - 4)}
                  textAnchor="middle"
                  fontSize="10"
                  fill="var(--text)"
                >
                  {bin.count}
                </text>
              )}
              {(idx % 2 === 0 || idx === bins.length - 1) && (
                <text
                  x={x + w / 2}
                  y={height - 10}
                  textAnchor="middle"
                  fontSize="9"
                  fill="var(--muted)"
                >
                  {bin.minM.toFixed(2)}m
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption style={{ color: "var(--muted)", fontSize: 12, marginTop: 4 }}>
        Histogram of matched radial position errors in meters ({bins.length}{" "}
        bins).
      </figcaption>
    </figure>
  );
}
