import { YOLOX_INPUT_SIZE, YOLOX_PAD_VALUE } from "./constants";
import type {
  FrameOrientation,
  PreprocessGeometry,
  PreprocessOutput,
} from "./types";

export function classifyOrientation(
  width: number,
  height: number,
): FrameOrientation {
  if (width > height) return "landscape";
  if (height > width) return "portrait";
  return "square";
}

export function computePreprocessGeometry(
  sourceWidth: number,
  sourceHeight: number,
  inputSize = YOLOX_INPUT_SIZE,
  padValue = YOLOX_PAD_VALUE,
): PreprocessGeometry {
  if (
    !Number.isInteger(sourceWidth) ||
    !Number.isInteger(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new RangeError(
      `Invalid frame dimensions: ${sourceWidth}x${sourceHeight}`,
    );
  }
  if (!Number.isInteger(inputSize) || inputSize <= 0 || inputSize % 32 !== 0) {
    throw new RangeError(
      `Invalid YOLOX input size (must be a positive multiple of 32): ${inputSize}`,
    );
  }

  const scale = inputSize / Math.max(sourceWidth, sourceHeight);
  const resizedWidth = Math.min(inputSize, Math.floor(sourceWidth * scale));
  const resizedHeight = Math.min(inputSize, Math.floor(sourceHeight * scale));

  return {
    sourceWidth,
    sourceHeight,
    orientation: classifyOrientation(sourceWidth, sourceHeight),
    inputSize,
    scale,
    resizedWidth,
    resizedHeight,
    padRight: inputSize - resizedWidth,
    padBottom: inputSize - resizedHeight,
    padValue,
  };
}

/**
 * Converts an RGBA image buffer to a YOLOX-Nano NCHW float32 BGR tensor
 * with top-left alignment, nearest-neighbor sampling and constant 114 padding.
 */
export function preprocessRgbaToYoloxBgr(
  rgba: Uint8ClampedArray | Uint8Array,
  sourceWidth: number,
  sourceHeight: number,
  inputSize = YOLOX_INPUT_SIZE,
  padValue = YOLOX_PAD_VALUE,
): PreprocessOutput {
  const geometry = computePreprocessGeometry(
    sourceWidth,
    sourceHeight,
    inputSize,
    padValue,
  );
  const expectedLength = sourceWidth * sourceHeight * 4;
  if (rgba.length < expectedLength) {
    throw new RangeError(
      `RGBA buffer too short: got ${rgba.length}, expected at least ${expectedLength}`,
    );
  }

  const planeSize = inputSize * inputSize;
  const tensorData = new Float32Array(3 * planeSize);
  tensorData.fill(padValue);

  const { scale, resizedWidth, resizedHeight } = geometry;
  const maxSrcX = sourceWidth - 1;
  const maxSrcY = sourceHeight - 1;

  for (let y = 0; y < resizedHeight; y++) {
    const srcY = Math.min(maxSrcY, Math.floor(y / scale));
    const srcRowOffset = srcY * sourceWidth;
    const dstRowOffset = y * inputSize;
    for (let x = 0; x < resizedWidth; x++) {
      const srcX = Math.min(maxSrcX, Math.floor(x / scale));
      const rgbaIdx = (srcRowOffset + srcX) * 4;
      const dstIdx = dstRowOffset + x;
      // Channel 0 = B, Channel 1 = G, Channel 2 = R (BGR planar order)
      tensorData[dstIdx] = rgba[rgbaIdx + 2];
      tensorData[planeSize + dstIdx] = rgba[rgbaIdx + 1];
      tensorData[2 * planeSize + dstIdx] = rgba[rgbaIdx];
    }
  }

  return {
    tensorData,
    shape: [1, 3, inputSize, inputSize] as const,
    geometry,
  };
}
