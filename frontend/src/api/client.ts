/**
 * FilmLabApi abstraction: HttpFilmLabApi (backend control plane) & DemoFilmLabApi (interactive demo).
 */

import {
  AiRollRecommendation,
  ArchiveStatsResponse,
  BackgroundJobRecord,
  BorderMode,
  BootstrapResponse,
  DarkroomParams,
  DiffusionFilterId,
  EvBracketApplyInput,
  EvBracketResponse,
  ExposureRating,
  FrameRecord,
  HdrConfig,
  ImmichBackfillResponse,
  ImmichEditionKind,
  ImmichLinkResponse,
  ImmichStatusResponse,
  ModalStatusResponse,
  OfflineSyncBatchRequest,
  OfflineSyncBatchResponse,
  OutputMediumId,
  PeelDonorShellResponse,
  ProcessMode,
  PushConfigResponse,
  PushEventPreferences,
  PushSubscriptionStatusResponse,
  PushTestResponse,
  RollDetail,
  RollDonorShellInspectResponse,
  RollOfflineManifestResponse,
  RollSummary,
  ShellCollectionStatsResponse,
  StockId,
  StorageStatusResponse,
  TestStripItemInput,
  TestStripResponse,
  VaultBrowseResponse,
  VaultImportResponse,
  VaultRootRecord,
  VaultTimelineResponse,
} from "../types/api";
import { DemoFilmLabApi } from "./demoApi";

export interface CreateRollInput {
  title: string;
  default_stock?: StockId;
  auto_exposure?: boolean;
}

export interface DevelopRollOptions {
  stock?: StockId;
  output_medium?: OutputMediumId | null;
  exposure_rating?: ExposureRating;
  process_mode?: ProcessMode;
  auto_exposure?: boolean;
}

