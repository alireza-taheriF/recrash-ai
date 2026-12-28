"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  UncertaintyCancelledError,
  UncertaintyRunner,
  type UncertaintyInput,
  type UncertaintyResult,
} from "../../core/uncertainty";

export interface UseUncertaintyWorkerState {
  result: UncertaintyResult | null;
  running: boolean;
  progress: { completed: number; total: number } | null;
  error: string | null;
  run: (input: UncertaintyInput) => void;
  cancel: () => void;
}

/**
 * React hook managing a cancellable background uncertainty worker.
 * Supersedes in-flight runs automatically and disposes cleanly on unmount.
 */
export function useUncertaintyWorker(): UseUncertaintyWorkerState {
  const runnerRef = useRef<UncertaintyRunner | null>(null);
  const [result, setResult] = useState<UncertaintyResult | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{
    completed: number;
    total: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const runner = new UncertaintyRunner();
    runnerRef.current = runner;
    return () => {
      runner.dispose();
      runnerRef.current = null;
    };
  }, []);

  const cancel = useCallback(() => {
    runnerRef.current?.cancel();
    setRunning(false);
    setProgress(null);
  }, []);

  const run = useCallback((input: UncertaintyInput) => {
    const runner = runnerRef.current;
    if (!runner) return;
    setRunning(true);
    setError(null);
    setProgress({ completed: 0, total: input.samples });

    runner
      .run(input, {
        onProgress: (completed, total) => setProgress({ completed, total }),
      })
      .then((res) => {
        setResult(res);
        setRunning(false);
        setProgress(null);
      })
      .catch((err: unknown) => {
        if (err instanceof UncertaintyCancelledError) {
          return;
        }
        setError(err instanceof Error ? err.message : String(err));
        setRunning(false);
        setProgress(null);
      });
  }, []);

  return { result, running, progress, error, run, cancel };
}
