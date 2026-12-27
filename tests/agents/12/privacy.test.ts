import { describe, expect, it } from "vitest";
import {
  auditExportPayloadPrivacy,
  isThirdPartyOrUploadRequest,
  PRIVACY_DISCLOSURES,
} from "../../../src/components/privacy";
import { buildAnalysisExportPayload } from "../../../src/core/export";
import { RESEARCH_VERIFICATION_WARNING } from "../../../src/core/projects";
import {
  createSyntheticFixture,
  FIXED_TIMESTAMP_ISO,
  TINY_SYNTHETIC_PNG_DATA_URL,
} from "./fixtures";

describe("Agent 12 · Privacy controls and third-party frame transfer guard", () => {
  it("flags third-party origins and non-GET uploads while permitting local same-origin GET and blob URLs", () => {
    const origin = "http://localhost:3045";

    expect(
      isThirdPartyOrUploadRequest({ url: `${origin}/0.mp4`, method: "GET" }, origin),
    ).toBe(false);
    expect(
      isThirdPartyOrUploadRequest({ url: "blob:http://localhost:3045/abc", method: "GET" }, origin),
    ).toBe(false);
    expect(
      isThirdPartyOrUploadRequest({ url: "data:image/png;base64,AAAA", method: "GET" }, origin),
    ).toBe(false);

    // Third-party host
    expect(
      isThirdPartyOrUploadRequest({ url: "https://analytics.example.com/frame", method: "GET" }, origin),
    ).toBe(true);

    // Same-origin POST upload attempt
    expect(
      isThirdPartyOrUploadRequest({ url: `${origin}/api/upload`, method: "POST" }, origin),
    ).toBe(true);
  });

  it("passes clean analysis export payloads and detects leaked credentials or unapproved embedded media", () => {
    const { project, paths } = createSyntheticFixture();
    const payload = buildAnalysisExportPayload(project, paths, {
      generatedAtIso: FIXED_TIMESTAMP_ISO,
    });

    const cleanAudit = auditExportPayloadPrivacy(payload);
    expect(cleanAudit.passed).toBe(true);
    expect(cleanAudit.issues).toEqual([]);

    const dirtyAudit = auditExportPayloadPrivacy({
      ...payload,
      authorization: "Bearer secret_token_12345",
      leakedFrame: TINY_SYNTHETIC_PNG_DATA_URL,
    });
    expect(dirtyAudit.passed).toBe(false);
    expect(dirtyAudit.issues.some((i) => i.kind === "credential_detected")).toBe(true);
    expect(dirtyAudit.issues.some((i) => i.kind === "unapproved_media_embedded")).toBe(true);
  });

  it("includes the exact research verification warning in privacy disclosures", () => {
    const hasExactWarning = PRIVACY_DISCLOSURES.some(
      (d) => d.body === RESEARCH_VERIFICATION_WARNING,
    );
    expect(hasExactWarning).toBe(true);
  });
});
