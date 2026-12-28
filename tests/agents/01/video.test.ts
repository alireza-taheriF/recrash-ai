import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  analyzeDetailed,
  type WorkerLike,
} from "../../../src/core/analyze";
import {
  MAX_ANALYSIS_SAMPLES,
  MediaResourceRegistry,
  MediaValidationError,
  SUPPORTED_PLAYBACK_RATES,
  VideoSyncClock,
  buildSampleSchedule,
  decodeFramesNative,
  decodeFramesWithWebCodecs,
  estimateWorkload,
  parseVideoContainer,
  resolveNearestIndexedFrame,
  selectRequiredDecodeIndices,
  validateMediaByteSize,
  validateTrimAndSampling,
} from "../../../src/core/video";

import { seekNativeVideoFrame } from "../../../src/core/video/decoder";

const FIXTURES_DIR = path.resolve(__dirname, "fixtures");
const PUBLIC_DIR = path.resolve(__dirname, "../../../public");

function createMockCanvasEnvironment() {
  const createdCanvases: { width: number; height: number }[] = [];
  const origDocument = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).document = {
    createElement(tag: string) {
      if (tag !== "canvas") throw new Error(`Unexpected tag ${tag}`);
      const c = {
        width: 0,
        height: 0,
        getContext() {
          return {
            drawImage() {},
            getImageData(_x: number, _y: number, w: number, h: number) {
              return { data: new Uint8ClampedArray(w * h * 4) };
            },
          };
        },
      };
      createdCanvases.push(c);
      return c;
    },
  };
  return {
    createdCanvases,
    restore() {
      if (origDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = origDocument;
      }
    },
  };
}

function createMockVideoElement(options: {
  duration: number;
  width: number;
  height: number;
  withRvfc?: boolean;
  ptsOffsetSec?: number;
  failOnSeek?: boolean;
  seekDelayMs?: number;
}) {
  const listeners = new Map<string, Set<() => void>>();
  let currentTime = 0;
  let playbackRate = 1;
  let rvfcCallback:
    | ((now: number, meta: { mediaTime: number }) => void)
    | null = null;
  let rvfcHandle = 0;
  const cancelledRvfcHandles: number[] = [];

  const emit = (event: string) => {
    const set = listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) fn();
  };

  const video: Record<string, unknown> = {
    duration: options.duration,
    videoWidth: options.width,
    videoHeight: options.height,
    readyState: 4,
    src: "",
    get playbackRate() {
      return playbackRate;
    },
    set playbackRate(v: number) {
      playbackRate = v;
    },
    get currentTime() {
      return currentTime;
    },
    set currentTime(t: number) {
      currentTime = t;
      const delay = options.seekDelayMs ?? 1;
      setTimeout(() => {
        if (options.failOnSeek) {
          emit("error");
          return;
        }
        if (options.withRvfc && rvfcCallback) {
          const cb = rvfcCallback;
          rvfcCallback = null;
          cb(performance.now(), {
            mediaTime: t + (options.ptsOffsetSec ?? 0.012),
          });
        }
        emit("seeked");
      }, delay);
    },
    addEventListener(event: string, fn: () => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
    },
    removeEventListener(event: string, fn: () => void) {
      listeners.get(event)?.delete(fn);
    },
    play: vi.fn(async () => {}),
    pause: vi.fn(() => {}),
  };

  if (options.withRvfc) {
    video.requestVideoFrameCallback = (
      cb: (now: number, meta: { mediaTime: number }) => void,
    ) => {
      rvfcCallback = cb;
      return ++rvfcHandle;
    };
    video.cancelVideoFrameCallback = (handle: number) => {
      cancelledRvfcHandles.push(handle);
      rvfcCallback = null;
    };
  }

  return {
    video: video as unknown as HTMLVideoElement,
    getListenerCount: () =>
      Array.from(listeners.values()).reduce((sum, s) => sum + s.size, 0),
    cancelledRvfcHandles,
  };
}

