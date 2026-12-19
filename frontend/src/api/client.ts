/**
 * FilmLabApi abstraction: HttpFilmLabApi (Stage 1/2 backend) & DemoFilmLabApi (interactive demo).
 * Zero frontend SHA-256 computation; serial 4 MiB chunk slicing sorted naturally by filename.
 */

import {
  AiRollRecommendation,
  ArchiveStatsResponse,
  ContactSheetImmichSyncResponse,
  DarkroomParams,
  ExposureRating,
  FrameRecord,
  ModalStatusResponse,
  ProcessMode,
  RollDetail,
  RollSummary,
  StockId,
  StorageStatusResponse,
  TestStripItemInput,
  TestStripResponse,
  UploadInitResponse,
  UploadProgress,
  VaultBrowseResponse,
  VaultDeleteResponse,
  VaultDirEntry,
  VaultImportResponse,
  VaultRootRecord,
  VaultUploadInitResponse,
  VaultUploadProgress,
} from "../types/api";
import { DemoFilmLabApi } from "./demoApi";

export interface CreateRollInput {
  title: string;
  default_stock?: StockId;
}

export interface DevelopRollOptions {
  stock?: StockId;
  exposure_rating?: ExposureRating;
  process_mode?: ProcessMode;
}

export interface FilmLabApi {
  readonly isDemoMode: boolean;
  getSession(): Promise<boolean>;
  login(pin: string): Promise<boolean>;
  listRolls(): Promise<RollSummary[]>;
  createRoll(input: CreateRollInput): Promise<RollDetail>;
  renameRoll(rollId: string, title: string): Promise<RollDetail>;
  getRoll(rollId: string): Promise<RollDetail>;
  deleteRoll(rollId: string, confirmTitle?: string): Promise<void>;
  developRoll(rollId: string, opts?: StockId | DevelopRollOptions): Promise<RollDetail>;
  applyRollStock(
    rollId: string,
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: Omit<DevelopRollOptions, "stock">
  ): Promise<RollDetail>;
  printRoll(rollId: string): Promise<RollDetail>;
  deleteRollRaw(rollId: string): Promise<{ deleted_files: number; freed_bytes: number }>;
  recommendRollStocks(rollId: string, forceRefresh?: boolean): Promise<AiRollRecommendation>;
  runFrameTestStrip(frameId: string, items: TestStripItemInput[]): Promise<TestStripResponse>;
  fetchContactSheetFile(rollId: string, rollSlug: string, marks: boolean): Promise<File>;
  syncContactSheetToImmich(
    rollId: string,
    marks: boolean
  ): Promise<ContactSheetImmichSyncResponse>;
  toggleSelection(frameId: string, selectedForPrint: boolean): Promise<FrameRecord>;
  deleteFrame(frameId: string): Promise<void>;
  reproofFrame(frameId: string, params: DarkroomParams): Promise<FrameRecord>;
  printFrame(frameId: string): Promise<FrameRecord>;
  uploadFilesSerial(
    rollId: string,
    files: File[],
    onProgress?: (progress: UploadProgress) => void
  ): Promise<{ uploaded: number; skippedDuplicates: number; targetRollIds: string[] }>;
  simulateUploadDng(rollId: string, rejectAsJpg?: boolean): Promise<RollDetail>;
  getArchiveStats(): Promise<ArchiveStatsResponse>;
  getModalStatus(): Promise<ModalStatusResponse>;
  probeModal(): Promise<ModalStatusResponse>;
  calibrateLedger(officialUsedUsd: number): Promise<ModalStatusResponse>;
  unlockCircuitBreaker(): Promise<ModalStatusResponse>;
  simulateBudgetThreshold(ratio: 0.82 | 0.92): Promise<ModalStatusResponse>;
  getStorageStatus(): Promise<StorageStatusResponse>;
  getVaultRoots(): Promise<VaultRootRecord[]>;
  browseVault(rootId: string, path: string, rollId?: string): Promise<VaultBrowseResponse>;
  mkdirVault(rootId: string, parentPath: string, name: string): Promise<VaultDirEntry>;
  deleteVaultItems(rootId: string, paths: string[]): Promise<VaultDeleteResponse>;
  uploadVaultFilesSerial(
    rootId: string,
    targetDir: string,
    files: File[],
    onProgress?: (progress: VaultUploadProgress) => void
  ): Promise<{ uploaded: number; skippedExisting: number }>;
  importFromVault(rollId: string, rootId: string, paths: string[]): Promise<VaultImportResponse>;
}

