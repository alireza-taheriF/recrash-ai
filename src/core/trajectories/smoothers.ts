import { Matrix, QrDecomposition, inverse } from "ml-matrix";
import type { Box } from "../math";
import type {
  ContactProxyBiasEstimate,
  DataProvenance,
  DerivativeWindowMetadata,
  HeadingStatus,
  KalmanOptions,
  PolynomialOptions,
  SampleProvenance,
  SavitzkyGolayOptions,
  TrajectoryMethod,
  TrajectorySample,
} from "./types";

export interface ProjectedObservation {
  readonly id: number;
  readonly t: number;
  readonly rawBox: Readonly<Box>;
  readonly proxyPixel: readonly [number, number];
  readonly proxyBias: ContactProxyBiasEstimate;
  readonly X: number;
  readonly Y: number;
  readonly gapBefore: boolean;
  readonly gapAfter: boolean;
}

function buildSample(
  obs: ProjectedObservation,
  X: number,
  Y: number,
  vx: number,
  vy: number,
  ax: number,
  ay: number,
  minSpeedForHeading: number,
  windowMeta: DerivativeWindowMetadata,
  positionProv: DataProvenance,
  derivativeProv: DataProvenance,
): TrajectorySample {
  const hasVel = Number.isFinite(vx) && Number.isFinite(vy);
  const speed = hasVel ? Math.hypot(vx, vy) : NaN;
  const hasAcc = Number.isFinite(ax) && Number.isFinite(ay);
  const acc = hasAcc ? Math.hypot(ax, ay) : NaN;

  let heading = NaN;
  let headingStatus: HeadingStatus = "unavailable";
  let tangentialAcc = NaN;
  let normalAcc = NaN;

  if (hasVel) {
    if (speed < minSpeedForHeading) {
      headingStatus = "stationary_unavailable";
    } else {
      heading = Math.atan2(vy, vx);
      headingStatus = "estimated";
      if (hasAcc) {
        tangentialAcc = (ax * vx + ay * vy) / speed;
        normalAcc = (vx * ay - vy * ax) / speed;
      }
    }
  }

  const provenance: SampleProvenance = {
    position: Number.isFinite(X) && Number.isFinite(Y) ? positionProv : "unavailable",
    velocity: hasVel ? derivativeProv : "unavailable",
    heading:
      headingStatus === "estimated" ? derivativeProv : "unavailable",
    acceleration: hasAcc ? derivativeProv : "unavailable",
  };

  return {
    id: obs.id,
    t: obs.t,
    rawBox: obs.rawBox,
    proxyPixel: obs.proxyPixel,
    proxyBias: obs.proxyBias,
    X,
    Y,
    vx: hasVel ? vx : NaN,
    vy: hasVel ? vy : NaN,
    speed,
    heading,
    headingStatus,
    ax: hasAcc ? ax : NaN,
    ay: hasAcc ? ay : NaN,
    tangentialAcc,
    normalAcc,
    acc,
    windowMeta,
    provenance,
  };
}

function detectIrregularTimestamps(segment: readonly ProjectedObservation[], l: number, r: number): boolean {
  if (r - l < 2) return false;
  const dts: number[] = [];
  for (let k = l + 1; k <= r; k++) {
    dts.push(segment[k].t - segment[k - 1].t);
  }
  const mean = dts.reduce((s, d) => s + d, 0) / dts.length;
  if (mean <= 0) return true;
  const variance = dts.reduce((s, d) => s + (d - mean) ** 2, 0) / dts.length;
  return Math.sqrt(variance) / mean > 0.05;
}

/**
 * Fits weighted 1D polynomial p(tau) = c0 + c1*u + c2*u^2 + ... with u = (t - t0)/h
 * using QR decomposition on the weighted Vandermonde matrix.
 * Returns [p(t0), p'(t0), p''(t0)].
 */
