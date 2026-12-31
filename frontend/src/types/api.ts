/**
 * Strictly locked domain types & RESTful API v1 contract (docs/PRD.md §2, §6 & Stage 1/2 baseline).
 */

import stockCatalogJson from "../../../shared/stock_catalog.json";
import outputMediaCatalogJson from "../../../shared/output_media_catalog.json";
import opticalFiltersCatalogJson from "../../../shared/optical_filters_catalog.json";

export type StockId =
  | "fuji_provia_100f"
  | "fuji_velvia_50"
  | "fuji_astia_100f"
  | "kodak_ektachrome_e100"
  | "kodak_kodachrome_64"
  | "kodak_portra_400"
  | "kodak_ektar_100"
  | "kodak_kodacolor_100"
  | "kodak_gold_200"
  | "kodak_ultramax_400"
  | "kodak_aerocolor_iv_2460"
  | "fuji_pro_160ns"
  | "fuji_pro_400h"
  | "fuji_reala_ace"
  | "fuji_superia_xtra_400"
  | "fuji_c200"
  | "harman_phoenix_200"
  | "kodak_vision3_250d"
  | "kodak_vision3_500t"
  | "kodak_verita_200d"
  | "cinestill_400d"
  | "cinestill_800t"
  | "ilford_fp4_plus"
  | "ilford_hp5_plus"
  | "ilford_delta_3200"
  | "kodak_tmax_100"
  | "kodak_trix_400"
  | "kodak_double_x_5222"
  | "fuji_acros_100_ii";

export type OutputMediumId =
  | "direct_view"
  | "lab_scan"
  | "digital_output"
  | "endura_premier"
  | "crystal_archive"
  | "ektacolor_edge"
  | "vision_2383"
  | "vision_2393"
  | "eterna_cp"
  | "vc_bw_multigrade";

export type ExposureRating = "box" | "over_2_3" | "over_1";
export type ProcessMode = "normal" | "push_1" | "push_2";
export type DiffusionFilterId = "none" | "bpm_1_8" | "bpm_1_4";
export type ColorTempFilterId = "none" | "80a" | "80b" | "85" | "85b";
export type BwContrastFilterId = "none" | "y8" | "g11" | "o15" | "o21" | "r25" | "r29";
export type BorderMode = "35mm" | "paper" | "none";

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
  upstreamName: string;
  category: "positive" | "negative";
  brand: "fuji" | "kodak" | "cinestill" | "ilford" | "harman";
  isBw: boolean;
  isCinema: boolean;
  isTungsten: boolean;
  isRespooled: boolean;
  drawerGroup: "C-41" | "E-6" | "CINE" | "B&W";
  drawerOrder: number;
  emulsionCode?: string;
  processLabel: "E-6" | "K-14" | "C-41" | "ECN-2" | "B&W";
  edgeMark: string;
  badgeVar: string;
  canisterImage: string;
  canisterThumbImage: string;
  shortNote: string;
  supportsOverexposureRating: boolean;
  supportsPushProcess: boolean;
  supportsColorTempFilter: boolean;
  defaultOutputMedium: OutputMediumId;
}

export const CANISTER_ASSET_VERSION = "2";
export const UNEXPOSED_CANISTER_IMAGE = `/canisters/unexposed_black.png?v=${CANISTER_ASSET_VERSION}`;
export const UNEXPOSED_CANISTER_THUMB = `/canisters/thumbs/unexposed_black.webp?v=${CANISTER_ASSET_VERSION}`;

interface RawStockCatalogEntry {
  id: string;
  display_name: string;
  short_name: string;
  upstream_name: string;
  category: string;
  process_group: string;
  drawer_group: string;
  drawer_order: number;
  brand: string;
  is_bw: boolean;
  is_cinema: boolean;
  is_tungsten: boolean;
  is_respooled: boolean;
  process_label: string;
  edge_mark: string;
  badge_var: string;
  short_note: string;
  supports_overexposure_rating: boolean;
  supports_push_process: boolean;
  supports_color_temp_filter: boolean;
  default_output_medium: string;
  emulsion_code?: string;
}