describe("01 · Container parsing (VFR MP4, CFR MP4, WebM, malformed)", () => {
  it("indexes variable-frame-rate MP4 with exact ffprobe presentation timestamps", () => {
    const bytes = fs.readFileSync(path.join(FIXTURES_DIR, "vfr.mp4"));
    const info = parseVideoContainer(bytes);

    expect(info.container).toBe("mp4");
    expect(info.widthPx).toBe(160);
    expect(info.heightPx).toBe(90);
    expect(info.codec).toMatch(/^avc1\.[0-9A-F]{6}$/);
    expect(info.codecDescription).not.toBeNull();
    expect(info.frameCount).toBe(11);
    // mdhd 14848 ticks at 12800 Hz and elst 1160 ms. ffprobe ends at the final PTS, 1.12 s.
    expect(info.durationSec).toBeCloseTo(14848 / 12800, 3);
    expect(info.isVariableFrameRate).toBe(true);
    expect(info.timingSource).toBe("webcodecs");
    expect(info.isApproximate).toBe(false);

    const expectedPts = [
      0.0, 0.04, 0.16, 0.2, 0.4, 0.44, 0.6, 0.68, 0.92, 1.0, 1.12,
    ];
    expect(info.frames.length).toBe(expectedPts.length);
    for (let i = 0; i < expectedPts.length; i++) {
      expect(info.frames[i].presentationTimeSec).toBeCloseTo(
        expectedPts[i],
        3,
      );
      expect(info.frames[i].byteSize).toBeGreaterThan(0);
    }
    expect(info.frames[0].isKeyFrame).toBe(true);
  });

  it("indexes repository synthetic clip public/0.mp4 accurately", () => {
    const bytes = fs.readFileSync(path.join(PUBLIC_DIR, "0.mp4"));
    const info = parseVideoContainer(bytes);

    expect(info.container).toBe("mp4");
    expect(info.widthPx).toBe(960);
    expect(info.heightPx).toBe(540);
    expect(info.frameCount).toBe(121);
    expect(info.isVariableFrameRate).toBe(false);
    expect(info.nominalFps).toBeCloseTo(20, 1);
    expect(info.durationSec).toBeCloseTo(6.05, 2);
  });

  it("indexes WebM (VP9) container with exact presentation timestamps", () => {
    const bytes = fs.readFileSync(path.join(FIXTURES_DIR, "sample.webm"));
    const info = parseVideoContainer(bytes);

    expect(info.container).toBe("webm");
    expect(info.widthPx).toBe(160);
    expect(info.heightPx).toBe(90);
    expect(info.codec).toBe("vp09.00.10.08");
    expect(info.frameCount).toBe(10);
    expect(info.timingSource).toBe("webcodecs");
    expect(info.isApproximate).toBe(false);

    for (let i = 0; i < 10; i++) {
      expect(info.frames[i].presentationTimeSec).toBeCloseTo(i * 0.1, 3);
      expect(info.frames[i].byteSize).toBeGreaterThan(0);
    }
  });

  it("rejects empty, unsupported, and malformed MP4/WebM inputs with typed errors", () => {
    expect(() => parseVideoContainer(new Uint8Array(0))).toThrowError(
      MediaValidationError,
    );
    expect(() =>
      parseVideoContainer(new TextEncoder().encode("not a video file at all")),
    ).toThrowError(MediaValidationError);

    // MP4 ftyp box with no moov atom
    const ftypOnly = new Uint8Array([
      0x00, 0x00, 0x00, 0x10, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d,
      0x00, 0x00, 0x00, 0x00,
    ]);
    expect(() => parseVideoContainer(ftypOnly)).toThrowError(/moov/i);

    // Truncated MP4 box size larger than buffer
    const truncatedMp4 = new Uint8Array([
      0x00, 0x00, 0x10, 0x00, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73,
    ]);
    expect(() => parseVideoContainer(truncatedMp4)).toThrowError(
      MediaValidationError,
    );

    // Truncated WebM EBML header with no Segment
    const truncatedWebm = new Uint8Array([
      0x1a, 0x45, 0xdf, 0xa3, 0x82, 0x42, 0x86,
    ]);
    expect(() => parseVideoContainer(truncatedWebm)).toThrowError(
      MediaValidationError,
    );
  });
});

