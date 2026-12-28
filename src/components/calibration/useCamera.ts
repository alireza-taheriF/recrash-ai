"use client";
import { useState, useMemo } from "react";
import {
  calibrateCamera,
  classifyCameraMotion,
  type CalibrationConfig,
} from "../../core/camera";
import { createCameraScreen } from "../../core/camera/screen";
import { cameraConfigSchema } from "../../core/camera/config";
import type { Ref } from "../../core/math";

type Screening = ReturnType<ReturnType<typeof createCameraScreen>["summary"]>;
const unknown = classifyCameraMotion([]);
export function useCamera(
  token: number,
  local: boolean,
  points: Ref,
  aspect: number,
) {
  const [saved, setSaved] = useState<{
    token: number;
    config: CalibrationConfig;
  }>();
  const [motion, setMotion] = useState<{ token: number; check: Screening }>();
  const active = saved?.token === token ? saved.config : undefined;
  const check = motion?.token === token ? motion.check : undefined;
  const gate = local ? (check?.result ?? unknown) : undefined;
  const size = useMemo(() => [480, 480 / aspect] as const, [aspect]);
  const result = useMemo(
    () =>
      calibrateCamera(
        active ??
          (points.length
            ? { mode: "surveyed_plane", points, options: { imageSize: size } }
            : { mode: "pixel" }),
        gate,
      ),
    [active, points, size, gate],
  );
  const canSample = !result.projector
    ? points.length === 0
    : !active ||
      (active.mode === "surveyed_plane" &&
        !active.options?.distortion &&
        active.options?.robust &&
        active.options.inlierThresholdPx === 3.5 &&
        points.length === 4);
  return {
    result,
    gate,
    size,
    active,
    canSample,
    record: (check: Screening) => setMotion({ token, check }),
    clear: () => setSaved(undefined),
    apply: (config: CalibrationConfig) =>
      setSaved({ token, config: cameraConfigSchema.parse(config) }),
    restore: (next: number, value: unknown) => {
      const parsed = cameraConfigSchema.safeParse(value);
      setSaved(
        parsed.success ? { token: next, config: parsed.data } : undefined,
      );
    },
    report: {
      config: active,
      source: local ? "sampled background screen" : "fixed synthetic camera",
      pairs: check?.pairs,
      classification: gate?.classification,
      metricAllowed: gate?.metricAllowed,
      mode: result.mode,
      provenance: result.provenance,
      assumptions: result.assumptions,
    },
  };
}
