import { CSSProperties } from "react";
import { getFilmBaseColor, getRebateStyle, parseFrameNumberParts } from "../../config/rebateStyles";
import { FrameRecord, getStockMeta } from "../../types/api";
import { isImageDecoded, markImageDecoded } from "../../utils/imagePreload";
import { ChinaRedSlash } from "../ChinaRedSlash";
import { DevelopingOverlay } from "../DevelopingOverlay";
import {
  ISO_PERF_BOTTOM_Y_MM,
  ISO_PERF_HEIGHT_MM,
  ISO_PERF_PITCH_MM,
  ISO_PERF_RADIUS_MM,
  ISO_PERF_TOP_Y_MM,
  ISO_PERF_WIDTH_MM,
  ISO_SLOT_WIDTH_MM,
  ISO_STRIP_HEIGHT_MM,
  StripSlot,
} from "./loupeStripGeometry";

function SparseDxTicks() {
  return (
    <svg className="iso-dx-ticks" viewBox="0 0 28 6" aria-hidden="true">
      <rect x="0" y="1" width="1.2" height="4" />
      <rect x="3.5" y="1" width="2.2" height="4" />
      <rect x="8.2" y="1" width="1.2" height="4" />
      <rect x="12" y="1" width="1.2" height="4" />
      <rect x="16.5" y="1" width="2.4" height="4" />
      <rect x="22" y="1" width="1.2" height="4" />
    </svg>
  );
}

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
  setStripElement: (el: HTMLDivElement | null) => void;
  onSelectSlot: (stripIdx: number, slotNumber: number, offset: number) => void;
  onDecoded: () => void;
}