// Single source of truth loaded from shared/stock_catalog.json (ADR-045).
export const STOCK_CATALOG: readonly StockMeta[] = (
  stockCatalogJson as readonly RawStockCatalogEntry[]
).map((entry) => ({
  id: entry.id as StockId,
  displayName: entry.display_name,
  shortName: entry.short_name,
  upstreamName: entry.upstream_name,
  category: entry.category as "positive" | "negative",
  brand: entry.brand as StockMeta["brand"],
  isBw: entry.is_bw,
  isCinema: entry.is_cinema,
  isTungsten: entry.is_tungsten,
  isRespooled: entry.is_respooled,
  drawerGroup: entry.drawer_group as StockMeta["drawerGroup"],
  drawerOrder: entry.drawer_order,
  ...(entry.emulsion_code ? { emulsionCode: entry.emulsion_code } : {}),
  processLabel: entry.process_label as StockMeta["processLabel"],
  edgeMark: entry.edge_mark,
  badgeVar: entry.badge_var,
  canisterImage: `/canisters/${entry.id}.png?v=${CANISTER_ASSET_VERSION}`,
  canisterThumbImage: `/canisters/thumbs/${entry.id}.webp?v=${CANISTER_ASSET_VERSION}`,
  shortNote: entry.short_note,
  supportsOverexposureRating: entry.supports_overexposure_rating,
  supportsPushProcess: entry.supports_push_process,
  supportsColorTempFilter: entry.supports_color_temp_filter,
  defaultOutputMedium: entry.default_output_medium as OutputMediumId,
}));

const DEFAULT_STOCK_META: StockMeta =
  STOCK_CATALOG.find((s) => s.id === "kodak_portra_400") ?? STOCK_CATALOG[0];

export function getStockMeta(stock: StockId): StockMeta {
  return STOCK_CATALOG.find((s) => s.id === stock) ?? DEFAULT_STOCK_META;
}

export interface OutputMediumMeta {
  id: OutputMediumId;
  displayName: string;
  shortLabel: string;
  vogelMedium: string;
  printOrPaperId: string;
  allowedProcesses: readonly string[];
  supportsHdr: boolean;
}

interface RawOutputMediumEntry {
  id: string;
  display_name: string;
  short_label: string;
  vogel_medium: string;
  print_or_paper_id?: string;
  allowed_processes: string[];
  supports_hdr?: boolean;
}

export const OUTPUT_MEDIA_CATALOG: readonly OutputMediumMeta[] = (
  outputMediaCatalogJson as readonly RawOutputMediumEntry[]
).map((entry) => ({
  id: entry.id as OutputMediumId,
  displayName: entry.display_name,
  shortLabel: entry.short_label,
  vogelMedium: entry.vogel_medium,
  printOrPaperId: entry.print_or_paper_id ?? "",
  allowedProcesses: entry.allowed_processes,
  supportsHdr: Boolean(entry.supports_hdr),
}));

export function getOutputMediumMeta(id: OutputMediumId): OutputMediumMeta {
  return (
    OUTPUT_MEDIA_CATALOG.find((m) => m.id === id) ??
    OUTPUT_MEDIA_CATALOG.find((m) => m.id === "lab_scan") ??
    OUTPUT_MEDIA_CATALOG[0]
  );
}

export function getOutputMediaForStock(stockId: StockId): readonly OutputMediumMeta[] {
  const stock = getStockMeta(stockId);
  return OUTPUT_MEDIA_CATALOG.filter((m) => m.allowedProcesses.includes(stock.processLabel));
}

export function resolveOutputMediumForStock(
  stockId: StockId,
  medium?: OutputMediumId | null
): OutputMediumId {
  const stock = getStockMeta(stockId);
  if (medium) {
    const candidate = OUTPUT_MEDIA_CATALOG.find((m) => m.id === medium);
    if (candidate && candidate.allowedProcesses.includes(stock.processLabel)) {
      return candidate.id;
    }
  }
  return stock.defaultOutputMedium;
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
      ...(meta.isBw && params.lens_filter.bw_contrast
        ? { bw_contrast: params.lens_filter.bw_contrast }
        : {}),
    },
    exposure_ev: Math.round(params.exposure_ev * 100) / 100,
    ...(typeof params.auto_exposure === "boolean"
      ? { auto_exposure: params.auto_exposure }
      : {}),
    ...(params.output_medium ? { output_medium: params.output_medium } : {}),
  };
}

