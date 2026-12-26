/**
 * Thin compatibility wrapper delegating strictly to SSOT `shared/film_rebate_specs.json`
 * via `frontend/src/components/film/filmRebateSpec.ts` (ADR-047).
 */

import { StockId, StockMeta } from "../types/api";
import {
  getFilmBaseHex,
  getFilmRebateSpec,
  parseAuthenticFrameNumber,
  rgbTupleToHex,
} from "../components/film/filmRebateSpec";

export interface RebateStyle {
  family: string;
  color: string;
  rgb: string;
  topLabel: string;
  arrowSymbol: string;
}

export function getRebateStyle(stockId?: StockId | null): RebateStyle {
  const spec = getFilmRebateSpec(stockId);
  return {
    family: spec.family,
    color: rgbTupleToHex(spec.text_rgb),
    rgb: `${spec.text_rgb[0]}, ${spec.text_rgb[1]}, ${spec.text_rgb[2]}`,
    topLabel: spec.top_text,
    arrowSymbol:
      spec.arrow_style === "fuji_pentagon"
        ? "▷"
        : spec.arrow_style === "kodak_under_arrow"
          ? "→"
          : "",
  };
}

export function getFilmBaseColor(meta: StockMeta | null): string {
  return getFilmBaseHex(meta?.id ?? null);
}

export function parseFrameNumberParts(
  frameNumber: string | null | undefined,
  fallbackIndex: number
): { plain: string; half: string; main: string; numeric: number } {
  return parseAuthenticFrameNumber(frameNumber, fallbackIndex);
}
