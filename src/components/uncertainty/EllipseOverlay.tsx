import type { CovarianceEllipse } from "../../core/uncertainty";

export interface EllipseOverlayProps {
  ellipses: readonly (CovarianceEllipse | null)[];
  /**
   * Projects ground-plane (X, Y) coordinates into SVG viewport coordinates [sx, sy].
   * Allows reuse across both 2D top-down maps and 3D perspective scenes.
   */
  projectToSvg: (x: number, y: number) => [number, number] | null;
  strokeColor?: string;
  segments?: number;
  show50?: boolean;
  show90?: boolean;
}

function sampleEllipsePolygon(
  ellipse: CovarianceEllipse,
  semiMajor: number,
  semiMinor: number,
  projectToSvg: (x: number, y: number) => [number, number] | null,
  segments: number,
): string | null {
  if (!(semiMajor > 0 || semiMinor > 0)) return null;
  const cosA = Math.cos(ellipse.angleRad);
  const sinA = Math.sin(ellipse.angleRad);
  const pts: string[] = [];

  for (let i = 0; i < segments; i++) {
    const theta = (2 * Math.PI * i) / segments;
    const lx = semiMajor * Math.cos(theta);
    const ly = semiMinor * Math.sin(theta);
    const wx = ellipse.meanX + lx * cosA - ly * sinA;
    const wy = ellipse.meanY + lx * sinA + ly * cosA;
    const projected = projectToSvg(wx, wy);
    if (!projected || !Number.isFinite(projected[0] + projected[1])) return null;
    pts.push(`${projected[0].toFixed(2)},${projected[1].toFixed(2)}`);
  }
  return pts.join(" ");
}

/**
 * Renders 50% and 90% empirical position covariance ellipses inside an SVG <g>.
 */
export function EllipseOverlay({
  ellipses,
  projectToSvg,
  strokeColor = "#38bdf8",
  segments = 28,
  show50 = true,
  show90 = true,
}: EllipseOverlayProps) {
  return (
    <g className="uncertainty-ellipses" aria-label="Position covariance ellipses">
      {ellipses.map((ellipse) => {
        if (!ellipse || ellipse.validCount < 2) return null;
        const poly90 = show90
          ? sampleEllipsePolygon(
              ellipse,
              ellipse.semiMajor90,
              ellipse.semiMinor90,
              projectToSvg,
              segments,
            )
          : null;
        const poly50 = show50
          ? sampleEllipsePolygon(
              ellipse,
              ellipse.semiMajor50,
              ellipse.semiMinor50,
              projectToSvg,
              segments,
            )
          : null;
        return (
          <g key={`${ellipse.obsIndex}-${ellipse.t}`}>
            {poly90 && (
              <polygon
                points={poly90}
                fill={strokeColor}
                fillOpacity={0.12}
                stroke={strokeColor}
                strokeOpacity={0.7}
                strokeWidth={1.2}
                strokeDasharray="3 2"
              />
            )}
            {poly50 && (
              <polygon
                points={poly50}
                fill={strokeColor}
                fillOpacity={0.22}
                stroke={strokeColor}
                strokeOpacity={0.9}
                strokeWidth={1.1}
              />
            )}
          </g>
        );
      })}
    </g>
  );
}
