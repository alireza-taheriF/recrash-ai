import { classifyCameraMotion } from "./motion";
import type {
  FeatureMatch,
  ForegroundMask,
  MotionClassificationResult,
} from "./types";
import type { DecodedFrame } from "../video/types";

type Raster = { pixels: Uint8Array; width: number; height: number };

// Use a fixed-width raster so thresholds and masks remain in 480-wide analysis pixels.
function luminance(frame: DecodedFrame): Raster {
  const width = 480;
  const height = Math.round((width * frame.heightPx) / frame.widthPx);
  if (height < 48 || height > 1200)
    return { width: 0, height: 0, pixels: new Uint8Array() };
  const pixels = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = Math.floor((y * frame.heightPx) / height) * frame.widthPx;
    for (let x = 0; x < width; x++) {
      const i = 4 * (row + Math.floor((x * frame.widthPx) / width));
      pixels[y * width + x] =
        (frame.data[i] + 2 * frame.data[i + 1] + frame.data[i + 2]) >> 2;
    }
  }
  return { pixels, width, height };
}

// Sparse block matching. Reject flat patches, ambiguous matches and boundary minima.
// Out-of-window motion usually yields insufficient evidence, never assumed stationarity.
export function matchBackground(a: Raster, b: Raster): FeatureMatch[] {
  const matches: FeatureMatch[] = [];
  if (a.width !== b.width || a.height !== b.height) return matches;
  const w = a.width;
  for (
    let y = 16;
    y < a.height - 16;
    y += Math.max(16, Math.floor(a.height / 12))
  ) {
    for (let x = 16; x < w - 16; x += 24) {
      const p = y * w + x;
      let min = 255,
        max = 0;
      for (let j = -3; j <= 3; j++)
        for (let i = -3; i <= 3; i++) {
          const v = a.pixels[p + j * w + i];
          min = Math.min(min, v);
          max = Math.max(max, v);
        }
      if (max - min < 32) continue;
      let best = Infinity,
        second = Infinity,
        dx = 0,
        dy = 0;
      for (let v = -12; v <= 12; v++)
        for (let u = -12; u <= 12; u++) {
          const shift = v * w + u;
          let sad = 0;
          for (let j = -3; j <= 3 && sad < second; j++)
            for (let i = -3; i <= 3; i++) {
              const idx = p + j * w + i;
              sad += Math.abs(a.pixels[idx] - b.pixels[idx + shift]);
            }
          if (sad < best) {
            second = best;
            best = sad;
            dx = u;
            dy = v;
          } else if (sad < second) second = sad;
        }
      if (
        best < 49 * 16 &&
        best < 0.7 * second &&
        Math.max(Math.abs(dx), Math.abs(dy)) < 12
      )
        matches.push({ u0: x, v0: y, u1: x + dx, v1: y + dy });
    }
  }
  return matches;
}

export function createCameraScreen() {
  let reference: Raster | undefined;
  let masks: ForegroundMask[] = [];
  let next = 0;
  let worst: MotionClassificationResult | undefined;
  let pairs = 0;
  return {
    capture(frame: DecodedFrame, index: number, total: number) {
      if (index === 0) {
        reference = undefined;
        worst = undefined;
        pairs = 0;
        next = 0;
      }
      if (index < next && index !== total - 1) return;
      next = index + Math.max(1, Math.ceil((total - 1) / 5));
      const raster = luminance(frame);
      return (boxes: ForegroundMask[]) => {
        if (!reference) {
          reference = raster;
          masks = boxes.slice();
          return;
        }
        pairs++;
        const result = classifyCameraMotion(
          matchBackground(reference, raster),
          {
            imageSize: [raster.width, raster.height],
            masks0: masks,
            masks1: boxes,
          },
        );
        // No per-frame warp in the live estimation path. Even coherent jitter is unsafe.
        result.metricAllowed =
          result.classification === "stationary" &&
          result.canStabilize &&
          result.occupiedQuadrants >= 3;
        const severity = (r: MotionClassificationResult) =>
          r.metricAllowed
            ? 0
            : r.classification === "moving_camera"
              ? 3
              : r.classification === "pan_tilt_jitter"
                ? 2
                : 1;
        if (
          !worst ||
          severity(result) > severity(worst) ||
          (severity(result) === severity(worst) &&
            result.inlierCount < worst.inlierCount)
        )
          worst = result;
      };
    },
    summary: () => ({ pairs, result: worst ?? classifyCameraMotion([]) }),
  };
}
