/**
 * Stateful in-memory DemoFilmLabApi mirroring all Stage 1/2 REST contracts
 * (12 stocks, 5 physical darkroom params, 36-frame auto-split, latent->develop, raw_purged).
 */

import {
  AiRollRecommendation,
  ArchiveLensStat,
  ArchiveStatsResponse,
  ArchiveStockStat,
  BackgroundJobRecord,
  ContactSheetImmichSyncResponse,
  DEFAULT_EV_BRACKET_STOPS,
  DarkroomParams,
  DiffusionFilterId,
  EvBracketApplyInput,
  EvBracketResponse,
  EvBracketVariantResult,
  ExposureRating,
  FrameRecord,
  ModalStatusResponse,
  PeelDonorShellResponse,
  ProcessMode,
  PushConfigResponse,
  PushEventPreferences,
  PushSubscriptionStatusResponse,
  PushTestResponse,
  RollDetail,
  RollDonorShellInspectResponse,
  RollSummary,
  ShellCollectionEntry,
  ShellCollectionStatsResponse,
  StockId,
  StorageStatusResponse,
  TestStripItemInput,
  TestStripResponse,
  UploadProgress,
  VaultBrowseResponse,
  VaultImportResponse,
  VaultRootRecord,
  VaultTimelineResponse,
  getStockMeta,
  isFrameParamsAdjusted,
  normalizeDarkroomParams,
} from "../types/api";
import { getRebateStyle, parseFrameNumberParts } from "../config/rebateStyles";
import {
  DONOR_SHELL_CATALOG_LIST,
  DONOR_SHELL_MAP,
  RESPOOLED_STOCK_SET,
  toDonorShellMeta,
} from "../config/donorShells";
import { CreateRollInput, DevelopRollOptions, FilmLabApi, sortFilesNaturally } from "./client";
import { DemoSceneKey, renderDemoLatent, renderDemoScene } from "./demoRenderer";

interface InternalFrame extends FrameRecord {
  scene: DemoSceneKey;
}

interface InternalRoll {
  id: string;
  slug: string;
  title: string;
  default_stock: StockId;
  stock_locked: boolean;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  auto_exposure: boolean;
  auto_created: boolean;
  raw_purged: boolean;
  created_at: string;
  frames: InternalFrame[];
  ai_recommendation?: AiRollRecommendation | null;
  donor_shell_id?: string | null;
  donor_shell_stock?: StockId | null;
  donor_shell_dx_mismatch?: boolean;
  donor_shell_peeled_at?: string | null;
}

interface DemoShellRecord {
  shell_id: string;
  roll_id: string;
  roll_title: string;
  source_stock: StockId;
  dx_mismatch: boolean;
  peeled_at: string;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const SCENES: DemoSceneKey[] = [
  "kyoto_torii",
  "rain_alley",
  "concrete_shadow",
  "pacific_horizon",
  "cafe_silhouette",
  "shinjuku_rain",
  "crimson_maple",
  "snow_shrine",
];

function renderFrameAssets(
  scene: DemoSceneKey,
  params: DarkroomParams,
  width: number,
  height: number,
  isLatent: boolean
): {
  latentUrl: string;
  latentThumbUrl: string;
  contactUrl: string | null;
  contactThumbUrl: string | null;
} {
  const portrait = height > width;
  const lw = portrait ? 534 : 800;
  const lh = portrait ? 800 : 534;
  const tw = portrait ? 214 : 320;
  const th = portrait ? 320 : 214;
  const cw = portrait ? 600 : 900;
  const ch = portrait ? 900 : 600;

  const latentUrl = renderDemoLatent(scene, lw, lh);
  const latentThumbUrl = renderDemoLatent(scene, tw, th);
  if (isLatent) {
    return { latentUrl, latentThumbUrl, contactUrl: null, contactThumbUrl: null };
  }
  return {
    latentUrl,
    latentThumbUrl,
    contactUrl: renderDemoScene(scene, params, cw, ch),
    contactThumbUrl: renderDemoScene(scene, params, tw, th),
  };
}

export class DemoFilmLabApi implements FilmLabApi {
  readonly isDemoMode = true;

  private rolls: InternalRoll[] = [];
  private demoShellRecords: DemoShellRecord[] = [];
  private modalStatus: ModalStatusResponse;
  private storageStatus: StorageStatusResponse = {
    data_root: "/data",
    total_gb: 232.8,
    free_gb: 171.4,
    min_free_gb: 20,
    low_disk_halted: false,
  };

