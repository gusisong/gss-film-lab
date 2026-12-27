import { CSSProperties } from "react";
import { FrameRecord, getStockMeta } from "../../types/api";
import { isImageDecoded, markImageDecoded } from "../../utils/imagePreload";
import { ChinaRedSlash } from "../ChinaRedSlash";
import { DevelopingOverlay } from "../DevelopingOverlay";
import {
  REBATE_GEOMETRY,
  getFilmRebateSpec,
  rgbTupleToHex,
} from "../film/filmRebateSpec";
import {
  PerforationPatternDefs,
  RebateFrameMarkingsSvg,
} from "../film/FilmRebateSvgParts";
import { StripSlot } from "./loupeStripGeometry";

interface IsoFilmStripSvgProps {
  stripSlots: StripSlot[];
  stripIdx: number;
  activeStripIndex: number;
  activeOffset: number;
  variant: "table" | "mag";
  isUnexposed: boolean;
  activeFrame: FrameRecord | null;
  isComparingAB: boolean;
  canCompareAB: boolean;
  activeBaselineUrl: string | null;
  activeLivePreviewUrl?: string | null;
  setStripElement: (el: HTMLDivElement | null) => void;
  onSelectSlot: (stripIdx: number, slotNumber: number, offset: number) => void;
  onDecoded: () => void;
}

/**
 * Zero-<mask> SSOT ISO 1007 / SMPTE 93 celluloid film strip renderer (ADR-047).
 * Uses exact shared physical mm geometry, KS/BH D50 beveled perforations,
 * brand-specific typography, dynamic DX/Keykode barcodes, halation glow,
 * and restrained per-frame micro-dust — 100% unified with Z-4 24MP Inspect & backend export.
 */
