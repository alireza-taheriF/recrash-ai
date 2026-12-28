"use client";

import { useMemo, useState } from "react";
import {
  Undo2,
  Redo2,
  Scissors,
  GitMerge,
  Tag,
  EyeOff,
  Plus,
  Pencil,
  History,
} from "lucide-react";
import {
  TrackLedgerState,
  TrackObservation,
  TrackOperationError,
  applyTrackOperation,
  canMergeTracks,
  redoTrackOperation,
  undoTrackOperation,
} from "../../core/tracking";

export interface TrackEditorPanelProps {
  /** Immutable track ledger holding base observations, current state, and audit trail. */
  ledger: TrackLedgerState;
  /** Currently selected numeric track ID. */
  selectedTrackId: number;
  /** Current playback timestamp in seconds from media origin. */
  currentTime: number;
  /** Media duration in seconds. */
  duration: number;
  frameHeight?: number;
  /** Optional tolerance in seconds for matching an observation at currentTime (default 0.055 s). */
  timeMatchToleranceSeconds?: number;
  /** Callback when the user selects a track. */
  onSelectTrack: (trackId: number) => void;
  /** Callback when an immutable operation, undo, or redo produces a new ledger. */
  onLedgerChange: (nextLedger: TrackLedgerState) => void;
}

interface TrackSummary {
  id: number;
  name?: string;
  activeCount: number;
  excludedCount: number;
  firstT: number;
  lastT: number;
  labels: string[];
}

function summarizeTracks(ledger: TrackLedgerState): TrackSummary[] {
  const map = new Map<number, TrackSummary>();
  for (const obs of ledger.observations) {
    let summary = map.get(obs.id);
    if (!summary) {
      summary = {
        id: obs.id,
        name: ledger.trackNames[obs.id],
        activeCount: 0,
        excludedCount: 0,
        firstT: Infinity,
        lastT: -Infinity,
        labels: [],
      };
      map.set(obs.id, summary);
    }
    if (obs.excluded) {
      summary.excludedCount++;
    } else {
      summary.activeCount++;
      if (obs.t < summary.firstT) summary.firstT = obs.t;
      if (obs.t > summary.lastT) summary.lastT = obs.t;
      if (!summary.labels.includes(obs.label)) summary.labels.push(obs.label);
    }
  }
  return Array.from(map.values()).sort((a, b) => a.id - b.id);
}

