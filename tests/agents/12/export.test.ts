import { describe, expect, it } from "vitest";
import {
  buildAnalysisExportJson,
  buildAnalysisPdf,
  buildSpeedChartSvg,
  buildTracksCsv,
  buildTrajectoryChartSvg,
  createCanvasRecorder,
  exportSceneGlb,
  parseTracksCsv,
} from "../../../src/core/export";
import { RESEARCH_VERIFICATION_WARNING } from "../../../src/core/projects";
import {
  createSyntheticFixture,
  FIXED_SHA256,
  FIXED_TIMESTAMP_ISO,
  TINY_SYNTHETIC_PNG_DATA_URL,
} from "./fixtures";

describe("Agent 12 · Reproducible exports (CSV, JSON, SVG, PDF, GLB, Recording)", () => {
  it("exports and parses CSV while preserving unavailable derivatives as empty/null (never 0)", () => {
    const { project, paths } = createSyntheticFixture();
    const csv = buildTracksCsv(project, paths);
    const parsed = parseTracksCsv(csv);

    const totalSamples = paths.flat().length;
    expect(parsed).toHaveLength(totalSamples);

    const isolated = parsed.find((r) => Math.abs(r.time_s - 5.8) < 1e-6);
    expect(isolated).toBeDefined();
    expect(isolated?.speed).toBeNull();
    expect(isolated?.acc).toBeNull();
    expect(isolated?.vx).toBeNull();
    expect(isolated?.vy).toBeNull();

    const validRow = parsed.find((r) => r.speed !== null);
    expect(validRow).toBeDefined();
    expect(validRow?.unit).toBe("m");
    expect(validRow?.coordinate_frame).toBe("road_plane_meters");
  });

  it("exports versioned reproducible JSON with exact warning and explicit unavailable derivatives", () => {
    const { project, paths } = createSyntheticFixture();
    const json1 = buildAnalysisExportJson(project, paths, {
      generatedAtIso: FIXED_TIMESTAMP_ISO,
    });
    const json2 = buildAnalysisExportJson(project, paths, {
      generatedAtIso: FIXED_TIMESTAMP_ISO,
    });
    expect(json1).toBe(json2);

    const parsed = JSON.parse(json1);
    expect(parsed.warning).toBe(RESEARCH_VERIFICATION_WARNING);
    expect(parsed.projectId).toBe(project.projectId);
    expect(parsed.provenance.source.sha256).toBe(FIXED_SHA256);
    expect(parsed.provenance.assumptions.length).toBeGreaterThan(0);

    const allSamples = parsed.tracks.flat();
    const isolated = allSamples.find(
      (s: { t: number }) => Math.abs(s.t - 5.8) < 1e-6,
    );
    expect(isolated.speed).toBeNull();
    expect(isolated.derivativeStatus).toBe("unavailable");
  });

  it("generates valid deterministic SVG speed and trajectory charts with units and warning", () => {
    const { project, paths } = createSyntheticFixture();
    const speedSvg = buildSpeedChartSvg(project, paths);
    const trajSvg = buildTrajectoryChartSvg(project, paths);

    expect(speedSvg.startsWith("<svg ")).toBe(true);
    expect(speedSvg.endsWith("</svg>")).toBe(true);
    expect(speedSvg).toContain("Speed vs. Time (m/s)");
    expect(speedSvg).toContain(RESEARCH_VERIFICATION_WARNING);
    expect(speedSvg).toContain("unavailable samples omitted");

    expect(trajSvg.startsWith("<svg ")).toBe(true);
    expect(trajSvg).toContain("Top-Down Trajectories (m)");
    expect(trajSvg).toContain(RESEARCH_VERIFICATION_WARNING);
    expect(trajSvg).toContain('stroke="#c084fc"');
  });

  it("generates reproducible multi-page PDF with metadata, hash, frames, charts, assumptions, edits, simulations, and warning on every page", () => {
    const { project, paths } = createSyntheticFixture();
    const built1 = buildAnalysisPdf({
      project,
      paths,
      generatedAtIso: FIXED_TIMESTAMP_ISO,
      sourceFrameDataUrl: TINY_SYNTHETIC_PNG_DATA_URL,
      sceneFrameDataUrl: TINY_SYNTHETIC_PNG_DATA_URL,
    });
    const built2 = buildAnalysisPdf({
      project,
      paths,
      generatedAtIso: FIXED_TIMESTAMP_ISO,
      sourceFrameDataUrl: TINY_SYNTHETIC_PNG_DATA_URL,
      sceneFrameDataUrl: TINY_SYNTHETIC_PNG_DATA_URL,
    });

    const text = new TextDecoder("latin1").decode(built1.bytes);
    expect(text.startsWith("%PDF-")).toBe(true);
    expect(built1.bytes).toEqual(built2.bytes);

    expect(built1.metadata.pageCount).toBeGreaterThanOrEqual(3);
    expect(built1.metadata.includedSourceFrame).toBe(true);
    expect(built1.metadata.includedSceneFrame).toBe(true);
    expect(built1.metadata.sourceSha256).toBe(FIXED_SHA256);

    expect(text).toContain(project.projectId);
    expect(text).toContain(FIXED_SHA256);
    expect(text).toContain(RESEARCH_VERIFICATION_WARNING);
    expect(text).toContain("Counterfactual Simulation");
    expect(text).toContain("Manual Edit Audit Log");
    expect(text).toContain("Scientific Assumptions");
    expect(text).toContain("unavailable");
    expect(text).toContain(`Page 1 of ${built1.metadata.pageCount}`);
    expect(text).toContain(
      `Page ${built1.metadata.pageCount} of ${built1.metadata.pageCount}`,
    );
  });

  it("excludes unapproved local source frames from PDF unless explicitly approved", () => {
    const { project, paths } = createSyntheticFixture();
    const localUnapproved = {
      ...project,
      source: {
        ...project.source,
        kind: "local" as const,
        approvedForExport: false,
      },
    };
    const built = buildAnalysisPdf({
      project: localUnapproved,
      paths,
      generatedAtIso: FIXED_TIMESTAMP_ISO,
      sourceFrameDataUrl: TINY_SYNTHETIC_PNG_DATA_URL,
      sceneFrameDataUrl: null,
    });

    expect(built.metadata.includedSourceFrame).toBe(false);
    const text = new TextDecoder("latin1")
      .decode(built.bytes)
      .replace(/\\\(/g, "(")
      .replace(/\\\)/g, ")");
    expect(text).toContain("Source frame excluded (unapproved local media)");
  });

  it("exports valid binary GLB (.glb) and respects capability gating", async () => {
    const { project, paths } = createSyntheticFixture();

    const gatedOff = await exportSceneGlb(project, paths, {
      capabilities: {
        glb: { supported: false, reason: "Disabled in test" },
        recording: { supported: false, preferredMimeType: null, supportedMimeTypes: [] },
        png: { supported: false },
        svg: { supported: true },
        pdf: { supported: true },
      },
    });
    expect(gatedOff.supported).toBe(false);
    if (!gatedOff.supported) {
      expect(gatedOff.reason).toBe("Disabled in test");
    }

    const glb = await exportSceneGlb(project, paths);
    expect(glb.supported).toBe(true);
    if (glb.supported) {
      expect(glb.bytes.byteLength).toBeGreaterThan(100);
      const view = new DataView(
        glb.bytes.buffer,
        glb.bytes.byteOffset,
        glb.bytes.byteLength,
      );
      expect(view.getUint32(0, true)).toBe(0x46546c67);
      expect(view.getUint32(4, true)).toBe(2);
      expect(view.getUint32(8, true)).toBe(glb.bytes.byteLength);
      // Verify JSON chunk header and embedded warning
      const jsonChunkLen = view.getUint32(12, true);
      expect(view.getUint32(16, true)).toBe(0x4e4f534a);
      const jsonStr = new TextDecoder().decode(
        glb.bytes.subarray(20, 20 + jsonChunkLen),
      );
      const parsedGltf = JSON.parse(jsonStr);
      expect(parsedGltf.asset.extras.warning).toBe(RESEARCH_VERIFICATION_WARNING);
      expect(parsedGltf.asset.extras.projectId).toBe(project.projectId);
      expect(glb.metadata.vehicleCount).toBeGreaterThanOrEqual(1);
    }
  });

  it("gates canvas recording cleanly when unsupported and supports start/stop lifecycle when supported", async () => {
    const unsupported = createCanvasRecorder(null);
    expect(unsupported.supported).toBe(false);

    let stoppedTrack = false;
    const fakeStream = {
      getTracks: () => [
        {
          stop() {
            stoppedTrack = true;
          },
        },
      ],
    } as unknown as MediaStream;

    const fakeCanvas = {
      captureStream: () => fakeStream,
    } as unknown as HTMLCanvasElement;

    const handle = createCanvasRecorder(fakeCanvas, {
      capabilities: {
        glb: { supported: true },
        recording: {
          supported: true,
          preferredMimeType: "video/webm;codecs=vp9",
          supportedMimeTypes: ["video/webm;codecs=vp9"],
        },
        png: { supported: true },
        svg: { supported: true },
        pdf: { supported: true },
      },
      mediaRecorderFactory: () => {
        const mockRecorder = {
          state: "inactive",
          ondataavailable: null as ((e: BlobEvent) => void) | null,
          onstop: null as (() => void) | null,
          onerror: null as (() => void) | null,
          start() {
            mockRecorder.state = "recording";
            mockRecorder.ondataavailable?.({
              data: new Blob([new Uint8Array([1, 2, 3, 4])], {
                type: "video/webm",
              }),
            } as BlobEvent);
          },
          stop() {
            mockRecorder.state = "inactive";
            mockRecorder.onstop?.();
          },
        };
        return mockRecorder as unknown as MediaRecorder;
      },
    });

    expect(handle.supported).toBe(true);
    if (handle.supported) {
      handle.start();
      expect(handle.getState()).toBe("recording");
      const blob = await handle.stop();
      expect(handle.getState()).toBe("stopped");
      expect(blob.size).toBe(4);
      expect(stoppedTrack).toBe(true);
    }
  });
});
