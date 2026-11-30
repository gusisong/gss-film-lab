/**
 * Strictly locked domain types & RESTful API v1 contract (docs/PRD.md §2, §6).
 */

export type StockId =
  | "fuji_provia_100f"
  | "kodak_ektachrome_e100"
  | "fuji_velvia_50"
  | "kodak_portra_160"
  | "kodak_portra_400"
  | "kodak_ektar_100";

export type PaperId = "kodak_endura" | "fuji_crystal_archive" | "direct_scan";
export type HalationLevel = "off" | "light" | "standard";
export type GrainLevel = "off" | "fine" | "standard";

export type FrameStatus =
  | "uploading"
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
  badgeVar: string;
  shortNote: string;
}

export const STOCK_CATALOG: readonly StockMeta[] = [
  {
    id: "fuji_provia_100f",
    displayName: "Fuji Provia 100F",
    shortName: "Provia 100F",
    category: "positive",
    badgeVar: "var(--stock-provia)",
    shortNote: "中性通透 · D50 观片灯箱",
  },
  {
    id: "kodak_ektachrome_e100",
    displayName: "Kodak Ektachrome E100",
    shortName: "Ektachrome E100",
    category: "positive",
    badgeVar: "var(--stock-e100)",
    shortNote: "清冷高洁 · D50 观片灯箱",
  },
  {
    id: "fuji_velvia_50",
    displayName: "Fuji Velvia 50",
    shortName: "Velvia 50",
    category: "positive",
    badgeVar: "var(--stock-velvia50)",
    shortNote: "RVP 50 浓郁反差 · 风景反转",
  },
  {
    id: "kodak_portra_160",
    displayName: "Kodak Portra 160",
    shortName: "Portra 160",
    category: "negative",
    badgeVar: "var(--stock-portra160)",
    shortNote: "暖金肤色 · 日常主力负片",
  },
  {
    id: "kodak_portra_400",
    displayName: "Kodak Portra 400",
    shortName: "Portra 400",
    category: "negative",
    badgeVar: "var(--stock-portra400)",
    shortNote: "琥珀宽容 · 全天候负片",
  },
  {
    id: "kodak_ektar_100",
    displayName: "Kodak Ektar 100",
    shortName: "Ektar 100",
    category: "negative",
    badgeVar: "var(--stock-ektar100)",
    shortNote: "红金饱和 · 极细颗粒负片",
  },
] as const;

export const PAPER_CATALOG: readonly {
  id: PaperId;
  displayName: string;
  shortNote: string;
}[] = [
  { id: "kodak_endura", displayName: "Kodak Endura", shortNote: "暖调醇厚 RA-4 相纸" },
  {
    id: "fuji_crystal_archive",
    displayName: "Fuji Crystal Archive",
    shortNote: "清丽通透日系相纸",
  },
  { id: "direct_scan", displayName: "Direct Scan（底扫直出）", shortNote: "跳过相纸放大" },
] as const;

export function getStockMeta(stock: StockId): StockMeta {
  return STOCK_CATALOG.find((s) => s.id === stock) ?? STOCK_CATALOG[3];
}

export function isPositiveStock(stock: StockId): boolean {
  return getStockMeta(stock).category === "positive";
}

export interface DarkroomParams {
  stock: StockId;
  exposure_ev: number;
  temp_shift: number;
  tint_shift: number;
  halation: HalationLevel;
  grain: GrainLevel;
  paper: PaperId;
}

export interface FrameRecord {
  id: string;
  roll_id: string;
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
  contact_url: string;
  print_url: string | null;
  print_dirty: boolean;
  status: FrameStatus;
  developing_message?: string;
  last_compute_seconds?: number;
}

export interface RollSummary {
  id: string;
  slug: string;
  title: string;
  default_stock: StockId;
  default_paper: PaperId;
  created_at: string;
  total_frames: number;
  selected_count: number;
  contact_ready_count: number;
  print_ready_count: number;
  preview_urls: string[];
}

export interface RollDetail extends RollSummary {
  frames: FrameRecord[];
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
  contact_count_month: number;
  print_count_month: number;
  avg_cost_per_print_usd: number;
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
