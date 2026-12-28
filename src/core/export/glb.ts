import type { VisualProject } from "./charts";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { stop, type Point } from "../math";
import {
  type ProjectDocument,
  RESEARCH_VERIFICATION_WARNING,
} from "../projects/schema";
import { detectExportCapabilities, type ExportCapabilities } from "./types";
import { trackColor } from "./charts";

export type GlbExportResult =
  | {
      supported: true;
      bytes: Uint8Array;
      mimeType: "model/gltf-binary";
      filename: string;
      metadata: {
        projectId: string;
        schemaVersion: string;
        unit: "m" | "px";
        vehicleCount: number;
        warning: typeof RESEARCH_VERIFICATION_WARNING;
      };
    }
  | {
      supported: false;
      reason: string;
    };

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_TYPE_JSON = 0x4e4f534a; // "JSON"
const CHUNK_TYPE_BIN = 0x004e4942; // "BIN\0"

function decodeBase64DataUri(uri: string): Uint8Array | null {
  const marker = ";base64,";
  const idx = uri.indexOf(marker);
  if (idx === -1) return null;
  const b64 = uri.slice(idx + marker.length);
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Packs a glTF 2.0 JSON object (with optional embedded base64 buffer) into a
 * spec-compliant binary GLB 2.0 container.
 */
function packGltfJsonToGlb(gltf: Record<string, unknown>): Uint8Array {
  const clone = JSON.parse(JSON.stringify(gltf)) as Record<string, unknown>;
  let binChunk: Uint8Array | null = null;

  const buffers = clone.buffers as
    Array<{ uri?: string; byteLength: number }> | undefined;
  if (Array.isArray(buffers) && buffers.length === 1 && buffers[0].uri) {
    const decoded = decodeBase64DataUri(buffers[0].uri);
    if (decoded) {
      binChunk = decoded;
      delete buffers[0].uri;
      buffers[0].byteLength = decoded.byteLength;
    }
  }

  const jsonBytes = new TextEncoder().encode(JSON.stringify(clone));
  const jsonPaddedLen = (jsonBytes.byteLength + 3) & ~3;
  const binPaddedLen = binChunk ? (binChunk.byteLength + 3) & ~3 : 0;

  const totalLength =
    12 + 8 + jsonPaddedLen + (binChunk ? 8 + binPaddedLen : 0);

  const output = new Uint8Array(totalLength);
  const view = new DataView(output.buffer);

  // 12-byte GLB header
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, totalLength, true);

  // JSON chunk
  let offset = 12;
  view.setUint32(offset, jsonPaddedLen, true);
  view.setUint32(offset + 4, CHUNK_TYPE_JSON, true);
  offset += 8;
  output.set(jsonBytes, offset);
  for (let i = jsonBytes.byteLength; i < jsonPaddedLen; i++) {
    output[offset + i] = 0x20; // space padding per glTF 2.0 spec
  }
  offset += jsonPaddedLen;

  // Optional BIN chunk
  if (binChunk) {
    view.setUint32(offset, binPaddedLen, true);
    view.setUint32(offset + 4, CHUNK_TYPE_BIN, true);
    offset += 8;
    output.set(binChunk, offset);
    // Remaining padding bytes are already 0x00
  }

  return output;
}

/**
 * Provides a minimal Blob-backed FileReader fallback in non-browser runtimes
 * (e.g. Node.js unit tests) where Three.js GLTFExporter expects FileReader.
 */
async function withFileReaderSupport<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof globalThis.FileReader !== "undefined") {
    return fn();
  }

  class MinimalFileReader {
    result: string | ArrayBuffer | null = null;
    onloadend: (() => void) | null = null;
    onload: (() => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;

    readAsArrayBuffer(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          this.result = buf;
          this.onload?.();
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }

    readAsDataURL(blob: Blob): void {
      blob
        .arrayBuffer()
        .then((buf) => {
          const b64 = Buffer.from(buf).toString("base64");
          const mime = blob.type || "application/octet-stream";
          this.result = `data:${mime};base64,${b64}`;
          this.onload?.();
          this.onloadend?.();
        })
        .catch((err) => {
          this.onerror?.(err);
        });
    }
  }

  const g = globalThis as unknown as { FileReader?: unknown };
  const prev = g.FileReader;
  g.FileReader = MinimalFileReader;
  try {
    return await fn();
  } finally {
    if (prev === undefined) {
      delete g.FileReader;
    } else {
      g.FileReader = prev;
    }
  }
}

/**
 * Capability-gated binary GLB (.glb) exporter for the reconstructed 3D scene.
 * Builds ground plane, extruded vehicle proxies at currentTimeS, gap-split trajectory lines,
 * and optional counterfactual braking ghost vehicle.
 */
