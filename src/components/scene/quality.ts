import type * as THREE from "three";
import type { QualityTier } from "./types";

export type QualityProfile = {
  tier: QualityTier;
  dpr: [number, number];
  shadows: boolean;
  wheelSegments: number;
  ellipseSegments: number;
  showSignalsAndBarriers: boolean;
  antialias: boolean;
};

export const QUALITY_PROFILES: Record<QualityTier, QualityProfile> = {
  high: {
    tier: "high",
    dpr: [1, 2],
    shadows: true,
    wheelSegments: 18,
    ellipseSegments: 48,
    showSignalsAndBarriers: true,
    antialias: true,
  },
  medium: {
    tier: "medium",
    dpr: [1, 1.5],
    shadows: false,
    wheelSegments: 12,
    ellipseSegments: 32,
    showSignalsAndBarriers: true,
    antialias: true,
  },
  low: {
    tier: "low",
    dpr: [0.75, 1],
    shadows: false,
    wheelSegments: 8,
    ellipseSegments: 20,
    showSignalsAndBarriers: false,
    antialias: false,
  },
};

/**
 * Hysteresis-guarded adaptive quality controller.
 * Steps quality down if average frame time exceeds budget and steps back up only after sustained headroom.
 */
export class AdaptiveQualityController {
  private tier: QualityTier;
  private samples: number[] = [];
  private readonly windowSize: number;
  private cooldownFrames = 0;
  private readonly cooldownLimit: number;

  constructor(
    initialTier: QualityTier = "high",
    windowSize = 20,
    cooldownLimit = 30,
  ) {
    this.tier = initialTier;
    this.windowSize = windowSize;
    this.cooldownLimit = cooldownLimit;
  }

  getTier(): QualityTier {
    return this.tier;
  }

  getProfile(): QualityProfile {
    return QUALITY_PROFILES[this.tier];
  }

  setTier(tier: QualityTier): void {
    this.tier = tier;
    this.samples = [];
    this.cooldownFrames = this.cooldownLimit;
  }

  getAverageFrameMs(): number {
    if (this.samples.length === 0) return 16.67;
    return this.samples.reduce((a, b) => a + b, 0) / this.samples.length;
  }

  recordFrame(deltaMs: number): QualityTier {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return this.tier;
    const clamped = Math.min(250, deltaMs);
    this.samples.push(clamped);
    if (this.samples.length > this.windowSize) {
      this.samples.shift();
    }
    if (this.cooldownFrames > 0) {
      this.cooldownFrames--;
      return this.tier;
    }
    if (this.samples.length < this.windowSize) {
      return this.tier;
    }

    const avg = this.getAverageFrameMs();
    if (avg > 40 && this.tier !== "low") {
      this.tier = "low";
      this.cooldownFrames = this.cooldownLimit;
      this.samples = [];
    } else if (avg > 26 && this.tier === "high") {
      this.tier = "medium";
      this.cooldownFrames = this.cooldownLimit;
      this.samples = [];
    } else if (avg < 14 && this.tier === "low") {
      this.tier = "medium";
      this.cooldownFrames = this.cooldownLimit;
      this.samples = [];
    } else if (avg < 12 && this.tier === "medium") {
      this.tier = "high";
      this.cooldownFrames = this.cooldownLimit;
      this.samples = [];
    }
    return this.tier;
  }
}

export type DisposableLike = {
  dispose: () => void;
};

/**
 * Tracks GPU-backed geometries, materials, and textures for explicit disposal profiling.
 */
export class ResourceTracker {
  private active = new Set<DisposableLike>();
  private disposedCount = 0;

  track<T extends DisposableLike>(resource: T): T {
    this.active.add(resource);
    return resource;
  }

  dispose(resource: DisposableLike): void {
    if (this.active.has(resource)) {
      this.active.delete(resource);
      resource.dispose();
      this.disposedCount++;
    }
  }

  disposeAll(): number {
    let count = 0;
    for (const resource of Array.from(this.active)) {
      resource.dispose();
      this.active.delete(resource);
      this.disposedCount++;
      count++;
    }
    return count;
  }

  getStats(): { active: number; disposed: number } {
    return {
      active: this.active.size,
      disposed: this.disposedCount,
    };
  }
}

/**
 * Recursively disposes geometries, materials, and attached textures under a Three.js Object3D subtree.
 * Returns counts of disposed geometries, materials, and textures for profiling.
 */
export function disposeObject3D(root: THREE.Object3D): {
  geometries: number;
  materials: number;
  textures: number;
} {
  const seenGeometries = new Set<THREE.BufferGeometry>();
  const seenMaterials = new Set<THREE.Material>();
  const seenTextures = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh & {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (mesh.geometry && !seenGeometries.has(mesh.geometry)) {
      seenGeometries.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const mat of mats) {
      if (seenMaterials.has(mat)) continue;
      seenMaterials.add(mat);
      const record = mat as unknown as Record<string, unknown>;
      for (const value of Object.values(record)) {
        if (
          value &&
          typeof value === "object" &&
          "isTexture" in value &&
          typeof (value as THREE.Texture).dispose === "function"
        ) {
          const tex = value as THREE.Texture;
          if (!seenTextures.has(tex)) {
            seenTextures.add(tex);
            tex.dispose();
          }
        }
      }
      mat.dispose();
    }
  });

  return {
    geometries: seenGeometries.size,
    materials: seenMaterials.size,
    textures: seenTextures.size,
  };
}

export function detectWebGLSupport(): {
  supported: boolean;
  version: 2 | 1 | 0;
  reason?: string;
} {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return { supported: false, version: 0, reason: "Non-browser environment" };
  }
  try {
    const canvas = document.createElement("canvas");
    const gl2 = canvas.getContext("webgl2");
    if (gl2) {
      const lose = gl2.getExtension("WEBGL_lose_context");
      lose?.loseContext();
      return { supported: true, version: 2 };
    }
    const gl1 =
      canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (gl1) {
      const lose = (gl1 as WebGLRenderingContext).getExtension(
        "WEBGL_lose_context",
      );
      lose?.loseContext();
      return { supported: true, version: 1 };
    }
    return { supported: false, version: 0, reason: "WebGL context unavailable" };
  } catch (err) {
    return {
      supported: false,
      version: 0,
      reason: err instanceof Error ? err.message : "WebGL probe failed",
    };
  }
}