export function TrackEditorPanel({
  ledger,
  selectedTrackId,
  currentTime,
  duration,
  frameHeight = Infinity,
  timeMatchToleranceSeconds = 0.055,
  onSelectTrack,
  onLedgerChange,
}: TrackEditorPanelProps) {
  const [error, setError] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [splitTimeInput, setSplitTimeInput] = useState<string>("");
  const [mergeTargetId, setMergeTargetId] = useState<string>("");
  const [showAudit, setShowAudit] = useState(false);
  const [boxForm, setBoxForm] = useState({
    x: "100",
    y: "80",
    w: "32",
    h: "20",
    label: "car",
    t: "",
  });

  const summaries = useMemo(() => summarizeTracks(ledger), [ledger]);
  const activeTracks = useMemo(
    () => summaries.filter((s) => s.activeCount > 0),
    [summaries],
  );

  const selectedSummary = useMemo(
    () => summaries.find((s) => s.id === selectedTrackId),
    [summaries, selectedTrackId],
  );

  const currentObs: TrackObservation | undefined = useMemo(() => {
    const candidates = ledger.observations.filter(
      (o) =>
        o.id === selectedTrackId &&
        !o.excluded &&
        Math.abs(o.t - currentTime) <= timeMatchToleranceSeconds,
    );
    candidates.sort(
      (a, b) => Math.abs(a.t - currentTime) - Math.abs(b.t - currentTime),
    );
    return candidates[0];
  }, [
    ledger.observations,
    selectedTrackId,
    currentTime,
    timeMatchToleranceSeconds,
  ]);

  const mergeCandidates = useMemo(
    () =>
      activeTracks
        .filter((s) => s.id !== selectedTrackId)
        .map((s) => ({
          summary: s,
          check: canMergeTracks(ledger, selectedTrackId, s.id),
        })),
    [activeTracks, ledger, selectedTrackId],
  );

  function runOp(fn: () => TrackLedgerState, nextSelected?: number) {
    try {
      const next = fn();
      setError(null);
      onLedgerChange(next);
      if (nextSelected !== undefined) onSelectTrack(nextSelected);
    } catch (err) {
      setError(err instanceof TrackOperationError ? err.message : String(err));
    }
  }

  function handleRename() {
    runOp(() =>
      applyTrackOperation(ledger, {
        type: "rename",
        trackId: selectedTrackId,
        name: renameValue,
      }),
    );
    setRenameValue("");
  }

  function handleSplit() {
    const parsed = splitTimeInput.trim() ? Number(splitTimeInput) : currentTime;
    runOp(() =>
      applyTrackOperation(ledger, {
        type: "split",
        trackId: selectedTrackId,
        splitTime: parsed,
      }),
    );
    setSplitTimeInput("");
  }

  function handleMerge() {
    const targetId = Number(mergeTargetId);
    if (!Number.isInteger(targetId) || targetId < 1) {
      setError("Select a compatible target track to merge into.");
      return;
    }
    runOp(
      () =>
        applyTrackOperation(ledger, {
          type: "merge",
          sourceTrackId: selectedTrackId,
          targetTrackId: targetId,
        }),
      targetId,
    );
    setMergeTargetId("");
  }

  function handleExcludeCurrent() {
    if (!currentObs) {
      setError(
        "No active observation on the selected track at the current timestamp.",
      );
      return;
    }
    runOp(() =>
      applyTrackOperation(ledger, {
        type: "exclude",
        trackId: selectedTrackId,
        observationId: currentObs.observationId,
      }),
    );
  }

  function handleExcludeTrack() {
    runOp(() =>
      applyTrackOperation(ledger, {
        type: "exclude",
        trackId: selectedTrackId,
        excludeAll: true,
      }),
    );
  }

  function handleAddOrCorrect(mode: "add" | "correct") {
    const t = boxForm.t.trim() ? Number(boxForm.t) : currentTime;
    const x = Number(boxForm.x);
    const y = Number(boxForm.y);
    const w = Number(boxForm.w);
    const h = Number(boxForm.h);
    const label = boxForm.label.trim() || "manual";

    if (
      !boxForm.x.trim() ||
      !boxForm.y.trim() ||
      x < 0 ||
      y < 0 ||
      x + w > 480.001 ||
      y + h > frameHeight + 1
    ) {
      setError("Enter a box inside the analysis frame.");
      return;
    }
    if (t < 0 || t > duration + 1e-6) {
      setError(`Timestamp must be between 0 and ${duration.toFixed(3)} s.`);
      return;
    }

    if (mode === "add") {
      runOp(() =>
        applyTrackOperation(ledger, {
          type: "add",
          box: { id: selectedTrackId, t, x, y, w, h, label },
        }),
      );
    } else {
      if (!currentObs) {
        setError("No active observation at current timestamp to correct.");
        return;
      }
      runOp(() =>
        applyTrackOperation(ledger, {
          type: "correct",
          trackId: selectedTrackId,
          observationId: currentObs.observationId,
          patch: { t, x, y, w, h, label },
        }),
      );
    }
  }

  function loadCurrentIntoForm() {
    if (!currentObs) return;
    setBoxForm({
      x: String(Number(currentObs.x.toFixed(2))),
      y: String(Number(currentObs.y.toFixed(2))),
      w: String(Number(currentObs.w.toFixed(2))),
      h: String(Number(currentObs.h.toFixed(2))),
      label: currentObs.label,
      t: String(currentObs.t),
    });
  }

  return (
    <section
      aria-label="Track lifecycle and correction controls"
      style={{
        display: "flex",
        width: "100%",
        overflowWrap: "anywhere",
        flexDirection: "column",
        gap: "12px",
        padding: "16px",
        border: "1px solid var(--line)",
        borderRadius: "12px",
        background: "var(--card)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
        }}
      >
        <h3 style={{ margin: 0, color: "var(--text)" }}>
          Track lifecycle &amp; audit
        </h3>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "8px",
            alignItems: "center",
          }}
        >
          <button
            type="button"
            disabled={ledger.operations.length === 0}
            onClick={() => runOp(() => undoTrackOperation(ledger))}
            title="Undo last track edit"
          >
            <Undo2 /> Undo ({ledger.operations.length})
          </button>
          <button
            type="button"
            disabled={ledger.redoStack.length === 0}
            onClick={() => runOp(() => redoTrackOperation(ledger))}
            title="Redo track edit"
          >
            <Redo2 /> Redo ({ledger.redoStack.length})
          </button>
          <button
            type="button"
            onClick={() => setShowAudit((v) => !v)}
            title="Toggle audit log"
          >
            <History /> Audit ({ledger.operations.length})
          </button>
        </div>
      </div>

      <p style={{ margin: 0 }}>
        Load the current sample before correcting it. Save or export before
        re-running analysis, which resets edits.
      </p>
      {error && (
        <p
          role="alert"
          style={{
            margin: 0,
            padding: "8px 12px",
            borderRadius: "8px",
            border: "1px solid #ef4444",
            color: "#fca5a5",
            fontSize: "13px",
          }}
        >
          {error}
        </p>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {summaries.map((s) => (
          <button
            key={s.id}
            type="button"
            className={s.id === selectedTrackId ? "active" : ""}
            onClick={() => onSelectTrack(s.id)}
          >
            V-{String(s.id).padStart(2, "0")}
            {s.name ? ` · ${s.name}` : ""} ({s.activeCount}
            {s.excludedCount > 0 ? ` / -${s.excludedCount}` : ""})
          </button>
        ))}
      </div>

      {selectedSummary && (
        <p style={{ margin: 0, fontSize: "13px" }}>
          Selected V-{String(selectedSummary.id).padStart(2, "0")}
          {selectedSummary.name ? ` (${selectedSummary.name})` : ""} ·{" "}
          {selectedSummary.activeCount} active
          {selectedSummary.excludedCount > 0
            ? `, ${selectedSummary.excludedCount} excluded`
            : ""}
          {selectedSummary.activeCount > 0
            ? ` · ${selectedSummary.firstT.toFixed(2)}–${selectedSummary.lastT.toFixed(2)} s · ${selectedSummary.labels.join(", ")}`
            : ""}
          {currentObs
            ? ` · current sample: ${currentObs.provenance} (${currentObs.observationId})`
            : " · no active sample at current time"}
        </p>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(min(260px,100%), 1fr))",
          gap: "10px",
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "6px",
            alignItems: "center",
          }}
        >
          <input
            maxLength={100}
            type="text"
            aria-label="New track name"
            placeholder="Rename track..."
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            style={{ minWidth: 0, flex: 1, border: "1px solid var(--line)" }}
          />
          <button type="button" onClick={handleRename}>
            <Tag /> Rename
          </button>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "6px",
            alignItems: "center",
          }}
        >
          <input
            type="number"
            step="0.01"
            aria-label="Split time in seconds"
            placeholder={`${currentTime.toFixed(2)} s`}
            value={splitTimeInput}
            onChange={(e) => setSplitTimeInput(e.target.value)}
            style={{ width: "100px" }}
          />
          <button type="button" onClick={handleSplit}>
            <Scissors /> Split
          </button>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "6px",
            alignItems: "center",
          }}
        >
          <select
            aria-label="Merge target track"
            value={mergeTargetId}
            onChange={(e) => setMergeTargetId(e.target.value)}
            style={{ minWidth: 0, flex: 1 }}
          >
            <option value="">Merge into...</option>
            {mergeCandidates.map(({ summary, check }) => (
              <option
                key={summary.id}
                value={summary.id}
                disabled={!check.compatible}
              >
                V-{String(summary.id).padStart(2, "0")}
                {summary.name ? ` (${summary.name})` : ""}
                {check.compatible ? "" : ` — ${check.reason}`}
              </option>
            ))}
          </select>
          <button type="button" onClick={handleMerge} disabled={!mergeTargetId}>
            <GitMerge /> Merge
          </button>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "6px",
            alignItems: "center",
          }}
        >
          <button
            type="button"
            disabled={!currentObs}
            onClick={handleExcludeCurrent}
          >
            <EyeOff /> Exclude sample
          </button>
          <button
            type="button"
            disabled={!selectedSummary || selectedSummary.activeCount === 0}
            onClick={handleExcludeTrack}
          >
            <EyeOff /> Exclude track
          </button>
        </div>
      </div>

      <fieldset
        style={{
          border: "1px solid var(--line)",
          borderRadius: "8px",
          minWidth: 0,
          padding: "10px",
          margin: 0,
        }}
      >
        <legend style={{ fontSize: "13px", padding: "0 6px" }}>
          Manual add / correct observation (480-wide analysis px, seconds)
        </legend>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "8px",
            alignItems: "center",
          }}
        >
          {(["t", "x", "y", "w", "h"] as const).map((field) => (
            <label key={field} style={{ fontSize: "12px" }}>
              {field}{" "}
              <input
                type="number"
                step={field === "t" ? "0.01" : "1"}
                aria-label={`Observation ${field}`}
                placeholder={field === "t" ? currentTime.toFixed(2) : ""}
                value={boxForm[field]}
                onChange={(e) =>
                  setBoxForm((prev) => ({ ...prev, [field]: e.target.value }))
                }
                style={{ width: "74px" }}
              />
            </label>
          ))}
          <label style={{ fontSize: "12px" }}>
            label{" "}
            <input
              maxLength={100}
              type="text"
              aria-label="Observation label"
              value={boxForm.label}
              onChange={(e) =>
                setBoxForm((prev) => ({ ...prev, label: e.target.value }))
              }
              style={{ width: "84px", border: "1px solid var(--line)" }}
            />
          </label>
          {currentObs && (
            <button type="button" onClick={loadCurrentIntoForm}>
              Load current
            </button>
          )}
          <button type="button" onClick={() => handleAddOrCorrect("add")}>
            <Plus /> Add
          </button>
          <button
            type="button"
            disabled={!currentObs}
            onClick={() => handleAddOrCorrect("correct")}
          >
            <Pencil /> Correct
          </button>
        </div>
      </fieldset>

      {showAudit && (
        <div
          style={{
            borderTop: "1px solid var(--line)",
            paddingTop: "10px",
            fontSize: "12px",
          }}
        >
          {ledger.operations.length === 0 ? (
            <p style={{ margin: 0 }}>No manual track operations recorded.</p>
          ) : (
            <ol style={{ margin: 0, paddingLeft: "18px" }}>
              {ledger.operations.map((entry) => (
                <li key={entry.seq}>
                  <code>#{entry.seq}</code> [{entry.operation.type}]{" "}
                  {entry.summary}{" "}
                  <span style={{ opacity: 0.7 }}>({entry.timestampIso})</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
