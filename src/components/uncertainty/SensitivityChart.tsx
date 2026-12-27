import type { SensitivityItem } from "../../core/uncertainty";

export interface SensitivityChartProps {
  items: readonly SensitivityItem[];
  unit: "m" | "px";
  width?: number;
}

export function SensitivityChart({
  items,
  unit,
  width = 360,
}: SensitivityChartProps) {
  const sorted = [...items]
    .filter((it) => (it.speedWidth90 ?? 0) > 0 || it.varianceShare > 0)
    .sort((a, b) => b.varianceShare - a.varianceShare);

  if (sorted.length === 0) {
    return (
      <div style={{ fontSize: 12, color: "var(--muted, #a0aec0)", padding: "8px 0" }}>
        <strong>Sensitivity attribution:</strong> All active sources have zero speed spread.
      </div>
    );
  }

  const rowH = 22;
  const padT = 8;
  const padB = 8;
  const labelW = 148;
  const valW = 86;
  const barMaxW = Math.max(40, width - labelW - valW - 12);
  const height = padT + padB + sorted.length * rowH;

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
        <span>One-at-a-time sensitivity (speed)</span>
        <span style={{ color: "var(--muted, #a0aec0)", fontFamily: "monospace" }}>
          var share · 90% width
        </span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Per-source uncertainty sensitivity attribution"
        style={{
          width: "100%",
          height: "auto",
          background: "var(--bg, #080c12)",
          borderRadius: 8,
          border: "1px solid var(--line, #263240)",
        }}
      >
        {sorted.map((item, idx) => {
          const y = padT + idx * rowH;
          const pct = Math.round(item.varianceShare * 100);
          const barW = Math.max(2, item.varianceShare * barMaxW);
          return (
            <g key={item.source}>
              <text
                x={8}
                y={y + 14}
                fontSize={10.5}
                fill="var(--text, #f1f5f9)"
              >
                {item.label}
              </text>
              <rect
                x={labelW}
                y={y + 5}
                width={barMaxW}
                height={10}
                rx={3}
                fill="var(--line, #263240)"
                fillOpacity={0.5}
              />
              <rect
                x={labelW}
                y={y + 5}
                width={barW}
                height={10}
                rx={3}
                fill="#38bdf8"
              />
              <text
                x={width - 8}
                y={y + 14}
                textAnchor="end"
                fontSize={10}
                fill="var(--muted, #a0aec0)"
                fontFamily="monospace"
              >
                {pct}% · {(item.speedWidth90 ?? 0).toFixed(2)} {unit}/s
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
