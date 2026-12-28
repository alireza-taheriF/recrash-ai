"use client";
import { DEMO_STAGES } from "../../components/demo/stages";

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
      {stage + 1}/{DEMO_STAGES.length}　{DEMO_STAGES[stage].title}
      <button onClick={onToggleAuto}>{auto ? "Pause" : "Auto guide"}</button>
      <button onClick={onRestart}>Restart</button>
      <button disabled={!stage} onClick={onBack}>
        Back
      </button>
      <button disabled={stage === DEMO_STAGES.length - 1} onClick={onNext}>
        Next
      </button>
      <a href="/workspace?import">Import ↗</a>
      <small aria-live="polite" style={{ width: "100%" }}>
        {DEMO_STAGES[stage].provenance} · {DEMO_STAGES[stage].summary}
      </small>
    </article>
  );
}