describe("01 · Workload estimation, trim validation, and bounded sampling", () => {
  it("clamps sampling at 1,800 frames and warns on approximate timing and VFR", () => {
    const vfrBytes = fs.readFileSync(path.join(FIXTURES_DIR, "vfr.mp4"));
    const vfrInfo = parseVideoContainer(vfrBytes);

    const est = estimateWorkload({
      config: { startSec: 0, endSec: 200, hz: 30, widthPx: 480 },
      durationSec: 200,
      videoWidthPx: 1920,
      videoHeightPx: 1080,
      decodeBackend: "native",
      timingSource: "seek-approximate",
      trackInfo: vfrInfo,
    });

    expect(est.sampleCount).toBe(MAX_ANALYSIS_SAMPLES);
    expect(est.requestedSampleCount).toBe(6000);
    expect(est.clamped).toBe(true);
    expect(est.analysisWidthPx).toBe(480);
    expect(est.analysisHeightPx).toBe(270);
    expect(est.isApproximateTiming).toBe(true);
    expect(est.warnings.some((w) => /bounded to 1800/i.test(w))).toBe(true);
    expect(est.warnings.some((w) => /approximate/i.test(w))).toBe(true);
    expect(est.warnings.some((w) => /variable frame rate/i.test(w))).toBe(true);

    const schedule = buildSampleSchedule(0, 200, 30);
    expect(schedule.length).toBe(MAX_ANALYSIS_SAMPLES);
    expect(schedule[0]).toBe(0);
    expect(schedule[schedule.length - 1]).toBeLessThanOrEqual(200);
  });

  it("rejects invalid trim bounds, invalid hz, and oversized files", () => {
    expect(() =>
      validateTrimAndSampling(
        { startSec: 3, endSec: 2, hz: 10, widthPx: 480 },
        6,
        960,
        540,
      ),
    ).toThrowError(MediaValidationError);
    expect(() =>
      validateTrimAndSampling(
        { startSec: 0, endSec: 6, hz: 0, widthPx: 480 },
        6,
        960,
        540,
      ),
    ).toThrowError(MediaValidationError);
    expect(() => validateMediaByteSize(600_000_000)).toThrowError(
      MediaValidationError,
    );
  });
});