function fitLocalPolynomial1D(
  times: readonly number[],
  values: readonly number[],
  weights: readonly number[],
  t0: number,
  degree: number,
): [number, number, number] {
  const n = times.length;
  if (n === 0) return [NaN, NaN, NaN];
  if (n === 1) return [values[0], NaN, NaN];

  const effectiveDegree = Math.min(degree, n - 1);
  let maxAbsDt = 0;
  for (let i = 0; i < n; i++) {
    const adt = Math.abs(times[i] - t0);
    if (adt > maxAbsDt) maxAbsDt = adt;
  }
  if (maxAbsDt <= 1e-12) {
    return [values[0], NaN, NaN];
  }

  const cols = effectiveDegree + 1;
  const A = Matrix.zeros(n, cols);
  const b = Matrix.zeros(n, 1);

  for (let i = 0; i < n; i++) {
    const sw = Math.sqrt(Math.max(weights[i], 1e-12));
    const u = (times[i] - t0) / maxAbsDt;
    let power = 1;
    for (let d = 0; d <= effectiveDegree; d++) {
      A.set(i, d, sw * power);
      power *= u;
    }
    b.set(i, 0, sw * values[i]);
  }

  const qr = new QrDecomposition(A);
  if (!qr.isFullRank()) {
    return [NaN, NaN, NaN];
  }
  const coeffs = qr.solve(b);
  const c0 = coeffs.get(0, 0);
  const c1 = effectiveDegree >= 1 ? coeffs.get(1, 0) / maxAbsDt : NaN;
  const c2 =
    effectiveDegree >= 2
      ? (2 * coeffs.get(2, 0)) / (maxAbsDt * maxAbsDt)
      : NaN;

  return [c0, c1, c2];
}

/**
 * 1. Raw estimator: direct finite differences on raw projected positions with
 * window radius 1. Endpoints lack two-sided acceleration (NaN). Never crosses gaps.
 */
export function computeRawSegment(
  segment: readonly ProjectedObservation[],
  minSpeedForHeading: number,
): TrajectorySample[] {
  const n = segment.length;
  return segment.map((obs, i) => {
    const l = Math.max(0, i - 1);
    const r = Math.min(n - 1, i + 1);
    const isEndpoint = i === 0 || i === n - 1;
    const dt = segment[r].t - segment[l].t;

    let vx = NaN;
    let vy = NaN;
    let ax = NaN;
    let ay = NaN;

    if (r > l && dt > 0) {
      vx = (segment[r].X - segment[l].X) / dt;
      vy = (segment[r].Y - segment[l].Y) / dt;
    }

    if (i > 0 && i < n - 1) {
      const dtLeft = obs.t - segment[l].t;
      const dtRight = segment[r].t - obs.t;
      if (dtLeft > 0 && dtRight > 0 && dt > 0) {
        const vxLeft = (obs.X - segment[l].X) / dtLeft;
        const vxRight = (segment[r].X - obs.X) / dtRight;
        const vyLeft = (obs.Y - segment[l].Y) / dtLeft;
        const vyRight = (segment[r].Y - obs.Y) / dtRight;
        ax = (2 * (vxRight - vxLeft)) / dt;
        ay = (2 * (vyRight - vyLeft)) / dt;
      }
    }

    const windowMeta: DerivativeWindowMetadata = {
      method: "raw",
      leftIndex: l,
      rightIndex: r,
      sampleCount: r - l + 1,
      durationS: dt,
      isEndpoint,
      gapBefore: obs.gapBefore,
      gapAfter: obs.gapAfter,
      irregularTimestamps: detectIrregularTimestamps(segment, l, r),
    };

    return buildSample(
      obs,
      obs.X,
      obs.Y,
      vx,
      vy,
      ax,
      ay,
      minSpeedForHeading,
      windowMeta,
      "observed_box",
      "estimated_kinematics",
    );
  });
}

/**
 * 2. Savitzky-Golay estimator: local unweighted polynomial convolution over a
 * fixed odd sample window (default 5 samples, degree 2). On uniform grids this
 * matches classical Savitzky-Golay weights identically; on irregular grids it
 * evaluates the exact local polynomial at each timestamp while flagging irregularity.
 */