export const EXPOSURE_RATING_OPTIONS: readonly {
  id: ExposureRating;
  label: string;
  note: string;
}[] = [
  { id: "box", label: "0", note: "EI BOX" },
  { id: "over_2_3", label: "+⅔", note: "EI +2/3" },
  { id: "over_1", label: "+1", note: "EI +1" },
];

export const PROCESS_MODE_OPTIONS: readonly {
  id: ProcessMode;
  label: string;
  note: string;
}[] = [
  { id: "normal", label: "N", note: "STD" },
  { id: "push_1", label: "+1", note: "PUSH +1" },
  { id: "push_2", label: "+2", note: "PUSH +2" },
];

export const DIFFUSION_FILTER_OPTIONS: readonly {
  id: DiffusionFilterId;
  label: string;
  note: string;
}[] = [
  { id: "none", label: "OFF", note: "BPM OFF" },
  { id: "bpm_1_8", label: "1/8", note: "BPM 1/8" },
  { id: "bpm_1_4", label: "1/4", note: "BPM 1/4" },
];

export const COLOR_TEMP_FILTER_OPTIONS: readonly {
  id: ColorTempFilterId;
  label: string;
  note: string;
}[] = [
  { id: "none", label: "AS", note: "AS-SHOT" },
  { id: "80a", label: "80A", note: "80A" },
  { id: "80b", label: "80B", note: "80B" },
  { id: "85", label: "85", note: "85" },
  { id: "85b", label: "85B", note: "85B" },
];

export const BW_CONTRAST_FILTER_OPTIONS: readonly {
  id: BwContrastFilterId;
  label: string;
  note: string;
}[] = (
  opticalFiltersCatalogJson.bw_contrast as readonly {
    id: string;
    label: string;
  }[]
).map((entry) => ({
  id: entry.id as BwContrastFilterId,
  label: entry.id === "none" ? "OFF" : entry.label,
  note: entry.id === "none" ? "NONE" : entry.label,
}));

export interface LensFilterParams {
  diffusion: DiffusionFilterId;
  color_temp: ColorTempFilterId;
  bw_contrast?: BwContrastFilterId;
}

export interface DarkroomParams {
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  lens_filter: LensFilterParams;
  exposure_ev: number;
  auto_exposure?: boolean;
  output_medium?: OutputMediumId | null;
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
  baseline_contact_url?: string | null;
  linear_proxy_url?: string | null;
  as_shot_kelvin?: number | null;
  hdr_gainmap_enabled?: boolean;
  ai_caption?: string | null;
  is_adjusted?: boolean;
  print_url: string | null;
  print_dirty: boolean;
  immich_paper_enabled?: boolean;
  immich_35mm_enabled?: boolean;
  last_compute_seconds: number | null;
  last_error: string | null;
  developing_message?: string;
}

export const EV_THIRD_STOP_TICKS: readonly number[] = [
  -2.0, -1.7, -1.3, -1.0, -0.7, -0.3, 0.0, 0.3, 0.7, 1.0, 1.3, 1.7, 2.0,
];

export const DEFAULT_EV_BRACKET_STOPS: readonly number[] = [
  -1.0, -0.7, -0.3, 0.3, 0.7, 1.0,
];

export function isFrameParamsAdjusted(params: DarkroomParams): boolean {
  return (
    Math.abs(params.exposure_ev) >= 0.05 ||
    params.lens_filter.diffusion !== "none" ||
    params.lens_filter.color_temp !== "none" ||
    (params.lens_filter.bw_contrast ?? "none") !== "none"
  );
}

export function isFrameAdjusted(frame: FrameRecord): boolean {
  if (typeof frame.is_adjusted === "boolean") {
    return frame.is_adjusted;
  }
  return isFrameParamsAdjusted(frame.params);
}

export interface EvBracketVariantResult {
  exposure_ev: number;
  diffusion: DiffusionFilterId;
  is_baseline: boolean;
  variant_key: string;
  image_url: string;
  cached: boolean;
  compute_seconds: number;
}

