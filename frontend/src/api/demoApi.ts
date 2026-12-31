/**
 * Stateful in-memory DemoFilmLabApi facade delegating fixtures, vault,
 * Immich sync, and background job simulation to ./demo/*.
 */

import {
  AiRollRecommendation,
  ArchiveLensStat,
  ArchiveStatsResponse,
  ArchiveStockStat,
  BackgroundJobRecord,
  BorderMode,
  BootstrapResponse,
  DEFAULT_EV_BRACKET_STOPS,
  DarkroomParams,
  DiffusionFilterId,
  EvBracketApplyInput,
  EvBracketResponse,
  EvBracketVariantResult,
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
  ShellCollectionEntry,
  ShellCollectionStatsResponse,
  StockId,
  StorageStatusResponse,
  TestStripItemInput,
  TestStripResponse,
  VaultBrowseResponse,
  VaultImportResponse,
  VaultRootRecord,
  VaultTimelineResponse,
  getStockMeta,
  isFrameParamsAdjusted,
  normalizeDarkroomParams,
  resolveOutputMediumForStock,
} from "../types/api";
import {
  DONOR_SHELL_CATALOG_LIST,
  DONOR_SHELL_MAP,
  RESPOOLED_STOCK_SET,
  getActiveDemoShellDefs,
  toDonorShellMeta,
} from "../config/donorShells";
import { CreateRollInput, DevelopRollOptions, FilmLabApi } from "./client";
import {
  createInitialDemoRolls,
  createInitialModalStatus,
  createInitialStorageStatus,
  renderFrameAssets,
} from "./demo/demoFixtures";
import {
  getDemoFrameImmichLink,
  getDemoImmichStatus,
  setDemoFrameImmichEdition,
  triggerDemoImmichBackfill,
} from "./demo/demoImmich";
import {
  generateDemoRollRecommendation,
  readDemoPushState,
  runDemoFrameTestStrip,
  writeDemoPushState,
} from "./demo/demoJobs";
import { DemoShellRecord, InternalRoll, demoWait } from "./demo/demoTypes";
import {
  browseDemoVault,
  getDemoVaultRoots,
  getDemoVaultTimeline,
  importFromDemoVault,
} from "./demo/demoVault";

export class DemoFilmLabApi implements FilmLabApi {
  readonly isDemoMode = true;

  private rolls: InternalRoll[];
  private demoShellRecords: DemoShellRecord[] = [];
  private modalStatus: ModalStatusResponse;
  private storageStatus: StorageStatusResponse;
  private readonly demoJobs = new Map<string, BackgroundJobRecord<unknown>>();

  constructor() {
    this.modalStatus = createInitialModalStatus();
    this.storageStatus = createInitialStorageStatus();
    this.rolls = createInitialDemoRolls();
  }

  async getSession(): Promise<boolean> {
    if (
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("pin") === "1"
    ) {
      return false;
    }
    return true;
  }

  async login(): Promise<boolean> {
    return true;
  }

  private getRollTiming(r: InternalRoll): {
    captured_at: string | null;
    sort_timestamp: string;
    year_month: string;
  } {
    const ordered = [...r.frames].sort((a, b) => a.frame_index - b.frame_index);
    const firstCaptured = ordered.find((f) => !!f.captured_at)?.captured_at ?? null;
    const capturedIso = firstCaptured ? `${firstCaptured.replace(" ", "T")}Z` : null;
    const sortTs = capturedIso ?? r.created_at;
    return {
      captured_at: capturedIso,
      sort_timestamp: sortTs,
      year_month: sortTs.slice(0, 7),
    };
  }

  private syncDemoDonorShell(r: InternalRoll): void {
    if (r.stock_locked && RESPOOLED_STOCK_SET.has(r.default_stock)) {
      if (r.donor_shell_id && r.donor_shell_stock === r.default_stock) return;
      const activePool = getActiveDemoShellDefs();
      const isMix = Math.random() < 0.16;
      const preferredIso =
        r.default_stock === "kodak_vision3_250d"
          ? [50, 100, 125]
          : r.default_stock === "kodak_aerocolor_iv_2460"
            ? [100, 125, 160]
            : r.default_stock === "kodak_vision3_500t"
              ? [400, 800]
              : [100, 125, 160, 200];
      const candidates = isMix
        ? activePool.filter(
            (s) => s.tier === "chrome" || s.tier === "discontinued" || s.tier === "uncommon"
          )
        : activePool.filter((s) => preferredIso.includes(s.isoDx));
      const pool = candidates.length > 0 ? candidates : activePool;
      const picked = pool[Math.floor(Math.random() * pool.length)];
      r.donor_shell_id = picked.shellId;
      r.donor_shell_stock = r.default_stock;
      r.donor_shell_dx_mismatch = isMix;
      r.donor_shell_peeled_at = null;
      return;
    }
    r.donor_shell_id = null;
    r.donor_shell_stock = null;
    r.donor_shell_dx_mismatch = false;
    r.donor_shell_peeled_at = null;
  }

  private toSummary(r: InternalRoll): RollSummary {
    const timing = this.getRollTiming(r);
    const contactReadyCount = r.frames.filter(
      (f) => !!f.contact_url && f.status !== "uploading" && f.status !== "contact_queued"
    ).length;
    const isRespooled = RESPOOLED_STOCK_SET.has(r.default_stock) && Boolean(r.donor_shell_id);
    const peeled = Boolean(r.donor_shell_peeled_at);
    return {
      id: r.id,
      slug: r.slug,
      title: r.title,
      default_stock: r.default_stock,
      stock_locked: r.stock_locked,
      exposure_rating: r.exposure_rating,
      process_mode: r.process_mode,
      auto_exposure: r.auto_exposure,
      auto_created: r.auto_created,
      raw_purged: r.raw_purged,
      created_at: r.created_at,
      captured_at: timing.captured_at,
      sort_timestamp: timing.sort_timestamp,
      year_month: timing.year_month,
      total_frames: r.frames.length,
      max_frames: 36,
      is_full: r.frames.length >= 36,
      selected_count: r.frames.filter((f) => f.selected_for_print).length,
      latent_count: r.frames.filter((f) => f.status === "latent_ready").length,
      developing_count: r.frames.filter((f) => f.status === "contact_queued").length,
      contact_ready_count: contactReadyCount,
      printing_count: r.frames.filter((f) => f.status === "print_queued").length,
      print_ready_count: r.frames.filter((f) => f.status === "print_ready" && !f.print_dirty).length,
      dirty_print_count: r.frames.filter(
        (f) => f.status === "print_dirty" || (Boolean(f.print_url) && f.print_dirty)
      ).length,
      preview_urls: r.frames
        .slice(0, 4)
        .map((f) => f.contact_thumb_url ?? f.latent_thumb_url ?? ""),
      donor_shell: isRespooled
        ? {
            peel_available: r.stock_locked && contactReadyCount > 0 && !peeled,
            peeled,
            shell_id: peeled ? (r.donor_shell_id ?? null) : null,
            dx_mismatch: peeled ? Boolean(r.donor_shell_dx_mismatch) : false,
            peeled_at: r.donor_shell_peeled_at ?? null,
          }
        : null,
    };
  }

