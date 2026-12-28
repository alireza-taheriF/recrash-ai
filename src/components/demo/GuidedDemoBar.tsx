"use client";

import { useEffect, useReducer } from "react";
import {
  createInitialDemoState,
  demoReducer,
  getRemainingAutoplaySeconds,
  getStageCommand,
  resolveDemoKeyAction,
  type DemoStageCommand,
} from "./controller";
import { AUTOPLAY_TO_FINAL_STAGE_SEC, DEMO_STAGES } from "./stages";

export interface GuidedDemoBarProps {
  /** Current closest-approach timestamp (s) from the live reconstruction engine. */
  closestTimeSec?: number | null;
  /** Incrementing signal fired by parent when the user manually interacts with video/tracks/simulation. */
  manualInteractionSignal?: number;
  /** Called whenever a stage transition requires updating the live engine or view state. */
  onStageCommand?: (command: DemoStageCommand) => void;
  /** Optional href for the final import call-to-action. */
  importHref?: string;
}

export function GuidedDemoBar({
  closestTimeSec = null,
  manualInteractionSignal = 0,
  onStageCommand,
  importHref = "/workspace?import",
}: GuidedDemoBarProps) {
  const [state, dispatch] = useReducer(
    demoReducer,
    false,
    createInitialDemoState,
  );

  // Sync system prefers-reduced-motion preference.
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    dispatch({ type: "SET_REDUCED_MOTION", value: media.matches });
    const listener = (e: MediaQueryListEvent) =>
      dispatch({ type: "SET_REDUCED_MOTION", value: e.matches });
    media.addEventListener?.("change", listener);
    return () => media.removeEventListener?.("change", listener);
  }, []);

  // Interrupt autoplay when parent reports a manual user interaction.
  useEffect(() => {
    if (manualInteractionSignal > 0) {
      dispatch({ type: "INTERRUPT" });
    }
  }, [manualInteractionSignal]);

  // Emit stage command to the live engine whenever stage or reducedMotion changes.
  useEffect(() => {
    const command = getStageCommand(state.stage, {
      closestTimeSec,
      reducedMotion: state.reducedMotion,
    });
    onStageCommand?.(command);
  }, [state.stage, state.reducedMotion, closestTimeSec, onStageCommand]);

  // Automatic presentation timer (98 s total across stages 0..10).
  useEffect(() => {
    if (!state.auto) return;
    const current = DEMO_STAGES[state.stage];
    if (current.stopsAuto) return;
    const timer = window.setTimeout(
      () => dispatch({ type: "TICK_ADVANCE" }),
      current.durationSec * 1000,
    );
    return () => window.clearTimeout(timer);
  }, [state.auto, state.stage]);

  // Manual keyboard controls (ArrowLeft, ArrowRight, Home, End, Space, R).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const action = resolveDemoKeyAction({
        key: e.key,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        targetTagName: target?.tagName,
        isContentEditable: target?.isContentEditable,
      });
      if (!action) return;
      if (e.key === " ") e.preventDefault();
      dispatch(action);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const current = DEMO_STAGES[state.stage];
  const remainingSec = Math.round(getRemainingAutoplaySeconds(state.stage));
  const autoLabel = state.auto
    ? "Pause guide"
    : state.interrupted
      ? "Resume guide"
      : "Auto guide";

  return (
    <article
      aria-label="Guided demonstration controls"
      data-reduced-motion={state.reducedMotion ? "true" : "false"}
    >
      <div className="bar">
        <strong>
          {state.stage + 1}/{DEMO_STAGES.length} · {current.title}
        </strong>
        <span className="pill">{current.provenance}</span>
        <span>
          {state.auto
            ? `Auto · ${remainingSec} s remaining`
            : state.interrupted
              ? "Paused on manual interaction"
              : `${Math.round(AUTOPLAY_TO_FINAL_STAGE_SEC)} s full guide`}
        </span>
        {state.reducedMotion && (
          <span className="pill">Reduced motion active</span>
        )}
      </div>

      <p aria-live="polite">{current.summary}</p>

      <div
        className="bar"
        role="tablist"
        aria-label="Guided demonstration stages"
      >
        {DEMO_STAGES.map((stage) => (
          <button
            key={stage.id}
            type="button"
            role="tab"
            aria-selected={stage.index === state.stage}
            aria-current={stage.index === state.stage ? "step" : undefined}
            className={stage.index === state.stage ? "active" : ""}
            title={`${stage.index + 1}. ${stage.title} (${stage.durationSec} s)`}
            onClick={() => dispatch({ type: "JUMP_TO", stage: stage.index })}
          >
            {stage.index + 1}
          </button>
        ))}
      </div>

      <div className="bar">
        <button
          type="button"
          className={state.auto ? "primary" : ""}
          onClick={() =>
            dispatch({
              type: state.interrupted ? "RESUME_AUTO" : "TOGGLE_AUTO",
            })
          }
        >
          {autoLabel}
        </button>
        <button
          type="button"
          onClick={() => dispatch({ type: "RESTART" })}
        >
          Restart
        </button>
        <button
          type="button"
          disabled={state.stage === 0}
          onClick={() => dispatch({ type: "PREV" })}
        >
          Back
        </button>
        <button
          type="button"
          disabled={state.stage === DEMO_STAGES.length - 1}
          onClick={() => dispatch({ type: "NEXT", manual: true })}
        >
          Next
        </button>
        <a href={importHref}>Import footage ↗</a>
      </div>

      <p>
        Keys: Left/Right step, Space auto-guide, Home/End jump, R restart.
      </p>
    </article>
  );
}