export interface FilmLabApi {
  readonly isDemoMode: boolean;
  getSession(): Promise<boolean>;
  login(pin: string): Promise<boolean>;
  listRolls(signal?: AbortSignal): Promise<RollSummary[]>;
  createRoll(input: CreateRollInput): Promise<RollDetail>;
  renameRoll(rollId: string, title: string): Promise<RollDetail>;
  getRoll(rollId: string, signal?: AbortSignal): Promise<RollDetail>;
  deleteRoll(rollId: string, confirmTitle?: string): Promise<void>;
  developRoll(rollId: string, opts?: StockId | DevelopRollOptions): Promise<RollDetail>;
  applyRollStock(
    rollId: string,
    stock: StockId,
    scope: "all",
    opts?: Omit<DevelopRollOptions, "stock">
  ): Promise<RollDetail>;
  printRoll(rollId: string): Promise<RollDetail>;
  deleteRollRaw(rollId: string): Promise<{ deleted_files: number; freed_bytes: number }>;
  recommendRollStocks(rollId: string, forceRefresh?: boolean): Promise<AiRollRecommendation>;
  runFrameTestStrip(frameId: string, items: TestStripItemInput[]): Promise<TestStripResponse>;
  toggleSelection(frameId: string, selectedForPrint: boolean): Promise<FrameRecord>;
  deleteFrame(frameId: string): Promise<void>;
  reproofFrame(frameId: string, params: DarkroomParams): Promise<FrameRecord>;
  printFrame(frameId: string): Promise<FrameRecord>;
  setFrameImmichEdition(
    frameId: string,
    edition: ImmichEditionKind,
    enabled: boolean
  ): Promise<FrameRecord>;
  getFrameImmichLink(frameId: string, edition: BorderMode): Promise<ImmichLinkResponse>;
  getArchiveStats(signal?: AbortSignal): Promise<ArchiveStatsResponse>;
  getShellCollectionStats(signal?: AbortSignal): Promise<ShellCollectionStatsResponse>;
  getRollDonorShell(rollId: string): Promise<RollDonorShellInspectResponse>;
  peelRollDonorShell(rollId: string): Promise<PeelDonorShellResponse>;
  getModalStatus(signal?: AbortSignal): Promise<ModalStatusResponse>;
  probeModal(): Promise<ModalStatusResponse>;
  calibrateLedger(officialUsedUsd: number): Promise<ModalStatusResponse>;
  unlockCircuitBreaker(): Promise<ModalStatusResponse>;
  simulateBudgetThreshold(ratio: 0.82 | 0.92): Promise<ModalStatusResponse>;
  getStorageStatus(signal?: AbortSignal): Promise<StorageStatusResponse>;
  getImmichStatus(signal?: AbortSignal): Promise<ImmichStatusResponse>;
  triggerImmichBackfill(): Promise<ImmichBackfillResponse>;
  getHdrConfig(signal?: AbortSignal): Promise<HdrConfig>;
  updateHdrConfig(patch: Partial<HdrConfig>): Promise<HdrConfig>;
  getVaultRoots(): Promise<VaultRootRecord[]>;
  getVaultTimeline(
    rollId?: string,
    filter?: "all" | "new",
    sync?: boolean,
    camera?: string
  ): Promise<VaultTimelineResponse>;
  browseVault(
    rootId: string,
    path: string,
    rollId?: string,
    camera?: string
  ): Promise<VaultBrowseResponse>;
  importFromVault(rollId: string, rootId: string, paths: string[]): Promise<VaultImportResponse>;
  getPushConfig(): Promise<PushConfigResponse>;
  getPushStatus(endpoint?: string): Promise<PushSubscriptionStatusResponse>;
  savePushSubscription(payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    device_label: string;
    user_agent: string;
    enabled: boolean;
    preferences?: PushEventPreferences;
  }): Promise<PushSubscriptionStatusResponse>;
  updatePushPreferences(payload: {
    endpoint?: string;
    enabled?: boolean;
    preferences?: PushEventPreferences;
  }): Promise<PushSubscriptionStatusResponse>;
  deletePushSubscription(endpoint: string): Promise<{ removed: boolean; subscription_count: number }>;
  sendTestPush(endpoint?: string): Promise<PushTestResponse>;
  startAiRecommendJob(
    rollId: string,
    forceRefresh?: boolean
  ): Promise<BackgroundJobRecord<AiRollRecommendation>>;
  getLatestAiRecommendJob(
    rollId: string
  ): Promise<BackgroundJobRecord<AiRollRecommendation> | null>;
  startTestStripJob(
    frameId: string,
    items: TestStripItemInput[]
  ): Promise<BackgroundJobRecord<TestStripResponse>>;
  getLatestTestStripJob(
    frameId: string
  ): Promise<BackgroundJobRecord<TestStripResponse> | null>;
  startEvBracketJob(
    frameId: string,
    opts?: { ev_stops?: number[]; diffusion?: DiffusionFilterId }
  ): Promise<BackgroundJobRecord<EvBracketResponse>>;
  getLatestEvBracketJob(
    frameId: string
  ): Promise<BackgroundJobRecord<EvBracketResponse> | null>;
  applyEvBracket(frameId: string, payload: EvBracketApplyInput): Promise<FrameRecord>;
  startVaultImportJob(
    rollId: string,
    rootId: string,
    paths: string[]
  ): Promise<BackgroundJobRecord<VaultImportResponse>>;
  getBackgroundJob<T = Record<string, unknown>>(
    jobId: string,
    signal?: AbortSignal
  ): Promise<BackgroundJobRecord<T>>;
  listActiveJobs(
    rollId?: string,
    signal?: AbortSignal,
    options?: { includeRecent?: boolean }
  ): Promise<BackgroundJobRecord[]>;
  getBootstrap(signal?: AbortSignal): Promise<BootstrapResponse>;
  getRollOfflineManifest(rollId: string): Promise<RollOfflineManifestResponse>;
  prepareOfflineProxies(rollId: string): Promise<{
    roll_id: string;
    total: number;
    ready: number;
    queued: number;
  }>;
  syncOfflineBatch(payload: OfflineSyncBatchRequest): Promise<OfflineSyncBatchResponse>;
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

  listRolls(signal?: AbortSignal): Promise<RollSummary[]> {
    return jsonFetch<RollSummary[]>("/api/v1/rolls", { signal });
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

  getRoll(rollId: string, signal?: AbortSignal): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}`, { signal });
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
    scope: "all",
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

  setFrameImmichEdition(
    frameId: string,
    edition: ImmichEditionKind,
    enabled: boolean
  ): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/immich-editions`,
      {
        method: "PUT",
        body: JSON.stringify({ edition, enabled }),
      }
    );
  }

  getFrameImmichLink(frameId: string, edition: BorderMode): Promise<ImmichLinkResponse> {
    return jsonFetch<ImmichLinkResponse>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/immich-link?edition=${encodeURIComponent(edition)}`
    );
  }

  getArchiveStats(signal?: AbortSignal): Promise<ArchiveStatsResponse> {
    return jsonFetch<ArchiveStatsResponse>("/api/v1/stats/archive", { signal });
  }

  getShellCollectionStats(signal?: AbortSignal): Promise<ShellCollectionStatsResponse> {
    return jsonFetch<ShellCollectionStatsResponse>("/api/v1/stats/shells", { signal });
  }

  getRollDonorShell(rollId: string): Promise<RollDonorShellInspectResponse> {
    return jsonFetch<RollDonorShellInspectResponse>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/donor-shell`
    );
  }

  peelRollDonorShell(rollId: string): Promise<PeelDonorShellResponse> {
    return jsonFetch<PeelDonorShellResponse>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/donor-shell/peel`,
      { method: "POST" }
    );
  }

  getModalStatus(signal?: AbortSignal): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/status", { signal });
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

  getStorageStatus(signal?: AbortSignal): Promise<StorageStatusResponse> {
    return jsonFetch<StorageStatusResponse>("/api/v1/system/storage", { signal });
  }

  getImmichStatus(signal?: AbortSignal): Promise<ImmichStatusResponse> {
    return jsonFetch<ImmichStatusResponse>("/api/v1/system/immich-status", { signal });
  }

  triggerImmichBackfill(): Promise<ImmichBackfillResponse> {
    return jsonFetch<ImmichBackfillResponse>("/api/v1/system/immich-backfill", {
      method: "POST",
    });
  }

  getHdrConfig(signal?: AbortSignal): Promise<HdrConfig> {
    return jsonFetch<HdrConfig>("/api/v1/system/hdr-config", { signal });
  }

  updateHdrConfig(patch: Partial<HdrConfig>): Promise<HdrConfig> {
    return jsonFetch<HdrConfig>("/api/v1/system/hdr-config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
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

  getVaultRoots(): Promise<VaultRootRecord[]> {
    return jsonFetch<VaultRootRecord[]>("/api/v1/vault/roots");
  }

  getVaultTimeline(
    rollId?: string,
    filter: "all" | "new" = "all",
    sync = true,
    camera?: string
  ): Promise<VaultTimelineResponse> {
    const params = new URLSearchParams({ filter, sync: sync ? "true" : "false" });
    if (rollId) params.set("roll_id", rollId);
    if (camera) params.set("camera", camera);
    return jsonFetch<VaultTimelineResponse>(`/api/v1/vault/timeline?${params.toString()}`);
  }

  browseVault(
    rootId: string,
    path: string,
    rollId?: string,
    camera?: string
  ): Promise<VaultBrowseResponse> {
    const params = new URLSearchParams({ root: rootId, path });
    if (rollId) params.set("roll_id", rollId);
    if (camera) params.set("camera", camera);
    return jsonFetch<VaultBrowseResponse>(`/api/v1/vault/browse?${params.toString()}`);
  }

  importFromVault(rollId: string, rootId: string, paths: string[]): Promise<VaultImportResponse> {
    return jsonFetch<VaultImportResponse>("/api/v1/vault/import", {
      method: "POST",
      body: JSON.stringify({ roll_id: rollId, root_id: rootId, paths }),
    });
  }

  getPushConfig(): Promise<PushConfigResponse> {
    return jsonFetch<PushConfigResponse>("/api/v1/push/config");
  }

  getPushStatus(endpoint?: string): Promise<PushSubscriptionStatusResponse> {
    const params = new URLSearchParams();
    if (endpoint) params.set("endpoint", endpoint);
    const qs = params.toString();
    return jsonFetch<PushSubscriptionStatusResponse>(
      `/api/v1/push/subscriptions/status${qs ? `?${qs}` : ""}`
    );
  }

  savePushSubscription(payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    device_label: string;
    user_agent: string;
    enabled: boolean;
    preferences?: PushEventPreferences;
  }): Promise<PushSubscriptionStatusResponse> {
    return jsonFetch<PushSubscriptionStatusResponse>("/api/v1/push/subscriptions", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  updatePushPreferences(payload: {
    endpoint?: string;
    enabled?: boolean;
    preferences?: PushEventPreferences;
  }): Promise<PushSubscriptionStatusResponse> {
    return jsonFetch<PushSubscriptionStatusResponse>("/api/v1/push/subscriptions/preferences", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  }

  deletePushSubscription(
    endpoint: string
  ): Promise<{ removed: boolean; subscription_count: number }> {
    return jsonFetch<{ removed: boolean; subscription_count: number }>(
      "/api/v1/push/subscriptions",
      {
        method: "DELETE",
        body: JSON.stringify({ endpoint }),
      }
    );
  }

  sendTestPush(endpoint?: string): Promise<PushTestResponse> {
    return jsonFetch<PushTestResponse>("/api/v1/push/test", {
      method: "POST",
      body: JSON.stringify(endpoint ? { endpoint } : {}),
    });
  }

  startAiRecommendJob(
    rollId: string,
    forceRefresh = false
  ): Promise<BackgroundJobRecord<AiRollRecommendation>> {
    return jsonFetch<BackgroundJobRecord<AiRollRecommendation>>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/ai-recommend/async`,
      {
        method: "POST",
        body: JSON.stringify({ force_refresh: forceRefresh }),
      }
    );
  }

  getLatestAiRecommendJob(
    rollId: string
  ): Promise<BackgroundJobRecord<AiRollRecommendation> | null> {
    return jsonFetch<BackgroundJobRecord<AiRollRecommendation> | null>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/ai-recommend/job`
    );
  }

  startTestStripJob(
    frameId: string,
    items: TestStripItemInput[]
  ): Promise<BackgroundJobRecord<TestStripResponse>> {
    return jsonFetch<BackgroundJobRecord<TestStripResponse>>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/test-strip/async`,
      {
        method: "POST",
        body: JSON.stringify({ items }),
      }
    );
  }

  getLatestTestStripJob(
    frameId: string
  ): Promise<BackgroundJobRecord<TestStripResponse> | null> {
    return jsonFetch<BackgroundJobRecord<TestStripResponse> | null>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/test-strip/job`
    );
  }

  startEvBracketJob(
    frameId: string,
    opts?: { ev_stops?: number[]; diffusion?: DiffusionFilterId }
  ): Promise<BackgroundJobRecord<EvBracketResponse>> {
    return jsonFetch<BackgroundJobRecord<EvBracketResponse>>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/ev-bracket/async`,
      {
        method: "POST",
        body: JSON.stringify({
          ...(opts?.ev_stops ? { ev_stops: opts.ev_stops } : {}),
          ...(opts?.diffusion !== undefined ? { diffusion: opts.diffusion } : {}),
        }),
      }
    );
  }

  getLatestEvBracketJob(
    frameId: string
  ): Promise<BackgroundJobRecord<EvBracketResponse> | null> {
    return jsonFetch<BackgroundJobRecord<EvBracketResponse> | null>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/ev-bracket/job`
    );
  }

  applyEvBracket(frameId: string, payload: EvBracketApplyInput): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(
      `/api/v1/frames/${encodeURIComponent(frameId)}/ev-bracket/apply`,
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    );
  }

  startVaultImportJob(
    rollId: string,
    rootId: string,
    paths: string[]
  ): Promise<BackgroundJobRecord<VaultImportResponse>> {
    return jsonFetch<BackgroundJobRecord<VaultImportResponse>>("/api/v1/vault/import/async", {
      method: "POST",
      body: JSON.stringify({ roll_id: rollId, root_id: rootId, paths }),
    });
  }

  getBackgroundJob<T = Record<string, unknown>>(
    jobId: string,
    signal?: AbortSignal
  ): Promise<BackgroundJobRecord<T>> {
    return jsonFetch<BackgroundJobRecord<T>>(
      `/api/v1/jobs/${encodeURIComponent(jobId)}`,
      { signal }
    );
  }

  listActiveJobs(
    rollId?: string,
    signal?: AbortSignal,
    options?: { includeRecent?: boolean }
  ): Promise<BackgroundJobRecord[]> {
    const params = new URLSearchParams();
    if (rollId) params.set("roll_id", rollId);
    if (options?.includeRecent) params.set("include_recent", "true");
    const qs = params.toString();
    return jsonFetch<BackgroundJobRecord[]>(`/api/v1/jobs/active${qs ? `?${qs}` : ""}`, {
      signal,
    });
  }

  getBootstrap(signal?: AbortSignal): Promise<BootstrapResponse> {
    return jsonFetch<BootstrapResponse>("/api/v1/bootstrap", { signal });
  }

  getRollOfflineManifest(rollId: string): Promise<RollOfflineManifestResponse> {
    return jsonFetch<RollOfflineManifestResponse>(
      `/api/v1/rolls/${encodeURIComponent(rollId)}/offline-manifest`
    );
  }

  prepareOfflineProxies(rollId: string): Promise<{
    roll_id: string;
    total: number;
    ready: number;
    queued: number;
  }> {
    return jsonFetch(`/api/v1/rolls/${encodeURIComponent(rollId)}/prepare-offline-proxies`, {
      method: "POST",
    });
  }

  syncOfflineBatch(payload: OfflineSyncBatchRequest): Promise<OfflineSyncBatchResponse> {
    return jsonFetch<OfflineSyncBatchResponse>("/api/v1/sync/batch", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }
}

const USE_DEMO = import.meta.env.VITE_DEMO_MODE === "true";

export const filmLabApi: FilmLabApi = USE_DEMO
  ? new DemoFilmLabApi()
  : new HttpFilmLabApi();
