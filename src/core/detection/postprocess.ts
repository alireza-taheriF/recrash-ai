import {
  ANALYSIS_RASTER_WIDTH,
  VEHICLE_CLASS_IDS,
  VEHICLE_CLASS_LABELS,
  YOLOX_NMS_IOU_THRESHOLD,
  YOLOX_ROW_LENGTH,
  YOLOX_SCORE_THRESHOLD,
  YOLOX_STRIDES,
} from "./constants";
import type {
  DecodeResult,
  PostprocessOptions,
  PostprocessResult,
  PreprocessGeometry,
  RawDetectionBox,
  VehicleClassId,
} from "./types";

export interface RectLike {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function computeIoU(a: RectLike, b: RectLike): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const interW = Math.max(0, x2 - x1);
  const interH = Math.max(0, y2 - y1);
  const interArea = interW * interH;
  if (interArea <= 0) return 0;
  const unionArea = a.w * a.h + b.w * b.h - interArea;
  if (unionArea <= 0 || !Number.isFinite(unionArea)) return 0;
  return interArea / unionArea;
}

export function expectedGridAnchorCount(
  inputSize: number,
  strides: readonly number[] = YOLOX_STRIDES,
): number {
  let total = 0;
  for (const stride of strides) {
    const grid = inputSize / stride;
    total += grid * grid;
  }
  return total;
}

export function decodeYoloxOutput(
  output: Float32Array | readonly number[],
  geometry: PreprocessGeometry,
  options: PostprocessOptions = {},
): DecodeResult {
  const scoreThreshold = options.scoreThreshold ?? YOLOX_SCORE_THRESHOLD;
  const strides = options.strides ?? YOLOX_STRIDES;
  const clampToFrame = options.clampToFrame ?? true;
  const { inputSize, scale, sourceWidth, sourceHeight } = geometry;

  const expectedAnchors = expectedGridAnchorCount(inputSize, strides);
  const expectedLength = expectedAnchors * YOLOX_ROW_LENGTH;
  if (output.length < expectedLength) {
    throw new RangeError(
      `YOLOX output tensor too short: got ${output.length}, expected at least ${expectedLength}`,
    );
  }

  const candidates: RawDetectionBox[] = [];
  let rawCandidateCount = 0;
  let droppedByBoundsCount = 0;
  let offset = 0;

  for (const stride of strides) {
    const gridSize = inputSize / stride;
    for (let gy = 0; gy < gridSize; gy++) {
      for (let gx = 0; gx < gridSize; gx++, offset += YOLOX_ROW_LENGTH) {
        let bestClassId: VehicleClassId = VEHICLE_CLASS_IDS[0];
        let bestClassScore = output[offset + 5 + bestClassId];
        for (let k = 1; k < VEHICLE_CLASS_IDS.length; k++) {
          const cid = VEHICLE_CLASS_IDS[k];
          const clsScore = output[offset + 5 + cid];
          if (clsScore > bestClassScore) {
            bestClassScore = clsScore;
            bestClassId = cid;
          }
        }

        const objectness = output[offset + 4];
        const score = objectness * bestClassScore;
        if (!Number.isFinite(score) || score < scoreThreshold) continue;

        rawCandidateCount++;

        const rawW = (Math.exp(output[offset + 2]) * stride) / scale;
        const rawH = (Math.exp(output[offset + 3]) * stride) / scale;
        const cx = ((output[offset] + gx) * stride) / scale;
        const cy = ((output[offset + 1] + gy) * stride) / scale;

        if (
          !Number.isFinite(rawW) ||
          !Number.isFinite(rawH) ||
          !Number.isFinite(cx) ||
          !Number.isFinite(cy) ||
          rawW <= 0 ||
          rawH <= 0
        ) {
          droppedByBoundsCount++;
          continue;
        }

        let x1 = cx - rawW / 2;
        let y1 = cy - rawH / 2;
        let x2 = cx + rawW / 2;
        let y2 = cy + rawH / 2;

        if (clampToFrame) {
          x1 = Math.max(0, Math.min(sourceWidth, x1));
          y1 = Math.max(0, Math.min(sourceHeight, y1));
          x2 = Math.max(0, Math.min(sourceWidth, x2));
          y2 = Math.max(0, Math.min(sourceHeight, y2));
        }

        const w = x2 - x1;
        const h = y2 - y1;
        if (w <= 0 || h <= 0) {
          droppedByBoundsCount++;
          continue;
        }

        candidates.push({
          x: x1,
          y: y1,
          w,
          h,
          score,
          objectness,
          classScore: bestClassScore,
          classId: bestClassId,
          label: VEHICLE_CLASS_LABELS[bestClassId],
          provenance: "neural-onnx-detection",
        });
      }
    }
  }

  return {
    candidates,
    rawCandidateCount,
    droppedByBoundsCount,
  };
}

export function applyClassAgnosticNms<T extends RectLike & { score: number }>(
  candidates: readonly T[],
  iouThreshold = YOLOX_NMS_IOU_THRESHOLD,
): T[] {
  const sorted = [...candidates].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.x !== b.x) return a.x - b.x;
    if (a.y !== b.y) return a.y - b.y;
    if (a.w !== b.w) return a.w - b.w;
    return a.h - b.h;
  });

  const keep: T[] = [];
  for (const candidate of sorted) {
    let suppressed = false;
    for (const kept of keep) {
      if (computeIoU(kept, candidate) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) keep.push(candidate);
  }
  return keep;
}

export function postprocessYoloxOutput(
  output: Float32Array | readonly number[],
  geometry: PreprocessGeometry,
  options: PostprocessOptions = {},
): PostprocessResult {
  const nmsIouThreshold = options.nmsIouThreshold ?? YOLOX_NMS_IOU_THRESHOLD;
  const { candidates, rawCandidateCount, droppedByBoundsCount } =
    decodeYoloxOutput(output, geometry, options);
  const boxes = applyClassAgnosticNms(candidates, nmsIouThreshold);
  return {
    boxes,
    rawCandidateCount,
    postNmsCount: boxes.length,
    droppedByBoundsCount,
  };
}

/**
 * Preserves the existing 480-wide analysis raster convention without mutating
 * the input boxes.
 */
export function scaleBoxesToAnalysisRaster<T extends RectLike>(
  boxes: readonly T[],
  sourceWidth: number,
  targetWidth = ANALYSIS_RASTER_WIDTH,
): T[] {
  if (!Number.isFinite(sourceWidth) || sourceWidth <= 0) {
    throw new RangeError(`Invalid sourceWidth: ${sourceWidth}`);
  }
  const factor = targetWidth / sourceWidth;
  return boxes.map((box) => ({
    ...box,
    x: box.x * factor,
    y: box.y * factor,
    w: box.w * factor,
    h: box.h * factor,
  }));
}