export interface EvBracketResponse {
  frame_id: string;
  frame_number: string;
  stock: StockId;
  diffusion: DiffusionFilterId;
  width: number;
  height: number;
  variants: EvBracketVariantResult[];
}

export interface EvBracketApplyInput {
  exposure_ev: number;
  diffusion: DiffusionFilterId;
  variant_key?: string;
}

export interface RollSummary {
  id: string;
  slug: string;
  title: string;
  default_stock: StockId;
  output_medium?: OutputMediumId | null;
  stock_locked: boolean;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  auto_exposure?: boolean;
  auto_created: boolean;
  raw_purged: boolean;
  created_at: string;
  captured_at: string | null;
  sort_timestamp: string;
  year_month: string;
  total_frames: number;
  max_frames: number;
  is_full: boolean;
  selected_count: number;
  latent_count: number;
  developing_count: number;
  contact_ready_count: number;
  printing_count: number;
  print_ready_count: number;
  dirty_print_count?: number;
  preview_urls: string[];
  donor_shell?: RollDonorShellSummary | null;
}

export type ShellTier = "standard" | "uncommon" | "discontinued" | "chrome" | "grail";

export interface RollDonorShellSummary {
  peel_available: boolean;
  peeled: boolean;
  shell_id: string | null;
  dx_mismatch: boolean;
  peeled_at: string | null;
}

export interface DonorShellMeta {
  shell_id: string;
  display_name: string;
  short_name: string;
  brand: string;
  iso_dx: number | null;
  process_label: string;
  tier: ShellTier;
  is_bonus_asset: boolean;
  introduced_year: string;
  discontinued_year: string | null;
  status_badge: string;
  history_zh: string;
  wikipedia_title: string;
  badge_color: string;
  image_url: string | null;
  thumb_url: string | null;
}

export interface RollDonorShellInspectResponse {
  roll_id: string;
  roll_title: string;
  source_stock: StockId;
  peeled: boolean;
  dx_mismatch: boolean;
  peeled_at: string | null;
  shell: DonorShellMeta;
}

export interface PeelDonorShellResponse {
  roll: RollDetail;
  shell: DonorShellMeta;
  dx_mismatch: boolean;
  is_first_discovery: boolean;
  total_collected_count: number;
}

export interface ShellCollectionRollRef {
  roll_id: string | null;
  roll_title: string;
  source_stock: StockId;
  dx_mismatch: boolean;
  peeled_at: string;
}

export interface ShellCollectionEntry {
  shell_id: string;
  unlocked: boolean;
  count: number;
  dx_mismatch_count: number;
  first_peeled_at: string | null;
  latest_peeled_at: string | null;
  shell: DonorShellMeta;
  rolls: ShellCollectionRollRef[];
}

export interface ShellCollectionStatsResponse {
  total_available_shells: number;
  unlocked_shell_count: number;
  total_peeled_count: number;
  non_dx_mix_count: number;
  pending_bonus_shells: number;
  shells: ShellCollectionEntry[];
}

export type AiRecommendationTier = "primary" | "character" | "alternate";

export interface AiStockRecommendationItem {
  tier: AiRecommendationTier;
  stock_id: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  note_en: string;
  note_zh: string;
}

export interface AiFrameAdjustmentNote {
  frame_number: string;
  exposure_ev: number;
  diffusion: DiffusionFilterId;
  color_temp: ColorTempFilterId;
  reason_zh: string;
}

export interface AiMasterJournal {
  itinerary_and_light: string;
  exposure_assessment?: string;
  visual_notes: string;
  selection_logic: string;
  frame_notes?: AiFrameAdjustmentNote[];
}

export interface AiFrameCaptionItem {
  frame_number: string;
  caption_zh: string;
}

export interface AiFriendLetter {
  greeting: string;
  paragraphs: string[];
  closing: string;
  mentioned_frames?: string[];
}

export interface AiRollRecommendation {
  generated_at: string;
  provider_used: string;
  model_used: string;
  fallback_used: boolean;
  sheet_count: number;
  frame_count: number;
  master_journal?: AiMasterJournal | null;
  recommendations?: AiStockRecommendationItem[];
  letter?: AiFriendLetter | null;
  suggested_title?: string | null;
  frame_captions?: AiFrameCaptionItem[];
  stock_used?: string | null;
  output_medium_used?: string | null;
}