  constructor() {
    this.modalStatus = {
      health_state: "ready",
      active_containers: 0,
      max_containers: 4,
      billing_month: "2026-12",
      monthly_budget_usd: 30.0,
      estimated_used_usd: 0.42,
      calibrated_used_usd: 0.42,
      remaining_usd: 29.58,
      warn_80_triggered: false,
      halted_90_triggered: false,
      circuit_breaker_unlocked: false,
      queue_halted: false,
      contact_count_month: 26,
      print_count_month: 8,
      avg_cost_per_print_usd: 0.0085,
      billing_dashboard_url: "https://modal.com/settings/usage",
      last_probe_at: "2026-12-01T00:05:00Z",
      last_probe_latency_ms: 142,
      last_telemetry: {
        job_id: "job-m10-9a81f2",
        hardware_profile: "gpu_t4_cuda",
        compute_seconds: 3.84,
        cold_start_seconds: 0.0,
        output_mode: "print",
      },
    };

    const kyotoIndices = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
    const kyotoFrames: InternalFrame[] = kyotoIndices.map((i, idx) => {
      const scene = SCENES[idx % SCENES.length];
      const portrait = idx === 2 || idx === 7;
      const w = portrait ? 3992 : 5976;
      const h = portrait ? 5976 : 3992;
      const params: DarkroomParams = normalizeDarkroomParams({
        stock: "kodak_portra_160",
        exposure_rating: "over_2_3",
        process_mode: "normal",
        lens_filter: {
          diffusion: "none",
          color_temp: "none",
        },
        exposure_ev: idx === 4 ? 0.7 : idx === 1 ? -0.3 : 0.0,
      });
      const baseParams: DarkroomParams = normalizeDarkroomParams({
        stock: "kodak_portra_160",
        exposure_rating: "over_2_3",
        process_mode: "normal",
        lens_filter: { diffusion: "none", color_temp: "none" },
        exposure_ev: 0.0,
      });
      const status: FrameRecord["status"] =
        idx < 4 ? "print_ready" : idx === 4 ? "print_dirty" : "contact_ready";
      const assets = renderFrameAssets(scene, params, w, h, false);
      const baseAssets = isFrameParamsAdjusted(params)
        ? renderFrameAssets(scene, baseParams, w, h, false)
        : assets;
      return {
        id: `fr-kyoto-${i}`,
        roll_id: "roll-kyoto-01",
        frame_index: i,
        frame_number: `${String(i).padStart(2, "0")}A`,
        original_filename: `L10010${20 + i}.DNG`,
        camera_model: "Leica M10",
        lens_model: "Summicron-M 35mm f/2 ASPH.",
        lens_code_6bit: "11879",
        shutter_speed: idx % 2 === 0 ? "1/250s" : "1/60s",
        aperture: idx % 2 === 0 ? "f/2.8" : "f/2",
        iso: 200,
        captured_at: `2026-12-01 16:${String(10 + i).padStart(2, "0")}:00`,
        width: w,
        height: h,
        selected_for_print: i !== 7 && i !== 12,
        params,
        status,
        render_generation: 2,
        border_35mm_status: status === "print_ready" || status === "print_dirty" ? "ready" : "none",
        latent_url: assets.latentUrl,
        latent_thumb_url: assets.latentThumbUrl,
        contact_url: assets.contactUrl,
        contact_thumb_url: assets.contactThumbUrl,
        baseline_contact_url: baseAssets.contactUrl,
        is_adjusted: isFrameParamsAdjusted(params),
        print_url:
          status === "print_ready" || status === "print_dirty" ? assets.contactUrl : null,
        print_dirty: status === "print_dirty",
        last_compute_seconds: 3.4,
        last_error: null,
        scene,
      };
    });

    const shinjukuFrames: InternalFrame[] = [0, 1, 2, 3, 4, 5].map((idx) => {
      const i = idx + 1;
      const scene = SCENES[(idx + 1) % SCENES.length];
      const params: DarkroomParams = normalizeDarkroomParams({
        stock: "kodak_vision3_500t",
        exposure_rating: "box",
        process_mode: idx === 2 ? "push_1" : "normal",
        lens_filter: { diffusion: "none", color_temp: "none" },
        exposure_ev: 0.0,
      });
      const assets = renderFrameAssets(scene, params, 5976, 3992, false);
      return {
        id: `fr-shinjuku-${i}`,
        roll_id: "roll-shinjuku-02",
        frame_index: i,
        frame_number: `${String(i).padStart(2, "0")}A`,
        original_filename: `L10020${10 + i}.DNG`,
        camera_model: "Leica M10",
        lens_model: "Summicron-M 35mm f/2 ASPH.",
        lens_code_6bit: "11879",
        shutter_speed: "1/125s",
        aperture: "f/2",
        iso: 400,
        captured_at: `2026-12-02 20:${String(10 + i).padStart(2, "0")}:00`,
        width: 5976,
        height: 3992,
        selected_for_print: true,
        params,
        status: idx < 3 ? "print_ready" : "contact_ready",
        render_generation: 1,
        border_35mm_status: idx < 3 ? "ready" : "none",
        latent_url: assets.latentUrl,
        latent_thumb_url: assets.latentThumbUrl,
        contact_url: assets.contactUrl,
        contact_thumb_url: assets.contactThumbUrl,
        baseline_contact_url: assets.contactUrl,
        is_adjusted: isFrameParamsAdjusted(params),
        print_url: idx < 3 ? assets.contactUrl : null,
        print_dirty: false,
        last_compute_seconds: 3.9,
        last_error: null,
        scene,
      };
    });

    // Undeveloped latent_ready roll -> displays as pure matte black bulk canister
    const latentFrames: InternalFrame[] = [0, 1, 2, 3, 4, 5].map((idx) => {
      const i = idx + 1;
      const scene = SCENES[(idx + 3) % SCENES.length];
      const params: DarkroomParams = normalizeDarkroomParams({
        stock: "fuji_velvia_50",
        exposure_rating: "box",
        process_mode: "normal",
        lens_filter: { diffusion: "none", color_temp: "none" },
        exposure_ev: 0.0,
      });
      const assets = renderFrameAssets(scene, params, 5976, 3992, true);
      return {
        id: `fr-hakone-${i}`,
        roll_id: "roll-hakone-03",
        frame_index: i,
        frame_number: `${String(i).padStart(2, "0")}A`,
        original_filename: `L10030${10 + i}.DNG`,
        camera_model: "Leica M10",
        lens_model: "Summicron-M 35mm f/2 ASPH.",
        lens_code_6bit: "11879",
        shutter_speed: "1/500s",
        aperture: "f/4",
        iso: 100,
        captured_at: `2026-12-03 08:${String(10 + i).padStart(2, "0")}:00`,
        width: 5976,
        height: 3992,
        selected_for_print: true,
        params,
        status: "latent_ready",
        render_generation: 1,
        border_35mm_status: "none",
        latent_url: assets.latentUrl,
        latent_thumb_url: assets.latentThumbUrl,
        contact_url: null,
        contact_thumb_url: null,
        print_url: null,
        print_dirty: false,
        last_compute_seconds: null,
        last_error: null,
        scene,
      };
    });

    // B&W Tri-X roll
    const trixFrames: InternalFrame[] = [0, 1, 2, 3].map((idx) => {
      const i = idx + 1;
      const scene = SCENES[(idx + 2) % SCENES.length];
      const params: DarkroomParams = normalizeDarkroomParams({
        stock: "kodak_trix_400",
        exposure_rating: "box",
        process_mode: "push_1",
        lens_filter: { diffusion: "none", color_temp: "none" },
        exposure_ev: 0.0,
      });
      const assets = renderFrameAssets(scene, params, 5976, 3992, false);
      return {
        id: `fr-ginza-${i}`,
        roll_id: "roll-ginza-04",
        frame_index: i,
        frame_number: `${String(i).padStart(2, "0")}A`,
        original_filename: `L10040${10 + i}.DNG`,
        camera_model: "Leica M10",
        lens_model: "Summicron-M 35mm f/2 ASPH.",
        lens_code_6bit: "11879",
        shutter_speed: "1/1000s",
        aperture: "f/5.6",
        iso: 400,
        captured_at: `2026-12-03 14:${String(10 + i).padStart(2, "0")}:00`,
        width: 5976,
        height: 3992,
        selected_for_print: true,
        params,
        status: "contact_ready",
        render_generation: 1,
        border_35mm_status: "none",
        latent_url: assets.latentUrl,
        latent_thumb_url: assets.latentThumbUrl,
        contact_url: assets.contactUrl,
        contact_thumb_url: assets.contactThumbUrl,
        baseline_contact_url: assets.contactUrl,
        is_adjusted: false,
        print_url: null,
        print_dirty: false,
        last_compute_seconds: 2.8,
        last_error: null,
        scene,
      };
    });

    const buildDevelopedRoll = (spec: {
      id: string;
      slug: string;
      title: string;
      stock: StockId;
      rating?: ExposureRating;
      process?: ProcessMode;
      date: string;
      count: number;
      sceneOffset: number;
      iso?: number;
    }): InternalRoll => {
      const rating = spec.rating ?? "box";
      const processMode = spec.process ?? "normal";
      const frames: InternalFrame[] = Array.from({ length: spec.count }, (_, idx) => {
        const i = idx + 1;
        const scene = SCENES[(idx + spec.sceneOffset) % SCENES.length];
        const params = normalizeDarkroomParams({
          stock: spec.stock,
          exposure_rating: rating,
          process_mode: processMode,
          lens_filter: { diffusion: "none", color_temp: "none" },
          exposure_ev: 0.0,
        });
        const assets = renderFrameAssets(scene, params, 5976, 3992, false);
        const isPrint = idx < 2;
        return {
          id: `fr-${spec.id}-${i}`,
          roll_id: spec.id,
          frame_index: i,
          frame_number: `${String(i).padStart(2, "0")}A`,
          original_filename: `L100${spec.sceneOffset}${String(i).padStart(2, "0")}.DNG`,
          camera_model: "Leica M10",
          lens_model: "Summicron-M 35mm f/2 ASPH.",
          lens_code_6bit: "11879",
          shutter_speed: idx % 2 === 0 ? "1/500s" : "1/125s",
          aperture: idx % 2 === 0 ? "f/4" : "f/2",
          iso: spec.iso ?? 200,
          captured_at: `${spec.date.slice(0, 10)} ${spec.date.slice(11, 14)}${String(10 + i).padStart(2, "0")}:00`,
          width: 5976,
          height: 3992,
          selected_for_print: true,
          params,
          status: isPrint ? "print_ready" : "contact_ready",
          render_generation: 1,
          border_35mm_status: isPrint ? "ready" : "none",
          latent_url: assets.latentUrl,
          latent_thumb_url: assets.latentThumbUrl,
          contact_url: assets.contactUrl,
          contact_thumb_url: assets.contactThumbUrl,
          baseline_contact_url: assets.contactUrl,
          is_adjusted: false,
          print_url: isPrint ? assets.contactUrl : null,
          print_dirty: false,
          last_compute_seconds: 3.1,
          last_error: null,
          scene,
        };
      });
      return {
        id: spec.id,
        slug: spec.slug,
        title: spec.title,
        default_stock: spec.stock,
        stock_locked: true,
        exposure_rating: rating,
        process_mode: processMode,
        auto_exposure: true,
        auto_created: false,
        raw_purged: false,
        created_at: `${spec.date.replace(" ", "T")}Z`,
        frames,
      };
    };

    this.rolls = [
      {
        id: "roll-hakone-03",
        slug: "2026-12-03_Hakone-Dawn",
        title: "Hakone · Dawn",
        default_stock: "fuji_velvia_50",
        stock_locked: false,
        exposure_rating: "box",
        process_mode: "normal",
        auto_exposure: true,
        auto_created: false,
        raw_purged: false,
        created_at: "2026-12-03T08:00:00Z",
        frames: latentFrames,
      },
      {
        id: "roll-kyoto-01",
        slug: "2026-12-01_Kyoto-Arashiyama",
        title: "Kyoto · Arashiyama",
        default_stock: "kodak_portra_160",
        stock_locked: true,
        exposure_rating: "over_2_3",
        process_mode: "normal",
        auto_exposure: true,
        auto_created: false,
        raw_purged: false,
        created_at: "2026-12-01T16:10:00Z",
        frames: kyotoFrames,
      },
      {
        id: "roll-shinjuku-02",
        slug: "2026-12-02_Shinjuku-Night",
        title: "Shinjuku · Rain",
        default_stock: "kodak_vision3_500t",
        stock_locked: true,
        exposure_rating: "box",
        process_mode: "normal",
        auto_exposure: true,
        auto_created: false,
        raw_purged: false,
        created_at: "2026-12-02T20:10:00Z",
        frames: shinjukuFrames,
        donor_shell_id: "fuji_pro_400h",
        donor_shell_stock: "kodak_vision3_500t",
        donor_shell_dx_mismatch: false,
        donor_shell_peeled_at: null,
      },
      buildDevelopedRoll({
        id: "roll-kamogawa-05",
        slug: "2026-12-05_Kamogawa-Dusk",
        title: "Kamogawa · Dusk",
        stock: "fuji_pro_400h",
        rating: "over_2_3",
        date: "2026-12-05 17:00:00",
        count: 6,
        sceneOffset: 3,
        iso: 250,
      }),
      buildDevelopedRoll({
        id: "roll-arashiyama-06",
        slug: "2026-12-04_Arashiyama-Fog",
        title: "Arashiyama · Fog",
        stock: "fuji_provia_100f",
        date: "2026-12-04 07:00:00",
        count: 5,
        sceneOffset: 6,
        iso: 100,
      }),
      {
        id: "roll-ginza-04",
        slug: "2026-11-28_Ginza-Monochrome",
        title: "Ginza · Monochrome",
        default_stock: "kodak_trix_400",
        stock_locked: true,
        exposure_rating: "box",
        process_mode: "push_1",
        auto_exposure: true,
        auto_created: false,
        raw_purged: false,
        created_at: "2026-11-28T14:10:00Z",
        frames: trixFrames.map((f, idx) => ({
          ...f,
          captured_at: `2026-11-28 14:${String(10 + idx + 1).padStart(2, "0")}:00`,
        })),
      },
      buildDevelopedRoll({
        id: "roll-enoshima-07",
        slug: "2026-11-21_Enoshima-Noon",
        title: "Enoshima · Noon",
        stock: "kodak_portra_400",
        rating: "over_2_3",
        date: "2026-11-21 13:00:00",
        count: 6,
        sceneOffset: 4,
        iso: 250,
      }),
      buildDevelopedRoll({
        id: "roll-nara-08",
        slug: "2026-11-16_Nara-Autumn",
        title: "Nara · Autumn",
        stock: "fuji_velvia_50",
        date: "2026-11-16 15:00:00",
        count: 5,
        sceneOffset: 6,
        iso: 50,
      }),
      buildDevelopedRoll({
        id: "roll-shibuya-09",
        slug: "2026-11-10_Shibuya-Midnight",
        title: "Shibuya · Midnight",
        stock: "cinestill_800t",
        process: "push_1",
        date: "2026-11-10 21:00:00",
        count: 6,
        sceneOffset: 5,
        iso: 800,
      }),
      buildDevelopedRoll({
        id: "roll-aoyama-10",
        slug: "2026-11-04_Aoyama-Alley",
        title: "Aoyama · Alley",
        stock: "ilford_hp5_plus",
        process: "push_1",
        date: "2026-11-04 16:00:00",
        count: 4,
        sceneOffset: 2,
        iso: 800,
      }),
      buildDevelopedRoll({
        id: "roll-setouchi-11",
        slug: "2026-10-24_Setouchi-Ferry",
        title: "Setouchi · Ferry",
        stock: "kodak_gold_200",
        date: "2026-10-24 16:00:00",
        count: 5,
        sceneOffset: 3,
        iso: 200,
      }),
      buildDevelopedRoll({
        id: "roll-karuizawa-12",
        slug: "2026-10-12_Karuizawa-Mist",
        title: "Karuizawa · Mist",
        stock: "kodak_ektachrome_e100",
        date: "2026-10-12 09:00:00",
        count: 5,
        sceneOffset: 7,
        iso: 100,
      }),
    ];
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
      const activePool = DONOR_SHELL_CATALOG_LIST.filter((s) => !s.isBonusAsset);
      const isMix = Math.random() < 0.16;
      const preferredIso =
        r.default_stock === "kodak_vision3_50d"
          ? [50, 100, 125]
          : r.default_stock === "kodak_aerocolor_iv_2460"
            ? [100, 125, 160]
            : r.default_stock === "kodak_vision3_500t"
              ? [400, 800]
              : [100, 125, 160, 200];
      const candidates = isMix
        ? activePool.filter((s) => s.tier === "chrome" || s.tier === "discontinued" || s.tier === "uncommon")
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
      throw new Error(
        "已触发 Modal 月度 90%（$27.00）软件熔断，请先在「通道与账本」确认解锁。"
      );
    }
  }