export function computeSavitzkyGolaySegment(
  segment: readonly ProjectedObservation[],
  minSpeedForHeading: number,
  options: SavitzkyGolayOptions = {},
): TrajectorySample[] {
  const n = segment.length;
  const rawWin = Math.max(3, Math.floor(options.windowSize ?? 5));
  const windowSize = rawWin % 2 === 1 ? rawWin : rawWin + 1;
  const degree = Math.max(1, Math.min(options.degree ?? 2, windowSize - 1));
  const half = Math.floor(windowSize / 2);

  return segment.map((obs, i) => {
    const isEndpoint = i === 0 || i === n - 1;
    let l = Math.max(0, i - half);
    let r = Math.min(n - 1, i + half);

    // Keep window width as close as possible to windowSize near segment boundaries.
    if (r - l + 1 < windowSize) {
      if (l === 0) r = Math.min(n - 1, windowSize - 1);
      else if (r === n - 1) l = Math.max(0, n - windowSize);
    }

    const sampleCount = r - l + 1;
    const durationS = segment[r].t - segment[l].t;
    const windowMeta: DerivativeWindowMetadata = {
      method: "savitzky_golay",
      leftIndex: l,
      rightIndex: r,
      sampleCount,
      durationS,
      isEndpoint,
      gapBefore: obs.gapBefore,
      gapAfter: obs.gapAfter,
      irregularTimestamps: detectIrregularTimestamps(segment, l, r),
    };

    if (sampleCount < 2) {
      return buildSample(
        obs,
        obs.X,
        obs.Y,
        NaN,
        NaN,
        NaN,
        NaN,
        minSpeedForHeading,
        windowMeta,
        "observed_box",
        "unavailable",
      );
    }

    const times: number[] = [];
    const xs: number[] = [];
    const ys: number[] = [];
    const weights: number[] = [];
    for (let k = l; k <= r; k++) {
      times.push(segment[k].t);
      xs.push(segment[k].X);
      ys.push(segment[k].Y);
      weights.push(1);
    }

    const fitDegree = Math.min(degree, sampleCount - 1);
    const [sx, vx, ax] = fitLocalPolynomial1D(times, xs, weights, obs.t, fitDegree);
    const [sy, vy, ay] = fitLocalPolynomial1D(times, ys, weights, obs.t, fitDegree);

    return buildSample(
      obs,
      sx,
      sy,
      vx,
      vy,
      sampleCount >= 3 && fitDegree >= 2 ? ax : NaN,
      sampleCount >= 3 && fitDegree >= 2 ? ay : NaN,
      minSpeedForHeading,
      windowMeta,
      "smoothed_estimate",
      "smoothed_estimate",
    );
  });
}

/**
 * 3. Timestamp-aware local polynomial estimator: fits a local weighted polynomial
 * around each sample using a time-based half-window (halfWindowS) with tricube
 * kernel weights, guaranteeing at least minNeighborsPerSide points when available
 * within the contiguous segment. Handles arbitrary irregular timestamps natively.
 */
export function computePolynomialSegment(
  segment: readonly ProjectedObservation[],
  minSpeedForHeading: number,
  options: PolynomialOptions = {},
): TrajectorySample[] {
  const n = segment.length;
  const halfWindowS = Math.max(1e-6, options.halfWindowS ?? 0.25);
  const minNeighbors = Math.max(1, options.minNeighborsPerSide ?? 2);
  const degree = options.degree ?? 2;
  const weighted = options.weighted ?? true;

  return segment.map((obs, i) => {
    const isEndpoint = i === 0 || i === n - 1;
    let l = i;
    let r = i;
    while (l > 0 && obs.t - segment[l - 1].t <= halfWindowS) l--;
    while (r < n - 1 && segment[r + 1].t - obs.t <= halfWindowS) r++;

    // Ensure enough neighbors for the requested polynomial degree when segment allows.
    const minPoints = Math.min(n, Math.max(degree + 1, 2 * minNeighbors + 1));
    while (r - l + 1 < minPoints && (l > 0 || r < n - 1)) {
      const leftDist = l > 0 ? obs.t - segment[l - 1].t : Infinity;
      const rightDist = r < n - 1 ? segment[r + 1].t - obs.t : Infinity;
      if (leftDist <= rightDist && l > 0) l--;
      else if (r < n - 1) r++;
      else break;
    }

    const sampleCount = r - l + 1;
    const durationS = segment[r].t - segment[l].t;
    const windowMeta: DerivativeWindowMetadata = {
      method: "polynomial",
      leftIndex: l,
      rightIndex: r,
      sampleCount,
      durationS,
      isEndpoint,
      gapBefore: obs.gapBefore,
      gapAfter: obs.gapAfter,
      irregularTimestamps: detectIrregularTimestamps(segment, l, r),
    };

    if (sampleCount < 2) {
      return buildSample(
        obs,
        obs.X,
        obs.Y,
        NaN,
        NaN,
        NaN,
        NaN,
        minSpeedForHeading,
        windowMeta,
        "observed_box",
        "unavailable",
      );
    }

    let maxSpan = 0;
    for (let k = l; k <= r; k++) {
      const d = Math.abs(segment[k].t - obs.t);
      if (d > maxSpan) maxSpan = d;
    }
    const scale = Math.max(maxSpan * 1.05, 1e-9);

    const times: number[] = [];
    const xs: number[] = [];
    const ys: number[] = [];
    const weights: number[] = [];
    for (let k = l; k <= r; k++) {
      times.push(segment[k].t);
      xs.push(segment[k].X);
      ys.push(segment[k].Y);
      if (weighted) {
        const u = Math.min(1, Math.abs(segment[k].t - obs.t) / scale);
        const w = (1 - u * u * u) ** 3;
        weights.push(Math.max(w, 1e-4));
      } else {
        weights.push(1);
      }
    }

    const fitDegree = Math.min(degree, sampleCount - 1);
    const [sx, vx, ax] = fitLocalPolynomial1D(times, xs, weights, obs.t, fitDegree);
    const [sy, vy, ay] = fitLocalPolynomial1D(times, ys, weights, obs.t, fitDegree);

    return buildSample(
      obs,
      sx,
      sy,
      vx,
      vy,
      sampleCount >= 3 && fitDegree >= 2 ? ax : NaN,
      sampleCount >= 3 && fitDegree >= 2 ? ay : NaN,
      minSpeedForHeading,
      windowMeta,
      "smoothed_estimate",
      "smoothed_estimate",
    );
  });
}

