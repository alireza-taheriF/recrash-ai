import { detect as detectColorRaw } from "../color.mjs";
import type { ColorProxyBox, ColorSegmentationResult } from "./types";

/**
 * Explicitly separated synthetic color-segmentation proxy mode.
 * Never mixes with or silently substitutes for neural YOLOX ONNX inference.
 */
export function runColorSegmentation(
  rgba: Uint8ClampedArray | Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
): ColorSegmentationResult {
  if (
    !Number.isInteger(sourceWidth) ||
    !Number.isInteger(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new RangeError(
      `Invalid frame dimensions for color segmentation: ${sourceWidth}x${sourceHeight}`,
    );
  }
  const expectedLength = sourceWidth * sourceHeight * 4;
  if (rgba.length < expectedLength) {
    throw new RangeError(
      `RGBA buffer too short for color segmentation: got ${rgba.length}, expected at least ${expectedLength}`,
    );
  }

  const start = performance.now();
  const rawBoxes = detectColorRaw(rgba, sourceWidth, sourceHeight) as Array<{
    id: number;
    x: number;
    y: number;
    w: number;
    h: number;
    label: "blue" | "red";
  }>;

  const boxes: ColorProxyBox[] = rawBoxes.map((box) => ({
    id: box.id,
    x: box.x,
    y: box.y,
    w: box.w,
    h: box.h,
    label: box.label,
    provenance: "synthetic-color-proxy",
  }));

  return {
    ok: true,
    mode: "color-segmentation",
    provenance: "synthetic-color-proxy",
    boxes,
    sourceWidth,
    sourceHeight,
    totalMs: performance.now() - start,
  };
}
