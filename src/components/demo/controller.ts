import { DEMO_STAGES, type DemoStageSpec } from "./stages";

export interface DemoControllerState {
  stage: number;
  auto: boolean;
  interrupted: boolean;
  interruptedAtStage: number | null;
  reducedMotion: boolean;
  completed: boolean;
}

export type DemoAction =
  | { type: "NEXT"; manual?: boolean }
  | { type: "PREV" }
  | { type: "JUMP_TO"; stage: number }
  | { type: "RESTART" }
  | { type: "START_AUTO" }
  | { type: "PAUSE_AUTO" }
  | { type: "TOGGLE_AUTO" }
  | { type: "INTERRUPT" }
  | { type: "RESUME_AUTO" }
  | { type: "TICK_ADVANCE" }
  | { type: "SET_REDUCED_MOTION"; value: boolean };

export interface DemoStageCommand {
  stage: number;
  spec: DemoStageSpec;
  showLines: boolean;
  showGrid: boolean;
  showValidation: boolean;
  showMethodology: boolean;
  playback: "play" | "pause" | "preserve";
  seekToSec: number | null;
  simulation: "none" | "off" | "start" | "compare";
  simulationDelaySec?: number;
}

const LAST_STAGE = DEMO_STAGES.length - 1;

function clampStage(stage: number): number {
  if (!Number.isFinite(stage)) return 0;
  return Math.max(0, Math.min(LAST_STAGE, Math.trunc(stage)));
}

export function createInitialDemoState(
  reducedMotion = false,
): DemoControllerState {
  return {
    stage: 0,
    auto: false,
    interrupted: false,
    interruptedAtStage: null,
    reducedMotion,
    completed: false,
  };
}

export function demoReducer(
  state: DemoControllerState,
  action: DemoAction,
): DemoControllerState {
  switch (action.type) {
    case "NEXT": {
      const nextStage = clampStage(state.stage + 1);
      const isManual = action.manual ?? true;
      const reachedEnd = nextStage === LAST_STAGE;
      return {
        ...state,
        stage: nextStage,
        auto: isManual ? false : state.auto && !reachedEnd,
        interrupted: isManual && state.auto ? true : state.interrupted,
        interruptedAtStage:
          isManual && state.auto ? nextStage : state.interruptedAtStage,
        completed: reachedEnd,
      };
    }
    case "PREV": {
      const prevStage = clampStage(state.stage - 1);
      return {
        ...state,
        stage: prevStage,
        auto: false,
        interrupted: state.auto ? true : state.interrupted,
        interruptedAtStage: state.auto ? prevStage : state.interruptedAtStage,
        completed: false,
      };
    }
    case "JUMP_TO": {
      const target = clampStage(action.stage);
      const reachedEnd = target === LAST_STAGE;
      return {
        ...state,
        stage: target,
        auto: false,
        interrupted: state.auto ? true : state.interrupted,
        interruptedAtStage: state.auto ? target : state.interruptedAtStage,
        completed: reachedEnd,
      };
    }
    case "RESTART": {
      return {
        ...state,
        stage: 0,
        auto: false,
        interrupted: false,
        interruptedAtStage: null,
        completed: false,
      };
    }
    case "START_AUTO": {
      const startStage = state.stage === LAST_STAGE ? 0 : state.stage;
      return {
        ...state,
        stage: startStage,
        auto: true,
        interrupted: false,
        interruptedAtStage: null,
        completed: false,
      };
    }
    case "PAUSE_AUTO": {
      return {
        ...state,
        auto: false,
      };
    }
    case "TOGGLE_AUTO": {
      if (state.auto) {
        return { ...state, auto: false };
      }
      const startStage = state.stage === LAST_STAGE ? 0 : state.stage;
      return {
        ...state,
        stage: startStage,
        auto: true,
        interrupted: false,
        interruptedAtStage: null,
        completed: false,
      };
    }
    case "INTERRUPT": {
      if (!state.auto) return state;
      return {
        ...state,
        auto: false,
        interrupted: true,
        interruptedAtStage: state.stage,
      };
    }
    case "RESUME_AUTO": {
      const resumeStage = state.stage === LAST_STAGE ? 0 : state.stage;
      return {
        ...state,
        stage: resumeStage,
        auto: true,
        interrupted: false,
        interruptedAtStage: null,
        completed: false,
      };
    }
    case "TICK_ADVANCE": {
      if (!state.auto) return state;
      if (state.stage >= LAST_STAGE) {
        return { ...state, auto: false, completed: true };
      }
      const nextStage = clampStage(state.stage + 1);
      const reachedEnd = nextStage === LAST_STAGE;
      return {
        ...state,
        stage: nextStage,
        auto: !reachedEnd,
        completed: reachedEnd,
      };
    }
    case "SET_REDUCED_MOTION": {
      return {
        ...state,
        reducedMotion: action.value,
        auto: action.value ? false : state.auto,
      };
    }
  }
}

/**
 * Computes the concrete engine command for a stage, respecting reduced motion
 * (pausing automatic video playback when prefers-reduced-motion is active).
 */
export function getStageCommand(
  stage: number,
  options: { closestTimeSec?: number | null; reducedMotion?: boolean } = {},
): DemoStageCommand {
  const index = clampStage(stage);
  const spec = DEMO_STAGES[index];

  let seekToSec: number | null = null;
  if (spec.seekTarget.kind === "time") {
    seekToSec = spec.seekTarget.seconds;
  } else if (spec.seekTarget.kind === "closest") {
    seekToSec =
      options.closestTimeSec !== undefined &&
      options.closestTimeSec !== null &&
      Number.isFinite(options.closestTimeSec)
        ? options.closestTimeSec
        : spec.seekTarget.fallbackSeconds;
  }

  const playback =
    options.reducedMotion && spec.playback === "play"
      ? "pause"
      : spec.playback;

  return {
    stage: index,
    spec,
    showLines: spec.showLines,
    showGrid: spec.showGrid,
    showValidation: spec.showValidation,
    showMethodology: spec.showMethodology,
    playback,
    seekToSec,
    simulation: spec.simulation,
    simulationDelaySec: spec.simulationDelaySec,
  };
}

/**
 * Returns remaining autoplay seconds from the current stage until stage 11 is reached.
 */
export function getRemainingAutoplaySeconds(stage: number): number {
  const index = clampStage(stage);
  return DEMO_STAGES.slice(index, -1).reduce((sum, s) => sum + s.durationSec, 0);
}

export interface KeyEventLike {
  key: string;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  targetTagName?: string;
  isContentEditable?: boolean;
}

/**
 * Maps keyboard events to guided-demo actions while ignoring interactive form fields.
 */
export function resolveDemoKeyAction(event: KeyEventLike): DemoAction | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  const tag = (event.targetTagName ?? "").toUpperCase();
  if (
    event.isContentEditable ||
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT"
  ) {
    return null;
  }
  switch (event.key) {
    case "ArrowRight":
      return { type: "NEXT", manual: true };
    case "ArrowLeft":
      return { type: "PREV" };
    case "Home":
      return { type: "JUMP_TO", stage: 0 };
    case "End":
      return { type: "JUMP_TO", stage: LAST_STAGE };
    case " ":
      return { type: "TOGGLE_AUTO" };
    case "r":
    case "R":
      return { type: "RESTART" };
    default:
      return null;
  }
}
