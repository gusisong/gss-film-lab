import {
  DarkroomParams,
  ExposureRating,
  FrameRecord,
  ModalStatusResponse,
  ProcessMode,
  StockId,
  StorageStatusResponse,
  isFrameParamsAdjusted,
  normalizeDarkroomParams,
} from "../../types/api";
import { DemoSceneKey, renderDemoLatent, renderDemoScene } from "../demoRenderer";
import { InternalFrame, InternalRoll } from "./demoTypes";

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

export function renderFrameAssets(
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

export function createInitialModalStatus(): ModalStatusResponse {
  return {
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
}

export function createInitialStorageStatus(): StorageStatusResponse {
  return {
    data_root: "/data",
    total_gb: 232.8,
    free_gb: 171.4,
    min_free_gb: 20,
    low_disk_halted: false,
  };
}

function buildDevelopedRoll(spec: {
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
}): InternalRoll {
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
      border_35mm_status: "none",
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
}

export function createInitialDemoRolls(): InternalRoll[] {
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
      border_35mm_status: "none",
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
      border_35mm_status: "none",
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

  return [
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