export interface RollDetail extends RollSummary {
  frames: FrameRecord[];
  ai_recommendation?: AiRollRecommendation | null;
}

export interface ArchiveStockStat {
  stock_id: StockId;
  display_name: string;
  short_name: string;
  roll_count: number;
  frame_count: number;
  print_count?: number;
  keeper_rate?: number;
}

export interface ArchiveApertureBucket {
  label: string;
  count: number;
}

export interface ArchiveLensTopStock {
  stock_id: StockId;
  short_name: string;
  frame_count: number;
}

export interface ArchiveLensStat {
  lens_key: string;
  lens_label: string;
  lens_code_6bit: string;
  frame_count: number;
  print_count: number;
  keeper_rate: number;
  aperture_histogram: ArchiveApertureBucket[];
  top_stocks: ArchiveLensTopStock[];
}

export interface ArchiveStatsResponse {
  valid_roll_count: number;
  total_frame_count: number;
  total_print_count?: number;
  overall_keeper_rate?: number;
  earliest_captured_at: string | null;
  latest_captured_at: string | null;
  stocks: ArchiveStockStat[];
  lenses?: ArchiveLensStat[];
}

export type ImmichEditionKind = "paper" | "35mm";

export interface ImmichLinkResponse {
  configured: boolean;
  status: "indexed" | "pending" | "unconfigured";
  album_url: string | null;
  asset_url: string | null;
  edition: BorderMode;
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

export interface TestStripItemInput {
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  tier?: string;
}

export interface TestStripVariantResult {
  tier: string;
  stock: StockId;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  variant_key: string;
  image_url: string;
  cached: boolean;
  compute_seconds: number;
}

export interface TestStripResponse {
  frame_id: string;
  frame_number: string;
  width: number;
  height: number;
  variants: TestStripVariantResult[];
}

export interface VaultRootRecord {
  id: string;
  label: string;
  writable: boolean;
  free_gb: number;
  total_gb: number;
}

export interface VaultBreadcrumb {
  label: string;
  relpath: string;
}

export interface VaultDirEntry {
  name: string;
  relpath: string;
  item_count: number;
  is_empty: boolean;
}

export interface VaultFileEntry {
  name: string;
  relpath: string;
  ext: string;
  size_bytes: number;
  mtime_ns: number;
  importable: boolean;
  unsupported_reason: string | null;
  camera_model: string;
  camera_label?: string;
  captured_at: string;
  capture_date?: string;
  sha256?: string | null;
  has_preview: boolean;
  thumb_url: string | null;
  preview_url: string | null;
  imported_in_roll: boolean;
  imported_in_other_roll: boolean;
}

export interface VaultCameraOption {
  id: string;
  label: string;
  count: number;
  importable: boolean;
}

export interface VaultBrowseResponse {
  root_id: string;
  root_label: string;
  writable: boolean;
  current_path: string;
  parent_path: string | null;
  breadcrumbs: VaultBreadcrumb[];
  dirs: VaultDirEntry[];
  files: VaultFileEntry[];
  cameras?: VaultCameraOption[];
  total_importable: number;
  total_unsupported: number;
}

export interface VaultTimelineDayGroup {
  date_key: string;
  files: VaultFileEntry[];
  importable_count: number;
  new_importable_count: number;
}

export interface VaultTimelineResponse {
  root_label: string;
  inbox_pending_count: number;
  archived_on_sync: number;
  duplicates_dropped_on_sync: number;
  total_files: number;
  total_importable: number;
  total_unsupported: number;
  cameras?: VaultCameraOption[];
  days: VaultTimelineDayGroup[];
}

export interface VaultImportItemResult {
  relpath: string;
  name: string;
  status: "imported" | "duplicate" | "rejected";
  frame_id: string | null;
  frame_number: string | null;
  target_roll_id: string | null;
  target_roll_title: string | null;
  hardlinked: boolean;
  reason: string | null;
}

export interface VaultImportResponse {
  imported: number;
  skipped_duplicates: number;
  rejected: number;
  hardlinked_count: number;
  target_roll_ids: string[];
  overflow_created: boolean;
  items: VaultImportItemResult[];
}

export type PushEventKey =
  | "roll_develop"
  | "roll_print"
  | "frame_print"
  | "ai_note"
  | "test_strip"
  | "system_alert";

export interface PushEventPreferences {
  roll_develop: boolean;
  roll_print: boolean;
  frame_print: boolean;
  ai_note: boolean;
  test_strip: boolean;
  system_alert: boolean;
}

export interface PushConfigResponse {
  enabled: boolean;
  vapid_public_key: string;
  subscription_count: number;
  default_preferences: PushEventPreferences;
}

export interface PushSubscriptionStatusResponse {
  subscribed: boolean;
  enabled: boolean;
  device_label: string;
  subscription_count: number;
  preferences: PushEventPreferences;
  last_success_at: string | null;
  last_error: string | null;
}

export interface PushTestResponse {
  attempted: number;
  delivered: number;
  expired_removed: number;
  errors: string[];
}

export type BackgroundJobKind = "ai_recommend" | "test_strip" | "vault_import" | "ev_bracket";
export type BackgroundJobStatus = "queued" | "running" | "succeeded" | "failed";

export interface BackgroundJobRecord<T = Record<string, unknown>> {
  id: string;
  kind: BackgroundJobKind;
  roll_id: string;
  frame_id: string | null;
  status: BackgroundJobStatus;
  progress_done: number;
  progress_total: number;
  result: T | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
}

export interface HdrConfig {
  hdr_specular_expand: number;
  hdr_headroom_stops: number;
  slide_hdr_output_default: boolean;
}

export interface ImmichStatusResponse {
  configured: boolean;
  reachable: boolean;
  server_version: string | null;
  library_id: string | null;
  album_configured: boolean;
  sync_ready: boolean;
  hdr_gainmap_supported?: boolean;
  granted_permissions: string[];
  missing_permissions: string[];
  error: string | null;
}

export interface ImmichBackfillResponse {
  total_frames: number;
  synced_frames: number;
  stacked_frames: number;
  skipped_unindexed: number;
  errors: number;
}

export interface OfflineFrameAsset {
  frame_id: string;
  frame_index: number;
  frame_number: string;
  render_generation: number;
  status: string;
  latent_url: string | null;
  contact_url: string | null;
  contact_thumb_url: string | null;
  baseline_contact_url: string | null;
  linear_proxy_url: string | null;
  estimated_bytes: number;
}

export interface RollOfflineManifestResponse {
  roll_id: string;
  roll_title: string;
  updated_at: string;
  total_frames: number;
  estimated_total_bytes: number;
  has_linear_proxies: boolean;
  frames: OfflineFrameAsset[];
  ai_recommendation: AiRollRecommendation | null;
}

export interface SyncRollRenameItem {
  roll_id: string;
  title: string;
}

export interface SyncRollRecipeItem {
  roll_id: string;
  stock: StockId;
  output_medium?: OutputMediumId | null;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  auto_exposure: boolean;
}

export interface SyncFrameSelectionItem {
  frame_id: string;
  selected_for_print: boolean;
}

export interface SyncFrameProofItem {
  frame_id: string;
  params: DarkroomParams;
  contact_jpeg_base64?: string;
  engine_commit?: string;
  calibration_version?: string;
  reset_baseline?: boolean;
}

export interface OfflineSyncBatchRequest {
  roll_renames: SyncRollRenameItem[];
  roll_recipes?: SyncRollRecipeItem[];
  frame_selections: SyncFrameSelectionItem[];
  frame_proofs: SyncFrameProofItem[];
  queue_24mp_frame_ids: string[];
}

export interface OfflineSyncBatchResponse {
  applied_renames: number;
  applied_roll_recipes?: number;
  applied_selections: number;
  applied_proofs: number;
  queued_24mp_jobs: string[];
  updated_roll_ids: string[];
  errors: string[];
}

export interface BootstrapResponse {
  rolls: RollSummary[];
  archive_stats: ArchiveStatsResponse;
  modal_status: ModalStatusResponse;
  storage_status: StorageStatusResponse;
  active_jobs: BackgroundJobRecord[];
}