function makeTransition1D(dt: number): Matrix {
  return new Matrix([
    [1, dt, 0.5 * dt * dt],
    [0, 1, dt],
    [0, 0, 1],
  ]);
}

function makeProcessNoise1D(dt: number, q: number): Matrix {
  const dt2 = dt * dt;
  const dt3 = dt2 * dt;
  const dt4 = dt3 * dt;
  const dt5 = dt4 * dt;
  return new Matrix([
    [(q * dt5) / 20, (q * dt4) / 8, (q * dt3) / 6],
    [(q * dt4) / 8, (q * dt3) / 3, (q * dt2) / 2],
    [(q * dt3) / 6, (q * dt2) / 2, q * dt],
  ]);
}

function runKalman1D(
  times: readonly number[],
  measurements: readonly number[],
  measurementNoise: number,
  processNoise: number,
  rtsSmooth: boolean,
): { pos: number[]; vel: number[]; acc: number[] } {
  const n = times.length;
  const R = Math.max(1e-8, measurementNoise * measurementNoise);
  const q = Math.max(1e-6, processNoise * processNoise);
  const H = new Matrix([[1, 0, 0]]);
  const Ht = H.transpose();
  const I3 = Matrix.eye(3);

  const initVel =
    n >= 2 && times[1] > times[0]
      ? (measurements[1] - measurements[0]) / (times[1] - times[0])
      : 0;

  let x = new Matrix([[measurements[0]], [initVel], [0]]);
  let P = new Matrix([
    [R, 0, 0],
    [0, 1e4, 0],
    [0, 0, 1e4],
  ]);

  const xFilt: Matrix[] = [];
  const PFilt: Matrix[] = [];
  const xPredList: Matrix[] = [];
  const PPredList: Matrix[] = [];
  const FList: Matrix[] = [];

  for (let k = 0; k < n; k++) {
    let xPred: Matrix;
    let PPred: Matrix;
    if (k === 0) {
      xPred = x.clone();
      PPred = P.clone();
    } else {
      const dt = Math.max(1e-6, times[k] - times[k - 1]);
      const F = makeTransition1D(dt);
      const Q = makeProcessNoise1D(dt, q);
      FList[k - 1] = F;
      xPred = F.mmul(x);
      PPred = F.mmul(P).mmul(F.transpose()).add(Q);
    }

    xPredList.push(xPred);
    PPredList.push(PPred);

    const innov = measurements[k] - xPred.get(0, 0);
    const S = PPred.get(0, 0) + R;
    const K = PPred.mmul(Ht).div(S);

    x = xPred.clone().add(K.clone().mul(innov));
    // Joseph stabilized covariance update preserves symmetry and positive semi-definiteness.
    const IKH = I3.clone().sub(K.mmul(H));
    P = IKH.mmul(PPred)
      .mmul(IKH.transpose())
      .add(K.mmul(K.transpose()).mul(R));

    xFilt.push(x);
    PFilt.push(P);
  }

  const xOut = xFilt.map((m) => m.clone());
  if (rtsSmooth && n >= 2) {
    for (let k = n - 2; k >= 0; k--) {
      const F = FList[k];
      const PPredNext = PPredList[k + 1];
      let invPPred: Matrix;
      try {
        invPPred = inverse(PPredNext);
      } catch {
        continue;
      }
      const C = PFilt[k].mmul(F.transpose()).mmul(invPPred);
      const diff = xOut[k + 1].clone().sub(xPredList[k + 1]);
      xOut[k] = xFilt[k].clone().add(C.mmul(diff));
    }
  }

  return {
    pos: xOut.map((m) => m.get(0, 0)),
    vel: xOut.map((m) => m.get(1, 0)),
    acc: xOut.map((m) => m.get(2, 0)),
  };
}

