/**
 * Donor shell archive catalog (SSOT: shared/donor_shells_catalog.json, ADR-039/040/045).
 */

import donorShellsJson from "../../../shared/donor_shells_catalog.json";
import { DonorShellMeta, ShellTier, STOCK_CATALOG, StockId } from "../types/api";

// Derived from shared/stock_catalog.json SSOT.
export const RESPOOLED_STOCK_SET: ReadonlySet<StockId> = new Set<StockId>(
  STOCK_CATALOG.filter((s) => s.isRespooled).map((s) => s.id)
);

export interface DonorShellStaticDef {
  shellId: string;
  displayName: string;
  shortName: string;
  brand: string;
  isoDx: number;
  processLabel: "C-41" | "E-6" | "B&W" | "K-14";
  tier: ShellTier;
  isBonusAsset: boolean;
  introducedYear: string;
  discontinuedYear: string | null;
  statusBadge: string;
  historyZh: string;
  wikipediaTitle: string;
  badgeColor: string;
}

interface RawDonorShellEntry {
  shell_id: string;
  display_name: string;
  short_name: string;
  brand: string;
  iso_dx: number;
  process_label: string;
  tier: string;
  is_bonus_asset: boolean;
  introduced_year: string;
  discontinued_year: string | null;
  status_badge: string;
  history_zh: string;
  wikipedia_title: string;
  badge_color: string;
}

export const DONOR_SHELL_CATALOG_LIST: readonly DonorShellStaticDef[] = (
  donorShellsJson as readonly RawDonorShellEntry[]
).map((item) => ({
  shellId: item.shell_id,
  displayName: item.display_name,
  shortName: item.short_name,
  brand: item.brand,
  isoDx: item.iso_dx,
  processLabel: item.process_label as DonorShellStaticDef["processLabel"],
  tier: item.tier as ShellTier,
  isBonusAsset: item.is_bonus_asset,
  introducedYear: item.introduced_year,
  discontinuedYear: item.discontinued_year,
  statusBadge: item.status_badge,
  historyZh: item.history_zh,
  wikipediaTitle: item.wikipedia_title,
  badgeColor: item.badge_color,
}));

export const DONOR_SHELL_MAP: Readonly<Record<string, DonorShellStaticDef>> = Object.fromEntries(
  DONOR_SHELL_CATALOG_LIST.map((item) => [item.shellId, item])
);

export const SHIPPED_BONUS_SHELL_IDS: ReadonlySet<string> = new Set<string>([
  "agfa_vista_plus_200",
  "agfa_vista_plus_400",
  "fomapan_400_action",
  "fuji_industrial_100",
  "fuji_natura_1600",
  "fuji_neopan_400_presto",
  "fuji_superia_200",
  "fuji_superia_premium_400",
  "fuji_superia_venus_800",
  "ilford_pan_f_plus_50",
  "ilford_xp2_super_400",
  "kodak_bw400cn",
  "kodak_colorplus_200",
  "kodak_ektachrome_e100vs",
  "kodak_plus_x_125",
  "kodak_proimage_100",
  "lomo_color_100",
  "lomo_color_400",
  "lomo_color_800",
]);

export function getActiveDemoShellDefs(): readonly DonorShellStaticDef[] {
  return DONOR_SHELL_CATALOG_LIST.filter(
    (s) => !s.isBonusAsset || SHIPPED_BONUS_SHELL_IDS.has(s.shellId)
  );
}

export function getDonorShellImageUrl(shellId: string, isBonusAsset?: boolean): string {
  const def = DONOR_SHELL_MAP[shellId];
  const bonus = isBonusAsset ?? def?.isBonusAsset ?? false;
  return bonus
    ? `/canisters/shells/${shellId}.webp?v=2`
    : `/canisters/${shellId}.webp?v=2`;
}

export function getDonorShellThumbUrl(shellId: string, isBonusAsset?: boolean): string {
  const def = DONOR_SHELL_MAP[shellId];
  const bonus = isBonusAsset ?? def?.isBonusAsset ?? false;
  return bonus
    ? `/canisters/shells/thumbs/${shellId}.webp?v=2`
    : `/canisters/thumbs/${shellId}.webp?v=2`;
}

export function getDonorShellVisual(shellId: string): {
  imageUrl: string;
  thumbUrl: string;
  shortName: string;
  displayName: string;
  isoDx: number | null;
  badgeColor: string;
} {
  const def = DONOR_SHELL_MAP[shellId];
  if (!def) {
    return {
      imageUrl: `/canisters/${shellId}.webp?v=2`,
      thumbUrl: `/canisters/thumbs/${shellId}.webp?v=2`,
      shortName: shellId.replace(/_/g, " ").toUpperCase(),
      displayName: shellId.replace(/_/g, " "),
      isoDx: null,
      badgeColor: "#8E959E",
    };
  }
  return {
    imageUrl: getDonorShellImageUrl(def.shellId, def.isBonusAsset),
    thumbUrl: getDonorShellThumbUrl(def.shellId, def.isBonusAsset),
    shortName: def.shortName,
    displayName: def.displayName,
    isoDx: def.isoDx,
    badgeColor: def.badgeColor,
  };
}

export function toDonorShellMeta(def: DonorShellStaticDef): DonorShellMeta {
  return {
    shell_id: def.shellId,
    display_name: def.displayName,
    short_name: def.shortName,
    brand: def.brand,
    iso_dx: def.isoDx,
    process_label: def.processLabel,
    tier: def.tier,
    is_bonus_asset: def.isBonusAsset,
    introduced_year: def.introducedYear,
    discontinued_year: def.discontinuedYear,
    status_badge: def.statusBadge,
    history_zh: def.historyZh,
    wikipedia_title: def.wikipediaTitle,
    badge_color: def.badgeColor,
    image_url: getDonorShellImageUrl(def.shellId, def.isBonusAsset),
    thumb_url: getDonorShellThumbUrl(def.shellId, def.isBonusAsset),
  };
}
