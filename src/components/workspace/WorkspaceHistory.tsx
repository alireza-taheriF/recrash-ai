"use client";
import { Redo2, Undo2 } from "lucide-react";
import type { HistoryStack, WorkspaceSnapshot } from "./types";
import { canRedo, canUndo } from "./history";

export interface WorkspaceHistoryProps {
  history: HistoryStack<WorkspaceSnapshot>;
  busy?: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onJump: (index: number) => void;
}

export function WorkspaceHistory({
  history,
  busy = false,
  onUndo,
  onRedo,
  onJump,
}: WorkspaceHistoryProps) {
  const undoAvailable = canUndo(history) && !busy;
  const redoAvailable = canRedo(history) && !busy;

  return (
    <aside
      className="rc-history"
      aria-label="Workspace edit history"
    >
      <div className="rc-panel-heading">
        <h3>Edit history</h3>
        <span className="rc-panel-subtitle">
          Step {history.cursor + 1} of {history.entries.length}
        </span>
      </div>

      <div className="rc-history-controls">
        <button
          type="button"
          className="rc-action-btn"
          disabled={!undoAvailable}
          onClick={onUndo}
        >
          <Undo2 aria-hidden="true" />
          <span>Undo</span>
        </button>
        <button
          type="button"
          className="rc-action-btn"
          disabled={!redoAvailable}
          onClick={onRedo}
        >
          <Redo2 aria-hidden="true" />
          <span>Redo</span>
        </button>
      </div>

      <ol className="rc-history-list" aria-label="Recorded state snapshots">
        {history.entries.map((entry, idx) => {
          const isCurrent = idx === history.cursor;
          const isFuture = idx > history.cursor;
          return (
            <li
              key={entry.id}
              className={`rc-history-item ${isCurrent ? "is-current" : ""} ${isFuture ? "is-future" : ""}`}
            >
              <button
                type="button"
                className="rc-history-btn"
                aria-current={isCurrent ? "step" : undefined}
                disabled={busy || isCurrent}
                onClick={() => onJump(idx)}
              >
                <span className="rc-history-row">
                  <strong>{entry.label}</strong>
                  <span className="rc-history-tag">{entry.category}</span>
                </span>
                <span className="rc-history-detail">{entry.detail}</span>
                <span className="rc-history-prov">
                  Provenance: {entry.provenance} · {entry.state.rows.length} obs
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
