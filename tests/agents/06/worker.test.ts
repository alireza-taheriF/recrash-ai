import { describe, expect, it } from "vitest";
import { refs, type Box } from "../../../src/core/math";
import {
  DEFAULT_DIMENSIONS,
  DEFAULT_NOISE_MODEL,
  UncertaintyCancelledError,
  UncertaintyRunner,
  createWorkerMessageHandler,
  runUncertainty,
  runUncertaintyAsync,
  type UncertaintyInput,
  type UncertaintyWorkerRequest,
  type UncertaintyWorkerResponse,
  type WorkerLike,
} from "../../../src/core/uncertainty";

function makeTrack(): Box[] {
  return Array.from({ length: 12 }, (_, i) => {
    const t = Number((i * 0.1).toFixed(4));
    const X = -5 + 8 * t;
    const Y = 1.5;
    return {
      id: 1,
      t,
      x: 240 + 13 * X - 7.5 * Y - 12,
      y: 135 + 5 * X + 9 * Y - 16,
      w: 24,
      h: 16,
      label: "car",
    };
  });
}

function makeInput(samples = 100, seed = 101): UncertaintyInput {
  return {
    rows: makeTrack(),
    points: refs,
    gapS: 0.155,
    trackId: 1,
    selectedTrackIndex: 5,
    nominalInterpolation: "wide",
    samples,
    seed,
    distribution: "gaussian",
    noise: { ...DEFAULT_NOISE_MODEL },
    dimensions: { ...DEFAULT_DIMENSIONS },
    includeSensitivity: false,
  };
}

/**
 * In-memory mock Worker backed by the exact same createWorkerMessageHandler
 * used in src/core/uncertainty/worker.ts.
 */
function createInMemoryWorker(): WorkerLike {
  let terminated = false;
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(req: UncertaintyWorkerRequest) {
      if (terminated) return;
      handler(req);
    },
    terminate() {
      terminated = true;
    },
  };
  const handler = createWorkerMessageHandler((msg: UncertaintyWorkerResponse) => {
    if (!terminated && worker.onmessage) {
      worker.onmessage({ data: msg });
    }
  });
  return worker;
}

describe("06 · Cancellable uncertainty worker", () => {
  it("runs in worker chunks, reports progress, and matches synchronous seeded output", async () => {
    const input = makeInput(80, 9001);
    const syncResult = runUncertainty(input);
    const progressUpdates: Array<[number, number]> = [];

    const runner = new UncertaintyRunner(createInMemoryWorker);
    try {
      const asyncResult = await runner.run(input, {
        chunkSize: 20,
        onProgress: (completed, total) => progressUpdates.push([completed, total]),
      });

      expect(progressUpdates).toEqual([
        [20, 80],
        [40, 80],
        [60, 80],
        [80, 80],
      ]);
      expect({ ...asyncResult, elapsedMs: 0 }).toEqual({
        ...syncResult,
        elapsedMs: 0,
      });
    } finally {
      runner.dispose();
    }
  });

  it("cancels an in-flight worker run via AbortSignal", async () => {
    const input = makeInput(400, 123);
    const controller = new AbortController();
    const runner = new UncertaintyRunner(createInMemoryWorker);

    try {
      const promise = runner.run(input, {
        chunkSize: 10,
        signal: controller.signal,
        onProgress: (completed) => {
          if (completed >= 20) controller.abort();
        },
      });
      await expect(promise).rejects.toBeInstanceOf(UncertaintyCancelledError);
    } finally {
      runner.dispose();
    }
  });

  it("supersedes a previous in-flight run cleanly when a new run starts", async () => {
    const runner = new UncertaintyRunner(createInMemoryWorker);
    try {
      const first = runner.run(makeInput(300, 1), { chunkSize: 10 });
      const second = runner.run(makeInput(60, 2), { chunkSize: 20 });

      await expect(first).rejects.toBeInstanceOf(UncertaintyCancelledError);
      const res2 = await second;
      expect(res2.provenance.seed).toBe(2);
      expect(res2.rejected.totalDraws).toBe(60);
    } finally {
      runner.dispose();
    }
  });

  it("falls back cleanly to chunked async execution when Worker is unavailable", async () => {
    const input = makeInput(60, 777);
    const syncResult = runUncertainty(input);
    const progress: number[] = [];

    const fallbackResult = await runUncertaintyAsync(input, {
      chunkSize: 20,
      createWorker: () => null as unknown as WorkerLike,
      onProgress: (completed) => progress.push(completed),
    });

    expect(progress).toEqual([20, 40, 60]);
    expect({ ...fallbackResult, elapsedMs: 0 }).toEqual({
      ...syncResult,
      elapsedMs: 0,
    });
  });
});
