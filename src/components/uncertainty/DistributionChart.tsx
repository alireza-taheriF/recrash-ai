import type { DistributionSummary } from "../../core/uncertainty";

export interface DistributionChartProps {
  distribution: DistributionSummary;
  nominalValue?: number | null;
  accentColor?: string;
  width?: number;
  height?: number;
}

const fmt = (v: number | null) =>
  v !== null && Number.isFinite(v) ? v.toFixed(2) : "—";

export function DistributionChart({
  distribution,
  nominalValue = null,
  accentColor = "#38bdf8",
  width = 360,
  height = 138,
}: DistributionChartProps) {
  const { quantiles, bins, metric, unit, min, max } = distribution;
  const padL = 34;
  const padR = 12;
  const padT = 24;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  if (quantiles.validCount === 0 || bins.length === 0 || min === null || max === null) {
    return (
      <div style={{ fontSize: 12, color: "var(--muted, #a0aec0)", padding: "8px 0" }}>
        <strong>{metric}:</strong> No valid draws ({quantiles.rejectedCount} rejected).
      </div>
    );
  }

  const span = Math.max(1e-6, max - min);
  const maxCount = Math.max(1, ...bins.map((b) => b.count));
  const mapX = (v: number) => padL + ((v - min) / span) * plotW;

  const rawMarkers: Array<{
    value: number | null;
    label: string;
    color: string;
    dash?: string;
  }> = [
    { value: quantiles.p05, label: "p05", color: "#fbbf24", dash: "3 2" },
    { value: quantiles.p50, label: "p50", color: "#f8fafc" },
    { value: quantiles.p95, label: "p95", color: "#fbbf24", dash: "3 2" },
  ];
  if (nominalValue !== null && Number.isFinite(nominalValue)) {
    rawMarkers.push({
      value: nominalValue,
      label: "nom",
      color: "#fb7185",
      dash: "2 2",
    });
  }

  // Place marker labels on two vertical rows if any two labels are within 24px
  const placed: Array<{
    x: number;
    labelY: number;
    label: string;
    color: string;
    dash?: string;
  }> = [];
  for (const m of rawMarkers) {
    if (m.value === null || !Number.isFinite(m.value)) continue;
    const x = Math.max(padL, Math.min(padL + plotW, mapX(m.value)));
    const collidesTop = placed.some(
      (p) => p.labelY === padT - 13 && Math.abs(p.x - x) < 26,
    );
    placed.push({
      x,
      labelY: collidesTop ? padT - 3 : padT - 13,
      label: m.label,
      color: m.color,
      dash: m.dash,
    });
  }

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
        <span>
          {metric} ({unit})
        </span>
        <span style={{ color: "var(--muted, #a0aec0)", fontFamily: "monospace" }}>
          p05–p95: {fmt(quantiles.p05)}–{fmt(quantiles.p95)} · med {fmt(quantiles.p50)}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${metric} empirical perturbation distribution`}
        style={{
          width: "100%",
          height: "auto",
          background: "var(--bg, #080c12)",
          borderRadius: 8,
          border: "1px solid var(--line, #263240)",
        }}
      >
        {/* Baseline */}
        <line
          x1={padL}
          y1={padT + plotH}
          x2={padL + plotW}
          y2={padT + plotH}
          stroke="var(--line, #263240)"
          strokeWidth={1}
        />

        {/* Histogram bars */}
        {bins.map((bin, idx) => {
          const x0 = bins.length === 1 ? padL + plotW * 0.45 : mapX(bin.start);
          const bw =
            bins.length === 1
              ? plotW * 0.1
              : Math.max(1.5, mapX(bin.end) - mapX(bin.start) - 1);
          const bh = (bin.count / maxCount) * plotH;
          return (
            <rect
              key={idx}
              x={x0}
              y={padT + plotH - bh}
              width={bw}
              height={bh}
              fill={accentColor}
              fillOpacity={0.55}
              rx={1}
            />
          );
        })}

        {/* Quantile markers */}
        {placed.map((m) => (
          <g key={m.label}>
            <line
              x1={m.x}
              y1={padT}
              x2={m.x}
              y2={padT + plotH}
              stroke={m.color}
              strokeWidth={1.3}
              strokeDasharray={m.dash}
            />
            <text
              x={m.x}
              y={m.labelY}
              textAnchor="middle"
              fontSize={9}
              fill={m.color}
              fontFamily="monospace"
            >
              {m.label}
            </text>
          </g>
        ))}

        {/* X-axis range labels */}
        <text
          x={padL}
          y={height - 7}
          fontSize={9.5}
          fill="var(--muted, #a0aec0)"
          fontFamily="monospace"
        >
          {fmt(min)}
        </text>
        <text
          x={padL + plotW / 2}
          y={height - 7}
          textAnchor="middle"
          fontSize={9.5}
          fill="var(--muted, #a0aec0)"
          fontFamily="monospace"
        >
          {unit}
        </text>
        <text
          x={padL + plotW}
          y={height - 7}
          textAnchor="end"
          fontSize={9.5}
          fill="var(--muted, #a0aec0)"
          fontFamily="monospace"
        >
          {fmt(max)}
        </text>
        <text
          x={padL - 4}
          y={padT + 8}
          textAnchor="end"
          fontSize={9}
          fill="var(--muted, #a0aec0)"
          fontFamily="monospace"
        >
          {maxCount}
        </text>
      </svg>
    </figure>
  );
}
