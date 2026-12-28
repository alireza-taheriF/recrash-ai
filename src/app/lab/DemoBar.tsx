"use client";
import { DEMO_STAGES } from "./format";

export function DemoBar({
  stage,
  auto,
  onToggleAuto,
  onRestart,
  onBack,
  onNext,
}: {
  stage: number;
  auto: boolean;
  onToggleAuto: () => void;
  onRestart: () => void;
  onBack: () => void;
  onNext: () => void;
}) {
  return (
    <article className="bar">
      {stage + 1}/{DEMO_STAGES.length}　{DEMO_STAGES[stage]}
      <button onClick={onToggleAuto}>{auto ? "Pause" : "Auto guide"}</button>
      <button onClick={onRestart}>Restart</button>
      <button disabled={!stage} onClick={onBack}>
        Back
      </button>
      <button disabled={stage === DEMO_STAGES.length - 1} onClick={onNext}>
        Next
      </button>
      <a href="/workspace?import">Import ↗</a>
    </article>
  );
}
