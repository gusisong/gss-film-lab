/**
 * Strictly locked domain types & RESTful API v1 contract (docs/PRD.md §2, §6 & Stage 1/2 baseline).
 */

export type StockId =
  | "fuji_provia_100f"
  | "kodak_ektachrome_e100"
  | "fuji_velvia_50"
  | "kodak_portra_160"
  | "kodak_portra_400"
  | "kodak_ektar_100"
  | "cinestill_800t"
  | "kodak_vision3_250d"
  | "kodak_vision3_500t"
  | "kodak_vision3_50d"
  | "ilford_hp5_plus"
  | "kodak_trix_400";

export type ExposureRating = "box" | "over_2_3" | "over_1";
export type ProcessMode = "normal" | "push_1" | "push_2";
export type DiffusionFilterId = "none" | "bpm_1_8" | "bpm_1_4";
export type ColorTempFilterId = "none" | "80a" | "80b" | "85" | "85b";
export type BorderMode = "35mm" | "none";

export type FrameStatus =
  | "uploading"
  | "latent_ready"
  | "contact_queued"
  | "contact_ready"
  | "print_queued"
  | "print_ready"
  | "print_dirty"
  | "failed"
  | "halted";

export type ModalHealthState = "ready" | "active" | "degraded" | "halted";

export interface StockMeta {
  id: StockId;
  displayName: string;
  shortName: string;
  category: "positive" | "negative";
  brand: "fuji" | "kodak" | "cinestill" | "ilford";
  isBw: boolean;
  isCinema: boolean;
  emulsionCode?: string;
  processLabel: "E-6" | "C-41" | "ECN-2" | "B&W";
  edgeMark: string;
  badgeVar: string;
  canisterImage: string;
  shortNote: string;
  supportsOverexposureRating: boolean;
  supportsPushProcess: boolean;
  supportsColorTempFilter: boolean;
}

export const UNEXPOSED_CANISTER_IMAGE = "/canisters/unexposed_black.png";

