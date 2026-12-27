import type { Box } from "../math";
import type {
  ContactProxyBiasEstimate,
  ContactProxyConfig,
  ContactProxyKind,
  Projector,
} from "./types";

const DEFAULT_RASTER_WIDTH_PX = 480;
const DEFAULT_RASTER_HEIGHT_PX = 270;
const DEFAULT_EDGE_MARGIN_PX = 2;
const PAINTED_LABELS = new Set(["blue", "red"]);

export interface ResolvedContactProxy {
  rawPixel: readonly [number, number];
  correctedPixel: readonly [number, number];
  X: number;
  Y: number;
  bias: ContactProxyBiasEstimate;
}

function detectClippedEdges(
  box: Readonly<Box>,
  width: number,
  height: number,
  margin: number,
): ("left" | "right" | "top" | "bottom")[] {
  const edges: ("left" | "right" | "top" | "bottom")[] = [];
  if (box.x <= margin) edges.push("left");
  if (box.y <= margin) edges.push("top");
  if (box.x + box.w >= width - margin) edges.push("right");
  if (box.y + box.h >= height - margin) edges.push("bottom");
  return edges;
}

/**
 * Estimates local ground-plane sensitivity (meters per pixel) and maps a pixel
 * bias vector [du, dv] into ground meters via central finite differences of the
 * calibrated homography projector.
 */
function projectPixelBias(
  u: number,
  v: number,
  du: number,
  dv: number,
  project: Projector,
): { biasGroundM: [number, number]; sensitivityMPerPx: number } {
  if (!project) {
    return { biasGroundM: [NaN, NaN], sensitivityMPerPx: NaN };
  }
  const eps = 0.5;
  const [xPlusU, yPlusU] = project(u + eps, v);
  const [xMinusU, yMinusU] = project(u - eps, v);
  const [xPlusV, yPlusV] = project(u, v + eps);
  const [xMinusV, yMinusV] = project(u, v - eps);

  const dXdu = (xPlusU - xMinusU) / (2 * eps);
  const dYdu = (yPlusU - yMinusU) / (2 * eps);
  const dXdv = (xPlusV - xMinusV) / (2 * eps);
  const dYdv = (yPlusV - yMinusV) / (2 * eps);

  if (
    !Number.isFinite(dXdu) ||
    !Number.isFinite(dYdu) ||
    !Number.isFinite(dXdv) ||
    !Number.isFinite(dYdv)
  ) {
    return { biasGroundM: [NaN, NaN], sensitivityMPerPx: NaN };
  }

  // Largest singular value upper bound via Frobenius norm / sqrt(2) (exact RMS directional scale).
  const sensitivityMPerPx = Math.sqrt(
    0.5 * (dXdu * dXdu + dYdu * dYdu + dXdv * dXdv + dYdv * dYdv),
  );
  const dX = dXdu * du + dXdv * dv;
  const dY = dYdu * du + dYdv * dv;
  return {
    biasGroundM: [dX, dY],
    sensitivityMPerPx,
  };
}

/**
 * Extracts the ground-contact proxy point from an immutable bounding box,
 * models contact-proxy bias (including frame-edge clipping and local projective
 * sensitivity), and projects into ground meters when a valid projector exists.
 * Never mutates the input box and never substitutes meters when projection fails.
 */
export function resolveContactProxy(
  box: Readonly<Box>,
  project: Projector,
  config: ContactProxyConfig = {},
): ResolvedContactProxy {
  const isPainted = PAINTED_LABELS.has(box.label);
  const proxyKind: ContactProxyKind =
    config.kind ?? (isPainted ? "painted_extent" : "bottom_center");

  const horizontalFraction = config.horizontalFraction ?? 0.5;
  const verticalFraction =
    config.verticalFraction ??
    (proxyKind === "painted_extent" ? 0.68 : 1.0);

  const rawU = box.x + box.w * horizontalFraction;
  const rawV = box.y + box.h * verticalFraction;

  const rasterWidth = config.rasterWidthPx ?? DEFAULT_RASTER_WIDTH_PX;
  const rasterHeight = config.rasterHeightPx ?? DEFAULT_RASTER_HEIGHT_PX;
  const edgeMargin = config.edgeMarginPx ?? DEFAULT_EDGE_MARGIN_PX;
  const clippedEdges = detectClippedEdges(
    box,
    rasterWidth,
    rasterHeight,
    edgeMargin,
  );
  const clipped = clippedEdges.length > 0;

  // Modeled pixel bias: explicit user/config assumption plus heuristic edge-clipping flag.
  // When clipped along an edge without an explicit assumedPixelBias, report a conservative
  // quarter-box bias estimate along the clipped axis for diagnostics (never silently applied).
  let biasDu = config.assumedPixelBias?.[0] ?? 0;
  let biasDv = config.assumedPixelBias?.[1] ?? 0;
  if (!config.assumedPixelBias && clipped) {
    if (clippedEdges.includes("left")) biasDu -= 0.25 * box.w;
    if (clippedEdges.includes("right")) biasDu += 0.25 * box.w;
    if (clippedEdges.includes("bottom")) biasDv += 0.25 * box.h;
    if (clippedEdges.includes("top")) biasDv -= 0.1 * box.h;
  }

  const applyCorrection = Boolean(config.applyBiasCorrection);
  const correctedU = applyCorrection ? rawU - biasDu : rawU;
  const correctedV = applyCorrection ? rawV - biasDv : rawV;

  const { biasGroundM: projectedPixelBiasM, sensitivityMPerPx } =
    projectPixelBias(rawU, rawV, biasDu, biasDv, project);

  const assumedGroundX = config.assumedGroundBiasM?.[0] ?? 0;
  const assumedGroundY = config.assumedGroundBiasM?.[1] ?? 0;
  const totalBiasGroundM: [number, number] = project
    ? [
        projectedPixelBiasM[0] + assumedGroundX,
        projectedPixelBiasM[1] + assumedGroundY,
      ]
    : [NaN, NaN];

  let X: number;
  let Y: number;
  if (project) {
    const [pX, pY] = project(correctedU, correctedV);
    if (Number.isFinite(pX) && Number.isFinite(pY)) {
      X = applyCorrection ? pX - assumedGroundX : pX;
      Y = applyCorrection ? pY - assumedGroundY : pY;
    } else {
      X = NaN;
      Y = NaN;
    }
  } else {
    X = Number.isFinite(correctedU) ? correctedU : NaN;
    Y = Number.isFinite(correctedV) ? correctedV : NaN;
  }

  const hasExplicitAssumption = Boolean(
    config.assumedPixelBias || config.assumedGroundBiasM,
  );

  return {
    rawPixel: [rawU, rawV],
    correctedPixel: [correctedU, correctedV],
    X,
    Y,
    bias: {
      proxyKind,
      horizontalFraction,
      verticalFraction,
      clipped,
      clippedEdges,
      biasPx: [biasDu, biasDv],
      biasGroundM: totalBiasGroundM,
      sensitivityMPerPx,
      correctionApplied: applyCorrection,
      provenance: hasExplicitAssumption
        ? "assumed_dimension"
        : clipped
          ? "estimated_kinematics"
          : "observed_box",
    },
  };
}
