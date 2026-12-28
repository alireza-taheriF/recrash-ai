import type { TrajectoryBandPoint } from "../../core/uncertainty";

export interface TrajectoryBandChartProps {
  bands: readonly TrajectoryBandPoint[];
  unit: "m" | "px";
  currentTimeS?: number;
  width?: number;
  height?: number;
}

const fmt = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : "—");

export function TrajectoryBandChart({
  bands,
  unit,
  currentTimeS,
  width = 360,
  height = 135,
}: TrajectoryBandChartProps) {
  const valid = bands.filter(
    (b) =>
      b.speed.p05 !== null &&
      b.speed.p50 !== null &&
      b.speed.p95 !== null &&
      Number.isFinite(b.t),
  );

  if (valid.length === 0) {
    return (
      <div style={{ fontSize: 12, color: "var(--muted, #a0aec0)", padding: "8px 0" }}>
        <strong>Speed quantile bands:</strong> Unavailable (no valid derivative draws).
      </div>
    );
  }

  const padL = 36;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const tMin = valid[0].t;
  const tMax = Math.max(tMin + 1e-3, valid[valid.length - 1].t);
  const yMax = Math.max(
    0.5,
    ...valid.map((b) => Math.max(b.speed.p95 ?? 0, b.nominalSpeed ?? 0)),
  );

  const mapX = (t: number) => padL + ((t - tMin) / (tMax - tMin)) * plotW;
  const mapY = (v: number) => padT + plotH - (Math.max(0, v) / yMax) * plotH;

  const poly90 = [
    ...valid.map((b) => `${mapX(b.t).toFixed(1)},${mapY(b.speed.p95!).toFixed(1)}`),
    ...[...valid]
      .reverse()
      .map((b) => `${mapX(b.t).toFixed(1)},${mapY(b.speed.p05!).toFixed(1)}`),
  ].join(" ");

  const poly50 = [
    ...valid.map(
      (b) => `${mapX(b.t).toFixed(1)},${mapY(b.speed.p75 ?? b.speed.p50!).toFixed(1)}`,
    ),
    ...[...valid]
      .reverse()
      .map(
        (b) => `${mapX(b.t).toFixed(1)},${mapY(b.speed.p25 ?? b.speed.p50!).toFixed(1)}`,
      ),
  ].join(" ");

  const medianLine = valid
    .map((b) => `${mapX(b.t).toFixed(1)},${mapY(b.speed.p50!).toFixed(1)}`)
    .join(" ");

  const nominalLine = valid
    .filter((b) => b.nominalSpeed !== null && Number.isFinite(b.nominalSpeed))
    .map((b) => `${mapX(b.t).toFixed(1)},${mapY(b.nominalSpeed!).toFixed(1)}`)
    .join(" ");

  return (
    <figure style={{ margin: "10px 0 0" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          fontSize: 12,
          color: "var(--text, #f1f5f9)",
          marginBottom: 4,
        }}
      >
        <span>Speed empirical bands ({unit}/s)</span>
        <span style={{ color: "var(--muted, #a0aec0)", fontFamily: "monospace" }}>
          5–95% / 25–75% / median
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Speed empirical perturbation quantile bands over time"
        style={{
          width: "100%",
          height: "auto",
          background: "var(--bg, #080c12)",
          borderRadius: 8,
          border: "1px solid var(--line, #263240)",
        }}
      >
        {/* Horizontal grid lines */}
        {[0, 0.5, 1].map((frac) => {
          const y = padT + plotH * (1 - frac);
          return (
            <g key={frac}>
              <line
                x1={padL}
                y1={y}
                x2={padL + plotW}
                y2={y}
                stroke="var(--line, #263240)"
                strokeWidth={0.8}
                strokeDasharray={frac === 0 ? undefined : "2 3"}
              />
              <text
                x={padL - 4}
                y={y + 3}
                textAnchor="end"
                fontSize={9}
                fill="var(--muted, #a0aec0)"
                fontFamily="monospace"
              >
                {fmt(yMax * frac)}
              </text>
            </g>
          );
        })}

        {/* 5-95% band */}
        <polygon points={poly90} fill="#38bdf8" fillOpacity={0.18} />
        {/* 25-75% band */}
        <polygon points={poly50} fill="#38bdf8" fillOpacity={0.32} />
        {/* Median curve */}
        <polyline
          points={medianLine}
          fill="none"
          stroke="#38bdf8"
          strokeWidth={1.6}
        />
        {/* Nominal curve */}
        {nominalLine && (
          <polyline
            points={nominalLine}
            fill="none"
            stroke="#f8fafc"
            strokeWidth={1.1}
            strokeDasharray="3 2"
          />
        )}

        {/* Current time cursor */}
        {currentTimeS !== undefined &&
          currentTimeS >= tMin &&
          currentTimeS <= tMax && (
            <line
              x1={mapX(currentTimeS)}
              y1={padT}
              x2={mapX(currentTimeS)}
              y2={padT + plotH}
              stroke="#fb7185"
              strokeWidth={1.3}
            />
          )}

        {/* X axis ticks */}
        <text
          x={padL}
          y={height - 6}
          fontSize={9.5}
          fill="var(--muted, #a0aec0)"
          fontFamily="monospace"
        >
          {tMin.toFixed(2)} s
        </text>
        <text
          x={padL + plotW}
          y={height - 6}
          textAnchor="end"
          fontSize={9.5}
          fill="var(--muted, #a0aec0)"
          fontFamily="monospace"
        >
          {tMax.toFixed(2)} s
        </text>
      </svg>
    </figure>
  );
}
