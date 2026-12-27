import type { DistributionFamily } from "./types";

/**
 * Deterministic 32-bit Mulberry32 PRNG.
 * Produces repeatable streams across JavaScript engines for a given uint32 seed.
 */
export class SeededRng {
  private state: number;
  private spareGaussian: number | null = null;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  /** Returns a uniform float in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Zero-mean uniform draw with variance sigma^2 (bounds +/- sqrt(3)*sigma). */
  nextSymmetricUniform(sigma: number): number {
    if (sigma <= 0) return 0;
    return (this.next() - 0.5) * Math.sqrt(12) * sigma;
  }

  /** Zero-mean standard normal draw scaled by sigma via Box-Muller transform. */
  nextGaussian(sigma: number): number {
    if (sigma <= 0) return 0;
    if (this.spareGaussian !== null) {
      const val = this.spareGaussian;
      this.spareGaussian = null;
      return val * sigma;
    }
    let u = 0;
    let v = 0;
    while (u <= 1e-12) u = this.next();
    v = this.next();
    const r = Math.sqrt(-2 * Math.log(u));
    const theta = 2 * Math.PI * v;
    this.spareGaussian = r * Math.sin(theta);
    return r * Math.cos(theta) * sigma;
  }

  /** Draw zero-mean noise with standard deviation sigma from the configured family. */
  nextNoise(sigma: number, family: DistributionFamily): number {
    if (sigma <= 0) return 0;
    return family === "gaussian"
      ? this.nextGaussian(sigma)
      : this.nextSymmetricUniform(sigma);
  }

  /** Pick an integer in [0, count - 1]. */
  nextInt(count: number): number {
    if (count <= 1) return 0;
    return Math.floor(this.next() * count);
  }

  /** Derive a deterministic independent child stream using a 32-bit salt. */
  fork(salt: number): SeededRng {
    const mixed =
      (Math.imul(this.state ^ 0x9e3779b9, 0x85ebca6b) ^
        Math.imul(salt >>> 0, 0xc2b2ae35)) >>>
      0;
    return new SeededRng(mixed || 1);
  }
}