/**
 * 4. Kalman estimator: 2D constant-acceleration Kalman filter with variable-dt
 * state transitions and Rauch-Tung-Striebel backward smoothing. Resets cleanly
 * across every gap; marks derivatives unavailable when insufficient samples exist.
 */
export function computeKalmanSegment(
  segment: readonly ProjectedObservation[],
  minSpeedForHeading: number,
  isMetric: boolean,
  options: KalmanOptions = {},
): TrajectorySample[] {
  const n = segment.length;
  const measurementNoise = options.measurementNoise ?? (isMetric ? 0.15 : 1.5);
  const processNoise = options.processNoise ?? (isMetric ? 4.0 : 40.0);
  const rtsSmooth = options.rtsSmooth ?? true;

  if (n === 0) return [];

  if (n === 1) {
    const obs = segment[0];
    return [
      buildSample(
        obs,
        obs.X,
        obs.Y,
        NaN,
        NaN,
        NaN,
        NaN,
        minSpeedForHeading,
        {
          method: "kalman",
          leftIndex: 0,
          rightIndex: 0,
          sampleCount: 1,
          durationS: 0,
          isEndpoint: true,
          gapBefore: obs.gapBefore,
          gapAfter: obs.gapAfter,
          irregularTimestamps: false,
        },
        "observed_box",
        "unavailable",
      ),
    ];
  }

  const times = segment.map((o) => o.t);
  const xs = segment.map((o) => o.X);
  const ys = segment.map((o) => o.Y);

  const kx = runKalman1D(times, xs, measurementNoise, processNoise, rtsSmooth);
  const ky = runKalman1D(times, ys, measurementNoise, processNoise, rtsSmooth);
  const irregular = detectIrregularTimestamps(segment, 0, n - 1);
  const totalDuration = segment[n - 1].t - segment[0].t;

  return segment.map((obs, i) => {
    const leftIndex = 0;
    const rightIndex = rtsSmooth ? n - 1 : i;
    const durationS = rtsSmooth
      ? totalDuration
      : segment[i].t - segment[0].t;

    return buildSample(
      obs,
      kx.pos[i],
      ky.pos[i],
      kx.vel[i],
      ky.vel[i],
      n >= 3 ? kx.acc[i] : NaN,
      n >= 3 ? ky.acc[i] : NaN,
      minSpeedForHeading,
      {
        method: "kalman",
        leftIndex,
        rightIndex,
        sampleCount: rightIndex - leftIndex + 1,
        durationS,
        isEndpoint: i === 0 || i === n - 1,
        gapBefore: obs.gapBefore,
        gapAfter: obs.gapAfter,
        irregularTimestamps: irregular,
      },
      "smoothed_estimate",
      "smoothed_estimate",
    );
  });
}

export function methodLabel(method: TrajectoryMethod): string {
  switch (method) {
    case "raw":
      return "Raw finite difference";
    case "savitzky_golay":
      return "Savitzky-Golay";
    case "kalman":
      return "Kalman (RTS)";
    case "polynomial":
      return "Timestamp-aware polynomial";
  }
}