  private toDetail(r: InternalRoll): RollDetail {
    return {
      ...this.toSummary(r),
      frames: r.frames.map(({ scene: _scene, ...rest }) => ({ ...rest })),
      ai_recommendation: r.ai_recommendation ?? null,
    };
  }

  private assertNotHalted() {
    if (this.modalStatus.halted_90_triggered && !this.modalStatus.circuit_breaker_unlocked) {
      throw new Error("已触发 Modal 月度 90%（$27.00）软件熔断，请先在「通道与账本」确认解锁。");
    }
  }

  private chargeMock = (costUsd: number, mode: "contact" | "print", computeSeconds: number) => {
    this.modalStatus.estimated_used_usd = +(this.modalStatus.estimated_used_usd + costUsd).toFixed(4);
    this.modalStatus.calibrated_used_usd = +(this.modalStatus.calibrated_used_usd + costUsd).toFixed(4);
    this.modalStatus.remaining_usd = +Math.max(
      0,
      this.modalStatus.monthly_budget_usd - this.modalStatus.calibrated_used_usd
    ).toFixed(4);
    if (mode === "contact") this.modalStatus.contact_count_month += 1;
    else this.modalStatus.print_count_month += 1;

    const ratio = this.modalStatus.calibrated_used_usd / this.modalStatus.monthly_budget_usd;
    this.modalStatus.warn_80_triggered = ratio >= 0.8;
    this.modalStatus.halted_90_triggered = ratio >= 0.9;
    this.modalStatus.health_state =
      this.modalStatus.halted_90_triggered && !this.modalStatus.circuit_breaker_unlocked
        ? "halted"
        : "ready";
    this.modalStatus.last_telemetry = {
      job_id: `demo-${Date.now().toString(36)}`,
      hardware_profile: "gpu_t4_cuda",
      compute_seconds: computeSeconds,
      cold_start_seconds: 0,
      output_mode: mode,
    };
  };

  async listRolls(): Promise<RollSummary[]> {
    return this.rolls
      .map((r) => this.toSummary(r))
      .sort((a, b) => b.sort_timestamp.localeCompare(a.sort_timestamp));
  }

