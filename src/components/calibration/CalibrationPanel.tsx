"use client";
import { useEffect, useMemo, useState } from "react";
import {
  calibrateCamera,
  type AssistedLineInput,
  type CalibrationMode,
  type CalibrationConfig,
  type CalibrationResult,
  type CameraIntrinsics,
  type CameraMounting,
  type DistortionCoeffs,
  type MotionClassificationResult,
  type Point2D,
  type SurveyedReferencePoint,
} from "../../core/camera";

const fmt = (n: number | null | undefined, digits = 2) =>
  n !== null && n !== undefined && Number.isFinite(n) ? n.toFixed(digits) : "—";

const MODE_LABELS: Record<CalibrationMode, string> = {
  pixel: "Pixel space (uncalibrated)",
  surveyed_plane: "Surveyed road plane (4+ points)",
  assisted_line: "Assisted parallel road lines",
  known_camera: "Known camera intrinsics & pose",
};

const PROVENANCE_BADGE: Record<CalibrationResult["provenance"], string> = {
  pixel_space_uncalibrated: "PIXEL SPACE · METRIC DISABLED",
  surveyed_plane_homography: "SURVEYED PLANE ESTIMATE",
  assisted_line_estimate: "ASSISTED LINE ASSUMPTION",
  known_camera_ray_plane: "KNOWN-CAMERA ESTIMATE",
};

export interface CalibrationPanelProps {
  /** Initial surveyed reference points (both fit and check roles). */
  points: SurveyedReferencePoint[];
  onPointsChange: (next: SurveyedReferencePoint[]) => void;
  /** Analysis image dimensions [width, height] in pixels (default [480, 270]). */
  imageSize?: readonly [number, number];
  /** Optional query points (e.g. tracked vehicle contacts) to check for extrapolation. */
  queryPoints?: readonly Point2D[];
  /** Optional camera motion classification used to gate metric outputs. */
  motion?: MotionClassificationResult;
  /** Called whenever the active calibration result updates. */
  onResultChange?: (result: CalibrationResult) => void;
  /** Toggle for picking points directly on the source video overlay. */
  onApply?: (config: CalibrationConfig) => void;
  picking?: boolean;
  onPickingChange?: (picking: boolean) => void;
}

const DEFAULT_INTRINSICS: CameraIntrinsics = {
  fx: 420,
  fy: 420,
  cx: 240,
  cy: 135,
  width: 480,
  height: 270,
};

const DEFAULT_MOUNTING: CameraMounting = {
  heightM: 6,
  pitchDeg: 22,
  yawDeg: 0,
  rollDeg: 0,
  positionXY: [0, 0],
};

const DEFAULT_DISTORTION: DistortionCoeffs = {
  k1: 0,
  k2: 0,
  p1: 0,
  p2: 0,
  k3: 0,
};

const DEFAULT_ASSISTED: Omit<AssistedLineInput, "mode"> = {
  longitudinalPair: [
    { p1: [140, 250], p2: [215, 110] },
    { p1: [340, 250], p2: [265, 110] },
  ],
  transversePair: [
    { p1: [110, 235], p2: [370, 235] },
    { p1: [175, 145], p2: [305, 145] },
  ],
  widthM: 3.6,
  lengthM: 12,
};