  private chargeMock(costUsd: number, mode: "contact" | "print", computeSeconds: number) {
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
  }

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
      default_stock: input.default_stock ?? "kodak_portra_160",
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
    roll.default_stock = chosenStock;
    roll.stock_locked = true;
    roll.exposure_rating = nextRating;
    roll.process_mode = nextProcess;
    roll.auto_exposure = nextAutoExposure;
    this.syncDemoDonorShell(roll);
    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = Math.min(4, roll.frames.length);

    await wait(550);
    for (const f of roll.frames) {
      if (f.status !== "latent_ready") continue;
      f.params = normalizeDarkroomParams({
        ...f.params,
        stock: chosenStock,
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
    scope: "all" | "unprinted",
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
    roll.default_stock = stock;
    roll.stock_locked = true;
    roll.exposure_rating = nextRating;
    roll.process_mode = nextProcess;
    roll.auto_exposure = nextAutoExposure;
    this.syncDemoDonorShell(roll);
    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = Math.min(4, roll.frames.length);
    await wait(500);

    for (const f of roll.frames) {
      if (scope === "unprinted" && f.status === "print_ready") continue;
      f.params = normalizeDarkroomParams({
        stock,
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
    await wait(650);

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
        await wait(380);
        if (!f.baseline_contact_url && !isFrameParamsAdjusted(f.params) && f.contact_url) {
          f.baseline_contact_url = f.contact_url;
        }
        const norm = normalizeDarkroomParams({
          ...rawParams,
          lens_filter: {
            diffusion: rawParams.lens_filter.diffusion,
            color_temp: "none",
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
        await wait(480);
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

  async uploadFilesSerial(
    rollId: string,
    files: File[],
    onProgress?: (progress: UploadProgress) => void
  ): Promise<{ uploaded: number; skippedDuplicates: number; targetRollIds: string[] }> {
    const ordered = sortFilesNaturally(files);
    let uploaded = 0;
    const targetRollIds = new Set<string>([rollId]);

    for (let i = 0; i < ordered.length; i += 1) {
      const file = ordered[i];
      if (!file.name.toLowerCase().endsWith(".dng")) {
        throw new Error(`HTTP 422: ${file.name} 不是有效 Leica M10 DNG（5976×3992），已拦截。`);
      }
      onProgress?.({
        fileIndex: i,
        totalFiles: ordered.length,
        filename: file.name,
        chunkIndex: 1,
        totalChunks: 1,
        statusLabel: `4MB 串行分片上传 ${file.name} (${i + 1}/${ordered.length})...`,
      });
      await wait(160);
      const res = await this.simulateUploadDng(rollId, false, file.name);
      targetRollIds.add(res.id);
      uploaded += 1;
    }

    return { uploaded, skippedDuplicates: 0, targetRollIds: Array.from(targetRollIds) };
  }

  async simulateUploadDng(
    rollId: string,
    rejectAsJpg = false,
    overrideFilename?: string
  ): Promise<RollDetail> {
    await wait(240);
    if (rejectAsJpg) {
      throw new Error(
        "HTTP 422 Unprocessable Entity: 缺少 DNGVersion (0xC612) 标签且尺寸为 5952×3968 机内 JPG，已坚决拦截。"
      );
    }
    let roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) throw new Error("Roll not found");
    if (roll.raw_purged) throw new Error("HTTP 409 Conflict: 原片已清理，不可继续导入 DNG。");

    if (roll.frames.length >= 36) {
      const overflowTitle = `${roll.title.replace(/\s+#\d+$/, "")} #2`;
      let overflow = this.rolls.find((r) => r.title === overflowTitle);
      if (!overflow) {
        overflow = {
          id: `${roll.id}-2`,
          slug: `${roll.slug}-2`,
          title: overflowTitle,
          default_stock: roll.default_stock,
          stock_locked: roll.stock_locked,
          exposure_rating: roll.exposure_rating,
          process_mode: roll.process_mode,
          auto_exposure: roll.auto_exposure,
          auto_created: true,
          raw_purged: false,
          created_at: new Date().toISOString(),
          frames: [],
        };
        this.rolls.unshift(overflow);
      }
      roll = overflow;
    }

    const maxIdx = roll.frames.reduce((m, f) => Math.max(m, f.frame_index), 0);
    const nextIdx = maxIdx + 1;
    const frameNumber = `${String(nextIdx).padStart(2, "0")}A`;
    const scene = SCENES[nextIdx % SCENES.length];
    const params: DarkroomParams = normalizeDarkroomParams({
      stock: roll.default_stock,
      exposure_rating: "box",
      process_mode: "normal",
      lens_filter: { diffusion: "none", color_temp: "none" },
      exposure_ev: 0.0,
    });
    const assets = renderFrameAssets(scene, params, 5976, 3992, true);
    roll.frames.push({
      id: `fr-up-${Date.now().toString(36)}-${nextIdx}`,
      roll_id: roll.id,
      frame_index: nextIdx,
      frame_number: frameNumber,
      original_filename: overrideFilename ?? `L100${1030 + nextIdx}.DNG`,
      camera_model: "Leica M10",
      lens_model: "Summicron-M 35mm f/2 ASPH.",
      lens_code_6bit: "11879",
      shutter_speed: "1/500s",
      aperture: "f/2",
      iso: 200,
      captured_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      width: 5976,
      height: 3992,
      selected_for_print: true,
      params,
      status: "latent_ready",
      render_generation: 1,
      border_35mm_status: "none",
      latent_url: assets.latentUrl,
      latent_thumb_url: assets.latentThumbUrl,
      contact_url: null,
      contact_thumb_url: null,
      print_url: null,
      print_dirty: false,
      last_compute_seconds: null,
      last_error: null,
      scene,
    });
    return this.toDetail(roll);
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
    const byStock = new Map<
      StockId,
      { rollCount: number; frameCount: number; printCount: number }
    >();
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
      const cur = byStock.get(roll.default_stock) ?? {
        rollCount: 0,
        frameCount: 0,
        printCount: 0,
      };
      cur.rollCount += 1;
      cur.frameCount += cnt;
      cur.printCount += rollPrints;
      byStock.set(roll.default_stock, cur);

      for (const f of roll.frames) {
        if (f.captured_at) {
          allDates.push(`${f.captured_at.replace(" ", "T")}Z`);
        }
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
            stats.frameCount > 0
              ? Number((stats.printCount / stats.frameCount).toFixed(4))
              : 0,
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
      overall_keeper_rate:
        totalFrames > 0 ? Number((totalPrints / totalFrames).toFixed(4)) : 0,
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
    await wait(200);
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

  async recommendRollStocks(rollId: string, forceRefresh = false): Promise<AiRollRecommendation> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll) {
      throw new Error("Roll not found.");
    }
    if (roll.frames.length === 0) {
      throw new Error("Upload at least one DNG frame before requesting a Printer's Note.");
    }
    if (roll.ai_recommendation && !forceRefresh) {
      return roll.ai_recommendation;
    }
    await wait(650);
    const rec: AiRollRecommendation = {
      generated_at: new Date().toISOString(),
      provider_used: "gemini",
      model_used: "gemini-4-hydrogen",
      fallback_used: false,
      sheet_count: Math.max(1, Math.ceil(roll.frames.length / 9)),
      frame_count: roll.frames.length,
      master_journal: {
        itinerary_and_light:
          "全卷记录于两个对比鲜明的拍摄日：前段在正午直射烈日下推进，白墙与水面反射强烈，骑楼与桥洞阴影（如 03A）反差陡峭；后段转入傍晚斜射黄金光线，高光趋柔、暗部色温渐暖。",
        exposure_assessment:
          "整卷以 ISO 100–200 与 1/250s–1/1000s 快门为主，强光下测光保守稳健，高光余量充足、暗部信噪比充沛。全卷建议定调 **+⅔ EI**，让阴影越过趾部并换取更柔润的亮部肩区滚落，无需迫冲。",
        visual_notes:
          "Summicron 35mm f/2 ASPH 带来利落干脆的边缘微反差与立体剥离感。镜头在街头漫步与家庭同行间自然切换，朱红、晴空蓝与柔和肤色交织出克制而温润的夏日旅行叙事。",
        selection_logic:
          "主推 **Kodak Vision3 50D** 过曝 +2/3 档常冲，在进入特性曲线前先抬高暗部信噪比并舒缓高光肩部；破圈推荐 **Kodak Aerocolor 100** 原速常冲，激活干净白平衡与明快原色；反差备选 **Fujifilm Acros 100 II** 提纯银盐几何。",
        frame_notes: [],
      },
      recommendations: [
        {
          tier: "primary",
          stock_id: "kodak_vision3_50d",
          exposure_rating: "over_2_3",
          process_mode: "normal",
          note_en:
            "Rated two-thirds over, **Kodak Vision3 50D** eases harsh daylight skies while keeping shaded arcades open with fine grain and warm skin tones. Its smooth cinema shoulder preserves crisp limestone highlights effortlessly across Summicron frames without flattening midday contrast, delivering balanced midtones and delicate color separation throughout the entire travel roll.",
          note_zh:
            "整卷日照通透、墙面高光与骑楼阴影反差较大，推荐以 **Kodak Vision3 50D** 过曝两档分之二常冲定调。先在线性阶段把暗部细节稳稳抬离乳剂趾部，再借由柔和舒展的电影肩部滚落护住晴空与白墙高光，细腻如丝的银盐颗粒配合温润自然的肤色过渡，恰好承接 Summicron 35mm 镜头的通透立体质感与丰富层次。",
        },
        {
          tier: "character",
          stock_id: "kodak_aerocolor_iv_2460",
          exposure_rating: "box",
          process_mode: "normal",
          note_en:
            "Mask-free **Kodak Aerocolor 2460** at box speed delivers crisp neutral whites, clean aerial blues, and lively primary accents across sunlit streets. Keeping native contrast lets signage, foliage, and warm brickwork stand out with an unmistakably modern cinematic clarity, bringing fresh vibrancy and decisive micro-contrast outside familiar everyday portrait stocks.",
          note_zh:
            "如果想跳出常规人像负片去尝试更明快的色彩语言，无橙色色罩的 **Kodak Aerocolor 2460** 原速常冲自带清澈纯净的白平衡与锐利色彩分离。它能稳稳守住晴日蓝天与街道招牌轮廓，让画面里的朱红暖砖与翠绿树影显得格外干净立体，为日常行旅街拍注入罕见的冷静、通透且极具现代感的电影气息。",
        },
        {
          tier: "alternate",
          stock_id: "fuji_acros_100_ii",
          exposure_rating: "box",
          process_mode: "normal",
          note_en:
            "Stripping color away highlights the strong geometric light across this roll; **Fujifilm Acros 100 II** at box speed yields velvety deep blacks, sculpted midtones, and nearly grainless silver separation that turns busy noon streets into calm, timeless monochrome prints, revealing crisp shadow cadence across weathered stone, bridges, and sunlit asphalt alike.",
          note_zh:
            "抽离色彩后，这卷画面里的桥洞斜影、斑马线与街头几何线条其实格外耐看。选用 **Fujifilm Acros 100 II** 原速常冲并配 2 号 RC 相纸显影，能完整保留如丝绒般深邃稳重的黑位与近乎无颗粒的细腻银盐阶调，将复杂的午后强光与阴影反差，稳稳收拢为安静、克制且极富雕塑感的黑白纪实作品。",
        },
      ],
    };
    roll.ai_recommendation = rec;
    return rec;
  }

  async runFrameTestStrip(
    frameId: string,
    items: TestStripItemInput[]
  ): Promise<TestStripResponse> {
    this.assertNotHalted();
    for (const r of this.rolls) {
      const frame = r.frames.find((f) => f.id === frameId);
      if (!frame) continue;
      if (r.raw_purged) {
        throw new Error("Raw DNGs have been purged for this roll.");
      }
      await wait(420);
      const portrait = frame.height > frame.width;
      const cw = portrait ? 600 : 900;
      const ch = portrait ? 900 : 600;
      const variants = items.slice(0, 3).map((item) => {
        const norm = normalizeDarkroomParams({
          ...frame.params,
          stock: item.stock,
          exposure_rating: item.exposure_rating,
          process_mode: item.process_mode,
        });
        const vkey = `${norm.stock}__${norm.exposure_rating}__${norm.process_mode}`;
        const url = renderDemoScene(frame.scene, norm, cw, ch);
        this.chargeMock(0.0008, "contact", 0.9);
        return {
          tier: item.tier ?? "",
          stock: norm.stock,
          exposure_rating: norm.exposure_rating,
          process_mode: norm.process_mode,
          variant_key: vkey,
          image_url: url,
          cached: false,
          compute_seconds: 0.9,
        };
      });
      return {
        frame_id: frame.id,
        frame_number: frame.frame_number,
        width: cw,
        height: ch,
        variants,
      };
    }
    throw new Error("Frame not found.");
  }

  async fetchContactSheetFile(rollId: string, rollSlug: string, marks: boolean): Promise<File> {
    const roll = this.rolls.find((r) => r.id === rollId);
    if (!roll || roll.frames.length === 0) {
      throw new Error("Upload at least one frame before exporting a contact sheet.");
    }
    await wait(160);
    const W = 1600;
    const H = 2000;
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable.");

    ctx.fillStyle = "#0e0d0c";
    ctx.fillRect(0, 0, W, H);

    // D50 backlit PrintFile sleeve plate matching .lightbox-plate CSS
    const sx0 = 21;
    const sy0 = 21;
    const sw = W - 42;
    const sh = H - 42;
    const meta = getStockMeta(roll.default_stock);
    const isRev = roll.stock_locked && meta.category === "positive";
    ctx.fillStyle = isRev ? "#252422" : "#1e1d1b";
    ctx.fillRect(sx0, sy0, sw, sh);

    ctx.save();
    ctx.translate(sx0 + sw * 0.54, sy0 + sh * 0.48);
    ctx.scale(1, (sh * 0.78) / (sw * 0.86));
    const grad = ctx.createRadialGradient(0, 0, 10, 0, 0, sw * 0.86);
    grad.addColorStop(0, isRev ? "rgba(244,245,242,0.28)" : "rgba(232,230,224,0.22)");
    grad.addColorStop(0.58, isRev ? "rgba(210,212,208,0.18)" : "rgba(196,194,188,0.14)");
    grad.addColorStop(1, isRev ? "rgba(168,170,166,0.12)" : "rgba(152,150,145,0.09)");
    ctx.fillStyle = grad;
    ctx.fillRect(-sw, -sh * 2, sw * 2, sh * 4);
    ctx.restore();

    ctx.strokeStyle = "rgba(238, 236, 228, 0.26)";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(sx0, sy0, sw, sh);

    // Frosted left 7-hole binder punch strip
    const marginW = 66;
    ctx.fillStyle = "rgba(238, 236, 230, 0.06)";
    ctx.fillRect(sx0, sy0, marginW, sh);
    ctx.strokeStyle = "rgba(234, 227, 210, 0.16)";
    ctx.beginPath();
    ctx.moveTo(sx0 + marginW, sy0);
    ctx.lineTo(sx0 + marginW, sy0 + sh);
    ctx.stroke();

    for (const hy of [
      sy0 + 52,
      sy0 + 108,
      sy0 + 525,
      sy0 + 979,
      sy0 + 1433,
      sy0 + sh - 108,
      sy0 + sh - 52,
    ]) {
      ctx.beginPath();
      ctx.arc(sx0 + marginW / 2, hy, 11, 0, Math.PI * 2);
      ctx.fillStyle = "#0e0d0c";
      ctx.fill();
      ctx.strokeStyle = "rgba(238, 236, 230, 0.36)";
      ctx.lineWidth = 1.25;
      ctx.stroke();
    }

    const bx0 = sx0 + marginW + 17;
    const bx1 = sx0 + sw - 17;
    const bw = bx1 - bx0;

    // Compact 2-row silkscreen memo header (no 3rd optics row)
    ctx.fillStyle = "#e0ddd6";
    ctx.font = "bold 22px Georgia, serif";
    ctx.fillText("Print File®", bx0, sy0 + 36);
    ctx.fillStyle = "#a6a196";
    ctx.font = "bold 9px sans-serif";
    ctx.fillText("ARCHIVAL PRESERVERS", bx0, sy0 + 50);

    ctx.textAlign = "center";
    ctx.fillStyle = "#8a867d";
    ctx.font = "10.5px monospace";
    ctx.fillText("INSERT EMULSION SIDE DOWN", bx0 + bw / 2, sy0 + 34);

    ctx.textAlign = "right";
    ctx.fillStyle = "#d0ccc4";
    ctx.font = "bold 13px monospace";
    ctx.fillText("STYLE NO. 35-6B", bx1, sy0 + 34);

    const row2Y = sy0 + 73;
    const rollDate = roll.created_at.slice(0, 10).replace(/-/g, ".");
    ctx.textAlign = "left";
    ctx.font = "11px monospace";
    ctx.fillStyle = "#807c73";
    ctx.fillText("DATE: ", bx0, row2Y);
    const dateLabelW = ctx.measureText("DATE: ").width;
    ctx.fillStyle = "#a6a196";
    ctx.fillText(rollDate, bx0 + dateLabelW, row2Y);

    ctx.textAlign = "center";
    ctx.fillStyle = "#e0ddd6";
    ctx.font = "bold 11.5px sans-serif";
    ctx.fillText(
      `ASSIGNMENT: ${roll.title}  ·  ${roll.stock_locked ? `${meta.shortName.toUpperCase()} · ${meta.processLabel}` : "UNEXPOSED"}`,
      bx0 + bw / 2,
      row2Y
    );

    ctx.textAlign = "right";
    ctx.fillStyle = "#a6a196";
    ctx.font = "11px monospace";
    ctx.fillText(`FILE NO: ${roll.frames.length}/36`, bx1, row2Y);
    ctx.textAlign = "left";

    const headerDivY = sy0 + 89;
    ctx.strokeStyle = "#5e5b54";
    ctx.beginPath();
    ctx.moveTo(bx0, headerDivY);
    ctx.lineTo(bx1, headerDivY);
    ctx.stroke();

    const byIdx = new Map<number, InternalFrame>();
    let maxIdx = 0;
    for (const f of roll.frames) {
      byIdx.set(f.frame_index, f);
      if (f.frame_index > maxIdx) maxIdx = f.frame_index;
    }

    const loadImg = (url: string) =>
      new Promise<HTMLImageElement | null>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
      });

    const stripPadX = 6;
    const slotW = Math.floor((bw - 2 * stripPadX) / 6);
    const trackW = 6 * slotW + 2 * stripPadX;
    const stripH = 236;
    const rowPitch = 297;
    const startY = headerDivY + 36;
    const gateW = 228;
    const gateH = 152;
    const gdx = Math.floor((slotW - gateW) / 2);
    const gdy = Math.floor((stripH - gateH) / 2);
    const perfW = 11;
    const perfH = 14;
    const perfPitch = slotW / 8;

    for (let row = 0; row < 6; row += 1) {
      const sy = startY + row * rowPitch;
      if (row > 0) {
        const seamY = sy - (rowPitch - stripH) / 2;
        ctx.strokeStyle = "rgba(0,0,0,0.56)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(bx0 - 12, seamY - 1);
        ctx.lineTo(bx1 + 12, seamY - 1);
        ctx.stroke();
        ctx.strokeStyle = "rgba(234,227,210,0.085)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx0 - 12, seamY + 0.5);
        ctx.lineTo(bx1 + 12, seamY + 0.5);
        ctx.stroke();
        ctx.strokeStyle = "rgba(0,0,0,0.5)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(bx0 - 12, seamY + 2);
        ctx.lineTo(bx1 + 12, seamY + 2);
        ctx.stroke();
      }

      // Drop shadow & #090909 tray on ALL 6 rows
      ctx.fillStyle = "rgba(0,0,0,0.52)";
      ctx.fillRect(bx0 - 1, sy + 3, trackW + 2, stripH + 4);
      ctx.fillStyle = "#090909";
      ctx.fillRect(bx0, sy, trackW, stripH);

      let rowPopulated = false;
      for (let col = 0; col < 6; col += 1) {
        const slot = row * 6 + col + 1;
        if (slot <= maxIdx) rowPopulated = true;
        const sx = bx0 + stripPadX + col * slotW;
        const gx = sx + gdx;
        const gy = sy + gdy;
        const frame = byIdx.get(slot);
        const isCut = !frame && slot < maxIdx;

        if (!frame && !isCut) {
          ctx.fillStyle = "#11100e";
          ctx.fillRect(gx, gy, gateW, gateH);
          ctx.strokeStyle = "#26231e";
          ctx.lineWidth = 1;
          ctx.strokeRect(gx, gy, gateW, gateH);
          continue;
        }

        // Sleek translucent ISO 1007 sprockets
        ctx.fillStyle = isRev ? "#5c5e62" : "#3e3f42";
        for (let p = 0; p < 8; p += 1) {
          const px = Math.round(sx + (p + 0.5) * perfPitch - perfW / 2);
          ctx.fillRect(px, sy + 20, perfW, perfH);
          ctx.fillRect(px, sy + stripH - 20 - perfH, perfW, perfH);
        }

        if (isCut || !frame) {
          ctx.fillStyle = "#171512";
          ctx.fillRect(gx, gy, gateW, gateH);
          ctx.strokeStyle = "#2c2822";
          ctx.strokeRect(gx, gy, gateW, gateH);
          continue;
        }

        const rebate = getRebateStyle(roll.stock_locked ? frame.params.stock : null);
        const parts = parseFrameNumberParts(frame.frame_number, slot);
        const useSans =
          rebate.family === "fuji" || rebate.family === "bw" || rebate.family === "harman";
        ctx.fillStyle = rebate.color;
        ctx.font = `bold 11px ${useSans ? "sans-serif" : "monospace"}`;
        ctx.fillText(rebate.topLabel, gx + 2, sy + 14);
        if (rebate.family === "kodak_still") {
          ctx.textAlign = "right";
          ctx.fillText(parts.main, gx + gateW - 2, sy + 14);
          ctx.textAlign = "left";
        } else if (rebate.showKeykode) {
          const kk = `${rebate.keykodePrefix ?? "KJ 27"} ${String(1000 + parts.numeric * 15).padStart(4, "0")}+00`;
          ctx.textAlign = "right";
          ctx.fillText(kk, gx + gateW - 2, sy + 14);
          ctx.textAlign = "left";
        }

        ctx.font = `bold 12px ${useSans ? "sans-serif" : "monospace"}`;
        if (rebate.family === "fuji" && rebate.showHalfFrame) {
          ctx.textAlign = "center";
          ctx.fillText(parts.plain, gx + gateW * 0.28, sy + stripH - 7);
          ctx.fillText(`${rebate.arrowSymbol}${parts.half}`, gx + gateW * 0.72, sy + stripH - 7);
          ctx.textAlign = "left";
        } else {
          ctx.textAlign = "center";
          ctx.fillText(
            `${rebate.arrowSymbol}${parts.main}`,
            gx + gateW / 2,
            sy + stripH - 7
          );
          ctx.textAlign = "left";
        }

        const src = frame.contact_thumb_url ?? frame.latent_thumb_url ?? "";
        const img = src ? await loadImg(src) : null;
        if (img) {
          ctx.save();
          if (marks && !frame.selected_for_print) {
            ctx.globalAlpha = 0.35;
            ctx.filter = "saturate(0.2)";
          }
          ctx.drawImage(img, gx, gy, gateW, gateH);
          ctx.restore();
        }
        if (marks && !frame.selected_for_print) {
          const mapX = (vx: number) => gx + (vx / 240) * gateW;
          const mapY = (vy: number) => gy + (vy / 160) * gateH;
          ctx.save();
          ctx.lineCap = "round";
          ctx.strokeStyle = "rgba(201, 59, 43, 0.94)";
          ctx.lineWidth = 9;
          ctx.beginPath();
          ctx.moveTo(mapX(28), mapY(136));
          ctx.bezierCurveTo(mapX(72), mapY(104), mapX(150), mapY(52), mapX(214), mapY(22));
          ctx.stroke();
          ctx.strokeStyle = "rgba(229, 106, 92, 0.52)";
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(mapX(34), mapY(132));
          ctx.bezierCurveTo(mapX(84), mapY(96), mapX(152), mapY(54), mapX(208), mapY(28));
          ctx.stroke();
          ctx.restore();
        }
      }

      if (rowPopulated) {
        const sheenGrad = ctx.createLinearGradient(0, sy, 0, sy + stripH);
        sheenGrad.addColorStop(0, "rgba(255,252,245,0.02)");
        sheenGrad.addColorStop(0.14, "rgba(255,252,245,0.055)");
        sheenGrad.addColorStop(0.32, "rgba(255,252,245,0)");
        sheenGrad.addColorStop(0.9, "rgba(0,0,0,0)");
        sheenGrad.addColorStop(1, "rgba(0,0,0,0.22)");
        ctx.fillStyle = sheenGrad;
        ctx.fillRect(bx0, sy, trackW, stripH);
      }
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92)
    );
    if (!blob) throw new Error("Failed encoding contact sheet.");
    const safeSlug = rollSlug.replace(/[^A-Za-z0-9._-]+/g, "-") || "roll";
    return new File([blob], `${safeSlug}_contact_sheet_${marks ? "marked" : "clean"}.jpg`, {
      type: "image/jpeg",
    });
  }

  async syncContactSheetToImmich(
    _rollId: string,
    marks: boolean
  ): Promise<ContactSheetImmichSyncResponse> {
    await wait(120);
    return {
      synced: true,
      filename: "00_contact_sheet.jpg",
      marks,
    };
  }

  async getVaultRoots(): Promise<VaultRootRecord[]> {
    return [
      { id: "raw_library", label: "RAW LIBRARY", writable: false, free_gb: 371.0, total_gb: 883.0 },
    ];
  }

  async getVaultTimeline(
    _rollId?: string,
    filter: "all" | "new" = "all",
    _sync?: boolean,
    camera?: string
  ): Promise<VaultTimelineResponse> {
    await wait(120);
    const sample = (
      dateKey: string,
      name: string,
      capturedAt: string,
      cameraModel = "Leica Camera AG LEICA M10",
      importable = true,
      loaded = false
    ) => ({
      name,
      relpath: `Image/${dateKey.slice(0, 4)}/${dateKey}/${name}`,
      ext: importable ? "DNG" : "ARW",
      size_bytes: importable ? 31_000_000 : 48_000_000,
      mtime_ns: 1797129915000000000,
      importable,
      unsupported_reason: importable ? null : "UNSUPPORTED_FORMAT",
      camera_model: cameraModel,
      captured_at: capturedAt,
      capture_date: dateKey,
      sha256: null,
      has_preview: false,
      thumb_url: null,
      preview_url: null,
      imported_in_roll: false,
      imported_in_other_roll: loaded,
    });
    const allItems = [
      sample("2026-07-26", "L1000072.DNG", "2026:07:26 10:40:00", "Leica Camera AG LEICA M10", true, false),
      sample("2026-07-26", "L1000089.DNG", "2026:07:26 11:06:00", "Leica Camera AG LEICA M10", true, true),
      sample("2026-07-25", "L1000051.DNG", "2026:07:25 16:20:00", "Leica Camera AG LEICA M10", true, false),
      sample("2024-09-08", "DSC04110.ARW", "2024:09:08 15:10:00", "SONY ILCE-7RM3A", false, false),
    ];
    const filteredTab =
      filter === "new"
        ? allItems.filter((f) => !f.imported_in_roll && !f.imported_in_other_roll)
        : allItems;
    const cameras = [
      {
        id: "Leica Camera AG LEICA M10",
        label: "LEICA M10",
        count: filteredTab.filter((f) => f.camera_model === "Leica Camera AG LEICA M10").length,
        importable: true,
      },
      {
        id: "SONY ILCE-7RM3A",
        label: "SONY A7R3A",
        count: filteredTab.filter((f) => f.camera_model === "SONY ILCE-7RM3A").length,
        importable: false,
      },
    ];
    const scoped = camera ? filteredTab.filter((f) => f.camera_model === camera) : filteredTab;
    const byDay = new Map<string, typeof scoped>();
    for (const f of scoped) {
      const arr = byDay.get(f.capture_date) ?? [];
      arr.push(f);
      byDay.set(f.capture_date, arr);
    }
    const days = [...byDay.entries()]
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([date_key, files]) => ({
        date_key,
        files,
        importable_count: files.filter((f) => f.importable).length,
        new_importable_count: files.filter(
          (f) => f.importable && !f.imported_in_roll && !f.imported_in_other_roll
        ).length,
      }));
    const total = days.reduce((acc, d) => acc + d.files.length, 0);
    return {
      root_label: "RAW LIBRARY",
      inbox_pending_count: 0,
      archived_on_sync: 0,
      duplicates_dropped_on_sync: 0,
      total_files: total,
      total_importable: days.reduce((acc, d) => acc + d.importable_count, 0),
      total_unsupported: total - days.reduce((acc, d) => acc + d.importable_count, 0),
      cameras,
      days,
    };
  }

  async browseVault(rootId: string, path: string): Promise<VaultBrowseResponse> {
    await wait(120);
    return {
      root_id: rootId,
      root_label: "RAW LIBRARY",
      writable: false,
      current_path: path,
      parent_path: path ? path.split("/").slice(0, -1).join("/") : null,
      breadcrumbs: path
        ? path.split("/").map((seg, i, arr) => ({
            label: seg,
            relpath: arr.slice(0, i + 1).join("/"),
          }))
        : [],
      dirs: path
        ? []
        : [{ name: "Image", relpath: "Image", item_count: 6, is_empty: false }],
      files: [],
      total_importable: 0,
      total_unsupported: 0,
    };
  }

  async importFromVault(
    rollId: string,
    _rootId: string,
    paths: string[]
  ): Promise<VaultImportResponse> {
    await wait(120);
    return {
      imported: 0,
      skipped_duplicates: 0,
      rejected: paths.length,
      hardlinked_count: 0,
      target_roll_ids: [rollId],
      overflow_created: false,
      items: paths.map((p) => ({
        relpath: p,
        name: p.split("/").pop() || p,
        status: "rejected",
        frame_id: null,
        frame_number: null,
        target_roll_id: null,
        target_roll_title: null,
        hardlinked: false,
        reason: "DEMO_MODE",
      })),
    };
  }

  private readonly demoPushStorageKey = "filmlab_demo_push_prefs_v1";
  private readonly demoJobs = new Map<string, BackgroundJobRecord<unknown>>();

  private readDemoPushState(): { enabled: boolean; preferences: PushEventPreferences } {
    const defaults: PushEventPreferences = {
      roll_develop: true,
      roll_print: true,
      frame_print: true,
      ai_note: true,
      test_strip: true,
      system_alert: true,
    };
    try {
      const raw = window.localStorage.getItem(this.demoPushStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          enabled?: boolean;
          preferences?: Partial<PushEventPreferences>;
        };
        return {
          enabled: parsed.enabled ?? true,
          preferences: { ...defaults, ...(parsed.preferences ?? {}) },
        };
      }
    } catch {
      // Ignore storage errors in sandboxed contexts
    }
    return { enabled: true, preferences: defaults };
  }

  private writeDemoPushState(state: { enabled: boolean; preferences: PushEventPreferences }): void {
    try {
      window.localStorage.setItem(this.demoPushStorageKey, JSON.stringify(state));
    } catch {
      // Ignore storage errors
    }
  }

  async getPushConfig(): Promise<PushConfigResponse> {
    const state = this.readDemoPushState();
    return {
      enabled: true,
      vapid_public_key: "DEMO_VAPID_PUBLIC_KEY",
      subscription_count: state.enabled ? 1 : 0,
      default_preferences: state.preferences,
    };
  }

  async getPushStatus(): Promise<PushSubscriptionStatusResponse> {
    const state = this.readDemoPushState();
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
    const prev = this.readDemoPushState();
    const next = {
      enabled: payload.enabled,
      preferences: payload.preferences ?? prev.preferences,
    };
    this.writeDemoPushState(next);
    return this.getPushStatus();
  }

  async updatePushPreferences(payload: {
    endpoint?: string;
    enabled?: boolean;
    preferences?: PushEventPreferences;
  }): Promise<PushSubscriptionStatusResponse> {
    const prev = this.readDemoPushState();
    const next = {
      enabled: payload.enabled ?? prev.enabled,
      preferences: payload.preferences ?? prev.preferences,
    };
    this.writeDemoPushState(next);
    return this.getPushStatus();
  }

  async deletePushSubscription(): Promise<{ removed: boolean; subscription_count: number }> {
    const prev = this.readDemoPushState();
    this.writeDemoPushState({ ...prev, enabled: false });
    return { removed: true, subscription_count: 0 };
  }

  async sendTestPush(): Promise<PushTestResponse> {
    await wait(120);
    return { attempted: 1, delivered: 1, expired_removed: 0, errors: [] };
  }

  async startAiRecommendJob(
    rollId: string,
    forceRefresh = false
  ): Promise<BackgroundJobRecord<AiRollRecommendation>> {
    const res = await this.recommendRollStocks(rollId, forceRefresh);
    const now = new Date().toISOString();
    const rec: BackgroundJobRecord<AiRollRecommendation> = {
      id: `demo-ai-${rollId}-${Date.now()}`,
      kind: "ai_recommend",
      roll_id: rollId,
      frame_id: null,
      status: "succeeded",
      progress_done: 4,
      progress_total: 4,
      result: res,
      error_message: null,
      created_at: now,
      updated_at: now,
    };
    this.demoJobs.set(rec.id, rec);
    return rec;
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
    const now = new Date().toISOString();
    const rec: BackgroundJobRecord<TestStripResponse> = {
      id: `demo-strip-${frameId}-${Date.now()}`,
      kind: "test_strip",
      roll_id: roll?.id ?? "",
      frame_id: frameId,
      status: "succeeded",
      progress_done: items.length,
      progress_total: items.length,
      result: res,
      error_message: null,
      created_at: now,
      updated_at: now,
    };
    this.demoJobs.set(rec.id, rec);
    return rec;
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

    await wait(360);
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
    const now = new Date().toISOString();
    const rec: BackgroundJobRecord<EvBracketResponse> = {
      id: `demo-brk-${frameId}-${Date.now()}`,
      kind: "ev_bracket",
      roll_id: roll.id,
      frame_id: frameId,
      status: "succeeded",
      progress_done: variants.length,
      progress_total: variants.length,
      result: resp,
      error_message: null,
      created_at: now,
      updated_at: now,
    };
    this.demoJobs.set(rec.id, rec);
    return rec;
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
        const evRounded = Math.abs(payload.exposure_ev) < 0.05 ? 0 : Math.round(payload.exposure_ev * 10) / 10;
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
    const now = new Date().toISOString();
    const rec: BackgroundJobRecord<VaultImportResponse> = {
      id: `demo-import-${rollId}-${Date.now()}`,
      kind: "vault_import",
      roll_id: rollId,
      frame_id: null,
      status: "succeeded",
      progress_done: paths.length,
      progress_total: paths.length,
      result: res,
      error_message: null,
      created_at: now,
      updated_at: now,
    };
    this.demoJobs.set(rec.id, rec);
    return rec;
  }

  async getBackgroundJob<T = Record<string, unknown>>(
    jobId: string
  ): Promise<BackgroundJobRecord<T>> {
    const found = this.demoJobs.get(jobId);
    if (!found) {
      throw new Error("Job not found.");
    }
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
    if (!roll.donor_shell_id) {
      this.syncDemoDonorShell(roll);
    }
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
    if (!roll.donor_shell_id) {
      this.syncDemoDonorShell(roll);
    }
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
    const activeDefs = DONOR_SHELL_CATALOG_LIST.filter((s) => !s.isBonusAsset);
    const pendingBonus = DONOR_SHELL_CATALOG_LIST.filter((s) => s.isBonusAsset).length;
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
}
