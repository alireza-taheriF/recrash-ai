import { createStore, del, get, keys, set, type UseStore } from "idb-keyval";
import {
  byteLengthUtf8,
  computeSha256Hex,
  MAX_PROJECT_JSON_BYTES,
  MAX_PROJECT_MEDIA_BYTES,
  MAX_PROJECTS_DEFAULT,
  PROJECT_SCHEMA_VERSION,
  type ProjectDocument,
  validateProjectJson,
} from "./schema";

export const DEFAULT_IDB_NAME = "recrash-ai-projects-v2";
export const DEFAULT_IDB_STORE = "projects";
export const DEFAULT_MAX_TOTAL_BYTES = 600 * 1024 * 1024; // 600 MB local store budget

const PROJECT_KEY_PREFIX = "project:";
const MEDIA_KEY_PREFIX = "media:";
const INDEX_KEY = "index:v2";

export type ProjectStorageErrorCode =
  | "STORAGE_UNAVAILABLE"
  | "QUOTA_EXCEEDED"
  | "NOT_FOUND"
  | "CORRUPT_RECORD";

export class ProjectStorageError extends Error {
  readonly code: ProjectStorageErrorCode;

  constructor(code: ProjectStorageErrorCode, message: string) {
    super(message);
    this.name = "ProjectStorageError";
    this.code = code;
  }
}

export interface KeyValueBackend {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(): Promise<string[]>;
}