describe("01 · VideoSyncClock: PTS sync, reverse, stepping, loop, rates, and resource cleanup", () => {
  it("keeps presentation time and requested time separate within one decoded frame on VFR MP4", () => {
    const vfrBytes = fs.readFileSync(path.join(FIXTURES_DIR, "vfr.mp4"));
    const vfrInfo = parseVideoContainer(vfrBytes);
    const clock = new VideoSyncClock({ trackInfo: vfrInfo });

    // Request 0.27 s (between frame 3 at 0.20 s and frame 4 at 0.40 s -> nearest is 0.20 s)
    const state = clock.seek(0.27);
    expect(state.requestedTimeSec).toBeCloseTo(0.27, 6);
    expect(state.presentationTimeSec).toBeCloseTo(0.2, 3);
    expect(state.canonicalTimeSec).toBeCloseTo(state.presentationTimeSec, 6);
    expect(state.driftSec).toBeCloseTo(-0.07, 3);
    expect(Math.abs(state.driftSec)).toBeLessThanOrEqual(
      vfrInfo.maxFrameDeltaSec! + 1e-6,
    );
    expect(state.frameIndex).toBe(3);
    expect(state.isApproximate).toBe(false);
    expect(state.timingSource).toBe("webcodecs");

    // Step forward and backward across exact VFR frames
    const next = clock.stepFrame(1);
    expect(next.frameIndex).toBe(4);
    expect(next.presentationTimeSec).toBeCloseTo(0.4, 3);

    const prev = clock.stepFrame(-1);
    expect(prev.frameIndex).toBe(3);
    expect(prev.presentationTimeSec).toBeCloseTo(0.2, 3);

    clock.dispose();
  });

  it("explicitly labels seek-only timing as approximate when unindexed and without rVFC", () => {
    const { video } = createMockVideoElement({
      duration: 6,
      width: 960,
      height: 540,
      withRvfc: false,
    });
    const clock = new VideoSyncClock({ video });
    const s = clock.seek(2.5);
    expect(s.timingSource).toBe("seek-approximate");
    expect(s.isApproximate).toBe(true);
    expect(s.timingLabel).toMatch(/approximate/i);
    clock.dispose();
  });

  it("supports all requested playback rates, reverse playback, and A-B loop wrap-around", async () => {
    const vfrBytes = fs.readFileSync(path.join(FIXTURES_DIR, "vfr.mp4"));
    const vfrInfo = parseVideoContainer(vfrBytes);
    const { video } = createMockVideoElement({
      duration: vfrInfo.durationSec,
      width: 160,
      height: 90,
    });
    const clock = new VideoSyncClock({ video, trackInfo: vfrInfo });

    for (const rate of SUPPORTED_PLAYBACK_RATES) {
      const applied = clock.setRate(rate);
      expect(applied).toBe(rate);
      expect(video.playbackRate).toBe(rate);
    }

    // Configure A-B loop [0.20, 0.92] and test reverse playback wrap-around at 2x
    clock.setRate(2);
    clock.setLoop({ enabled: true, startSec: 0.2, endSec: 0.92 });
    clock.seek(0.4);
    await clock.play(-1);

    // Advance 0.15 s wall time at 2x reverse => -0.30 s media delta => 0.10 s -> wraps to 0.82 s
    const wrapped = clock.advanceByWallDelta(0.15);
    expect(wrapped.requestedTimeSec).toBeCloseTo(0.82, 3);
    expect(wrapped.presentationTimeSec).toBeGreaterThanOrEqual(0.68);
    expect(wrapped.presentationTimeSec).toBeLessThanOrEqual(0.92);

    // Disable loop and reverse past 0 -> clamps to 0 and pauses
    clock.setLoop({ enabled: false });
    const stopped = clock.advanceByWallDelta(1.0);
    expect(stopped.canonicalTimeSec).toBe(0);
    expect(stopped.playing).toBe(false);

    clock.dispose();
  });

  it("retains zero leaked object URLs or listeners across 25 repeated source changes", () => {
    let urlCounter = 0;
    const revoked: string[] = [];
    const registry = new MediaResourceRegistry({
      createObjectURL: () => `blob:mock-${++urlCounter}`,
      revokeObjectURL: (u: string) => {
        revoked.push(u);
      },
    });
    const { video, getListenerCount } = createMockVideoElement({
      duration: 5,
      width: 480,
      height: 270,
    });
    const clock = new VideoSyncClock({ video, registry });

    for (let i = 0; i < 25; i++) {
      clock.attachBlobSource(new Blob([`source-${i}`], { type: "video/mp4" }));
      expect(registry.getMetrics().activeObjectUrls).toBe(1);
    }

    clock.dispose();
    const metrics = registry.getMetrics();
    expect(metrics.activeObjectUrls).toBe(0);
    expect(metrics.activeListeners).toBe(0);
    expect(registry.getActiveCount()).toBe(0);
    expect(revoked.length).toBe(25);
    expect(getListenerCount()).toBe(0);
  });
});