export function CalibrationPanel({
  points,
  onPointsChange,
  imageSize = [480, 270],
  queryPoints = [],
  motion,
  onResultChange,
  onApply,
  picking = false,
  onPickingChange,
}: CalibrationPanelProps) {
  const [mode, setMode] = useState<CalibrationMode>(
    points.length >= 4 ? "surveyed_plane" : "pixel",
  );
  const [robust, setRobust] = useState(true);
  const [thresholdPx, setThresholdPx] = useState(3.5);
  const [useDistortion, setUseDistortion] = useState(false);
  const [intrinsics, setIntrinsics] = useState<CameraIntrinsics>({
    ...DEFAULT_INTRINSICS,
    width: imageSize[0],
    height: imageSize[1],
    cx: imageSize[0] / 2,
    cy: imageSize[1] / 2,
  });
  const [distortion, setDistortion] =
    useState<DistortionCoeffs>(DEFAULT_DISTORTION);
  const [mounting, setMounting] = useState<CameraMounting>(DEFAULT_MOUNTING);
  const [assisted, setAssisted] = useState(DEFAULT_ASSISTED);

  const fitPoints = useMemo(
    () => points.filter((p) => p.role !== "check"),
    [points],
  );
  const checkPoints = useMemo(
    () => points.filter((p) => p.role === "check"),
    [points],
  );

  const config = useMemo<CalibrationConfig>(() => {
    const checkPairs = checkPoints.map((p) => [p.u, p.v, p.X, p.Y]);
    const lens = {
      intrinsics: useDistortion ? intrinsics : undefined,
      distortion: useDistortion ? distortion : undefined,
    };
    if (mode === "pixel") return { mode };
    if (mode === "surveyed_plane")
      return {
        mode,
        points: fitPoints.map((p) => [p.u, p.v, p.X, p.Y]),
        checkPoints: checkPairs,
        options: { robust, inlierThresholdPx: thresholdPx, imageSize, ...lens },
      };
    if (mode === "assisted_line")
      return { mode, ...assisted, checkPoints: checkPairs, imageSize, ...lens };
    return { mode, ...lens, intrinsics, mounting, checkPoints: checkPairs };
  }, [
    mode,
    fitPoints,
    checkPoints,
    robust,
    thresholdPx,
    imageSize,
    useDistortion,
    intrinsics,
    distortion,
    mounting,
    assisted,
  ]);
  const result = useMemo(
    () => calibrateCamera(config, motion),
    [config, motion],
  );
  useEffect(() => {
    onResultChange?.(result);
  }, [result, onResultChange]);

  const extrapolation = useMemo(() => {
    if (!result.projector || queryPoints.length === 0) return null;
    return result.projector.assessExtrapolation(queryPoints);
  }, [result.projector, queryPoints]);

  function updatePoint(index: number, patch: Partial<SurveyedReferencePoint>) {
    const next = points.map((p, i) => (i === index ? { ...p, ...patch } : p));
    onPointsChange(next);
  }

  function addPoint(role: "fit" | "check") {
    onPointsChange([
      ...points,
      { u: imageSize[0] / 2, v: imageSize[1] / 2, X: 0, Y: 0, role },
    ]);
  }

  function removePoint(index: number) {
    onPointsChange(points.filter((_, i) => i !== index));
  }

  return (
    <article aria-label="Camera geometry and calibration">
      <div className="bar">
        <h3>
          Camera geometry ·{" "}
          {result.metricEnabled ? "estimated meters" : "pixel space"}
        </h3>
        <span>{PROVENANCE_BADGE[result.provenance]}</span>
      </div>

      <div className="bar">
        <label>
          Mode{" "}
          <select
            aria-label="Calibration mode"
            value={mode}
            onChange={(e) => setMode(e.target.value as CalibrationMode)}
          >
            {(Object.keys(MODE_LABELS) as CalibrationMode[]).map((key) => (
              <option key={key} value={key}>
                {MODE_LABELS[key]}
              </option>
            ))}
          </select>
        </label>

        {mode !== "pixel" && (
          <label>
            <input
              type="checkbox"
              checked={useDistortion}
              onChange={(e) => setUseDistortion(e.target.checked)}
            />{" "}
            Lens distortion (Brown-Conrady)
          </label>
        )}
      </div>

      {motion && (
        <p role="status">
          Camera motion: <strong>{motion.classification}</strong> ·{" "}
          {motion.backgroundMatches} masked background matches (
          {motion.maskedForegroundMatches} foreground masked) · inliers{" "}
          {motion.inlierCount} ({(motion.inlierRatio * 100).toFixed(0)}%) ·
          stabilization {motion.canStabilize ? "supported" : "disabled"}
        </p>
      )}

      {!result.metricEnabled && (
        <p role="alert">
          <strong>Metric outputs disabled</strong> (
          {result.disabledMetricOutputs.join(", ")}).{" "}
          {result.rejectionReasons.length > 0
            ? `Rejected: ${result.rejectionReasons.join(", ")}.`
            : "Operating in observed pixel space."}
        </p>
      )}

      {mode === "surveyed_plane" && (
        <div>
          <div className="bar">
            {onPickingChange && (
              <button
                type="button"
                className={picking ? "active" : ""}
                onClick={() => onPickingChange(!picking)}
              >
                {picking ? "Stop picking points" : "Pick points on footage"}
              </button>
            )}
            <button
              type="button"
              disabled={points.length >= 24}
              onClick={() => addPoint("fit")}
            >
              + Add fit point
            </button>
            <button
              type="button"
              disabled={points.length >= 24}
              onClick={() => addPoint("check")}
            >
              + Add check point
            </button>
            <label>
              <input
                type="checkbox"
                checked={robust}
                onChange={(e) => setRobust(e.target.checked)}
              />{" "}
              Robust outlier rejection
            </label>
            {robust && (
              <label>
                Inlier threshold (px){" "}
                <input
                  type="number"
                  step="0.5"
                  min="0.5"
                  value={thresholdPx}
                  onChange={(e) =>
                    setThresholdPx(Math.max(0.5, +e.target.value))
                  }
                />
              </label>
            )}
          </div>

          <p>
            Supply at least 4 non-collinear surveyed road points for fitting.
            Mark additional surveyed points as <strong>Check</strong> to measure
            independent out-of-sample error without affecting the fit.
          </p>

          {points.map((pt, i) => {
            const fitIdx =
              pt.role === "check"
                ? -1
                : points.slice(0, i).filter((p) => p.role !== "check").length;
            const isOutlier =
              fitIdx >= 0 &&
              result.diagnostics !== null &&
              result.diagnostics.inlierMask[fitIdx] === false;
            const resPx =
              fitIdx >= 0 ? result.diagnostics?.residualsPx[fitIdx] : undefined;

            return (
              <div key={i} className="bar">
                <span>#{i + 1}</span>
                <select
                  aria-label={`Point ${i + 1} role`}
                  value={pt.role ?? "fit"}
                  onChange={(e) =>
                    updatePoint(i, { role: e.target.value as "fit" | "check" })
                  }
                >
                  <option value="fit">Fit</option>
                  <option value="check">Check</option>
                </select>
                {(["u", "v", "X", "Y"] as const).map((field) => (
                  <label key={field}>
                    {field}{" "}
                    <input
                      type="number"
                      step="0.1"
                      value={pt[field]}
                      onChange={(e) =>
                        updatePoint(i, { [field]: +e.target.value })
                      }
                    />
                  </label>
                ))}
                {resPx !== undefined && (
                  <span>
                    {fmt(resPx)} px {isOutlier ? "(OUTLIER)" : "(inlier)"}
                  </span>
                )}
                <button type="button" onClick={() => removePoint(i)}>
                  Remove
                </button>
              </div>
            );
          })}
        </div>
      )}

      {mode === "assisted_line" && (
        <div>
          <p>
            Assisted mode requires two pairs of parallel road markings
            (longitudinal + transverse) and both orthogonal dimensions. A single
            assumed length cannot establish perspective and is rejected.
          </p>
          {(["longitudinalPair", "transversePair"] as const).map((family) =>
            assisted[family]?.map((segment, i) => (
              <div className="bar" key={family + i}>
                {family === "longitudinalPair" ? "Longitudinal" : "Transverse"}{" "}
                line {i + 1}
                {(["p1", "p2"] as const).map((end) =>
                  ([0, 1] as const).map((axis) => (
                    <label key={end + axis}>
                      {axis === 0 ? "u" : "v"}
                      {end.slice(1)}
                      <input
                        type="number"
                        step="0.1"
                        value={segment[end][axis]}
                        onChange={(e) => {
                          const next = structuredClone(assisted);
                          const point = next[family]![i][end];
                          next[family]![i][end] =
                            axis === 0
                              ? [+e.target.value, point[1]]
                              : [point[0], +e.target.value];
                          setAssisted(next);
                        }}
                      />
                    </label>
                  )),
                )}
              </div>
            )),
          )}
          <div className="bar">
            <label>
              Road width W (m){" "}
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={assisted.widthM ?? 0}
                onChange={(e) =>
                  setAssisted({ ...assisted, widthM: +e.target.value })
                }
              />
            </label>
            <label>
              Longitudinal length L (m){" "}
              <input
                type="number"
                step="0.5"
                min="0.1"
                value={assisted.lengthM ?? 0}
                onChange={(e) =>
                  setAssisted({ ...assisted, lengthM: +e.target.value })
                }
              />
            </label>
          </div>
        </div>
      )}

      {(mode === "known_camera" || useDistortion) && (
        <div>
          <p>
            Convention: world Z = 0 road plane with +Z up; OpenCV camera (+X
            right, +Y down, +Z forward).
          </p>
          <div className="bar">
            {(["fx", "fy", "cx", "cy"] as const).map((field) => (
              <label key={field}>
                {field}{" "}
                <input
                  type="number"
                  step="1"
                  value={intrinsics[field]}
                  onChange={(e) =>
                    setIntrinsics({ ...intrinsics, [field]: +e.target.value })
                  }
                />
              </label>
            ))}
          </div>
          {mode === "known_camera" && (
            <div className="bar">
              {(
                [
                  ["heightM", "Height (m)"],
                  ["pitchDeg", "Pitch (° down)"],
                  ["yawDeg", "Yaw (°)"],
                  ["rollDeg", "Roll (°)"],
                ] as const
              ).map(([field, label]) => (
                <label key={field}>
                  {label}{" "}
                  <input
                    type="number"
                    step="0.5"
                    value={mounting[field] ?? 0}
                    onChange={(e) =>
                      setMounting({ ...mounting, [field]: +e.target.value })
                    }
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      )}

      {mode !== "pixel" && useDistortion && (
        <div className="bar">
          {(["k1", "k2", "p1", "p2", "k3"] as const).map((field) => (
            <label key={field}>
              {field}{" "}
              <input
                type="number"
                step="0.01"
                value={distortion[field] ?? 0}
                onChange={(e) =>
                  setDistortion({ ...distortion, [field]: +e.target.value })
                }
              />
            </label>
          ))}
        </div>
      )}

      {result.diagnostics && (
        <div>
          {mode !== "known_camera" && (
            <p>
              Fit RMSE: {fmt(result.diagnostics.rmsePx)} px /{" "}
              {fmt(result.diagnostics.rmseM)} m · Inliers:{" "}
              {result.diagnostics.inlierCount}
              {result.diagnostics.outlierCount > 0
                ? ` (${result.diagnostics.outlierCount} rejected)`
                : ""}{" "}
              · Condition: {fmt(result.diagnostics.condition, 1)}
              {result.diagnostics.scale
                ? ` · Scale: ${fmt(result.diagnostics.scale.metersPerPixelMean, 4)} m/px`
                : ""}
            </p>
          )}
          {result.diagnostics.hasIndependentCheck && (
            <p>
              Independent check ({result.diagnostics.checkCount} pts): RMSE{" "}
              {fmt(result.diagnostics.checkRmsePx)} px /{" "}
              {fmt(result.diagnostics.checkRmseM)} m
            </p>
          )}
          {result.diagnostics.looRmseM !== null && (
            <p>
              Leave-one-out CV (internal): {fmt(result.diagnostics.looRmsePx)}{" "}
              px / {fmt(result.diagnostics.looRmseM)} m
            </p>
          )}
          {result.diagnostics.coverage && (
            <p>
              Coverage: <strong>{result.diagnostics.coverage.adequacy}</strong>{" "}
              (
              {(result.diagnostics.coverage.imageHullAreaRatio * 100).toFixed(
                1,
              )}
              % of frame, {fmt(result.diagnostics.coverage.groundHullAreaM2, 1)}{" "}
              m²)
            </p>
          )}
          {extrapolation?.hasExtrapolation && (
            <p role="alert">
              Extrapolation warning: {extrapolation.extrapolatedCount} of{" "}
              {extrapolation.queryCount} queried observations fall outside the
              calibrated polygon (max {fmt(extrapolation.maxDistancePx, 1)} px
              outside).
            </p>
          )}
        </div>
      )}

      {result.warnings.length > 0 && (
        <ul>
          {result.warnings.map((w, i) => (
            <li key={`${w.code}-${i}`}>{w.message}</li>
          ))}
        </ul>
      )}
      {onApply && (
        <button
          type="button"
          disabled={mode !== "pixel" && !result.metricEnabled}
          onClick={() => onApply(config)}
        >
          Apply {mode === "pixel" ? "pixel space" : "confirmed geometry"}
        </button>
      )}
    </article>
  );
}

export interface CalibrationOverlayProps {
  points: readonly SurveyedReferencePoint[];
  result: CalibrationResult | null;
}

/**
 * SVG overlay for the 480-wide analysis raster displaying fit inliers, rejected outliers,
 * independent check points, and the inlier coverage convex hull polygon.
 */
export function CalibrationOverlay({
  points,
  result,
}: CalibrationOverlayProps) {
  const hull = result?.diagnostics?.coverage?.imageHull ?? [];
  let fitIndex = 0;
  return (
    <g aria-label="Calibration reference overlay">
      {hull.length >= 3 && (
        <polygon
          points={hull.map(([x, y]) => `${x},${y}`).join(" ")}
          fill="rgba(72, 197, 255, 0.10)"
          stroke="#48c5ff"
          strokeWidth="1"
          strokeDasharray="4 3"
        />
      )}
      {points.map((pt, i) => {
        const isCheck = pt.role === "check";
        const myFitIdx = isCheck ? -1 : fitIndex++;
        const isOutlier =
          !isCheck &&
          result?.diagnostics !== null &&
          result?.diagnostics !== undefined &&
          result.diagnostics.inlierMask[myFitIdx] === false;
        const fill = isCheck ? "#34d399" : isOutlier ? "#ff5a5f" : "#facc15";
        return (
          <g key={i}>
            <circle
              cx={pt.u}
              cy={pt.v}
              r="3.5"
              fill={fill}
              stroke="#080c12"
              strokeWidth="1"
            />
            <text x={pt.u + 5} y={pt.v - 4} fontSize="10" fill={fill}>
              {isCheck ? `C${i + 1}` : `${i + 1}`}
            </text>
          </g>
        );
      })}
    </g>
  );
}
