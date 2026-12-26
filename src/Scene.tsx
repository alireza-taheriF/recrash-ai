import { useState } from "react";
import { Vector3 } from "three";
import { Point } from "./core/math";
export const color = (id: number) =>
  ["#26d9ff", "#ff674d", "#faca46", "#b698ff"][(id - 1) % 4];
export function Scene({
  paths,
  current,
  t,
  lines,
  grid,
  synthetic,
  metric,
  choose,
  ghost,
  gap,
}: {
  paths: Point[][];
  current: Point[];
  t: number;
  lines: boolean;
  grid: boolean;
  synthetic: boolean;
  metric: boolean;
  choose: (n: number) => void;
  ghost?: Point;
  gap: number;
}) {
  const [angle, set] = useState(-0.52),
    [pitch, tilt] = useState(0.67),
    [zoom, scale] = useState(1);
  let center = synthetic
    ? [0, 0]
    : [paths.flat()[0]?.X || 0, paths.flat()[0]?.Y || 0];
  let s = zoom * (metric ? 15 : 0.85);
  function p(x: number, y: number, z = 0) {
    let a = new Vector3(x - center[0], y - center[1], z).applyAxisAngle(
      new Vector3(0, 0, 1),
      angle,
    );
    return [
      240 + s * a.x,
      135 + s * (a.y * pitch - z * Math.sqrt(1 - pitch * pitch)),
    ];
  }
  function slab(x: number, y: number, w: number, h: number, c: string, z = 0) {
    return (
      <polygon
        fill={c}
        points={[
          [x, y],
          [x + w, y],
          [x + w, y + h],
          [x, y + h],
        ]
          .map(([u, v]) => p(u, v, z))
          .join(" ")}
      />
    );
  }
  let ticks = Array.from({ length: 61 }, (_, i) => i - 30);
  return (
    <div className="scene">
      <svg
        viewBox="0 0 480 270"
        style={{ touchAction: "none", cursor: "grab" }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.buttons) {
            set(angle + e.movementX * 0.01);
            tilt(Math.max(0.2, Math.min(1, pitch + e.movementY * 0.006)));
          }
        }}
      >
        <rect width="480" height="270" fill="#101c29" />
        {synthetic && (
          <>
            {slab(-30, -6.5, 60, 13, "#52657a")}
            {slab(-6.5, -30, 13, 60, "#52657a")}
            {slab(-30, -6, 60, 12, "#233243")}
            {slab(-6, -30, 12, 60, "#233243")}
            {ticks.map(
              (i) =>
                Math.abs(i + 0.5) > 6 && (
                  <g key={i}>
                    {[-0.13, 0.13, 3, -3, 5.75, -5.75].map((j) => {
                      let c = Math.abs(j) < 1 ? "#e1ae51" : "#adbac8";
                      return Math.abs(j) === 3 && i % 3 ? null : (
                        <g key={j}>
                          {slab(i, j, 1.04, 0.075, c)}
                          {slab(j, i, 0.075, 1.04, c)}
                        </g>
                      );
                    })}
                  </g>
                ),
            )}
            {[-8, 7].map((i) => (
              <g key={i}>
                {ticks
                  .filter((x) => Math.abs(x) < 6)
                  .map((j) => (
                    <g key={j}>
                      {slab(i, j, 1, 0.46, "#738398")}
                      {slab(j, i, 0.46, 1, "#738398")}
                    </g>
                  ))}
              </g>
            ))}
          </>
        )}
        {grid &&
          ticks.map((i) => (
            <g key={i} opacity=".19">
              {[0, 1].map((j) => {
                let d = metric ? 1 : 20,
                  a = (x: number, y: number) =>
                    p(center[0] + x * d, center[1] + y * d);
                return (
                  <polyline
                    key={j}
                    stroke="#77a6c8"
                    strokeWidth=".55"
                    points={[
                      j ? a(i, -40) : a(-40, i),
                      j ? a(i, 40) : a(40, i),
                    ].join(" ")}
                  />
                );
              })}
            </g>
          ))}
        {lines &&
          paths.map((track) =>
            track.map((b, i) => {
              let a = track[i - 1];
              if (!a || b.t - a.t > gap) return null;
              return (
                <polyline
                  key={b.t}
                  points={[p(a.X, a.Y), p(b.X, b.Y)].join(" ")}
                  stroke={color(b.id)}
                  strokeWidth={b.t <= t ? 3 : 1.6}
                  strokeDasharray={b.t <= t ? "" : "4 4"}
                  strokeLinecap="round"
                />
              );
            }),
          )}
        {[...current, ...(ghost ? [ghost] : [])]
          .sort((a, b) => p(a.X, a.Y)[1] - p(b.X, b.Y)[1])
          .map((b) => {
            let c = b === ghost ? "#c198ff" : color(b.id),
              a = isFinite(b.angle) ? b.angle : 0;
            let q = (x: number, y: number, z: number) =>
              p(
                b.X + x * Math.cos(a) - y * Math.sin(a),
                b.Y + y * Math.cos(a) + x * Math.sin(a),
                z,
              );
            let layer = (l: number, w: number, h: number) => [
              q(-l, -w, h),
              q(l, -w, h),
              q(l, w, h),
              q(-l, w, h),
            ];
            function body(
              A: number[][],
              B: number[][],
              fill: string,
              roof: string,
            ) {
              return (
                <>
                  {A.map((v, i) => {
                    let j = (i + 1) % 4;
                    return (
                      <polygon
                        key={i}
                        points={[v, A[j], B[j], B[i]].join(" ")}
                        fill={fill}
                        stroke={c}
                        strokeWidth=".7"
                      />
                    );
                  })}
                  <polygon points={B.join(" ")} fill={roof} stroke={c} />
                </>
              );
            }
            let [x, y] = p(b.X, b.Y);
            return (
              <g
                key={c + b.id}
                onClick={() => choose(b.id)}
                style={{ cursor: "pointer" }}
              >
                {metric ? (
                  <>
                    <polygon
                      points={layer(2.4, 1.1, 0).join(" ")}
                      fill="#070e17"
                    />
                    {body(
                      layer(2.2, 0.92, 0.16),
                      layer(2.2, 0.92, 0.81),
                      b === ghost
                        ? "#704993"
                        : b.id === 1
                          ? "#146198"
                          : "#943c36",
                      c,
                    )}
                    {body(
                      layer(1.58, 0.85, 0.82),
                      layer(0.87, 0.75, 1.42),
                      "#122031",
                      c,
                    )}
                    {[-1.42, 1.42].map((i) => (
                      <ellipse
                        key={i}
                        cx={
                          q(i, Math.cos(angle + a) > 0 ? 0.94 : -0.94, 0.29)[0]
                        }
                        cy={
                          q(i, Math.cos(angle + a) > 0 ? 0.94 : -0.94, 0.29)[1]
                        }
                        rx="4"
                        ry="5"
                        fill="#0b121e"
                        stroke="#64748b"
                      />
                    ))}
                  </>
                ) : (
                  <circle cx={x} cy={y} r={5} fill={c} />
                )}
                <path d={`M${x} ${y - 19}v-18`} stroke={c} />
                <rect
                  x={x - 22}
                  y={y - 54}
                  rx="4"
                  width="44"
                  height="18"
                  stroke={c}
                  fill="#0b1828"
                />
                <text
                  x={x}
                  y={y - 42}
                  textAnchor="middle"
                  fill={c}
                  fontSize="10"
                  fontFamily="monospace"
                >
                  {b === ghost ? "SIM" : "V-" + String(b.id).padStart(2, "0")}
                </text>
              </g>
            );
          })}
      </svg>
      <div className="zoom">
        <button onClick={() => scale(zoom * 1.25)}>+</button>
        <button onClick={() => scale(zoom / 1.25)}>−</button>
        <button onClick={() => tilt(pitch === 1 ? 0.67 : 1)}>⊞</button>
      </div>
      <small>
        {synthetic
          ? "Illustrative road"
          : metric
            ? "Road plane"
            : "Pixel space"}{" "}
        · Drag to orbit
      </small>
    </div>
  );
}