export function createIndexedDbBackend(
  dbName = DEFAULT_IDB_NAME,
  storeName = DEFAULT_IDB_STORE,
): KeyValueBackend {
  let store: UseStore | null = null;
  const ensureStore = (): UseStore => {
    if (typeof indexedDB === "undefined") {
      throw new ProjectStorageError(
        "STORAGE_UNAVAILABLE",
        "IndexedDB is unavailable in this environment.",
      );
    }
    if (!store) {
      store = createStore(dbName, storeName);
    }
    return store;
  };

  return {
    async get<T = unknown>(key: string): Promise<T | undefined> {
      try {
        return await get<T>(key, ensureStore());
      } catch (err) {
        if (err instanceof ProjectStorageError) throw err;
        throw new ProjectStorageError(
          "STORAGE_UNAVAILABLE",
          `IndexedDB read failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    async set(key: string, value: unknown): Promise<void> {
      try {
        await set(key, value, ensureStore());
      } catch (err) {
        if (err instanceof ProjectStorageError) throw err;
        if (err instanceof DOMException && err.name === "QuotaExceededError") {
          throw new ProjectStorageError(
            "QUOTA_EXCEEDED",
            "Browser IndexedDB quota exceeded while saving project.",
          );
        }
        throw new ProjectStorageError(
          "STORAGE_UNAVAILABLE",
          `IndexedDB write failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    async del(key: string): Promise<void> {
      try {
        await del(key, ensureStore());
      } catch (err) {
        if (err instanceof ProjectStorageError) throw err;
        throw new ProjectStorageError(
          "STORAGE_UNAVAILABLE",
          `IndexedDB delete failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    async keys(): Promise<string[]> {
      try {
        const all = await keys(ensureStore());
        return all.map(String);
      } catch (err) {
        if (err instanceof ProjectStorageError) throw err;
        throw new ProjectStorageError(
          "STORAGE_UNAVAILABLE",
          `IndexedDB key scan failed: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
}

export function createMemoryBackend(): KeyValueBackend {
  const map = new Map<string, unknown>();
  return {
    async get<T = unknown>(key: string): Promise<T | undefined> {
      return map.get(key) as T | undefined;
    },
    async set(key: string, value: unknown): Promise<void> {
      map.set(key, value);
    },
    async del(key: string): Promise<void> {
      map.delete(key);
    },
    async keys(): Promise<string[]> {
      return Array.from(map.keys());
    },
  };
}

export type ProjectSummary = {
  projectId: string;
  schemaVersion: string;
  title: string;
  updatedAtIso: string;
  createdAtIso: string;
  unit: "m" | "px";
  engine: string;
  observationCount: number;
  sourceKind: "local" | "synthetic";
  sourceSha256: string | null;
  hasMediaBlob: boolean;
  jsonBytes: number;
  mediaBytes: number;
  totalBytes: number;
};

export type StorageQuotaStatus = {
  storeUsedBytes: number;
  storeLimitBytes: number;
  storeAvailableBytes: number;
  projectCount: number;
  maxProjects: number;
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
};

export type LoadedProject = {
  project: ProjectDocument;
  mediaBlob: Blob | null;
};

export type ProjectStoreOptions = {
  backend?: KeyValueBackend;
  maxProjects?: number;
  maxTotalBytes?: number;
  maxMediaBytes?: number;
  maxJsonBytes?: number;
  nowIso?: () => string;
};

export class ProjectStore {
  private readonly backend: KeyValueBackend;
  private readonly maxProjects: number;
  private readonly maxTotalBytes: number;
  private readonly maxMediaBytes: number;
  private readonly maxJsonBytes: number;
  private readonly nowIso: () => string;

  constructor(options?: ProjectStoreOptions) {
    this.backend = options?.backend ?? createIndexedDbBackend();
    this.maxProjects = options?.maxProjects ?? MAX_PROJECTS_DEFAULT;
    this.maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
    this.maxMediaBytes = options?.maxMediaBytes ?? MAX_PROJECT_MEDIA_BYTES;
    this.maxJsonBytes = options?.maxJsonBytes ?? MAX_PROJECT_JSON_BYTES;
    this.nowIso = options?.nowIso ?? (() => new Date().toISOString());
  }

  private async readIndex(): Promise<Record<string, ProjectSummary>> {
    const raw = await this.backend.get<Record<string, ProjectSummary>>(INDEX_KEY);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return {};
    }
    return { ...raw };
  }

  private async writeIndex(index: Record<string, ProjectSummary>): Promise<void> {
    await this.backend.set(INDEX_KEY, index);
  }

  async listProjects(): Promise<ProjectSummary[]> {
    const index = await this.readIndex();
    return Object.values(index).sort((a, b) =>
      b.updatedAtIso.localeCompare(a.updatedAtIso),
    );
  }

  async getQuotaStatus(): Promise<StorageQuotaStatus> {
    const summaries = await this.listProjects();
    const storeUsedBytes = summaries.reduce((sum, s) => sum + s.totalBytes, 0);

    let browserUsageBytes: number | null = null;
    let browserQuotaBytes: number | null = null;
    try {
      if (
        typeof navigator !== "undefined" &&
        navigator.storage &&
        typeof navigator.storage.estimate === "function"
      ) {
        const estimate = await navigator.storage.estimate();
        if (typeof estimate.usage === "number") {
          browserUsageBytes = estimate.usage;
        }
        if (typeof estimate.quota === "number") {
          browserQuotaBytes = estimate.quota;
        }
      }
    } catch {
      // Browser storage estimate is optional
    }

    return {
      storeUsedBytes,
      storeLimitBytes: this.maxTotalBytes,
      storeAvailableBytes: Math.max(0, this.maxTotalBytes - storeUsedBytes),
      projectCount: summaries.length,
      maxProjects: this.maxProjects,
      browserUsageBytes,
      browserQuotaBytes,
    };
  }

  async saveProject(
    doc: ProjectDocument,
    mediaBlob?: Blob | null,
  ): Promise<ProjectSummary> {
    const mediaBytes = mediaBlob ? mediaBlob.size : 0;
    if (mediaBytes > this.maxMediaBytes) {
      throw new ProjectStorageError(
        "QUOTA_EXCEEDED",
        `Media file (${mediaBytes} bytes) exceeds the ${this.maxMediaBytes} byte limit.`,
      );
    }

    let sha256 = doc.source.sha256 ?? null;
    if (mediaBlob && !sha256) {
      sha256 = await computeSha256Hex(mediaBlob);
    }

    const updatedDoc = validateProjectJson(
      {
        ...doc,
        schemaVersion: PROJECT_SCHEMA_VERSION,
        updatedAtIso: this.nowIso(),
        source: {
          ...doc.source,
          sizeBytes: mediaBlob ? mediaBlob.size : doc.source.sizeBytes,
          mimeType: mediaBlob?.type || doc.source.mimeType,
          sha256,
        },
      },
      { maxBytes: this.maxJsonBytes, allowLegacyV1: false },
    );

    const serialized = JSON.stringify(updatedDoc);
    const jsonBytes = byteLengthUtf8(serialized);
    if (jsonBytes > this.maxJsonBytes) {
      throw new ProjectStorageError(
        "QUOTA_EXCEEDED",
        `Project JSON (${jsonBytes} bytes) exceeds limit (${this.maxJsonBytes} bytes).`,
      );
    }

    const index = await this.readIndex();
    const existing = index[updatedDoc.projectId];
    const currentCount = Object.keys(index).length;
    if (!existing && currentCount >= this.maxProjects) {
      throw new ProjectStorageError(
        "QUOTA_EXCEEDED",
        `Project limit reached (${this.maxProjects} saved projects). Delete an existing project first.`,
      );
    }

    const existingBytes = existing ? existing.totalBytes : 0;
    const currentUsedBytes = Object.values(index).reduce(
      (sum, item) => sum + item.totalBytes,
      0,
    );
    const nextTotalBytes = currentUsedBytes - existingBytes + jsonBytes + mediaBytes;
    if (nextTotalBytes > this.maxTotalBytes) {
      throw new ProjectStorageError(
        "QUOTA_EXCEEDED",
        `Local storage quota exceeded (${nextTotalBytes} bytes > ${this.maxTotalBytes} bytes).`,
      );
    }

    const projectKey = PROJECT_KEY_PREFIX + updatedDoc.projectId;
    const mediaKey = MEDIA_KEY_PREFIX + updatedDoc.projectId;

    await this.backend.set(projectKey, serialized);
    try {
      if (mediaBlob) {
        await this.backend.set(mediaKey, mediaBlob);
      } else {
        await this.backend.del(mediaKey);
      }
    } catch (err) {
      if (!existing) {
        await this.backend.del(projectKey).catch(() => undefined);
      }
      throw err;
    }

    const summary: ProjectSummary = {
      projectId: updatedDoc.projectId,
      schemaVersion: updatedDoc.schemaVersion,
      title: updatedDoc.title,
      createdAtIso: updatedDoc.createdAtIso,
      updatedAtIso: updatedDoc.updatedAtIso,
      unit: updatedDoc.unit,
      engine: updatedDoc.engine,
      observationCount: updatedDoc.observations.length,
      sourceKind: updatedDoc.source.kind,
      sourceSha256: updatedDoc.source.sha256 ?? null,
      hasMediaBlob: Boolean(mediaBlob),
      jsonBytes,
      mediaBytes,
      totalBytes: jsonBytes + mediaBytes,
    };

    index[updatedDoc.projectId] = summary;
    await this.writeIndex(index);
    return summary;
  }

  async loadProject(projectId: string): Promise<LoadedProject> {
    const projectKey = PROJECT_KEY_PREFIX + projectId;
    const raw = await this.backend.get<string>(projectKey);
    if (raw === undefined) {
      throw new ProjectStorageError(
        "NOT_FOUND",
        `Project "${projectId}" was not found in local storage.`,
      );
    }
    let project: ProjectDocument;
    try {
      project = validateProjectJson(raw, {
        maxBytes: this.maxJsonBytes,
        allowLegacyV1: true,
      });
    } catch (err) {
      throw new ProjectStorageError(
        "CORRUPT_RECORD",
        `Stored project "${projectId}" failed validation: ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const media = await this.backend.get<Blob>(MEDIA_KEY_PREFIX + projectId);
    return {
      project,
      mediaBlob: media ?? null,
    };
  }

  async deleteProject(projectId: string): Promise<boolean> {
    const index = await this.readIndex();
    const existed = Boolean(index[projectId]);
    await this.backend.del(PROJECT_KEY_PREFIX + projectId);
    await this.backend.del(MEDIA_KEY_PREFIX + projectId);
    if (existed) {
      delete index[projectId];
      await this.writeIndex(index);
    }
    return existed;
  }

  async deleteAllProjects(): Promise<number> {
    const index = await this.readIndex();
    const ids = Object.keys(index);
    for (const id of ids) {
      await this.backend.del(PROJECT_KEY_PREFIX + id);
      await this.backend.del(MEDIA_KEY_PREFIX + id);
    }
    await this.backend.del(INDEX_KEY);
    return ids.length;
  }
}

export function exportProjectJson(
  doc: ProjectDocument,
  options?: { pretty?: boolean },
): string {
  const validated = validateProjectJson(doc, { allowLegacyV1: false });
  return JSON.stringify(validated, null, options?.pretty === false ? 0 : 2);
}

export function importProjectJson(
  rawJson: string,
  options?: { maxBytes?: number; allowLegacyV1?: boolean },
): ProjectDocument {
  return validateProjectJson(rawJson, options);
}
