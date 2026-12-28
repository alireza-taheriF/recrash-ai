import { describe, expect, it } from "vitest";
import {
  ANALYSIS_RASTER_WIDTH,
  VEHICLE_CLASS_IDS,
  VEHICLE_CLASS_LABELS,
  YOLOX_INPUT_SIZE,
  YOLOX_NMS_IOU_THRESHOLD,
  YOLOX_PAD_VALUE,
  YOLOX_ROW_LENGTH,
  YOLOX_SCORE_THRESHOLD,
  applyClassAgnosticNms,
  computeIoU,
  computePreprocessGeometry,
  decodeYoloxOutput,
  expectedGridAnchorCount,
  postprocessYoloxOutput,
  preprocessRgbaToYoloxBgr,
  runColorSegmentation,
  scaleBoxesToAnalysisRaster,
} from "../../../src/core/detection";

function makeSolidRgba(
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = a;
  }
  return buf;
}

function makeEmptyYoloxOutput(inputSize = YOLOX_INPUT_SIZE): Float32Array {
  return new Float32Array(expectedGridAnchorCount(inputSize) * YOLOX_ROW_LENGTH);
}

function writeAnchor(
  out: Float32Array,
  strideIndex: 0 | 1 | 2,
  gx: number,
  gy: number,
  dx: number,
  dy: number,
  logW: number,
  logH: number,
  objectness: number,
  classScores: Record<number, number>,
): void {
  const strides = [8, 16, 32];
  let anchorBase = 0;
  for (let s = 0; s < strideIndex; s++) {
    const g = YOLOX_INPUT_SIZE / strides[s];
    anchorBase += g * g;
  }
  const grid = YOLOX_INPUT_SIZE / strides[strideIndex];
  const offset = (anchorBase + gy * grid + gx) * YOLOX_ROW_LENGTH;
  out[offset] = dx;
  out[offset + 1] = dy;
  out[offset + 2] = logW;
  out[offset + 3] = logH;
  out[offset + 4] = objectness;
  for (const [cid, val] of Object.entries(classScores)) {
    out[offset + 5 + Number(cid)] = val;
  }
}

describe("YOLOX preprocessing (landscape, portrait, square)", () => {
  it("computes exact top-left geometry and 114 bottom padding for landscape frames", () => {
    const rgba = makeSolidRgba(480, 270, 210, 120, 45);
    const { tensorData, shape, geometry } = preprocessRgbaToYoloxBgr(
      rgba,
      480,
      270,
    );

    expect(shape).toEqual([1, 3, 416, 416]);
    expect(geometry.orientation).toBe("landscape");
    expect(geometry.scale).toBeCloseTo(416 / 480, 10);
    expect(geometry.resizedWidth).toBe(416);
    expect(geometry.resizedHeight).toBe(234);
    expect(geometry.padRight).toBe(0);
    expect(geometry.padBottom).toBe(182);

    const N = 416 * 416;
    // Active region top-left (0, 0) -> BGR order: B=45, G=120, R=210
    expect(tensorData[0]).toBe(45);
    expect(tensorData[N]).toBe(120);
    expect(tensorData[2 * N]).toBe(210);

    // Active region bottom-right (415, 233)
    const activeEnd = 233 * 416 + 415;
    expect(tensorData[activeEnd]).toBe(45);
    expect(tensorData[N + activeEnd]).toBe(120);
    expect(tensorData[2 * N + activeEnd]).toBe(210);

    // Padded bottom region (y=234..415) must be 114 across all channels
    const padStart = 234 * 416;
    expect(tensorData[padStart]).toBe(YOLOX_PAD_VALUE);
    expect(tensorData[N + padStart]).toBe(YOLOX_PAD_VALUE);
    expect(tensorData[2 * N + padStart]).toBe(YOLOX_PAD_VALUE);
    expect(tensorData[N - 1]).toBe(YOLOX_PAD_VALUE);
  });

  it("computes exact top-left geometry and 114 right padding for portrait frames", () => {
    const rgba = makeSolidRgba(270, 480, 15, 190, 240);
    const { tensorData, geometry } = preprocessRgbaToYoloxBgr(rgba, 270, 480);

    expect(geometry.orientation).toBe("portrait");
    expect(geometry.scale).toBeCloseTo(416 / 480, 10);
    expect(geometry.resizedWidth).toBe(234);
    expect(geometry.resizedHeight).toBe(416);
    expect(geometry.padRight).toBe(182);
    expect(geometry.padBottom).toBe(0);

    const N = 416 * 416;
    // Active region (x=233, y=415) -> B=240, G=190, R=15
    const activeBottomRight = 415 * 416 + 233;
    expect(tensorData[activeBottomRight]).toBe(240);
    expect(tensorData[N + activeBottomRight]).toBe(190);
    expect(tensorData[2 * N + activeBottomRight]).toBe(15);

    // Padded right region (x=234, y=0) and (x=415, y=415) -> 114
    const padRightTop = 234;
    expect(tensorData[padRightTop]).toBe(YOLOX_PAD_VALUE);
    expect(tensorData[N + padRightTop]).toBe(YOLOX_PAD_VALUE);
    expect(tensorData[2 * N + padRightTop]).toBe(YOLOX_PAD_VALUE);
    expect(tensorData[415 * 416 + 415]).toBe(YOLOX_PAD_VALUE);
  });

  it("rejects invalid dimensions and short RGBA buffers", () => {
    expect(() => computePreprocessGeometry(0, 270)).toThrow(RangeError);
    expect(() => computePreprocessGeometry(480, -10)).toThrow(RangeError);
    expect(() =>
      preprocessRgbaToYoloxBgr(new Uint8ClampedArray(10), 480, 270),
    ).toThrow(RangeError);
  });
});

