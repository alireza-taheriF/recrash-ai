"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Save, FolderOpen, Trash2, Upload, Download } from "lucide-react";
import {
  exportProjectJson,
  importProjectJson,
  MAX_PROJECT_JSON_BYTES,
  ProjectStorageError,
  ProjectStore,
  ProjectValidationError,
  type LoadedProject,
  type ProjectDocument,
  type ProjectSummary,
  type StorageQuotaStatus,
} from "../../core/projects";
import { triggerFileDownload } from "../../core/export/types";

export type ProjectManagerPanelProps = {
  currentProject: ProjectDocument;
  sourceMediaBlob?: Blob | null;
  store?: ProjectStore;
  onRestoreProject: (loaded: LoadedProject) => void;
  onStatusMessage?: (message: string) => void;
};

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

export function ProjectManagerPanel({
  currentProject,
  sourceMediaBlob,
  store: externalStore,
  onRestoreProject,
  onStatusMessage,
}: ProjectManagerPanelProps) {
  const storeRef = useRef<ProjectStore>(externalStore ?? new ProjectStore());
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [quota, setQuota] = useState<StorageQuotaStatus | null>(null);
  const [includeMedia, setIncludeMedia] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string>("");
  const [errorText, setErrorText] = useState<string>("");

  const notify = useCallback(
    (msg: string, isError = false) => {
      if (isError) {
        setErrorText(msg);
        setFeedback("");
      } else {
        setFeedback(msg);
        setErrorText("");
      }
      onStatusMessage?.(msg);
    },
    [onStatusMessage],
  );

  const refresh = useCallback(async () => {
    try {
      const [list, q] = await Promise.all([
        storeRef.current.listProjects(),
        storeRef.current.getQuotaStatus(),
      ]);
      setProjects(list);
      setQuota(q);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Local IndexedDB storage unavailable.",
        true,
      );
    }
  }, [notify]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function handleSave() {
    setBusy(true);
    try {
      const summary = await storeRef.current.saveProject(
        currentProject,
        includeMedia ? sourceMediaBlob : null,
      );
      await refresh();
      notify(
        `Saved project "${summary.title}" (${formatBytes(summary.totalBytes)}) locally.`,
      );
    } catch (err) {
      if (
        err instanceof ProjectStorageError ||
        err instanceof ProjectValidationError
      ) {
        notify(`${err.code}: ${err.message}`, true);
      } else {
        notify("Failed to save project locally.", true);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleLoad(projectId: string) {
    setBusy(true);
    try {
      const loaded = await storeRef.current.loadProject(projectId);
      onRestoreProject(loaded);
      notify(`Restored project "${loaded.project.title}" from local storage.`);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to restore project.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(projectId: string) {
    setBusy(true);
    try {
      await storeRef.current.deleteProject(projectId);
      await refresh();
      notify(`Deleted local project ${projectId}.`);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to delete project.",
        true,
      );
    } finally {
      setBusy(false);
    }
  }

  function handleExportJson() {
    try {
      const json = exportProjectJson(currentProject);
      triggerFileDownload(
        `${currentProject.projectId}.recrash.json`,
        json,
        "application/json;charset=utf-8",
      );
      notify("Exported validated project JSON.");
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to export project JSON.",
        true,
      );
    }
  }

  async function handleImportJsonFile(file: File) {
    if (file.size > MAX_PROJECT_JSON_BYTES) {
      notify(
        `OVERSIZED_INPUT: File (${formatBytes(file.size)}) exceeds ${formatBytes(MAX_PROJECT_JSON_BYTES)} JSON limit.`,
        true,
      );
      return;
    }
    setBusy(true);
    try {
      const raw = await file.text();
      const project = importProjectJson(raw, {
        maxBytes: MAX_PROJECT_JSON_BYTES,
        allowLegacyV1: true,
      });
      onRestoreProject({ project, mediaBlob: null });
      notify(`Imported validated JSON project "${project.title}".`);
    } catch (err) {
      if (err instanceof ProjectValidationError) {
        notify(`${err.code}: ${err.message}`, true);
      } else {
        notify("Malformed or invalid project JSON file.", true);
      }
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <article aria-label="Local project storage and JSON restore">
      <h3>Local projects (IndexedDB v2)</h3>

      <div className="bar">
        <button className="primary" disabled={busy} onClick={handleSave}>
          <Save />
          Save locally
        </button>
        <button disabled={busy} onClick={handleExportJson}>
          <Download />
          Export project JSON
        </button>
        <button
          disabled={busy}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload />
          Import JSON
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          style={{ display: "none" }}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleImportJsonFile(file);
          }}
        />
        {sourceMediaBlob && (
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input
              type="checkbox"
              checked={includeMedia}
              onChange={(e) => setIncludeMedia(e.target.checked)}
            />
            Store source video ({formatBytes(sourceMediaBlob.size)})
          </label>
        )}
      </div>

      {quota && (
        <p>
          Quota: {quota.projectCount} / {quota.maxProjects} projects ·{" "}
          {formatBytes(quota.storeUsedBytes)} / {formatBytes(quota.storeLimitBytes)}
        </p>
      )}

      {feedback && <p style={{ color: "var(--blue)" }}>{feedback}</p>}
      {errorText && (
        <p role="alert" style={{ color: "#fb7185" }}>
          {errorText}
        </p>
      )}

      {projects.length === 0 ? (
        <p>No locally saved projects yet.</p>
      ) : (
        <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
          {projects.map((item) => (
            <div
              key={item.projectId}
              className="bar"
              style={{
                justifyContent: "space-between",
                padding: "8px 10px",
                border: "1px solid var(--line)",
                borderRadius: 8,
              }}
            >
              <div>
                <strong style={{ color: "var(--text)" }}>{item.title}</strong>
                <div style={{ fontSize: 12 }}>
                  {item.projectId} · {item.observationCount} obs · {item.unit} ·{" "}
                  {formatBytes(item.totalBytes)} · {item.updatedAtIso}
                </div>
              </div>
              <div className="bar">
                <button
                  disabled={busy}
                  onClick={() => void handleLoad(item.projectId)}
                >
                  <FolderOpen />
                  Restore
                </button>
                <button
                  disabled={busy}
                  onClick={() => void handleDelete(item.projectId)}
                >
                  <Trash2 />
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </article>
  );
}