describe("01 · Decoders, worker protocol preservation, and repeated cancellation", () => {

  it("falls back to approximate timing when a decoded seek emits no frame events", async () => {
    vi.useFakeTimers();
    const registry = new MediaResourceRegistry();
    const { video, getListenerCount } = createMockVideoElement({
      duration: 2,
      width: 480,
      height: 270,
      withRvfc: true,
      seekDelayMs: 10000,
    });
    try {
      const result = seekNativeVideoFrame(video, 0.5, undefined, registry);
      await vi.advanceTimersByTimeAsync(2500);
      await expect(result).resolves.toMatchObject({
        presentationTimeSec: 0.5,
        timingSource: "seek-approximate",
        isApproximate: true,
      });
      expect(registry.getActiveCount()).toBe(0);
      expect(getListenerCount()).toBe(0);
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });

  it("preserves /worker.mjs protocol, separates requested vs rVFC presentation times, and scales to 480px", async () => {
    const env = createMockCanvasEnvironment();
    const registry = new MediaResourceRegistry();
    const receivedMessages: unknown[] = [];
    let terminatedCount = 0;

    const { video, getListenerCount } = createMockVideoElement({
      duration: 2,
      width: 960,
      height: 540,
      withRvfc: true,
      ptsOffsetSec: 0.015,
    });

    try {
      const controller = new AbortController();
      const result = await analyzeDetailed({
        video,
        color: true,
        config: { startSec: 0, endSec: 0.5, hz: 4, widthPx: 320 },
        signal: controller.signal,
        progress: () => {},
        registry,
        workerFactory: () => {
          const worker: WorkerLike = {
            onmessage: null,
            onerror: null,
            postMessage(msg: unknown) {
              receivedMessages.push(msg);
              setTimeout(() => {
                worker.onmessage?.({
                  data: [{ id: 1, t: 0, x: 10, y: 20, w: 40, h: 20, label: "blue" }],
                });
              }, 1);
            },
            terminate() {
              terminatedCount++;
            },
          };
          return worker;
        },
      });

      expect(result.decodeBackend).toBe("native");
      expect(result.timingSource).toBe("rvfc");
      expect(result.isApproximateTiming).toBe(false);
      expect(result.frames.length).toBe(2);
      expect(receivedMessages.length).toBe(2);

      // Verify exact worker protocol shape
      const firstMsg = receivedMessages[0] as {
        w: number;
        h: number;
        data: Uint8ClampedArray;
        color: boolean;
      };
      expect(firstMsg.w).toBe(320);
      expect(firstMsg.h).toBe(180);
      expect(firstMsg.color).toBe(true);
      expect(firstMsg.data).toBeInstanceOf(Uint8ClampedArray);

      // Verify separate requested vs presentation timestamps and 480-wide scaling (480/320 = 1.5x)
      expect(result.frames[0].timestamp.requestedTimeSec).toBeCloseTo(0, 6);
      expect(result.frames[0].timestamp.presentationTimeSec).toBeCloseTo(
        0.015,
        3,
      );
      expect(result.rows[0].t).toBeCloseTo(0.015, 3);
      expect(result.rows[0].x).toBeCloseTo(15, 6);
      expect(result.rows[0].w).toBeCloseTo(60, 6);

      expect(terminatedCount).toBe(1);
      expect(registry.getActiveCount()).toBe(0);
      expect(getListenerCount()).toBe(0);
    } finally {
      env.restore();
    }
  });

  it("handles repeated cancellations cleanly with zero leaked workers, canvases, or listeners", async () => {
    const env = createMockCanvasEnvironment();
    const registry = new MediaResourceRegistry();
    let terminatedCount = 0;

    try {
      for (let attempt = 0; attempt < 5; attempt++) {
        const { video, getListenerCount } = createMockVideoElement({
          duration: 6,
          width: 480,
          height: 270,
          withRvfc: false,
          seekDelayMs: 25,
        });
        const controller = new AbortController();
        if (attempt === 0) {
          controller.abort();
        } else {
          setTimeout(() => controller.abort(), 5 + attempt * 3);
        }

        await expect(
          analyzeDetailed({
            video,
            color: true,
            config: { startSec: 0, endSec: 5, hz: 10, widthPx: 480 },
            signal: controller.signal,
            progress: () => {},
            registry,
            workerFactory: () => {
              const worker: WorkerLike = {
                onmessage: null,
                onerror: null,
                postMessage() {
                  setTimeout(() => {
                    worker.onmessage?.({ data: [] });
                  }, 30);
                },
                terminate() {
                  terminatedCount++;
                },
              };
              return worker;
            },
          }),
        ).rejects.toThrow(/Cancelled/i);

        expect(registry.getActiveCount()).toBe(0);
        expect(getListenerCount()).toBe(0);
      }
      // Attempts 1..4 created and terminated a worker; attempt 0 aborted before worker creation
      expect(terminatedCount).toBe(4);
    } finally {
      env.restore();
    }
  });

  it("decodes VFR MP4 via WebCodecs path with minimal GOP selection and closes every VideoFrame", async () => {
    const env = createMockCanvasEnvironment();
    const vfrBytes = fs.readFileSync(path.join(FIXTURES_DIR, "vfr.mp4"));
    const vfrInfo = parseVideoContainer(vfrBytes);
    const registry = new MediaResourceRegistry();

    // Verify minimal GOP selection includes keyframe 0 for delta targets
    const { decodeOrderIndices } = selectRequiredDecodeIndices(
      vfrInfo.frames,
      [2, 5],
    );
    expect(decodeOrderIndices[0]).toBe(0);
    expect(decodeOrderIndices).toContain(2);
    expect(decodeOrderIndices).toContain(5);

    let closedFrames = 0;
    let closedDecoders = 0;

    class MockEncodedVideoChunk {
      type: string;
      timestamp: number;
      duration: number;
      constructor(init: { type: string; timestamp: number; duration: number }) {
        this.type = init.type;
        this.timestamp = init.timestamp;
        this.duration = init.duration;
      }
    }

    class MockVideoDecoder {
      private outputCb: (frame: {
        timestamp: number;
        duration: number;
        close: () => void;
      }) => void;
      private queued: MockEncodedVideoChunk[] = [];
      constructor(init: {
        output: (frame: {
          timestamp: number;
          duration: number;
          close: () => void;
        }) => void;
      }) {
        this.outputCb = init.output;
      }
      static async isConfigSupported() {
        return { supported: true };
      }
      configure() {}
      decode(chunk: MockEncodedVideoChunk) {
        this.queued.push(chunk);
      }
      async flush() {
        for (const c of this.queued) {
          this.outputCb({
            timestamp: c.timestamp,
            duration: c.duration,
            close() {
              closedFrames++;
            },
          });
        }
        this.queued = [];
      }
      close() {
        closedDecoders++;
      }
    }

    const g = globalThis as Record<string, unknown>;
    const origDecoder = g.VideoDecoder;
    const origChunk = g.EncodedVideoChunk;
    g.VideoDecoder = MockVideoDecoder;
    g.EncodedVideoChunk = MockEncodedVideoChunk;

    try {
      const timestamps: { req: number; pts: number; src: string }[] = [];
      const res = await decodeFramesWithWebCodecs({
        buffer: vfrBytes,
        config: { startSec: 0, endSec: 1.0, hz: 4, widthPx: 160 },
        registry,
        onFrame: (frame) => {
          timestamps.push({
            req: frame.timestamp.requestedTimeSec,
            pts: frame.timestamp.presentationTimeSec,
            src: frame.timestamp.timingSource,
          });
        },
      });

      expect(res.decodeBackend).toBe("webcodecs");
      expect(res.timingSource).toBe("webcodecs");
      expect(timestamps.length).toBe(4);
      for (const item of timestamps) {
        expect(item.src).toBe("webcodecs");
        const nearest = resolveNearestIndexedFrame(vfrInfo.frames, item.req)!;
        expect(item.pts).toBeCloseTo(nearest.frame.presentationTimeSec, 3);
      }
      expect(closedFrames).toBeGreaterThanOrEqual(4);
      expect(closedDecoders).toBe(1);
      expect(registry.getActiveCount()).toBe(0);
    } finally {
      if (origDecoder === undefined) delete g.VideoDecoder;
      else g.VideoDecoder = origDecoder;
      if (origChunk === undefined) delete g.EncodedVideoChunk;
      else g.EncodedVideoChunk = origChunk;
      env.restore();
    }
  });

  it("propagates native video decode errors cleanly on malformed media", async () => {
    const env = createMockCanvasEnvironment();
    const registry = new MediaResourceRegistry();
    const { video, getListenerCount } = createMockVideoElement({
      duration: 2,
      width: 480,
      height: 270,
      failOnSeek: true,
    });

    try {
      await expect(
        decodeFramesNative({
          video,
          config: { startSec: 0, endSec: 1, hz: 2, widthPx: 480 },
          registry,
          onFrame: () => {},
        }),
      ).rejects.toThrow(/Cannot decode video frame/i);

      expect(registry.getActiveCount()).toBe(0);
      expect(getListenerCount()).toBe(0);
    } finally {
      env.restore();
    }
  });
});

import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { VideoTransportControls } from "../../../src/components/video";

describe("01 · VideoTransportControls UI component", () => {
  it("renders separate PTS/requested times, approximate label, all rates, loop inputs, and workload summary", () => {
    const html = renderToStaticMarkup(
      React.createElement(VideoTransportControls, {
        clock: {
          canonicalTimeSec: 1.24,
          requestedTimeSec: 1.25,
          presentationTimeSec: 1.24,
          timingSource: "seek-approximate",
          isApproximate: true,
          timingLabel: "Approximate timing (seek-only)",
          durationSec: 6.0,
          playing: false,
          direction: 1,
          rate: 0.5,
          loop: { enabled: true, startSec: 1.0, endSec: 3.5 },
          frameIndex: null,
          frameCount: null,
          driftSec: -0.01,
        },
        workload: {
          sampleCount: 60,
          requestedSampleCount: 60,
          clamped: false,
          maxSamples: 1800,
          trimStartSec: 0,
          trimEndSec: 6,
          trimDurationSec: 6,
          hz: 10,
          analysisWidthPx: 480,
          analysisHeightPx: 270,
          pixelsPerFrame: 129600,
          totalPixels: 7776000,
          estimatedWorkingMemoryBytes: 1555200,
          decodeBackend: "native",
          timingSource: "seek-approximate",
          isApproximateTiming: true,
          warnings: ["Seek-only timing is approximate."],
        },
        onPlayForward: () => {},
        onPlayReverse: () => {},
        onPause: () => {},
        onStepBack: () => {},
        onStepForward: () => {},
        onSeek: () => {},
        onRateChange: () => {},
        onLoopChange: () => {},
      }),
    );

    expect(html).toContain("Approximate timing (seek-only)");
    expect(html).toContain("PTS 1.240 s");
    expect(html).toContain("Req 1.250 s");
    expect(html).toContain("Δ -10.0 ms");
    expect(html).toContain("0.1×");
    expect(html).toContain("4×");
    expect(html).toContain("Loop on");
    expect(html).toContain("Workload: 60 samples");
  });
});

describe("bounded and presentation-aware analysis", () => {
  it("includes forward presentation references when decoding B-frames", () => {
    const frames = parseVideoContainer(fs.readFileSync(path.join(FIXTURES_DIR,"vfr.mp4"))).frames.slice(0,3);
    frames.forEach((f,i)=>{f.decodeTimeSec=[0,2,1][i];f.isKeyFrame=i===0;});
    expect(selectRequiredDecodeIndices(frames,[1]).decodeOrderIndices).toEqual([0,2,1]);
  });
  it("rejects oversized sample tables before allocating memory", () => {
    const bytes=fs.readFileSync(path.join(FIXTURES_DIR,"vfr.mp4"));
    const offset=bytes.indexOf("stts");
    expect(offset).toBeGreaterThan(0);
    bytes.writeUInt32BE(0xffffffff,offset+12);
    expect(()=>parseVideoContainer(bytes)).toThrow(/120,000/);
  });
  it("rejects excessive canvas heights",()=>{
    expect(()=>validateTrimAndSampling({startSec:0,endSec:1,hz:5,widthPx:960},1,1,10000)).toThrow(/too large/i);
  });
});