  async createRoll(input: CreateRollInput): Promise<RollDetail> {
    const id = `roll-${Date.now().toString(36)}`;
    const today = new Date().toISOString().slice(0, 10);
    const clean = input.title.trim().replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "-");
    const created: InternalRoll = {
      id,
      slug: `${today}_${clean || "Roll"}`,
      title: input.title.trim(),
      default_stock: input.default_stock ?? "kodak_portra_400",
      stock_locked: Boolean(input.default_stock),
      exposure_rating: "box",
      process_mode: "normal",
      auto_exposure: input.auto_exposure ?? true,
      auto_created: false,
      raw_purged: false,
      created_at: new Date().toISOString(),
      frames: [],
    };
    this.rolls.unshift(created);
    return this.toDetail(created);
  }

  async renameRoll(rollId: string, title: string): Promise<RollDetail> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found");
    const trimmed = title.trim();
    if (!trimmed) throw new Error("Title must not be empty");
    roll.title = trimmed;
    return this.toDetail(roll);
  }

  async getRoll(rollId: string): Promise<RollDetail> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found");
    return this.toDetail(roll);
  }

  async deleteRoll(rollId: string, confirmTitle?: string): Promise<void> {
    const idx = this.rolls.findIndex((r) => r.id === rollId);
    if (idx < 0) throw new Error("Roll not found");
    const roll = this.rolls[idx];
    if (roll.frames.length > 0) {
      const hasActive = roll.frames.some(
        (f) =>
          f.status === "uploading" ||
          f.status === "contact_queued" ||
          f.status === "print_queued"
      );
      if (hasActive) {
        throw new Error(JSON.stringify({ detail: "ACTIVE_JOBS_RUNNING" }));
      }
      if (confirmTitle !== roll.title) {
        throw new Error(JSON.stringify({ detail: "CONFIRM_TITLE_MISMATCH" }));
      }
    }
    this.rolls.splice(idx, 1);
  }

  async developRoll(rollId: string, opts?: StockId | DevelopRollOptions): Promise<RollDetail> {
    this.assertNotHalted();
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found");
    if (roll.raw_purged) throw new Error("原片已清理，无法显影");

    const parsed: DevelopRollOptions = typeof opts === "string" ? { stock: opts } : (opts ?? {});
    const chosenStock = parsed.stock ?? roll.default_stock;
    const meta = getStockMeta(chosenStock);
    const nextRating: ExposureRating = meta.supportsOverexposureRating
      ? (parsed.exposure_rating ?? roll.exposure_rating)
      : "box";
    const nextProcess: ProcessMode = meta.supportsPushProcess
      ? (parsed.process_mode ?? roll.process_mode)
      : "normal";
    const nextAutoExposure = parsed.auto_exposure ?? roll.auto_exposure;
    const nextMedium = resolveOutputMediumForStock(
      chosenStock,
      parsed.output_medium ?? roll.output_medium
    );
    roll.default_stock = chosenStock;
    roll.output_medium = nextMedium;
    roll.stock_locked = true;
    roll.exposure_rating = nextRating;
    roll.process_mode = nextProcess;
    roll.auto_exposure = nextAutoExposure;
    this.syncDemoDonorShell(roll);
    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = Math.min(4, roll.frames.length);

    await demoWait(550);
    for (const f of roll.frames) {
      if (f.status !== "latent_ready") continue;
      f.params = normalizeDarkroomParams({
        ...f.params,
        stock: chosenStock,
        output_medium: nextMedium,
        exposure_rating: nextRating,
        process_mode: nextProcess,
        auto_exposure: nextAutoExposure,
      });
      const assets = renderFrameAssets(f.scene, f.params, f.width, f.height, false);
      f.contact_url = assets.contactUrl;
      f.contact_thumb_url = assets.contactThumbUrl;
      f.status = "contact_ready";
      f.render_generation += 1;
      f.last_compute_seconds = 1.6;
      this.chargeMock(0.001, "contact", 1.6);
    }
    this.modalStatus.active_containers = 0;
    this.modalStatus.health_state = "ready";
    this.modalStatus.last_telemetry = {
      job_id: `dev-${meta.id}`,
      hardware_profile: "gpu_t4_cuda",
      compute_seconds: 1.6,
      cold_start_seconds: 0,
      output_mode: "contact",
    };
    return this.toDetail(roll);
  }

  async applyRollStock(
    rollId: string,
    stock: StockId,
    _scope: "all",
    opts?: Omit<DevelopRollOptions, "stock">
  ): Promise<RollDetail> {
    this.assertNotHalted();
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found");
    if (roll.raw_purged) throw new Error("原片已清理，无法重出样");

    const meta = getStockMeta(stock);
    const nextRating: ExposureRating = meta.supportsOverexposureRating
      ? (opts?.exposure_rating ?? roll.exposure_rating)
      : "box";
    const nextProcess: ProcessMode = meta.supportsPushProcess
      ? (opts?.process_mode ?? roll.process_mode)
      : "normal";
    const nextAutoExposure = opts?.auto_exposure ?? roll.auto_exposure;
    const nextMedium = resolveOutputMediumForStock(stock, opts?.output_medium ?? roll.output_medium);
    roll.default_stock = stock;
    roll.output_medium = nextMedium;
    roll.stock_locked = true;
    roll.exposure_rating = nextRating;
    roll.process_mode = nextProcess;
    roll.auto_exposure = nextAutoExposure;
    this.syncDemoDonorShell(roll);
    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = Math.min(4, roll.frames.length);
    await demoWait(500);

    for (const f of roll.frames) {
      f.params = normalizeDarkroomParams({
        stock,
        output_medium: nextMedium,
        exposure_rating: nextRating,
        process_mode: nextProcess,
        lens_filter: { diffusion: "none", color_temp: "none" },
        exposure_ev: 0.0,
        auto_exposure: nextAutoExposure,
      });
      const assets = renderFrameAssets(f.scene, f.params, f.width, f.height, false);
      f.contact_url = assets.contactUrl;
      f.contact_thumb_url = assets.contactThumbUrl;
      f.baseline_contact_url = assets.contactUrl;
      f.is_adjusted = false;
      f.render_generation += 1;
      f.print_url = null;
      f.print_dirty = false;
      f.border_35mm_status = "none";
      f.status = "contact_ready";
      this.chargeMock(0.0012, "contact", 1.5);
    }

    this.modalStatus.active_containers = 0;
    this.modalStatus.health_state = "ready";
    return this.toDetail(roll);
  }

  async printRoll(rollId: string): Promise<RollDetail> {
    this.assertNotHalted();
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found");
    if (roll.raw_purged) throw new Error("原片已清理，无法精冲");

    const targets = roll.frames.filter(
      (f) => f.selected_for_print && (f.status !== "print_ready" || f.print_dirty)
    );
    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = Math.min(4, targets.length);
    await demoWait(650);

    for (const f of targets) {
      f.print_url = f.contact_url;
      f.print_dirty = false;
      f.status = "print_ready";
      f.border_35mm_status = "ready";
      f.last_compute_seconds = 3.6;
      this.chargeMock(0.0085, "print", 3.6);
    }
    this.modalStatus.active_containers = 0;
    this.modalStatus.health_state = "ready";
    return this.toDetail(roll);
  }

  async deleteRollRaw(rollId: string): Promise<{ deleted_files: number; freed_bytes: number }> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found");
    roll.raw_purged = true;
    return {
      deleted_files: roll.frames.length,
      freed_bytes: roll.frames.length * 29 * 1024 * 1024,
    };
  }

  async toggleSelection(frameId: string, selectedForPrint: boolean): Promise<FrameRecord> {
    for (const r of this.rolls) {
      const f = r.frames.find((x) => x.id === frameId);
      if (f) {
        f.selected_for_print = selectedForPrint;
        const { scene: _scene, ...rest } = f;
        return { ...rest };
      }
    }
    throw new Error("Frame not found");
  }

  async deleteFrame(frameId: string): Promise<void> {
    for (const r of this.rolls) {
      const idx = r.frames.findIndex((x) => x.id === frameId);
      if (idx >= 0) {
        r.frames.splice(idx, 1);
        return;
      }
    }
    throw new Error("Frame not found");
  }

  async reproofFrame(frameId: string, rawParams: DarkroomParams): Promise<FrameRecord> {
    this.assertNotHalted();
    for (const r of this.rolls) {
      const f = r.frames.find((x) => x.id === frameId);
      if (f) {
        if (r.raw_purged) throw new Error("原片已清理，仅可浏览与导出终稿");
        this.modalStatus.health_state = "active";
        this.modalStatus.active_containers = 1;
        await demoWait(380);
        if (!f.baseline_contact_url && !isFrameParamsAdjusted(f.params) && f.contact_url) {
          f.baseline_contact_url = f.contact_url;
        }
        const effMedium = resolveOutputMediumForStock(
          rawParams.stock,
          rawParams.output_medium ?? r.output_medium
        );
        const norm = normalizeDarkroomParams({
          ...rawParams,
          output_medium: effMedium,
          lens_filter: {
            diffusion: rawParams.lens_filter.diffusion,
            color_temp: rawParams.lens_filter.color_temp,
            ...(rawParams.lens_filter.bw_contrast
              ? { bw_contrast: rawParams.lens_filter.bw_contrast }
              : {}),
          },
        });
        f.params = norm;
        f.is_adjusted = isFrameParamsAdjusted(norm);
        const assets = renderFrameAssets(f.scene, norm, f.width, f.height, false);
        f.contact_url = assets.contactUrl;
        f.contact_thumb_url = assets.contactThumbUrl;
        if (!f.baseline_contact_url && !f.is_adjusted) {
          f.baseline_contact_url = assets.contactUrl;
        }
        f.render_generation += 1;
        if (f.print_url) {
          f.print_dirty = true;
          f.status = "print_dirty";
        } else {
          f.status = "contact_ready";
        }
        f.last_compute_seconds = 1.6;
        this.modalStatus.active_containers = 0;
        this.chargeMock(0.0012, "contact", 1.6);
        const { scene: _scene, ...rest } = f;
        return { ...rest };
      }
    }
    throw new Error("Frame not found");
  }

  async printFrame(frameId: string): Promise<FrameRecord> {
    this.assertNotHalted();
    for (const r of this.rolls) {
      const f = r.frames.find((x) => x.id === frameId);
      if (f) {
        if (r.raw_purged) throw new Error("原片已清理，仅可浏览与导出终稿");
        this.modalStatus.health_state = "active";
        this.modalStatus.active_containers = 1;
        await demoWait(480);
        f.print_url = f.contact_url;
        f.print_dirty = false;
        f.status = "print_ready";
        f.border_35mm_status = "ready";
        f.last_compute_seconds = 3.7;
        this.modalStatus.active_containers = 0;
        this.chargeMock(0.0085, "print", 3.7);
        const { scene: _scene, ...rest } = f;
        return { ...rest };
      }
    }
    throw new Error("Frame not found");
  }

  setFrameImmichEdition(
    frameId: string,
    edition: ImmichEditionKind,
    enabled: boolean
  ): Promise<FrameRecord> {
    return setDemoFrameImmichEdition(this.rolls, frameId, edition, enabled);
  }

  getFrameImmichLink(frameId: string, edition: BorderMode): Promise<ImmichLinkResponse> {
    return getDemoFrameImmichLink(this.rolls, frameId, edition);
  }

  private hdrConfig: HdrConfig = {
    hdr_specular_expand: 0.8,
    hdr_headroom_stops: 1.75,
    slide_hdr_output_default: true,
  };

  getImmichStatus(): Promise<ImmichStatusResponse> {
    return getDemoImmichStatus();
  }

  triggerImmichBackfill(): Promise<ImmichBackfillResponse> {
    return triggerDemoImmichBackfill(this.rolls);
  }

  async getHdrConfig(): Promise<HdrConfig> {
    return { ...this.hdrConfig };
  }

  async updateHdrConfig(patch: Partial<HdrConfig>): Promise<HdrConfig> {
    this.hdrConfig = {
      ...this.hdrConfig,
      ...patch,
    };
    return { ...this.hdrConfig };
  }

  async getArchiveStats(): Promise<ArchiveStatsResponse> {
    const APERTURE_BUCKETS = ["≤ f/1.4", "f/2", "f/2.8", "f/4", "f/5.6", "≥ f/8"] as const;
    const bucketAperture = (raw: string | undefined): string | null => {
      if (!raw) return null;
      const m = raw.trim().match(/(\d+(?:\.\d+)?)/);
      if (!m) return null;
      const f = Number.parseFloat(m[1]);
      if (!Number.isFinite(f) || f <= 0) return null;
      if (f <= 1.6) return "≤ f/1.4";
      if (f <= 2.3) return "f/2";
      if (f <= 3.3) return "f/2.8";
      if (f <= 4.7) return "f/4";
      if (f <= 6.7) return "f/5.6";
      return "≥ f/8";
    };

    const validRolls = this.rolls.filter((r) => r.stock_locked && r.frames.length > 0);
    let totalFrames = 0;
    let totalPrints = 0;
    const allDates: string[] = [];
    const byStock = new Map<StockId, { rollCount: number; frameCount: number; printCount: number }>();
    const byLens = new Map<
      string,
      {
        lensLabel: string;
        lensCode: string;
        frameCount: number;
        printCount: number;
        buckets: Map<string, number>;
        stocks: Map<StockId, number>;
      }
    >();

    for (const roll of validRolls) {
      const cnt = roll.frames.length;
      const rollPrints = roll.frames.filter((f) => Boolean(f.print_url)).length;
      totalFrames += cnt;
      totalPrints += rollPrints;
      const cur = byStock.get(roll.default_stock) ?? { rollCount: 0, frameCount: 0, printCount: 0 };
      cur.rollCount += 1;
      cur.frameCount += cnt;
      cur.printCount += rollPrints;
      byStock.set(roll.default_stock, cur);

      for (const f of roll.frames) {
        if (f.captured_at) allDates.push(`${f.captured_at.replace(" ", "T")}Z`);
        const lensLabel =
          (f.lens_model || "").trim() || (f.lens_code_6bit || "").trim() || "UNKNOWN LENS";
        const lensKey = lensLabel.toLowerCase();
        let lEntry = byLens.get(lensKey);
        if (!lEntry) {
          lEntry = {
            lensLabel,
            lensCode: (f.lens_code_6bit || "").trim(),
            frameCount: 0,
            printCount: 0,
            buckets: new Map(APERTURE_BUCKETS.map((b) => [b, 0])),
            stocks: new Map(),
          };
          byLens.set(lensKey, lEntry);
        } else if (!lEntry.lensCode && (f.lens_code_6bit || "").trim()) {
          lEntry.lensCode = (f.lens_code_6bit || "").trim();
        }
        lEntry.frameCount += 1;
        if (f.print_url) lEntry.printCount += 1;
        const bkt = bucketAperture(f.aperture);
        if (bkt) lEntry.buckets.set(bkt, (lEntry.buckets.get(bkt) ?? 0) + 1);
        lEntry.stocks.set(roll.default_stock, (lEntry.stocks.get(roll.default_stock) ?? 0) + 1);
      }
    }

    allDates.sort();
    const stocks: ArchiveStockStat[] = Array.from(byStock.entries())
      .map(([stockId, stats]) => {
        const meta = getStockMeta(stockId);
        return {
          stock_id: stockId,
          display_name: meta.displayName,
          short_name: meta.shortName,
          roll_count: stats.rollCount,
          frame_count: stats.frameCount,
          print_count: stats.printCount,
          keeper_rate:
            stats.frameCount > 0 ? Number((stats.printCount / stats.frameCount).toFixed(4)) : 0,
        };
      })
      .sort((a, b) => b.frame_count - a.frame_count || b.roll_count - a.roll_count);

    const lenses: ArchiveLensStat[] = Array.from(byLens.entries())
      .map(([lensKey, entry]) => ({
        lens_key: lensKey,
        lens_label: entry.lensLabel,
        lens_code_6bit: entry.lensCode,
        frame_count: entry.frameCount,
        print_count: entry.printCount,
        keeper_rate:
          entry.frameCount > 0 ? Number((entry.printCount / entry.frameCount).toFixed(4)) : 0,
        aperture_histogram: APERTURE_BUCKETS.map((label) => ({
          label,
          count: entry.buckets.get(label) ?? 0,
        })),
        top_stocks: Array.from(entry.stocks.entries())
          .sort((a, b) => b[1] - a[1])
          .slice(0, 3)
          .map(([sid, fcnt]) => ({
            stock_id: sid,
            short_name: getStockMeta(sid).shortName,
            frame_count: fcnt,
          })),
      }))
      .sort((a, b) => b.frame_count - a.frame_count || b.print_count - a.print_count);

    return {
      valid_roll_count: validRolls.length,
      total_frame_count: totalFrames,
      total_print_count: totalPrints,
      overall_keeper_rate: totalFrames > 0 ? Number((totalPrints / totalFrames).toFixed(4)) : 0,
      earliest_captured_at: allDates[0] ?? null,
      latest_captured_at: allDates[allDates.length - 1] ?? null,
      stocks,
      lenses,
    };
  }

  async getModalStatus(): Promise<ModalStatusResponse> {
    return { ...this.modalStatus };
  }

  async probeModal(): Promise<ModalStatusResponse> {
    await demoWait(200);
    this.modalStatus.last_probe_at = new Date().toISOString();
    this.modalStatus.last_probe_latency_ms = 128;
    return { ...this.modalStatus };
  }

  async calibrateLedger(officialUsedUsd: number): Promise<ModalStatusResponse> {
    this.modalStatus.calibrated_used_usd = +officialUsedUsd.toFixed(2);
    this.modalStatus.remaining_usd = +Math.max(
      0,
      this.modalStatus.monthly_budget_usd - officialUsedUsd
    ).toFixed(2);
    const ratio = officialUsedUsd / this.modalStatus.monthly_budget_usd;
    this.modalStatus.warn_80_triggered = ratio >= 0.8;
    this.modalStatus.halted_90_triggered = ratio >= 0.9;
    this.modalStatus.health_state =
      this.modalStatus.halted_90_triggered && !this.modalStatus.circuit_breaker_unlocked
        ? "halted"
        : "ready";
    return { ...this.modalStatus };
  }

  async unlockCircuitBreaker(): Promise<ModalStatusResponse> {
    this.modalStatus.circuit_breaker_unlocked = true;
    this.modalStatus.health_state = "ready";
    return { ...this.modalStatus };
  }

  async simulateBudgetThreshold(ratio: 0.82 | 0.92): Promise<ModalStatusResponse> {
    this.modalStatus.circuit_breaker_unlocked = false;
    return this.calibrateLedger(this.modalStatus.monthly_budget_usd * ratio);
  }

  async getStorageStatus(): Promise<StorageStatusResponse> {
    return { ...this.storageStatus };
  }

  recommendRollStocks(rollId: string, forceRefresh = false): Promise<AiRollRecommendation> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) return Promise.reject(new Error("Roll not found."));
    return generateDemoRollRecommendation(roll, forceRefresh);
  }

  runFrameTestStrip(frameId: string, items: TestStripItemInput[]): Promise<TestStripResponse> {
    this.assertNotHalted();
    return runDemoFrameTestStrip(this.rolls, frameId, items, this.chargeMock);
  }

  getVaultRoots(): Promise<VaultRootRecord[]> {
    return getDemoVaultRoots();
  }

  getVaultTimeline(
    _rollId?: string,
    filter: "all" | "new" = "all",
    _sync?: boolean,
    camera?: string
  ): Promise<VaultTimelineResponse> {
    return getDemoVaultTimeline(filter, camera);
  }

  browseVault(rootId: string, path: string): Promise<VaultBrowseResponse> {
    return browseDemoVault(rootId, path);
  }

  importFromVault(rollId: string, _rootId: string, paths: string[]): Promise<VaultImportResponse> {
    return importFromDemoVault(rollId, paths);
  }

  async getPushConfig(): Promise<PushConfigResponse> {
    const state = readDemoPushState();
    return {
      enabled: true,
      vapid_public_key: "DEMO_VAPID_PUBLIC_KEY",
      subscription_count: state.enabled ? 1 : 0,
      default_preferences: state.preferences,
    };
  }

  async getPushStatus(): Promise<PushSubscriptionStatusResponse> {
    const state = readDemoPushState();
    return {
      subscribed: state.enabled,
      enabled: state.enabled,
      device_label: "iPhone · DEMO",
      subscription_count: state.enabled ? 1 : 0,
      preferences: state.preferences,
      last_success_at: state.enabled ? new Date().toISOString() : null,
      last_error: null,
    };
  }

  async savePushSubscription(payload: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    device_label: string;
    user_agent: string;
    enabled: boolean;
    preferences?: PushEventPreferences;
  }): Promise<PushSubscriptionStatusResponse> {
    const prev = readDemoPushState();
    writeDemoPushState({
      enabled: payload.enabled,
      preferences: payload.preferences ?? prev.preferences,
    });
    return this.getPushStatus();
  }

  async updatePushPreferences(payload: {
    endpoint?: string;
    enabled?: boolean;
    preferences?: PushEventPreferences;
  }): Promise<PushSubscriptionStatusResponse> {
    const prev = readDemoPushState();
    writeDemoPushState({
      enabled: payload.enabled ?? prev.enabled,
      preferences: payload.preferences ?? prev.preferences,
    });
    return this.getPushStatus();
  }

  async deletePushSubscription(): Promise<{ removed: boolean; subscription_count: number }> {
    const prev = readDemoPushState();
    writeDemoPushState({ ...prev, enabled: false });
    return { removed: true, subscription_count: 0 };
  }

  async sendTestPush(): Promise<PushTestResponse> {
    await demoWait(120);
    return { attempted: 1, delivered: 1, expired_removed: 0, errors: [] };
  }

  private recordDemoJob<T>(
    rec: Omit<BackgroundJobRecord<T>, "created_at" | "updated_at">
  ): BackgroundJobRecord<T> {
    const now = new Date().toISOString();
    const full: BackgroundJobRecord<T> = { ...rec, created_at: now, updated_at: now };
    this.demoJobs.set(full.id, full);
    return full;
  }

  async startAiRecommendJob(
    rollId: string,
    forceRefresh = false
  ): Promise<BackgroundJobRecord<AiRollRecommendation>> {
    const res = await this.recommendRollStocks(rollId, forceRefresh);
    return this.recordDemoJob({
      id: `demo-ai-${rollId}-${Date.now()}`,
      kind: "ai_recommend",
      roll_id: rollId,
      frame_id: null,
      status: "succeeded",
      progress_done: 4,
      progress_total: 4,
      result: res,
      error_message: null,
    });
  }

  async getLatestAiRecommendJob(
    rollId: string
  ): Promise<BackgroundJobRecord<AiRollRecommendation> | null> {
    const matches = Array.from(this.demoJobs.values()).filter(
      (j) => j.kind === "ai_recommend" && j.roll_id === rollId
    );
    return (matches[matches.length - 1] as BackgroundJobRecord<AiRollRecommendation>) ?? null;
  }

  async startTestStripJob(
    frameId: string,
    items: TestStripItemInput[]
  ): Promise<BackgroundJobRecord<TestStripResponse>> {
    const res = await this.runFrameTestStrip(frameId, items);
    const roll = this.rolls.find((r) => r.frames.some((f) => f.id === frameId));
    return this.recordDemoJob({
      id: `demo-strip-${frameId}-${Date.now()}`,
      kind: "test_strip",
      roll_id: roll?.id ?? "",
      frame_id: frameId,
      status: "succeeded",
      progress_done: items.length,
      progress_total: items.length,
      result: res,
      error_message: null,
    });
  }

  async getLatestTestStripJob(
    frameId: string
  ): Promise<BackgroundJobRecord<TestStripResponse> | null> {
    const matches = Array.from(this.demoJobs.values()).filter(
      (j) => j.kind === "test_strip" && j.frame_id === frameId
    );
    return (matches[matches.length - 1] as BackgroundJobRecord<TestStripResponse>) ?? null;
  }

  async startEvBracketJob(
    frameId: string,
    opts?: { ev_stops?: number[]; diffusion?: DiffusionFilterId }
  ): Promise<BackgroundJobRecord<EvBracketResponse>> {
    this.assertNotHalted();
    const roll = this.rolls.find((r) => r.frames.some((f) => f.id === frameId));
    const frame = roll?.frames.find((f) => f.id === frameId);
    if (!roll || !frame) throw new Error("Frame not found");
    if (roll.raw_purged) throw new Error("RAW purged");

    const effDiffusion: DiffusionFilterId = opts?.diffusion ?? frame.params.lens_filter.diffusion;
    const rawStops = opts?.ev_stops?.length ? opts.ev_stops : [...DEFAULT_EV_BRACKET_STOPS];
    const allEvs = Array.from(
      new Set([
        0.0,
        ...rawStops.map((s) => Math.round(Math.max(-2.0, Math.min(2.0, s)) * 10) / 10),
      ])
    ).sort((a, b) => a - b);

    await demoWait(360);
    const variants: EvBracketVariantResult[] = allEvs.map((ev) => {
      const norm = normalizeDarkroomParams({
        stock: frame.params.stock,
        exposure_rating: frame.params.exposure_rating,
        process_mode: frame.params.process_mode,
        lens_filter: { diffusion: effDiffusion, color_temp: "none" },
        exposure_ev: ev,
      });
      const isBase = Math.abs(ev) < 0.05;
      const assets =
        isBase && effDiffusion === "none" && frame.baseline_contact_url
          ? { contactUrl: frame.baseline_contact_url }
          : renderFrameAssets(frame.scene, norm, frame.width, frame.height, false);
      const evTenths = Math.round(ev * 10);
      const vkey = `${norm.stock}__${norm.exposure_rating}__${norm.process_mode}__ev${evTenths >= 0 ? "p" : "m"}${Math.abs(evTenths)}__${effDiffusion}__none`;
      return {
        exposure_ev: ev,
        diffusion: effDiffusion,
        is_baseline: isBase,
        variant_key: vkey,
        image_url: assets.contactUrl ?? "",
        cached: isBase,
        compute_seconds: isBase ? 0 : 0.9,
      };
    });

    const resp: EvBracketResponse = {
      frame_id: frame.id,
      frame_number: frame.frame_number,
      stock: frame.params.stock,
      diffusion: effDiffusion,
      width: frame.width > frame.height ? 1200 : 800,
      height: frame.width > frame.height ? 800 : 1200,
      variants,
    };
    return this.recordDemoJob({
      id: `demo-brk-${frameId}-${Date.now()}`,
      kind: "ev_bracket",
      roll_id: roll.id,
      frame_id: frameId,
      status: "succeeded",
      progress_done: variants.length,
      progress_total: variants.length,
      result: resp,
      error_message: null,
    });
  }

  async getLatestEvBracketJob(
    frameId: string
  ): Promise<BackgroundJobRecord<EvBracketResponse> | null> {
    const matches = Array.from(this.demoJobs.values()).filter(
      (j) => j.kind === "ev_bracket" && j.frame_id === frameId
    );
    return (matches[matches.length - 1] as BackgroundJobRecord<EvBracketResponse>) ?? null;
  }

  async applyEvBracket(frameId: string, payload: EvBracketApplyInput): Promise<FrameRecord> {
    this.assertNotHalted();
    for (const r of this.rolls) {
      const f = r.frames.find((x) => x.id === frameId);
      if (f) {
        if (!f.baseline_contact_url && !isFrameParamsAdjusted(f.params) && f.contact_url) {
          f.baseline_contact_url = f.contact_url;
        }
        const evRounded =
          Math.abs(payload.exposure_ev) < 0.05 ? 0 : Math.round(payload.exposure_ev * 10) / 10;
        const norm = normalizeDarkroomParams({
          stock: f.params.stock,
          exposure_rating: f.params.exposure_rating,
          process_mode: f.params.process_mode,
          lens_filter: { diffusion: payload.diffusion, color_temp: "none" },
          exposure_ev: evRounded,
        });
        f.params = norm;
        f.is_adjusted = isFrameParamsAdjusted(norm);
        const assets = renderFrameAssets(f.scene, norm, f.width, f.height, false);
        f.contact_url =
          evRounded === 0 && payload.diffusion === "none" && f.baseline_contact_url
            ? f.baseline_contact_url
            : assets.contactUrl;
        f.contact_thumb_url = assets.contactThumbUrl;
        f.render_generation += 1;
        if (f.print_url) {
          f.print_dirty = true;
          f.status = "print_dirty";
        } else {
          f.status = "contact_ready";
        }
        const { scene: _scene, ...rest } = f;
        return { ...rest };
      }
    }
    throw new Error("Frame not found");
  }

  async startVaultImportJob(
    rollId: string,
    rootId: string,
    paths: string[]
  ): Promise<BackgroundJobRecord<VaultImportResponse>> {
    const res = await this.importFromVault(rollId, rootId, paths);
    return this.recordDemoJob({
      id: `demo-import-${rollId}-${Date.now()}`,
      kind: "vault_import",
      roll_id: rollId,
      frame_id: null,
      status: "succeeded",
      progress_done: paths.length,
      progress_total: paths.length,
      result: res,
      error_message: null,
    });
  }

  async getBackgroundJob<T = Record<string, unknown>>(
    jobId: string
  ): Promise<BackgroundJobRecord<T>> {
    const found = this.demoJobs.get(jobId);
    if (!found) throw new Error("Job not found.");
    return found as BackgroundJobRecord<T>;
  }

  async listActiveJobs(
    rollId?: string,
    _signal?: AbortSignal,
    options?: { includeRecent?: boolean }
  ): Promise<BackgroundJobRecord[]> {
    const all = Array.from(this.demoJobs.values()).filter((j) =>
      rollId ? j.roll_id === rollId : true
    );
    const filtered = options?.includeRecent
      ? all
      : all.filter((j) => j.status === "queued" || j.status === "running");
    filtered.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return filtered as BackgroundJobRecord[];
  }

  async getRollDonorShell(rollId: string): Promise<RollDonorShellInspectResponse> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll || !RESPOOLED_STOCK_SET.has(roll.default_stock)) {
      throw new Error("DONOR_SHELL_NOT_APPLICABLE");
    }
    if (!roll.donor_shell_id) this.syncDemoDonorShell(roll);
    const def = DONOR_SHELL_MAP[roll.donor_shell_id ?? "fuji_pro_400h"];
    return {
      roll_id: roll.id,
      roll_title: roll.title,
      source_stock: roll.donor_shell_stock ?? roll.default_stock,
      peeled: Boolean(roll.donor_shell_peeled_at),
      dx_mismatch: Boolean(roll.donor_shell_dx_mismatch),
      peeled_at: roll.donor_shell_peeled_at ?? null,
      shell: toDonorShellMeta(def),
    };
  }

  async peelRollDonorShell(rollId: string): Promise<PeelDonorShellResponse> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll || !RESPOOLED_STOCK_SET.has(roll.default_stock)) {
      throw new Error("DONOR_SHELL_NOT_APPLICABLE");
    }
    if (!roll.donor_shell_id) this.syncDemoDonorShell(roll);
    const shellId = roll.donor_shell_id ?? "fuji_pro_400h";
    const sourceStock = roll.donor_shell_stock ?? roll.default_stock;
    const wasUnlocked = this.demoShellRecords.some((rec) => rec.shell_id === shellId);
    if (!roll.donor_shell_peeled_at) {
      roll.donor_shell_peeled_at = new Date().toISOString();
    }
    const exists = this.demoShellRecords.some(
      (rec) =>
        rec.roll_id === roll.id &&
        rec.shell_id === shellId &&
        rec.source_stock === sourceStock
    );
    let isFirst = false;
    if (!exists) {
      this.demoShellRecords.unshift({
        shell_id: shellId,
        roll_id: roll.id,
        roll_title: roll.title,
        source_stock: sourceStock,
        dx_mismatch: Boolean(roll.donor_shell_dx_mismatch),
        peeled_at: roll.donor_shell_peeled_at,
      });
      isFirst = !wasUnlocked;
    }
    const totalCount = this.demoShellRecords.filter((rec) => rec.shell_id === shellId).length;
    return {
      roll: this.toDetail(roll),
      shell: toDonorShellMeta(DONOR_SHELL_MAP[shellId]),
      dx_mismatch: Boolean(roll.donor_shell_dx_mismatch),
      is_first_discovery: isFirst,
      total_collected_count: totalCount,
    };
  }

  async getShellCollectionStats(): Promise<ShellCollectionStatsResponse> {
    const activeDefs = getActiveDemoShellDefs();
    const pendingBonus = DONOR_SHELL_CATALOG_LIST.length - activeDefs.length;
    const tierOrder: Record<string, number> = {
      grail: 0,
      chrome: 1,
      discontinued: 2,
      uncommon: 3,
      standard: 4,
    };
    const entries: ShellCollectionEntry[] = activeDefs
      .map((def) => {
        const recs = this.demoShellRecords.filter((r) => r.shell_id === def.shellId);
        const unlocked = recs.length > 0;
        return {
          shell_id: def.shellId,
          unlocked,
          count: recs.length,
          dx_mismatch_count: recs.filter((r) => r.dx_mismatch).length,
          first_peeled_at: unlocked ? recs[recs.length - 1].peeled_at : null,
          latest_peeled_at: unlocked ? recs[0].peeled_at : null,
          shell: unlocked
            ? toDonorShellMeta(def)
            : {
                ...toDonorShellMeta(def),
                display_name: "UNKNOWN SHELL",
                short_name: "???",
                brand: "",
                iso_dx: null,
                process_label: "—",
                introduced_year: "",
                discontinued_year: null,
                status_badge: "LOCKED",
                history_zh: "",
                wikipedia_title: "",
                badge_color: "#5C564C",
                image_url: null,
                thumb_url: null,
              },
          rolls: recs.map((r) => ({
            roll_id: r.roll_id,
            roll_title: r.roll_title,
            source_stock: r.source_stock,
            dx_mismatch: r.dx_mismatch,
            peeled_at: r.peeled_at,
          })),
        };
      })
      .sort((a, b) => {
        if (a.unlocked !== b.unlocked) return a.unlocked ? -1 : 1;
        const ta = tierOrder[a.shell.tier] ?? 9;
        const tb = tierOrder[b.shell.tier] ?? 9;
        if (ta !== tb) return ta - tb;
        return a.shell_id.localeCompare(b.shell_id);
      });
    return {
      total_available_shells: activeDefs.length,
      unlocked_shell_count: entries.filter((e) => e.unlocked).length,
      total_peeled_count: this.demoShellRecords.length,
      non_dx_mix_count: this.demoShellRecords.filter((r) => r.dx_mismatch).length,
      pending_bonus_shells: pendingBonus,
      shells: entries,
    };
  }

  async getBootstrap(signal?: AbortSignal): Promise<BootstrapResponse> {
    const [rolls, archive_stats, modal_status, storage_status, active_jobs] = await Promise.all([
      this.listRolls(),
      this.getArchiveStats(),
      this.getModalStatus(),
      this.getStorageStatus(),
      this.listActiveJobs(undefined, signal, { includeRecent: true }),
    ]);
    return { rolls, archive_stats, modal_status, storage_status, active_jobs };
  }

  async getRollOfflineManifest(rollId: string): Promise<RollOfflineManifestResponse> {
    await demoWait(40);
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found.");
    const frames = [...roll.frames]
      .sort((a, b) => a.frame_index - b.frame_index)
      .map((f) => ({
        frame_id: f.id,
        frame_index: f.frame_index,
        frame_number: f.frame_number,
        render_generation: f.render_generation,
        status: f.status,
        latent_url: f.latent_url,
        contact_url: f.contact_url,
        contact_thumb_url: f.contact_thumb_url,
        baseline_contact_url: f.baseline_contact_url ?? null,
        linear_proxy_url: null,
        estimated_bytes: f.contact_url ? 220_000 : 90_000,
      }));
    return {
      roll_id: roll.id,
      roll_title: roll.title,
      updated_at: new Date().toISOString(),
      total_frames: frames.length,
      estimated_total_bytes: frames.reduce((sum, f) => sum + f.estimated_bytes, 0),
      has_linear_proxies: false,
      frames,
      ai_recommendation: roll.ai_recommendation ?? null,
    };
  }

  async prepareOfflineProxies(rollId: string): Promise<{
    roll_id: string;
    total: number;
    ready: number;
    queued: number;
  }> {
    const roll = this.rolls.find((r) => r.id === rollId);
    return {
      roll_id: rollId,
      total: roll?.frames.length ?? 0,
      ready: 0,
      queued: 0,
    };
  }

  async syncOfflineBatch(payload: OfflineSyncBatchRequest): Promise<OfflineSyncBatchResponse> {
    await demoWait(80);
    const updated = new Set<string>();
    let applied_renames = 0;
    let applied_roll_recipes = 0;
    let applied_selections = 0;
    let applied_proofs = 0;
    const queued_24mp_jobs: string[] = [];

    for (const r of payload.roll_renames) {
      const roll = this.rolls.find((item) => item.id === r.roll_id);
      if (roll && roll.title !== r.title.trim()) {
        roll.title = r.title.trim();
        applied_renames += 1;
        updated.add(roll.id);
      }
    }
    for (const rr of payload.roll_recipes ?? []) {
      const roll = this.rolls.find((item) => item.id === rr.roll_id);
      if (roll) {
        roll.default_stock = rr.stock;
        roll.stock_locked = true;
        roll.exposure_rating = rr.exposure_rating;
        roll.process_mode = rr.process_mode;
        roll.auto_exposure = rr.auto_exposure;
        applied_roll_recipes += 1;
        updated.add(roll.id);
      }
    }
    for (const s of payload.frame_selections) {
      for (const roll of this.rolls) {
        const frame = roll.frames.find((f) => f.id === s.frame_id);
        if (frame && frame.selected_for_print !== s.selected_for_print) {
          frame.selected_for_print = s.selected_for_print;
          applied_selections += 1;
          updated.add(roll.id);
        }
      }
    }
    for (const p of payload.frame_proofs) {
      for (const roll of this.rolls) {
        const frame = roll.frames.find((f) => f.id === p.frame_id);
        if (frame) {
          frame.params = normalizeDarkroomParams(p.params);
          frame.render_generation += 1;
          applied_proofs += 1;
          updated.add(roll.id);
        }
      }
    }
    for (const fid of payload.queue_24mp_frame_ids) {
      queued_24mp_jobs.push(`demo-sync-print-${fid}`);
    }

    return {
      applied_renames,
      applied_roll_recipes,
      applied_selections,
      applied_proofs,
      queued_24mp_jobs,
      updated_roll_ids: Array.from(updated),
      errors: [],
    };
  }
}
