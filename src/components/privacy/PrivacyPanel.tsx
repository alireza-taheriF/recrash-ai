"use client";

import { useState } from "react";
import { ShieldCheck, Trash2, AlertTriangle } from "lucide-react";
import type { StorageQuotaStatus } from "../../core/projects/storage";
import { RESEARCH_VERIFICATION_WARNING } from "../../core/projects/schema";
import { PRIVACY_DISCLOSURES } from "./privacyPolicy";

export type PrivacyPanelProps = {
  sourceKind: "local" | "synthetic";
  includeSourceFrameInPdf: boolean;
  onToggleIncludeSourceFrame: (next: boolean) => void;
  quota?: StorageQuotaStatus | null;
  onDeleteAllLocalData?: () => Promise<void> | void;
};

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PrivacyPanel({
  sourceKind,
  includeSourceFrameInPdf,
  onToggleIncludeSourceFrame,
  quota,
  onDeleteAllLocalData,
}: PrivacyPanelProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);

  async function handleClearAll() {
    if (!onDeleteAllLocalData) return;
    setClearing(true);
    try {
      await onDeleteAllLocalData();
      setConfirmClear(false);
    } finally {
      setClearing(false);
    }
  }

  return (
    <article aria-label="Privacy and local data controls">
      <div className="bar" style={{ justifyContent: "space-between" }}>
        <h3 style={{ display: "flex", alignItems: "center", gap: 8, margin: 0 }}>
          <ShieldCheck />
          Privacy &amp; local storage
        </h3>
        <span className="pill">Local-only · No third-party frame transfer</span>
      </div>

      <p>
        <strong>{RESEARCH_VERIFICATION_WARNING}</strong>
      </p>

      <div style={{ display: "grid", gap: 8, margin: "12px 0" }}>
        {PRIVACY_DISCLOSURES.map((item) => (
          <div key={item.id}>
            <strong style={{ color: "var(--text)" }}>{item.title}: </strong>
            <span>{item.body}</span>
          </div>
        ))}
      </div>

      <label
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          margin: "12px 0",
          cursor: "pointer",
        }}
      >
        <input
          type="checkbox"
          checked={includeSourceFrameInPdf}
          onChange={(e) => onToggleIncludeSourceFrame(e.target.checked)}
        />
        <span>
          Approve including current{" "}
          {sourceKind === "local" ? "local video" : "synthetic clip"} frame in
          exported PDF reports
        </span>
      </label>

      {sourceKind === "local" && includeSourceFrameInPdf && (
        <p style={{ display: "flex", alignItems: "center", gap: 6, color: "#fbbf24" }}>
          <AlertTriangle />
          Exported PDF will embed a snapshot of your local footage. Verify media
          rights before sharing.
        </p>
      )}

      {quota && (
        <p>
          Local project quota: {quota.projectCount} / {quota.maxProjects} projects ·{" "}
          {formatMb(quota.storeUsedBytes)} / {formatMb(quota.storeLimitBytes)} used
          {quota.browserQuotaBytes !== null && quota.browserUsageBytes !== null
            ? ` (browser origin: ${formatMb(quota.browserUsageBytes)} / ${formatMb(quota.browserQuotaBytes)})`
            : ""}
        </p>
      )}

      {onDeleteAllLocalData && (
        <div className="bar">
          {!confirmClear ? (
            <button onClick={() => setConfirmClear(true)} disabled={clearing}>
              <Trash2 />
              Delete all local projects
            </button>
          ) : (
            <>
              <button
                className="primary"
                onClick={handleClearAll}
                disabled={clearing}
              >
                {clearing ? "Deleting…" : "Confirm delete all local data"}
              </button>
              <button onClick={() => setConfirmClear(false)} disabled={clearing}>
                Cancel
              </button>
            </>
          )}
        </div>
      )}
    </article>
  );
}