export const STOCK_CATALOG: readonly StockMeta[] = [
  {
    id: "fuji_provia_100f",
    displayName: "Fuji Provia 100F",
    shortName: "Provia 100F",
    category: "positive",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "E-6",
    edgeMark: "FUJICHROME RDP III 100F",
    badgeVar: "var(--stock-provia)",
    canisterImage: "/canisters/fuji_provia_100f.png",
    shortNote: "中性通透 · D50 观片灯箱",
    supportsOverexposureRating: false,
    supportsPushProcess: false,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_ektachrome_e100",
    displayName: "Kodak Ektachrome E100",
    shortName: "Ektachrome E100",
    category: "positive",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "E-6",
    edgeMark: "KODAK EKTACHROME E100",
    badgeVar: "var(--stock-e100)",
    canisterImage: "/canisters/kodak_ektachrome_e100.png",
    shortNote: "清冷高洁 · D50 观片灯箱",
    supportsOverexposureRating: false,
    supportsPushProcess: false,
    supportsColorTempFilter: true,
  },
  {
    id: "fuji_velvia_50",
    displayName: "Fuji Velvia 50",
    shortName: "Velvia 50",
    category: "positive",
    brand: "fuji",
    isBw: false,
    isCinema: false,
    processLabel: "E-6",
    edgeMark: "FUJICHROME RVP 50",
    badgeVar: "var(--stock-velvia50)",
    canisterImage: "/canisters/fuji_velvia_50.png",
    shortNote: "RVP 50 浓郁反差 · 风景反转",
    supportsOverexposureRating: false,
    supportsPushProcess: false,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_portra_160",
    displayName: "Kodak Portra 160",
    shortName: "Portra 160",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK PORTRA 160",
    badgeVar: "var(--stock-portra160)",
    canisterImage: "/canisters/kodak_portra_160.png",
    shortNote: "暖金肤色 · 日常主力负片",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_portra_400",
    displayName: "Kodak Portra 400",
    shortName: "Portra 400",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK PORTRA 400",
    badgeVar: "var(--stock-portra400)",
    canisterImage: "/canisters/kodak_portra_400.png",
    shortNote: "琥珀宽容 · 全天候负片",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_ektar_100",
    displayName: "Kodak Ektar 100",
    shortName: "Ektar 100",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: false,
    processLabel: "C-41",
    edgeMark: "KODAK EKTAR 100",
    badgeVar: "var(--stock-ektar100)",
    canisterImage: "/canisters/kodak_ektar_100.png",
    shortNote: "红金饱和 · 极细颗粒负片",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "cinestill_800t",
    displayName: "CineStill 800T",
    shortName: "CineStill 800T",
    category: "negative",
    brand: "cinestill",
    isBw: false,
    isCinema: true,
    processLabel: "C-41",
    edgeMark: "CINESTILL 800T",
    badgeVar: "var(--stock-cinestill800t)",
    canisterImage: "/canisters/cinestill_800t.png",
    shortNote: "3200K 电影灯光 · 霓虹夜色",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_vision3_250d",
    displayName: "Kodak Vision3 250D (5207)",
    shortName: "Vision3 250D",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: true,
    emulsionCode: "5207",
    processLabel: "ECN-2",
    edgeMark: "KODAK 5207 250D",
    badgeVar: "var(--stock-vision250d)",
    canisterImage: "/canisters/kodak_vision3_250d.png",
    shortNote: "5207 日光电影负片 · ECN-2",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_vision3_500t",
    displayName: "Kodak Vision3 500T (5219)",
    shortName: "Vision3 500T",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: true,
    emulsionCode: "5219",
    processLabel: "ECN-2",
    edgeMark: "KODAK 5219 500T",
    badgeVar: "var(--stock-vision500t)",
    canisterImage: "/canisters/kodak_vision3_500t.png",
    shortNote: "5219 钨丝电影负片 · ECN-2",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "kodak_vision3_50d",
    displayName: "Kodak Vision3 50D (5203)",
    shortName: "Vision3 50D",
    category: "negative",
    brand: "kodak",
    isBw: false,
    isCinema: true,
    emulsionCode: "5203",
    processLabel: "ECN-2",
    edgeMark: "KODAK 5203 50D",
    badgeVar: "var(--stock-vision50d)",
    canisterImage: "/canisters/kodak_vision3_50d.png",
    shortNote: "5203 极细日光电影 · ECN-2",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: true,
  },
  {
    id: "ilford_hp5_plus",
    displayName: "Ilford HP5 Plus 400",
    shortName: "HP5 Plus",
    category: "negative",
    brand: "ilford",
    isBw: true,
    isCinema: false,
    processLabel: "B&W",
    edgeMark: "ILFORD HP5 PLUS 400",
    badgeVar: "var(--stock-hp5)",
    canisterImage: "/canisters/ilford_hp5_plus.png",
    shortNote: "宽容度银盐黑白 · 柔顺灰阶",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
  {
    id: "kodak_trix_400",
    displayName: "Kodak Tri-X 400 (TX400)",
    shortName: "Tri-X 400",
    category: "negative",
    brand: "kodak",
    isBw: true,
    isCinema: false,
    processLabel: "B&W",
    edgeMark: "KODAK 400TX",
    badgeVar: "var(--stock-trix400)",
    canisterImage: "/canisters/kodak_trix_400.png",
    shortNote: "经典硬朗黑白 · 街拍银盐颗粒",
    supportsOverexposureRating: true,
    supportsPushProcess: true,
    supportsColorTempFilter: false,
  },
] as const;

export function getStockMeta(stock: StockId): StockMeta {
  return STOCK_CATALOG.find((s) => s.id === stock) ?? STOCK_CATALOG[3];
}

export function normalizeDarkroomParams(params: DarkroomParams): DarkroomParams {
  const meta = getStockMeta(params.stock);
  return {
    stock: params.stock,
    exposure_rating: meta.supportsOverexposureRating ? params.exposure_rating : "box",
    process_mode: meta.supportsPushProcess ? params.process_mode : "normal",
    lens_filter: {
      diffusion: params.lens_filter.diffusion,
      color_temp: meta.supportsColorTempFilter ? params.lens_filter.color_temp : "none",
    },
    exposure_ev: Math.round(params.exposure_ev * 100) / 100,
  };
}

export const EXPOSURE_RATING_OPTIONS: readonly {
  id: ExposureRating;
  label: string;
  note: string;
}[] = [
  { id: "box", label: "标准 (Box)", note: "按额定感光度准确测光冲洗" },
  { id: "over_2_3", label: "过曝 +2/3", note: "降 ISO 过曝 2/3 档，拉回高光、提亮暗部质感" },
  { id: "over_1", label: "过曝 +1", note: "负片经典过曝 1 档定调，肤色与高光更柔滑" },
];

export const PROCESS_MODE_OPTIONS: readonly {
  id: ProcessMode;
  label: string;
  note: string;
}[] = [
  { id: "normal", label: "标准 (N)", note: "标准药水时长显影 · 原生反差与颗粒" },
  { id: "push_1", label: "迫冲 +1", note: "延长显影 +1 档 · 反差更硬、银盐颗粒略显" },
  { id: "push_2", label: "迫冲 +2", note: "强迫显影 +2 档 · 浓郁阴影与粗犷胶片颗粒" },
];

export const DIFFUSION_FILTER_OPTIONS: readonly {
  id: DiffusionFilterId;
  label: string;
  note: string;
}[] = [
  { id: "none", label: "无柔光", note: "忠实保留 Leica ASPH 锐利反差" },
  { id: "bpm_1_8", label: "黑柔 1/8", note: "高光微晕散、保持暗部扎实不发灰" },
  { id: "bpm_1_4", label: "黑柔 1/4", note: "明显夜灯柔焦光晕 · 适合人像与街灯" },
];

export const COLOR_TEMP_FILTER_OPTIONS: readonly {
  id: ColorTempFilterId;
  label: string;
  note: string;
}[] = [
  { id: "none", label: "无滤镜", note: "默认沿用机身实拍白平衡（As-Shot），稳妥出片" },
  { id: "80a", label: "80A", note: "强效蓝滤镜 · 校正日光卷在室内钨丝灯下的暖黄偏色" },
  { id: "80b", label: "80B", note: "温和蓝滤镜 · 适度中和暖光室内黄调" },
  { id: "85", label: "85", note: "日光暖滤镜 · 让 500T / 800T 灯光卷在户外不泛冷蓝" },
  { id: "85b", label: "85B", note: "强效暖滤镜 · 灯光卷户外日光经典矫正" },
];

export interface LensFilterParams {
  diffusion: DiffusionFilterId;
  color_temp: ColorTempFilterId;
}

export interface DarkroomParams {
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  lens_filter: LensFilterParams;
  exposure_ev: number;
}

export interface FrameRecord {
  id: string;
  roll_id: string;
  frame_index: number;
  frame_number: string;
  original_filename: string;
  camera_model: string;
  lens_model: string;
  lens_code_6bit: string;
  shutter_speed: string;
  aperture: string;
  iso: number;
  captured_at: string;
  width: number;
  height: number;
  selected_for_print: boolean;
  params: DarkroomParams;
  status: FrameStatus;
  render_generation: number;
  border_35mm_status: string;
  latent_url: string | null;
  latent_thumb_url: string | null;
  contact_url: string | null;
  contact_thumb_url: string | null;
  print_url: string | null;
  print_dirty: boolean;
  last_compute_seconds: number | null;
  last_error: string | null;
  developing_message?: string;
}

export interface RollSummary {
  id: string;
  slug: string;
  title: string;
  default_stock: StockId;
  raw_purged: boolean;
  created_at: string;
  total_frames: number;
  max_frames: number;
  is_full: boolean;
  selected_count: number;
  latent_count: number;
  contact_ready_count: number;
  print_ready_count: number;
  preview_urls: string[];
}

export interface RollDetail extends RollSummary {
  frames: FrameRecord[];
}

export interface PrintsZipTicketResponse {
  ticket: string;
  expires_in: number;
  download_url: string;
}

export interface UploadInitResponse {
  status: "created" | "resumed" | "duplicate";
  session_id: string | null;
  frame_id: string | NoneOrStr;
  target_roll_id: string;
  target_roll_title: string;
  frame_number: string | null;
  chunk_size: number;
  total_chunks: number;
  uploaded_chunks: number[];
}

type NoneOrStr = string | null;

export interface UploadProgress {
  fileIndex: number;
  totalFiles: number;
  filename: string;
  chunkIndex: number;
  totalChunks: number;
  statusLabel: string;
}

export interface ModalStatusResponse {
  health_state: ModalHealthState;
  active_containers: number;
  max_containers: number;
  billing_month: string;
  monthly_budget_usd: number;
  estimated_used_usd: number;
  calibrated_used_usd: number;
  remaining_usd: number;
  warn_80_triggered: boolean;
  halted_90_triggered: boolean;
  circuit_breaker_unlocked: boolean;
  queue_halted?: boolean;
  halt_reason?: string | null;
  contact_count_month: number;
  print_count_month: number;
  avg_cost_per_print_usd: number;
  billing_dashboard_url?: string;
  last_probe_at: string | null;
  last_probe_latency_ms: number | null;
  last_telemetry: {
    job_id: string;
    hardware_profile: string;
    compute_seconds: number;
    cold_start_seconds: number;
    output_mode: "contact" | "print";
  } | null;
}

export interface StorageStatusResponse {
  data_root: string;
  total_gb: number;
  free_gb: number;
  min_free_gb: number;
  low_disk_halted: boolean;
}
