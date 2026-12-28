import { createUncertaintySession } from "./engine";
import type {
  UncertaintyWorkerRequest,
  UncertaintyWorkerResponse,
} from "./types";

const DEFAULT_CHUNK_SIZE = 25;

/**
 * Pure worker message handler decoupled from global `self` so the exact same
 * chunked execution and cancellation logic runs in both browser Web Workers and Vitest.
 */
export function createWorkerMessageHandler(
  post: (msg: UncertaintyWorkerResponse) => void,
  schedule: (fn: () => void) => unknown = (fn) => setTimeout(fn, 0),
  clearSchedule: (handle: unknown) => void = (h) =>
    clearTimeout(h as ReturnType<typeof setTimeout>),
) {
  let activeRequestId: number | null = null;
  let cancelled = false;
  let timerHandle: unknown = null;

  function cancelActive(notifyId: number | null): void {
    cancelled = true;
    if (timerHandle !== null) {
      clearSchedule(timerHandle);
      timerHandle = null;
    }
    if (notifyId !== null) {
      post({ type: "cancelled", requestId: notifyId });
    }
    activeRequestId = null;
  }

  return function handleMessage(req: UncertaintyWorkerRequest): void {
    if (req.type === "cancel") {
      if (activeRequestId === req.requestId) {
        cancelActive(req.requestId);
      }
      return;
    }

    // Supersede any in-flight request cleanly
    if (activeRequestId !== null) {
      cancelActive(activeRequestId);
    }

    const requestId = req.requestId;
    activeRequestId = requestId;
    cancelled = false;
    const chunkSize = Math.max(1, req.chunkSize ?? DEFAULT_CHUNK_SIZE);

    let session: ReturnType<typeof createUncertaintySession>;
    try {
      session = createUncertaintySession(req.input);
    } catch (err) {
      activeRequestId = null;
      post({
        type: "error",
        requestId,
        message: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const tick = () => {
      timerHandle = null;
      if (cancelled || activeRequestId !== requestId) return;

      try {
        const completed = session.step(chunkSize);
        post({
          type: "progress",
          requestId,
          completed,
          total: session.totalDraws,
        });

        if (cancelled || activeRequestId !== requestId) return;

        if (!session.isDone()) {
          timerHandle = schedule(tick);
          return;
        }

        const result = session.finalize();
        if (cancelled || activeRequestId !== requestId) return;
        activeRequestId = null;
        post({ type: "result", requestId, result });
      } catch (err) {
        activeRequestId = null;
        post({
          type: "error",
          requestId,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    };

    timerHandle = schedule(tick);
  };
}
