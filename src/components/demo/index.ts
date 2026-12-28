export {
  AUTOPLAY_TO_FINAL_STAGE_SEC,
  DEMO_STAGES,
  MAX_AUTOPLAY_DURATION_SEC,
  MIN_AUTOPLAY_DURATION_SEC,
  TOTAL_DEMO_DURATION_SEC,
  computeStageEvidenceSnapshot,
  isTimingWithinTarget,
  verifyIdenticalEvidenceAcrossStages,
  type DemoProvenance,
  type DemoSeekTarget,
  type DemoSimulationAction,
  type DemoStageId,
  type DemoStageSpec,
  type EngineEvidenceInput,
  type StageEvidenceSnapshot,
} from "./stages";

export {
  createInitialDemoState,
  demoReducer,
  getRemainingAutoplaySeconds,
  getStageCommand,
  resolveDemoKeyAction,
  type DemoAction,
  type DemoControllerState,
  type DemoStageCommand,
  type KeyEventLike,
} from "./controller";

export { GuidedDemoBar, type GuidedDemoBarProps } from "./GuidedDemoBar";