const naturalCollator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function sortFilesNaturally(files: File[]): File[] {
  return [...files].sort((a, b) => naturalCollator.compare(a.name, b.name));
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text || `HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

export class HttpFilmLabApi implements FilmLabApi {
  readonly isDemoMode = false;

  async getSession(): Promise<boolean> {
    const data = await jsonFetch<{ authenticated: boolean }>("/api/v1/auth/session");
    return data.authenticated;
  }

  async login(pin: string): Promise<boolean> {
    const resp = await fetch("/api/v1/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin }),
    });
    if (resp.status === 401) return false;
    if (!resp.ok) throw new Error(await resp.text());
    const data = (await resp.json()) as { authenticated: boolean };
    return data.authenticated;
  }

  listRolls(): Promise<RollSummary[]> {
    return jsonFetch<RollSummary[]>("/api/v1/rolls");
  }

  createRoll(input: CreateRollInput): Promise<RollDetail> {
    const payload: Record<string, unknown> = { title: input.title };
    if (input.default_stock) {
      payload.default_stock = input.default_stock;
    }
    return jsonFetch<RollDetail>("/api/v1/rolls", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  renameRoll(rollId: string, title: string): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    });
  }

  getRoll(rollId: string): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}`);
  }

  async deleteRoll(rollId: string, confirmTitle?: string): Promise<void> {
    await jsonFetch<unknown>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}`,
      confirmTitle !== undefined
        ? {
            method: "DELETE",
            body: JSON.stringify({ confirm_title: confirmTitle }),
          }
        : {
            method: "DELETE",
          }
    );
  }

  developRoll(rollId: string, opts?: StockId | DevelopRollOptions): Promise<RollDetail> {
    const body: DevelopRollOptions =
      typeof opts === "string" ? { stock: opts } : opts ? { ...opts } : {};
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}/develop`, {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  applyRollStock(
    rollId: string,
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: Omit<DevelopRollOptions, "stock">
  ): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}/apply-stock`, {
      method: "POST",
      body: JSON.stringify({ stock, scope, ...(opts ?? {}) }),
    });
  }

  printRoll(rollId: string): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}/print`, {
      method: "POST",
    });
  }

  deleteRollRaw(rollId: string): Promise<{ deleted_files: number; freed_bytes: number }> {
    return jsonFetch<{ deleted_files: number; freed_bytes: number }>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/raw`,
      {
        method: "DELETE",
        body: JSON.stringify({ confirm: true }),
      }
    );
  }

  toggleSelection(frameId: string, selectedForPrint: boolean): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(`/api/v1/frames/${encodeURIComponent(frameId)}/selection`, {
      method: "PATCH",
      body: JSON.stringify({ selected_for_print: selectedForPrint }),
    });
  }

  async deleteFrame(frameId: string): Promise<void> {
    await jsonFetch<unknown>(`/api/v1/frames/${encodeURIComponent(frameId)}`, {
      method: "DELETE",
    });
  }

  reproofFrame(frameId: string, params: DarkroomParams): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(`/api/v1/frames/${encodeURIComponent(frameId)}/preview`, {
      method: "POST",
      body: JSON.stringify(params),
    });
  }

  printFrame(frameId: string): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(`/api/v1/frames/${encodeURIComponent(frameId)}/print`, {
      method: "POST",
    });
  }

  async uploadFilesSerial(
    rollId: string,
    files: File[],
    onProgress?: (progress: UploadProgress) => void
  ): Promise<{ uploaded: number; skippedDuplicates: number; targetRollIds: string[] }> {
    const ordered = sortFilesNaturally(files);
    const targetIds = new Set<string>();
    let uploaded = 0;
    let skippedDuplicates = 0;

    // Request Screen Wake Lock if supported by Safari/iOS
    let wakeLock: { release: () => Promise<void> } | null = null;
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock) {
        wakeLock = await nav.wakeLock.request("screen");
      }
    } catch {
      wakeLock = null;
    }

    try {
      for (let i = 0; i < ordered.length; i += 1) {
        const file = ordered[i];
        onProgress?.({
          fileIndex: i,
          totalFiles: ordered.length,
          filename: file.name,
          chunkIndex: 0,
          totalChunks: 1,
          statusLabel: `INIT ${file.name}`,
        });

        const initResp = await jsonFetch<UploadInitResponse>("/api/v1/uploads/init", {
          method: "POST",
          body: JSON.stringify({
            roll_id: rollId,
            filename: file.name,
            total_size: file.size,
          }),
        });
        targetIds.add(initResp.target_roll_id);

        if (initResp.status === "duplicate" || !initResp.session_id) {
          skippedDuplicates += 1;
          continue;
        }

        const doneChunks = new Set(initResp.uploaded_chunks);
        const pendingChunks: number[] = [];
        for (let c = 0; c < initResp.total_chunks; c += 1) {
          if (!doneChunks.has(c)) pendingChunks.push(c);
        }

        let completedCount = doneChunks.size;
        let bytesSent = 0;
        const fileStartMs = performance.now();
        let nextPos = 0;
        const CHUNK_CONCURRENCY = 3;

        const uploadOneChunk = async (c: number) => {
          const start = c * initResp.chunk_size;
          const end = Math.min(file.size, start + initResp.chunk_size);
          // Strictly slice 4 MiB chunk on demand (bounded concurrency <= 12 MiB peak memory)
          const sliceBlob = file.slice(start, end);
          let lastErr: unknown = null;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
              const putResp = await fetch(
                `/api/v1/uploads/${encodeURIComponent(initResp.session_id!)}/chunks/${c}`,
                {
                  method: "PUT",
                  credentials: "include",
                  headers: { "Content-Type": "application/octet-stream" },
                  body: sliceBlob,
                }
              );
              if (putResp.ok) {
                bytesSent += end - start;
                completedCount += 1;
                const elapsedSec = Math.max(0.15, (performance.now() - fileStartMs) / 1000);
                const mbPerSec = (bytesSent / (1024 * 1024) / elapsedSec).toFixed(1);
                onProgress?.({
                  fileIndex: i,
                  totalFiles: ordered.length,
                  filename: file.name,
                  chunkIndex: completedCount,
                  totalChunks: initResp.total_chunks,
                  statusLabel: `UPLOAD ${file.name} (${completedCount}/${initResp.total_chunks} · ${mbPerSec} MB/s)`,
                });
                return;
              }
              const errText = await putResp.text();
              if (putResp.status >= 400 && putResp.status < 500) {
                throw new Error(errText || `Chunk ${c} rejected (${putResp.status})`);
              }
              lastErr = new Error(errText || `Chunk ${c} failed (${putResp.status})`);
            } catch (err) {
              lastErr = err;
            }
            if (attempt < 2) {
              await new Promise((r) => window.setTimeout(r, 600));
            }
          }
          throw lastErr instanceof Error ? lastErr : new Error(`Chunk ${c} failed`);
        };

        const workers = Array.from(
          { length: Math.min(CHUNK_CONCURRENCY, pendingChunks.length) },
          async () => {
            while (true) {
              const idx = nextPos;
              nextPos += 1;
              if (idx >= pendingChunks.length) break;
              await uploadOneChunk(pendingChunks[idx]);
            }
          }
        );
        await Promise.all(workers);

        onProgress?.({
          fileIndex: i,
          totalFiles: ordered.length,
          filename: file.name,
          chunkIndex: initResp.total_chunks,
          totalChunks: initResp.total_chunks,
          statusLabel: `VERIFY ${file.name}`,
        });
        const frame = await jsonFetch<FrameRecord>(
          `/api/v1/uploads/${encodeURIComponent(initResp.session_id)}/complete`,
          { method: "POST" }
        );
        targetIds.add(frame.roll_id);
        uploaded += 1;
      }
    } finally {
      if (wakeLock) {
        await wakeLock.release().catch(() => {});
      }
    }

    return {
      uploaded,
      skippedDuplicates,
      targetRollIds: Array.from(targetIds),
    };
  }

  async simulateUploadDng(): Promise<RollDetail> {
    throw new Error("Live mode uses uploadFilesSerial().");
  }

  getArchiveStats(): Promise<ArchiveStatsResponse> {
    return jsonFetch<ArchiveStatsResponse>("/api/v1/stats/archive");
  }

  getModalStatus(): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/status");
  }

  probeModal(): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/probe", { method: "POST" });
  }

  calibrateLedger(officialUsedUsd: number): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/ledger/calibrate", {
      method: "POST",
      body: JSON.stringify({ official_used_usd: officialUsedUsd }),
    });
  }

  unlockCircuitBreaker(): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/circuit-breaker/unlock", {
      method: "POST",
    });
  }

  async simulateBudgetThreshold(): Promise<ModalStatusResponse> {
    return this.getModalStatus();
  }

  getStorageStatus(): Promise<StorageStatusResponse> {
    return jsonFetch<StorageStatusResponse>("/api/v1/system/storage");
  }

  recommendRollStocks(rollId: string, forceRefresh = false): Promise<AiRollRecommendation> {
    return jsonFetch<AiRollRecommendation>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/ai-recommend`,
      {
        method: "POST",
        body: JSON.stringify({ force_refresh: forceRefresh }),
      }
    );
  }

  runFrameTestStrip(frameId: string, items: TestStripItemInput[]): Promise<TestStripResponse> {
    return jsonFetch<TestStripResponse>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/test-strip`,
      {
        method: "POST",
        body: JSON.stringify({ items }),
      }
    );
  }

  async fetchContactSheetFile(rollId: string, rollSlug: string, marks: boolean): Promise<File> {
    const resp = await fetch(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/contact-sheet?marks=${marks ? "true" : "false"}`,
      { credentials: "include" }
    );
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(text || `HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    const safeSlug = rollSlug.replace(/[^A-Za-z0-9._-]+/g, "-") || "roll";
    const suffix = marks ? "marked" : "clean";
    return new File([blob], `${safeSlug}_contact_sheet_${suffix}.jpg`, {
      type: "image/jpeg",
    });
  }

  syncContactSheetToImmich(
    rollId: string,
    marks: boolean
  ): Promise<ContactSheetImmichSyncResponse> {
    return jsonFetch<ContactSheetImmichSyncResponse>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/contact-sheet/immich?marks=${
        marks ? "true" : "false"
      }`,
      { method: "POST" }
    );
  }

  getVaultRoots(): Promise<VaultRootRecord[]> {
    return jsonFetch<VaultRootRecord[]>("/api/v1/vault/roots");
  }

  browseVault(rootId: string, path: string, rollId?: string): Promise<VaultBrowseResponse> {
    const params = new URLSearchParams({ root: rootId, path });
    if (rollId) params.set("roll_id", rollId);
    return jsonFetch<VaultBrowseResponse>(`/api/v1/vault/browse?${params.toString()}`);
  }

  mkdirVault(rootId: string, parentPath: string, name: string): Promise<VaultDirEntry> {
    return jsonFetch<VaultDirEntry>("/api/v1/vault/mkdir", {
      method: "POST",
      body: JSON.stringify({ root_id: rootId, parent_path: parentPath, name }),
    });
  }

  deleteVaultItems(rootId: string, paths: string[]): Promise<VaultDeleteResponse> {
    return jsonFetch<VaultDeleteResponse>("/api/v1/vault/delete", {
      method: "POST",
      body: JSON.stringify({ root_id: rootId, paths }),
    });
  }

  async uploadVaultFilesSerial(
    rootId: string,
    targetDir: string,
    files: File[],
    onProgress?: (progress: VaultUploadProgress) => void
  ): Promise<{ uploaded: number; skippedExisting: number }> {
    const ordered = sortFilesNaturally(files);
    let uploaded = 0;
    let skippedExisting = 0;

    let wakeLock: { release: () => Promise<void> } | null = null;
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> };
      };
      if (nav.wakeLock) {
        wakeLock = await nav.wakeLock.request("screen");
      }
    } catch {
      wakeLock = null;
    }

    try {
      for (let fileIdx = 0; fileIdx < ordered.length; fileIdx += 1) {
        const file = ordered[fileIdx];
        onProgress?.({
          fileIndex: fileIdx + 1,
          totalFiles: ordered.length,
          filename: file.name,
          chunkIndex: 0,
          totalChunks: 1,
          statusLabel: `INIT ${fileIdx + 1}/${ordered.length} · ${file.name}`,
        });

        const initResp = await jsonFetch<VaultUploadInitResponse>("/api/v1/vault/uploads/init", {
          method: "POST",
          body: JSON.stringify({
            root_id: rootId,
            target_dir: targetDir,
            filename: file.name,
            total_size: file.size,
          }),
        });

        if (initResp.status === "exists") {
          skippedExisting += 1;
          continue;
        }
        if (!initResp.session_id) {
          throw new Error(`Vault upload init missing session_id for ${file.name}`);
        }

        const already = new Set(initResp.uploaded_chunks);
        for (let c = 0; c < initResp.total_chunks; c += 1) {
          if (already.has(c)) continue;
          const start = c * initResp.chunk_size;
          const end = Math.min(file.size, start + initResp.chunk_size);
          const slice = file.slice(start, end);
          const putResp = await fetch(
            `/api/v1/vault/uploads/${encodeURIComponent(initResp.session_id)}/chunks/${c}`,
            {
              method: "PUT",
              credentials: "include",
              headers: { "Content-Type": "application/octet-stream" },
              body: slice,
            }
          );
          if (!putResp.ok) {
            throw new Error(`Vault chunk ${c + 1}/${initResp.total_chunks} failed: ${await putResp.text()}`);
          }
          onProgress?.({
            fileIndex: fileIdx + 1,
            totalFiles: ordered.length,
            filename: file.name,
            chunkIndex: c + 1,
            totalChunks: initResp.total_chunks,
            statusLabel: `UPLOAD ${fileIdx + 1}/${ordered.length} · ${c + 1}/${initResp.total_chunks}`,
          });
        }

        await jsonFetch<unknown>(
          `/api/v1/vault/uploads/${encodeURIComponent(initResp.session_id)}/complete`,
          { method: "POST" }
        );
        uploaded += 1;
      }
      return { uploaded, skippedExisting };
    } finally {
      if (wakeLock) {
        await wakeLock.release().catch(() => {});
      }
    }
  }

  importFromVault(rollId: string, rootId: string, paths: string[]): Promise<VaultImportResponse> {
    return jsonFetch<VaultImportResponse>("/api/v1/vault/import", {
      method: "POST",
      body: JSON.stringify({ roll_id: rollId, root_id: rootId, paths }),
    });
  }
}

const USE_DEMO = import.meta.env.VITE_DEMO_MODE === "true";

export const filmLabApi: FilmLabApi = USE_DEMO
  ? new DemoFilmLabApi()
  : new HttpFilmLabApi();
