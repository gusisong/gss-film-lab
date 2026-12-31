import { CSSProperties, useEffect, useRef, useState } from "react";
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

interface DoubleBufferedFrameImageProps {
  frameId: string;
  thumbUrl: string;
  hiResUrl: string;
  shouldMountHiRes: boolean;
  alt: string;
  isPortrait: boolean;
  isReDeveloping: boolean;
  isFocused: boolean;
  onDecoded: () => void;
  onSettledUrl?: (url: string) => void;
}

/**
 * Off-DOM pre-decode + double-buffered crossfade image slot (ADR-052).
 * Never drops the currently visible frame to opacity 0 while a new EV preview
 * or committed server contact JPEG decodes, completely eliminating flicker.
 */
function DoubleBufferedFrameImage({
  frameId,
  thumbUrl,
  hiResUrl,
  shouldMountHiRes,
  alt,
  isPortrait,
  isReDeveloping,
  isFocused,
  onDecoded,
  onSettledUrl,
}: DoubleBufferedFrameImageProps) {
  const [settledUrl, setSettledUrl] = useState<string>(() =>
    hiResUrl && (hiResUrl.startsWith("blob:") || isImageDecoded(hiResUrl)) ? hiResUrl : ""
  );
  const [incomingUrl, setIncomingUrl] = useState<string | null>(null);
  const [incomingVisible, setIncomingVisible] = useState(false);

  const prevFrameIdRef = useRef(frameId);
  const onDecodedRef = useRef(onDecoded);
  onDecodedRef.current = onDecoded;
  const onSettledUrlRef = useRef(onSettledUrl);
  onSettledUrlRef.current = onSettledUrl;
  const promoteTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (prevFrameIdRef.current !== frameId) {
      prevFrameIdRef.current = frameId;
      if (promoteTimerRef.current !== null) {
        window.clearTimeout(promoteTimerRef.current);
        promoteTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const nextInitial =
        hiResUrl && (hiResUrl.startsWith("blob:") || isImageDecoded(hiResUrl)) ? hiResUrl : "";
      setSettledUrl(nextInitial);
      setIncomingUrl(null);
      setIncomingVisible(false);
    }
  }, [frameId, hiResUrl]);

  useEffect(() => {
    return () => {
      if (promoteTimerRef.current !== null) {
        window.clearTimeout(promoteTimerRef.current);
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!shouldMountHiRes || !hiResUrl || hiResUrl === settledUrl) {
      return;
    }

    let cancelled = false;
    const preloader = new Image();
    preloader.decoding = "async";
    preloader.fetchPriority = isFocused ? "high" : "auto";
    preloader.src = hiResUrl;

    const commitDecoded = () => {
      if (cancelled) return;
      if (!hiResUrl.startsWith("blob:")) {
        markImageDecoded(hiResUrl);
        onDecodedRef.current();
      }

      if (promoteTimerRef.current !== null) {
        window.clearTimeout(promoteTimerRef.current);
        promoteTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }

      setSettledUrl((currentSettled) => {
        if (!currentSettled) {
          onSettledUrlRef.current?.(hiResUrl);
          return hiResUrl;
        }
        setIncomingUrl(hiResUrl);
        setIncomingVisible(false);
        rafRef.current = requestAnimationFrame(() => {
          rafRef.current = null;
          if (cancelled) return;
          setIncomingVisible(true);
          promoteTimerRef.current = window.setTimeout(() => {
            promoteTimerRef.current = null;
            if (cancelled) return;
            setSettledUrl(hiResUrl);
            setIncomingUrl(null);
            setIncomingVisible(false);
            onSettledUrlRef.current?.(hiResUrl);
          }, 165);
        });
        return currentSettled;
      });
    };

    if (typeof preloader.decode === "function") {
      preloader
        .decode()
        .then(commitDecoded)
        .catch(() => {
          if (preloader.complete && preloader.naturalWidth > 0) {
            commitDecoded();
          }
        });
    } else {
      preloader.onload = commitDecoded;
    }

    return () => {
      cancelled = true;
    };
  }, [hiResUrl, isFocused, settledUrl, shouldMountHiRes]);

  const sharedCls = `${isPortrait ? "is-portrait-ccw" : ""} ${
    isReDeveloping ? "is-latent-preview" : ""
  }`;

  return (
    <>
      {thumbUrl && (
        <img
          src={thumbUrl}
          alt={alt}
          className={`celluloid-photo celluloid-photo-base ${sharedCls}`}
          draggable={false}
        />
      )}
      {settledUrl && (
        <img
          src={settledUrl}
          alt={thumbUrl ? "" : alt}
          aria-hidden={Boolean(thumbUrl) || undefined}
          className={`celluloid-photo celluloid-photo-hires is-loaded ${sharedCls}`}
          decoding="async"
          draggable={false}
        />
      )}
      {incomingUrl && (
        <img
          src={incomingUrl}
          alt=""
          aria-hidden="true"
          className={`celluloid-photo celluloid-photo-incoming ${
            incomingVisible ? "is-visible" : ""
          } ${sharedCls}`}
          decoding="async"
          draggable={false}
        />
      )}
    </>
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
  activeLivePreviewUrl?: string | null;
  liveCanvasActive?: boolean;
  onAttachLiveCanvas?: (variant: "table" | "mag", canvas: HTMLCanvasElement | null) => void;
  setStripElement: (el: HTMLDivElement | null) => void;
  onSelectSlot: (stripIdx: number, slotNumber: number, offset: number) => void;
  onDecoded: () => void;
  onLivePreviewSettled?: (url: string) => void;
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
  liveCanvasActive = false,
  onAttachLiveCanvas,
  setStripElement,
  onSelectSlot,
  onDecoded,
  onLivePreviewSettled,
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
              stockId={frame.params.stock}
              rollSeed={frame.roll_id}
              capturedAt={frame.captured_at}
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
          const isQueued = frame.status === "contact_queued" || frame.status === "print_queued";
          const isPortrait = frame.height > frame.width;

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
                  <DoubleBufferedFrameImage
                    frameId={frame.id}
                    thumbUrl={thumbUrl}
                    hiResUrl={hiResUrl}
                    shouldMountHiRes={shouldMountHiRes}
                    alt={isMag ? "" : frame.original_filename}
                    isPortrait={isPortrait}
                    isReDeveloping={isReDeveloping}
                    isFocused={isFocused}
                    onDecoded={onDecoded}
                    onSettledUrl={
                      activeFrame?.id === frame.id && !isMag ? onLivePreviewSettled : undefined
                    }
                  />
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
                {isFocused && onAttachLiveCanvas && !isUnexposed && !isReDeveloping && (
                  <canvas
                    ref={(el) => onAttachLiveCanvas(variant, el)}
                    className={`celluloid-photo l2-live-vogel-canvas ${
                      isPortrait ? "is-portrait-ccw" : ""
                    } ${liveCanvasActive && !isComparingAB ? "is-active" : ""}`}
                    aria-hidden="true"
                  />
                )}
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