/**
 * Zero-<mask> ISO 1007 celluloid film strip renderer with backlit KS perforations,
 * contiguous film runs around CUT scissors gaps, and shared tabletop/magnifier layers.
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
  setStripElement,
  onSelectSlot,
  onDecoded,
}: IsoFilmStripSvgProps) {
  const isMag = variant === "mag";
  const rowFirstFrame = stripSlots.find((s) => s.frame !== null)?.frame ?? null;
  const meta = !isUnexposed && rowFirstFrame ? getStockMeta(rowFirstFrame.params.stock) : null;
  const isSlide = meta?.category === "positive";
  const stripStyle = getRebateStyle(isUnexposed ? null : rowFirstFrame?.params.stock ?? null);
  const slotCount = Math.max(1, stripSlots.length);
  const stripWidthMm = slotCount * ISO_SLOT_WIDTH_MM;
  const perfX = (ISO_PERF_PITCH_MM - ISO_PERF_WIDTH_MM) / 2;
  const perfPatId = `iso-ks-pat-${variant}-${stripIdx}`;
  const isNearbyStrip = Math.abs(stripIdx - activeStripIndex) <= 1;
  const baseFill = isUnexposed ? "#161412" : getFilmBaseColor(meta);
  const perfFill = isUnexposed ? "#2B2722" : isSlide ? "#B5B0A2" : "#8A8374";
  const perfStroke = isUnexposed ? "rgba(255, 250, 238, 0.25)" : "rgba(255, 250, 238, 0.55)";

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
          "--rebate-color": stripStyle.color,
          "--rebate-rgb": stripStyle.rgb,
        } as CSSProperties
      }
    >
      <svg
        className="iso-strip-base-svg"
        viewBox={`0 0 ${stripWidthMm} ${ISO_STRIP_HEIGHT_MM}`}
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <pattern
            id={perfPatId}
            width={ISO_PERF_PITCH_MM}
            height={ISO_STRIP_HEIGHT_MM}
            patternUnits="userSpaceOnUse"
          >
            <rect
              x={perfX}
              y={ISO_PERF_TOP_Y_MM}
              width={ISO_PERF_WIDTH_MM}
              height={ISO_PERF_HEIGHT_MM}
              rx={ISO_PERF_RADIUS_MM}
              fill={perfFill}
              stroke={perfStroke}
              strokeWidth={0.15}
            />
            <rect
              x={perfX}
              y={ISO_PERF_BOTTOM_Y_MM}
              width={ISO_PERF_WIDTH_MM}
              height={ISO_PERF_HEIGHT_MM}
              rx={ISO_PERF_RADIUS_MM}
              fill={perfFill}
              stroke={perfStroke}
              strokeWidth={0.15}
            />
          </pattern>
        </defs>

        {filmSegments.map((seg) => {
          const segX = seg.startIdx * ISO_SLOT_WIDTH_MM;
          const segW = (seg.endIdx - seg.startIdx + 1) * ISO_SLOT_WIDTH_MM;
          return (
            <g key={`seg-${variant}-${stripIdx}-${seg.startIdx}`}>
              <rect
                x={segX}
                y={0}
                width={segW}
                height={ISO_STRIP_HEIGHT_MM}
                rx={0.28}
                fill={baseFill}
              />
              <rect
                x={segX}
                y={0}
                width={segW}
                height={ISO_STRIP_HEIGHT_MM}
                fill={`url(#${perfPatId})`}
              />
            </g>
          );
        })}
      </svg>

      <div className="iso-slots-track">
        {stripSlots.map((slot, offset) => {
          const frame = slot.frame;
          const isFocused = stripIdx === activeStripIndex && offset === activeOffset;
          const slotRebate = getRebateStyle(
            isUnexposed ? null : frame?.params.stock ?? rowFirstFrame?.params.stock ?? null
          );
          const numParts = parseFrameNumberParts(frame?.frame_number, slot.slotNumber);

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
          const hideSlotRebate =
            isUnexposed || frame.status === "uploading" || frame.status === "latent_ready";
          const baselineUrl =
            activeFrame?.id === frame.id && isComparingAB && canCompareAB
              ? activeBaselineUrl
              : null;
          const thumbUrl = isReDeveloping
            ? frame.latent_thumb_url ?? frame.latent_url ?? ""
            : frame.contact_thumb_url ?? frame.latent_thumb_url ?? "";
          const hiResUrl =
            baselineUrl ??
            (isReDeveloping
              ? frame.latent_url ?? frame.contact_url ?? ""
              : frame.contact_url ?? frame.latent_url ?? "");
          const hasDistinctBase = Boolean(thumbUrl && hiResUrl && thumbUrl !== hiResUrl);
          const shouldMountHiRes =
            Boolean(hiResUrl) &&
            (isFocused ||
              (stripIdx === activeStripIndex && Math.abs(offset - activeOffset) <= 1) ||
              Boolean(baselineUrl) ||
              isImageDecoded(hiResUrl));
          const hiResReady = Boolean(baselineUrl) || isImageDecoded(hiResUrl);
          const isQueued = frame.status === "contact_queued" || frame.status === "print_queued";
          const isPortrait = frame.height > frame.width;
          const keykodeFootage = `${slotRebate.keykodePrefix ?? "KJ 27"}  ${String(
            1000 + numParts.numeric * 15
          ).padStart(4, "0")}+00`;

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
              style={
                {
                  "--rebate-color": slotRebate.color,
                  "--rebate-rgb": slotRebate.rgb,
                } as CSSProperties
              }
            >
              {!hideSlotRebate && (
                <div className={`iso-rebate-top ${slotRebate.fontStyle}`} aria-hidden="true">
                  <span className="iso-rebate-emulsion">{slotRebate.topLabel}</span>
                  {slotRebate.family === "kodak_still" && (
                    <span className="iso-rebate-sub">{numParts.main}</span>
                  )}
                  {slotRebate.showKeykode && (
                    <span className="iso-rebate-sub">{keykodeFootage}</span>
                  )}
                </div>
              )}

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

              {!hideSlotRebate && (
                <div className={`iso-rebate-bottom ${slotRebate.fontStyle}`} aria-hidden="true">
                  {slotRebate.family === "fuji" && (
                    <>
                      <span className="iso-rebate-frame">{numParts.plain}</span>
                      {slotRebate.showHalfFrame && (
                        <span className="iso-rebate-half">
                          {slotRebate.arrowSymbol}
                          {numParts.half}
                        </span>
                      )}
                    </>
                  )}

                  {slotRebate.family === "kodak_still" && (
                    <>
                      <span className="iso-rebate-frame">
                        {slotRebate.arrowSymbol}
                        {numParts.main}
                      </span>
                      {slotRebate.showSparseDx && <SparseDxTicks />}
                    </>
                  )}

                  {slotRebate.family === "kodak_cine" && (
                    <>
                      <span className="iso-rebate-frame">{numParts.main}</span>
                      <span className="iso-cine-sync" />
                    </>
                  )}

                  {(slotRebate.family === "bw" ||
                    slotRebate.family === "cinestill" ||
                    slotRebate.family === "harman" ||
                    slotRebate.family === "unexposed") && (
                    <span className="iso-rebate-frame">
                      {slotRebate.arrowSymbol}
                      {numParts.main}
                    </span>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