describe("YOLOX decoding, class mapping, NMS and box restoration", () => {
  it("maps only COCO vehicle classes 1,2,3,5,7 and ignores non-vehicle classes", () => {
    const geometry = computePreprocessGeometry(480, 270);
    const out = makeEmptyYoloxOutput();

    // Non-vehicle COCO class 0 (person) with high confidence -> must NOT be emitted
    writeAnchor(out, 0, 5, 5, 0.5, 0.5, Math.log(4), Math.log(4), 0.99, {
      0: 0.99,
      4: 0.95,
      6: 0.92,
    });

    // All five supported vehicle classes at well-separated grid cells
    VEHICLE_CLASS_IDS.forEach((cid, idx) => {
      writeAnchor(
        out,
        2,
        1 + idx * 2,
        2,
        0.5,
        0.5,
        Math.log(1.5),
        Math.log(1.2),
        0.9,
        { [cid]: 0.8 },
      );
    });

    const decoded = decodeYoloxOutput(out, geometry);
    expect(decoded.rawCandidateCount).toBe(5);
    expect(decoded.droppedByBoundsCount).toBe(0);
    expect(decoded.candidates.map((b) => b.classId)).toEqual(VEHICLE_CLASS_IDS);
    expect(decoded.candidates.map((b) => b.label)).toEqual(
      VEHICLE_CLASS_IDS.map((cid) => VEHICLE_CLASS_LABELS[cid]),
    );
    expect(
      decoded.candidates.every((b) => b.provenance === "neural-onnx-detection"),
    ).toBe(true);
  });

  it("enforces score threshold 0.25 and restores boxes accurately in landscape and portrait", () => {
    for (const [w, h] of [
      [480, 270],
      [270, 480],
    ] as const) {
      const geometry = computePreprocessGeometry(w, h);
      const out = makeEmptyYoloxOutput();

      // Below threshold: 0.5 * 0.49 = 0.245 < 0.25
      writeAnchor(out, 1, 3, 3, 0, 0, 0, 0, 0.5, { 2: 0.49 });

      // At/above threshold: 0.5 * 0.5 = 0.25 -> exact center & size
      writeAnchor(
        out,
        1,
        5,
        4,
        0.5,
        0.5,
        Math.log(2),
        Math.log(3),
        0.5,
        { 2: 0.5 },
      );

      // Edge-overflow box extending outside [0, w] x [0, h] -> clamped to frame
      writeAnchor(
        out,
        0,
        0,
        0,
        0.0,
        0.0,
        Math.log(10),
        Math.log(10),
        0.9,
        { 7: 0.9 },
      );

      const res = postprocessYoloxOutput(out, geometry, {
        scoreThreshold: YOLOX_SCORE_THRESHOLD,
        nmsIouThreshold: YOLOX_NMS_IOU_THRESHOLD,
      });

      expect(res.rawCandidateCount).toBe(2);
      expect(res.postNmsCount).toBe(2);

      for (const box of res.boxes) {
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.w).toBeLessThanOrEqual(w + 1e-9);
        expect(box.y + box.h).toBeLessThanOrEqual(h + 1e-9);
      }

      const car = res.boxes.find((b) => b.label === "car")!;
      const expectedW = (2 * 16) / geometry.scale;
      const expectedH = (3 * 16) / geometry.scale;
      const expectedCx = (5.5 * 16) / geometry.scale;
      const expectedCy = (4.5 * 16) / geometry.scale;
      expect(car.w).toBeCloseTo(expectedW, 5);
      expect(car.h).toBeCloseTo(expectedH, 5);
      expect(car.x).toBeCloseTo(expectedCx - expectedW / 2, 5);
      expect(car.y).toBeCloseTo(expectedCy - expectedH / 2, 5);
    }
  });

  it("performs class-agnostic NMS at 0.45 IoU and preserves non-overlapping boxes", () => {
    const boxes = [
      { x: 100, y: 100, w: 80, h: 60, score: 0.9, label: "car" },
      // High overlap (> 0.45 IoU) with different label -> suppressed
      { x: 105, y: 102, w: 80, h: 60, score: 0.85, label: "truck" },
      // Separate box (IoU = 0) -> kept
      { x: 260, y: 120, w: 70, h: 50, score: 0.6, label: "bus" },
    ];
    expect(computeIoU(boxes[0], boxes[1])).toBeGreaterThan(0.45);
    expect(computeIoU(boxes[0], boxes[2])).toBe(0);

    const kept = applyClassAgnosticNms(boxes, 0.45);
    expect(kept).toHaveLength(2);
    expect(kept.map((b) => b.label)).toEqual(["car", "bus"]);
  });

  it("scales boxes to the 480-wide analysis raster immutably", () => {
    const input = [{ x: 100, y: 50, w: 60, h: 40, score: 0.8 }];
    const scaled = scaleBoxesToAnalysisRaster(input, 960, ANALYSIS_RASTER_WIDTH);
    expect(scaled[0]).toEqual({ x: 50, y: 25, w: 30, h: 20, score: 0.8 });
    // Original object untouched
    expect(input[0].x).toBe(100);
  });

  it("keeps color segmentation explicitly separate with synthetic-color-proxy provenance", () => {
    const w = 120;
    const h = 80;
    const rgba = new Uint8ClampedArray(w * h * 4);
    // Paint a dense blue block (30x20) at (20, 20)
    for (let y = 20; y < 40; y++) {
      for (let x = 20; x < 50; x++) {
        const idx = (y * w + x) * 4;
        rgba[idx] = 10;
        rgba[idx + 1] = 20;
        rgba[idx + 2] = 220;
        rgba[idx + 3] = 255;
      }
    }
    const res = runColorSegmentation(rgba, w, h);
    expect(res.ok).toBe(true);
    expect(res.mode).toBe("color-segmentation");
    expect(res.provenance).toBe("synthetic-color-proxy");
    expect(res.boxes.length).toBe(1);
    expect(res.boxes[0].label).toBe("blue");
    expect(res.boxes[0].provenance).toBe("synthetic-color-proxy");
  });
});
