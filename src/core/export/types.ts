import type { Point } from "../math";
import type { ProjectDocument } from "../projects/schema";

export type ExportCapabilities = {
  glb: {
    supported: boolean;
    reason?: string;
  };
  recording: {
    supported: boolean;
    preferredMimeType: string | null;
    supportedMimeTypes: string[];
    reason?: string;
  };
  png: {
    supported: boolean;
    reason?: string;
  };
  svg: {
    supported: boolean;
  };
  pdf: {
    supported: boolean;
  };
};

export type ExportContext = {
  project: ProjectDocument;
  paths: Point[][];
  generatedAtIso?: string;
  /** Optional PNG/JPEG data URL of the source video frame. Included ONLY if project.source.approvedForExport is true or includeUnapprovedSourceFrame is explicitly true. */
  sourceFrameDataUrl?: string | null;
  /** Optional PNG/JPEG data URL of the 3D scene viewport. */
  sceneFrameDataUrl?: string | null;
  /** Explicitly override source frame inclusion when user has consented in UI. Defaults to false. */
  includeUnapprovedSourceFrame?: boolean;
};

const RECORDING_MIME_CANDIDATES = [
  "video/webm;codecs=vp9",
  "video/webm;codecs=vp8",
  "video/webm",
  "video/mp4",
] as const;

export function detectExportCapabilities(): ExportCapabilities {
  const hasDocument = typeof document !== "undefined";
  const hasCanvas =
    hasDocument && typeof HTMLCanvasElement !== "undefined";

  let canvasCapture = false;
  if (hasCanvas) {
    try {
      const probe = document.createElement("canvas");
      canvasCapture = typeof probe.captureStream === "function";
    } catch {
      canvasCapture = false;
    }
  }

  const hasMediaRecorder = typeof MediaRecorder !== "undefined";
  const supportedMimeTypes: string[] = [];
  if (hasMediaRecorder && typeof MediaRecorder.isTypeSupported === "function") {
    for (const mime of RECORDING_MIME_CANDIDATES) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) {
          supportedMimeTypes.push(mime);
        }
      } catch {
        // Ignore unsupported mime check errors
      }
    }
  }

  const recordingSupported =
    hasMediaRecorder && canvasCapture && supportedMimeTypes.length > 0;
  const recordingReason = !hasMediaRecorder
    ? "MediaRecorder API is not supported in this browser."
    : !canvasCapture
      ? "HTMLCanvasElement.captureStream is not supported in this browser."
      : supportedMimeTypes.length === 0
        ? "No supported video recording MIME type was found."
        : undefined;

  const glbSupported = typeof ArrayBuffer !== "undefined" && typeof Uint8Array !== "undefined";

  return {
    glb: {
      supported: glbSupported,
      reason: glbSupported
        ? undefined
        : "Binary ArrayBuffer support is unavailable in this environment.",
    },
    recording: {
      supported: recordingSupported,
      preferredMimeType: supportedMimeTypes[0] ?? null,
      supportedMimeTypes,
      reason: recordingReason,
    },
    png: {
      supported: hasCanvas,
      reason: hasCanvas ? undefined : "Canvas 2D rasterization requires a browser DOM.",
    },
    svg: {
      supported: true,
    },
    pdf: {
      supported: true,
    },
  };
}

export function finiteOrNull(value: number | undefined | null): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formatNumberOrUnavailable(
  value: number | undefined | null,
  decimals = 3,
  unavailableLabel = "unavailable",
): string {
  return typeof value === "number" && Number.isFinite(value)
    ? value.toFixed(decimals)
    : unavailableLabel;
}

export function triggerFileDownload(filename: string, data: Blob | string, mimeType?: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") {
    throw new Error("File downloads require a browser environment.");
  }
  const blob =
    typeof data === "string"
      ? new Blob([data], { type: mimeType ?? "text/plain;charset=utf-8" })
      : data;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}