export async function exportSceneGlb(
  project: VisualProject,
  paths: Point[][],
  options?: {
    capabilities?: ExportCapabilities;
    gapThresholdS?: number;
  },
): Promise<GlbExportResult> {
  const caps = options?.capabilities ?? detectExportCapabilities();
  if (!caps.glb.supported) {
    return {
      supported: false,
      reason:
        caps.glb.reason ?? "GLB export is not supported in this environment.",
    };
  }

  const scene = new THREE.Scene();
  scene.name = `ReCrashAI_${project.projectId}`;
  scene.userData = {
    projectId: project.projectId,
    schemaVersion: project.schemaVersion,
    appVersion: project.appVersion,
    coordinateFrame: project.coordinateFrame,
    unit: project.unit,
    warning: RESEARCH_VERIFICATION_WARNING,
  };

  const isMetric = project.unit === "m";
  const scale = isMetric ? 1 : 0.05;
  const gapThreshold =
    options?.gapThresholdS ?? 1.55 / Math.max(0.1, project.timing.sampleRateHz);

  const groundGeom = new THREE.PlaneGeometry(60, 60);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x1a2634,
    roughness: 0.9,
    metalness: 0.05,
  });
  const ground = new THREE.Mesh(groundGeom, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.name = isMetric ? "RoadPlaneMeters" : "PixelReferencePlane";
  scene.add(ground);

  let vehicleCount = 0;

  for (const track of paths) {
    if (track.length === 0) continue;
    const id = track[0].id;
    const hexColor = new THREE.Color(trackColor(id));

    let segment: THREE.Vector3[] = [];
    const flushSegment = (segIndex: number) => {
      if (segment.length >= 2) {
        const lineGeom = new THREE.BufferGeometry().setFromPoints(segment);
        const lineMat = new THREE.MeshBasicMaterial({ color: hexColor });
        const line = new THREE.Line(lineGeom, lineMat);
        line.name = `Trajectory_V${id}_seg${segIndex}`;
        scene.add(line);
      }
      segment = [];
    };

    let segIndex = 0;
    let prevT: number | null = null;
    for (const pt of track) {
      if (!Number.isFinite(pt.X) || !Number.isFinite(pt.Y)) {
        flushSegment(segIndex++);
        prevT = null;
        continue;
      }
      if (prevT !== null && pt.t - prevT > gapThreshold) {
        flushSegment(segIndex++);
      }
      segment.push(new THREE.Vector3(pt.X * scale, 0.05, -pt.Y * scale));
      prevT = pt.t;
    }
    flushSegment(segIndex);

    const nearest = track
      .filter((p) => Number.isFinite(p.X) && Number.isFinite(p.Y))
      .sort(
        (a, b) =>
          Math.abs(a.t - project.currentTimeS) -
          Math.abs(b.t - project.currentTimeS),
      )[0];

    if (
      nearest &&
      Math.abs(nearest.t - project.currentTimeS) <=
        0.51 / project.timing.sampleRateHz
    ) {
      const boxGeom = isMetric
        ? new THREE.BoxGeometry(4.4, 1.45, 1.85)
        : new THREE.BoxGeometry(0.8, 0.6, 0.8);
      const boxMat = new THREE.MeshStandardMaterial({
        color: hexColor,
        roughness: 0.45,
        metalness: 0.2,
      });
      const vehicle = new THREE.Mesh(boxGeom, boxMat);
      vehicle.position.set(
        nearest.X * scale,
        isMetric ? 0.725 : 0.3,
        -nearest.Y * scale,
      );
      if (Number.isFinite(nearest.angle)) {
        vehicle.rotation.y = nearest.angle;
      }
      vehicle.name = `Vehicle_V${String(id).padStart(2, "0")}`;
      scene.add(vehicle);
      vehicleCount++;
    }
  }

  if (
    project.simulation &&
    project.currentTimeS >= project.simulation.origin.t
  ) {
    const { origin, delayS, speedMs, mu } = project.simulation;
    const dist = stop(speedMs, delayS, mu, project.currentTimeS - origin.t);
    const gx = origin.X + dist * Math.cos(origin.angle);
    const gy = origin.Y + dist * Math.sin(origin.angle);
    const ghostGeom = new THREE.BoxGeometry(4.4, 1.45, 1.85);
    const ghostMat = new THREE.MeshStandardMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.65,
    });
    const ghost = new THREE.Mesh(ghostGeom, ghostMat);
    ghost.position.set(gx * scale, 0.725, -gy * scale);
    ghost.rotation.y = origin.angle;
    ghost.name = "Counterfactual_SIM";
    scene.add(ghost);
  }

  const exporter = new GLTFExporter();
  const gltfJson = await withFileReaderSupport(
    () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        exporter.parse(
          scene,
          (result) => {
            if (
              result &&
              typeof result === "object" &&
              !(result instanceof ArrayBuffer)
            ) {
              resolve(result as Record<string, unknown>);
            } else {
              reject(
                new Error(
                  "GLTFExporter did not produce a glTF JSON structure.",
                ),
              );
            }
          },
          (err) => {
            reject(err instanceof Error ? err : new Error(String(err)));
          },
          { binary: false },
        );
      }),
  );

  // Embed explicit provenance & warning in glTF asset extras
  const asset = (gltfJson.asset as Record<string, unknown>) ?? {
    version: "2.0",
  };
  asset.extras = {
    projectId: project.projectId,
    schemaVersion: project.schemaVersion,
    unit: project.unit,
    warning: RESEARCH_VERIFICATION_WARNING,
  };
  gltfJson.asset = asset;

  const bytes = packGltfJsonToGlb(gltfJson);

  scene.traverse((obj) => {
    if ("geometry" in obj && obj.geometry instanceof THREE.BufferGeometry) {
      obj.geometry.dispose();
    }
    if ("material" in obj && obj.material instanceof THREE.Material) {
      obj.material.dispose();
    }
  });

  return {
    supported: true,
    bytes,
    mimeType: "model/gltf-binary",
    filename: `${project.projectId}-scene.glb`,
    metadata: {
      projectId: project.projectId,
      schemaVersion: project.schemaVersion,
      unit: project.unit,
      vehicleCount,
      warning: RESEARCH_VERIFICATION_WARNING,
    },
  };
}