export function IsoFilmStripSvg({
  stripSlots,
  stripIdx,
  activeStripIndex,
  activeOffset,
  variant,
  isUnexposed,
  activeFrame,
  isComparingAB,
  canCompareAB,
  activeBaselineUrl,
  activeLivePreviewUrl = null,
  setStripElement,
  onSelectSlot,
  onDecoded,
}: IsoFilmStripSvgProps) {
  const isMag = variant === "mag";
  const rowFirstFrame = stripSlots.find((s) => s.frame !== null)?.frame ?? null;
  const stockId = !isUnexposed && rowFirstFrame ? rowFirstFrame.params.stock : "unexposed_black";
  const meta = !isUnexposed && rowFirstFrame ? getStockMeta(rowFirstFrame.params.stock) : null;
  const isSlide = meta?.category === "positive";
  const stripSpec = getFilmRebateSpec(stockId);

  const slotCount = Math.max(1, stripSlots.length);
  const slotWidthMm = REBATE_GEOMETRY.slot_width_mm;
  const stripHeightMm = REBATE_GEOMETRY.strip_height_mm;
  const stripWidthMm = slotCount * slotWidthMm;

  const perfPatId = `iso-perf-pat-${variant}-${stripIdx}`;
  const perfGradId = `iso-perf-grad-${variant}-${stripIdx}`;
  const glowFilterId = `iso-rebate-glow-${variant}-${stripIdx}`;
  const isNearbyStrip = Math.abs(stripIdx - activeStripIndex) <= 1;
  const baseFill = rgbTupleToHex(stripSpec.base_rgb);

  // Split non-CUT slots into contiguous celluloid runs so CUT slots render as real physical scissors gaps
  const filmSegments: Array<{ startIdx: number; endIdx: number }> = [];
  let segStart: number | null = null;
  stripSlots.forEach((slot, idx) => {
    if (slot.frame !== null) {
      if (segStart === null) segStart = idx;
    } else if (segStart !== null) {
      filmSegments.push({ startIdx: segStart, endIdx: idx - 1 });
      segStart = null;
    }
  });
  if (segStart !== null) {
    filmSegments.push({ startIdx: segStart, endIdx: stripSlots.length - 1 });
  }

  return (
    <div
      ref={setStripElement}
      className={`iso-film-strip ${isSlide ? "is-slide" : "is-negative"} ${
        isNearbyStrip ? "is-nearby-strip" : ""
      }`}
      style={
        {
          "--slot-count": slotCount,
          "--rebate-color": rgbTupleToHex(stripSpec.text_rgb),
          "--rebate-rgb": `${stripSpec.text_rgb[0]}, ${stripSpec.text_rgb[1]}, ${stripSpec.text_rgb[2]}`,
        } as CSSProperties
      }
    >
      <svg
        className="iso-strip-base-svg"
        viewBox={`0 0 ${stripWidthMm} ${stripHeightMm}`}
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        <defs>
          <PerforationPatternDefs
            patternId={perfPatId}
            gradId={perfGradId}
            perfType={stripSpec.perf_type}
            spec={stripSpec}
          />
          {stripSpec.glow_alpha > 0.01 && (
            <filter id={glowFilterId} x="-6%" y="-20%" width="112%" height="140%">
              <feGaussianBlur in="SourceGraphic" stdDeviation="0.085" result="blur" />
              <feComponentTransfer in="blur" result="dimBlur">
                <feFuncA type="linear" slope={stripSpec.glow_alpha.toFixed(2)} />
              </feComponentTransfer>
              <feMerge>
                <feMergeNode in="dimBlur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          )}
        </defs>

        {filmSegments.map((seg) => {
          const segX = seg.startIdx * slotWidthMm;
          const segW = (seg.endIdx - seg.startIdx + 1) * slotWidthMm;
          return (
            <g key={`seg-${variant}-${stripIdx}-${seg.startIdx}`}>
              <rect
                x={segX}
                y={0}
                width={segW}
                height={stripHeightMm}
                rx={0.28}
                fill={baseFill}
              />
              <rect
                x={segX}
                y={0}
                width={segW}
                height={5.4}
                fill={`url(#${perfPatId})`}
              />
              <rect
                x={segX}
                y={stripHeightMm - 5.4}
                width={segW}
                height={5.4}
                fill={`url(#${perfPatId})`}
              />
            </g>
          );
        })}

        {stripSlots.map((slot, offset) => {
          const frame = slot.frame;
          if (!frame) return null;
          const hideSlotRebate =
            isUnexposed || frame.status === "uploading" || frame.status === "latent_ready";
          if (hideSlotRebate) return null;
          const slotSpec = getFilmRebateSpec(frame.params.stock);
          return (
            <RebateFrameMarkingsSvg
              key={`reb-${variant}-${frame.id}`}
              spec={slotSpec}
              frameNumber={frame.frame_number}
              fallbackIndex={slot.slotNumber}
              seed={frame.id}
              xOffsetMm={offset * slotWidthMm}
              glowFilterId={slotSpec.glow_alpha > 0.01 ? glowFilterId : undefined}
            />
          );
        })}
      </svg>

      <div className="iso-slots-track">
        {stripSlots.map((slot, offset) => {
          const frame = slot.frame;
          const isFocused = stripIdx === activeStripIndex && offset === activeOffset;

          if (!frame) {
            return (
              <div
                key={`cut-${variant}-${slot.slotNumber}`}
                className="iso-frame-bay is-cutout-gap"
                aria-hidden="true"
              />
            );
          }

          const isCulled = !frame.selected_for_print;
          const isReDeveloping =
            frame.status === "uploading" ||
            frame.status === "latent_ready" ||
            frame.status === "contact_queued";
          const baselineUrl =
            activeFrame?.id === frame.id && isComparingAB && canCompareAB
              ? activeBaselineUrl
              : null;
          const livePreviewUrl =
            activeFrame?.id === frame.id && !isComparingAB && activeLivePreviewUrl
              ? activeLivePreviewUrl
              : null;
          const thumbUrl = isReDeveloping
            ? frame.latent_thumb_url ?? frame.latent_url ?? ""
            : frame.contact_thumb_url ?? frame.latent_thumb_url ?? "";
          const hiResUrl =
            baselineUrl ??
            livePreviewUrl ??
            (isReDeveloping
              ? frame.latent_url ?? frame.contact_url ?? ""
              : frame.contact_url ?? frame.latent_url ?? "");
          const hasDistinctBase = Boolean(thumbUrl && hiResUrl && thumbUrl !== hiResUrl);
          const shouldMountHiRes =
            Boolean(hiResUrl) &&
            (isFocused ||
              (stripIdx === activeStripIndex && Math.abs(offset - activeOffset) <= 1) ||
              Boolean(baselineUrl) ||
              Boolean(livePreviewUrl) ||
              isImageDecoded(hiResUrl));
          const hiResReady = Boolean(baselineUrl) || Boolean(livePreviewUrl) || isImageDecoded(hiResUrl);
          const isQueued = frame.status === "contact_queued" || frame.status === "print_queued";
          const isPortrait = frame.height > frame.width;

          const markDecoded = (el: HTMLImageElement | null, url: string) => {
            if (!el || isImageDecoded(url)) return;
            const commit = () => {
              if (isImageDecoded(url)) return;
              markImageDecoded(url);
              onDecoded();
            };
            if (typeof el.decode === "function") {
              el.decode().catch(() => undefined).finally(commit);
            } else {
              commit();
            }
          };

          return (
            <div
              key={`${variant}-${frame.id}`}
              className={`iso-frame-bay ${isSlide ? "is-slide" : "is-negative"} ${
                isFocused ? "is-focused" : ""
              }`}
            >
              <button
                type="button"
                tabIndex={isMag ? -1 : 0}
                className={`celluloid-picture-window ${isCulled ? "culled" : ""}`}
                onClick={
                  isMag
                    ? undefined
                    : () => {
                        if (stripIdx !== activeStripIndex || offset !== activeOffset) {
                          onSelectSlot(stripIdx, slot.slotNumber, offset);
                        }
                      }
                }
                aria-label={isMag ? undefined : `FRAME ${frame.frame_number}`}
              >
                {hasDistinctBase ? (
                  <>
                    <img
                      src={thumbUrl}
                      alt={isMag ? "" : frame.original_filename}
                      className={`celluloid-photo celluloid-photo-base ${
                        isPortrait ? "is-portrait-ccw" : ""
                      } ${isReDeveloping ? "is-latent-preview" : ""}`}
                      draggable={false}
                    />
                    {shouldMountHiRes && (
                      <img
                        ref={(el) => {
                          if (el && el.complete && el.naturalWidth > 0 && !hiResReady) {
                            markDecoded(el, hiResUrl);
                          }
                        }}
                        src={hiResUrl}
                        alt=""
                        aria-hidden="true"
                        className={`celluloid-photo celluloid-photo-hires ${
                          isPortrait ? "is-portrait-ccw" : ""
                        } ${isReDeveloping ? "is-latent-preview" : ""} ${
                          hiResReady ? "is-loaded" : ""
                        }`}
                        fetchPriority={isFocused ? "high" : "auto"}
                        decoding="async"
                        draggable={false}
                        onLoad={(e) => markDecoded(e.currentTarget, hiResUrl)}
                      />
                    )}
                  </>
                ) : hiResUrl || thumbUrl ? (
                  <img
                    src={hiResUrl || thumbUrl}
                    alt={isMag ? "" : frame.original_filename}
                    className={`celluloid-photo ${isPortrait ? "is-portrait-ccw" : ""} ${
                      isReDeveloping ? "is-latent-preview" : ""
                    }`}
                    decoding="async"
                    draggable={false}
                  />
                ) : null}
                {isCulled && <ChinaRedSlash />}
                {isQueued && (
                  <DevelopingOverlay
                    message={`${getStockMeta(frame.params.stock).processLabel} · DEV`}
                  />
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
