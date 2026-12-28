import { describe, expect, it } from "vitest";
import {
  computeSha256Hex,
  createMemoryBackend,
  exportProjectJson,
  importProjectJson,
  PROJECT_SCHEMA_VERSION,
  ProjectStorageError,
  ProjectStore,
  ProjectValidationError,
  RESEARCH_VERIFICATION_WARNING,
  validateProjectJson,
} from "../../../src/core/projects";
import {
  createLegacyV1Payload,
  createSyntheticFixture,
  FIXED_TIMESTAMP_ISO,
  TINY_SYNTHETIC_PNG_DATA_URL,
} from "./fixtures";

describe("Agent 12 · Versioned local projects and validated JSON restore", () => {
  it("round-trips a project and media blob offline with SHA-256 verification and deletion", async () => {
    const backend = createMemoryBackend();
    const store = new ProjectStore({
      backend,
      nowIso: () => FIXED_TIMESTAMP_ISO,
    });
    const { project } = createSyntheticFixture();
    const docWithoutHash = {
      ...project,
      source: { ...project.source, sha256: null },
    };
    const mediaBytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const mediaBlob = new Blob([mediaBytes], { type: "video/mp4" });
    const expectedHash = await computeSha256Hex(mediaBytes);
    expect(expectedHash).toMatch(/^[a-f0-9]{64}$/);

    const saved = await store.saveProject(docWithoutHash, mediaBlob);
    expect(saved.projectId).toBe(project.projectId);
    expect(saved.hasMediaBlob).toBe(true);
    expect(saved.sourceSha256).toBe(expectedHash);

    const listed = await store.listProjects();
    expect(listed).toHaveLength(1);
    expect(listed[0].projectId).toBe(project.projectId);

    const loaded = await store.loadProject(project.projectId);
    expect(loaded.project.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(loaded.project.warning).toBe(RESEARCH_VERIFICATION_WARNING);
    expect(loaded.project.observations).toEqual(project.observations);
    expect(loaded.project.source.sha256).toBe(expectedHash);
    expect(loaded.mediaBlob).not.toBeNull();
    expect(loaded.mediaBlob?.size).toBe(mediaBytes.byteLength);

    const quota = await store.getQuotaStatus();
    expect(quota.projectCount).toBe(1);
    expect(quota.storeUsedBytes).toBe(saved.totalBytes);

    const deleted = await store.deleteProject(project.projectId);
    expect(deleted).toBe(true);
    expect(await store.listProjects()).toHaveLength(0);
    await expect(store.loadProject(project.projectId)).rejects.toThrowError(
      ProjectStorageError,
    );
  });

  it("enforces project count and total byte storage quotas", async () => {
    const backend = createMemoryBackend();
    const store = new ProjectStore({
      backend,
      maxProjects: 1,
      maxTotalBytes: 20_000,
      nowIso: () => FIXED_TIMESTAMP_ISO,
    });
    const { project } = createSyntheticFixture();

    await store.saveProject(project);

    // Second distinct project exceeds maxProjects = 1
    await expect(
      store.saveProject({ ...project, projectId: "proj_second" }),
    ).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
    });

    // Oversized media blob exceeds maxTotalBytes = 20_000
    const bigBlob = new Blob([new Uint8Array(25_000)], { type: "video/mp4" });
    await expect(store.saveProject(project, bigBlob)).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
    });
  });

  it("round-trips validated JSON export/import and migrates legacy v1.0 reports", () => {
    const { project } = createSyntheticFixture();
    const serialized = exportProjectJson(project);
    const restored = importProjectJson(serialized);
    expect(restored).toEqual(project);

    const legacyJson = JSON.stringify(createLegacyV1Payload());
    const migrated = importProjectJson(legacyJson, { allowLegacyV1: true });
    expect(migrated.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(migrated.warning).toBe(RESEARCH_VERIFICATION_WARNING);
    expect(migrated.observations).toHaveLength(2);
    expect(migrated.edits).toHaveLength(1);
  });

  it("rejects malformed JSON, oversized payloads, unsupported versions, credentials, and embedded raw media", () => {
    // Malformed JSON
    expect(() => validateProjectJson("{not-valid-json")).toThrowError(
      ProjectValidationError,
    );
    try {
      validateProjectJson("{not-valid-json");
    } catch (err) {
      expect((err as ProjectValidationError).code).toBe("MALFORMED_JSON");
    }

    // Oversized JSON
    const oversized = " ".repeat(1024);
    try {
      validateProjectJson(oversized, { maxBytes: 128 });
      expect.unreachable();
    } catch (err) {
      expect((err as ProjectValidationError).code).toBe("OVERSIZED_INPUT");
    }

    // Unsupported version
    const { project } = createSyntheticFixture();
    try {
      validateProjectJson(
        JSON.stringify({ ...project, schemaVersion: "99.0.0" }),
      );
      expect.unreachable();
    } catch (err) {
      expect((err as ProjectValidationError).code).toBe("UNSUPPORTED_VERSION");
    }

    // Credentials detected (key and token pattern)
    try {
      validateProjectJson(
        JSON.stringify({ ...project, apiKey: "secret-value" }),
      );
      expect.unreachable();
    } catch (err) {
      expect((err as ProjectValidationError).code).toBe("CREDENTIALS_DETECTED");
    }

    try {
      validateProjectJson(
        JSON.stringify({
          ...project,
          statusMessage: "Authorization Bearer eyJhbGciOiJIUzI1NiJ9.token",
        }),
      );
      expect.unreachable();
    } catch (err) {
      expect((err as ProjectValidationError).code).toBe("CREDENTIALS_DETECTED");
    }

    // Embedded raw media data URL in JSON
    try {
      validateProjectJson(
        JSON.stringify({
          ...project,
          statusMessage: TINY_SYNTHETIC_PNG_DATA_URL,
        }),
      );
      expect.unreachable();
    } catch (err) {
      expect((err as ProjectValidationError).code).toBe(
        "UNAPPROVED_MEDIA_EMBEDDED",
      );
    }
  });

  it("flags corrupted IndexedDB records on load instead of returning invalid state", async () => {
    const backend = createMemoryBackend();
    const store = new ProjectStore({ backend });
    await backend.set("project:corrupt_1", '{"schemaVersion":"2.0.0","bad":true}');

    await expect(store.loadProject("corrupt_1")).rejects.toMatchObject({
      code: "CORRUPT_RECORD",
    });
  });
});
