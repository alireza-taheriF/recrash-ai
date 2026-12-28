import {
  RESEARCH_VERIFICATION_WARNING,
  scanForCredentialsAndUnapprovedMedia,
} from "../../core/projects/schema";

export type PrivacyDisclosure = {
  id: string;
  title: string;
  body: string;
};

export const PRIVACY_DISCLOSURES: readonly PrivacyDisclosure[] = [
  {
    id: "local-processing",
    title: "Local-only video processing",
    body: "Imported footage is decoded and analyzed strictly in your browser. No video frames, bounding boxes, or measurements are transmitted to third-party servers.",
  },
  {
    id: "indexeddb-storage",
    title: "Versioned local project storage",
    body: "Saved projects and optional source video copies stay in your browser IndexedDB storage under explicit size and count quotas until you delete them or clear site data.",
  },
  {
    id: "export-consent",
    title: "Source-frame export gate",
    body: "Local video frames are excluded from PDF reports and JSON exports unless you explicitly approve source-frame inclusion. Credentials and raw media data URLs are blocked from JSON exports.",
  },
  {
    id: "research-warning",
    title: "Research verification notice",
    body: RESEARCH_VERIFICATION_WARNING,
  },
];

export type NetworkRequestDescriptor = {
  url: string;
  method?: string;
};

/**
 * Returns true if a request URL would transfer data outside the allowed local origin
 * or uses a non-GET HTTP method against any HTTP(S) endpoint.
 */
export function isThirdPartyOrUploadRequest(
  request: NetworkRequestDescriptor,
  allowedOrigin: string,
): boolean {
  const { url, method = "GET" } = request;
  if (!/^https?:\/\//i.test(url)) {
    // blob:, data:, about: are strictly local
    return false;
  }
  try {
    const parsedUrl = new URL(url);
    const parsedAllowed = new URL(allowedOrigin);
    if (parsedUrl.origin !== parsedAllowed.origin) {
      return true;
    }
    return method.toUpperCase() !== "GET" && method.toUpperCase() !== "HEAD";
  } catch {
    return true;
  }
}

export type PrivacyAuditIssue = {
  kind: "credential_detected" | "unapproved_media_embedded";
  path: string;
  message: string;
};

export type PrivacyAuditReport = {
  passed: boolean;
  issues: PrivacyAuditIssue[];
};

export function auditExportPayloadPrivacy(payload: unknown): PrivacyAuditReport {
  const { credentials, unapprovedMedia } =
    scanForCredentialsAndUnapprovedMedia(payload);
  const issues: PrivacyAuditIssue[] = [
    ...credentials.map((path) => ({
      kind: "credential_detected" as const,
      path,
      message: `Disallowed credential or token detected at ${path}.`,
    })),
    ...unapprovedMedia.map((path) => ({
      kind: "unapproved_media_embedded" as const,
      path,
      message: `Unapproved inline media data URL detected at ${path}.`,
    })),
  ];
  return {
    passed: issues.length === 0,
    issues,
  };
}
