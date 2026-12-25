import { RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useZoomPanLightbox } from "../hooks/useZoomPanLightbox";
import { BorderMode, FrameRecord, getBorder35mmImage, getStockMeta } from "../types/api";
import { SegmentedDetentControl } from "./DarkroomControls";
import { DarkroomToast } from "./DarkroomToast";
import { IconBack, IconExportTray } from "./icons/EtchedIcons";
import { formatExifSummary } from "../utils/dateFormat";
import { isImageDecoded, markImageDecoded, preloadImage } from "../utils/imagePreload";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { prefersReducedMotion } from "../utils/motionPhysics";

interface PrintLightboxModalProps {
  frames: FrameRecord[];
  activeIndex: number;
  printBorders: Record<string, BorderMode>;
  defaultBorder: BorderMode;
  isDemoMode: boolean;
  busyLabel: string | null;
  saveReadyKey?: string | null;
  saveNotice?: { kind: "warn" | "info"; text: string } | null;
  onPrefetchPrint?: (frame: FrameRecord, border: BorderMode) => void;
  onDismissSaveNotice?: () => void;
  onSelectIndex: (idx: number) => void;
  onChangeBorder: (frameId: string, mode: BorderMode) => void;
  onSavePrint: (frame: FrameRecord, border: BorderMode) => Promise<void>;
  onClose: () => void;
}

const BORDER_MODE_OPTIONS = [
  { id: "paper", label: "PAPER" },
  { id: "none", label: "FULL" },
  { id: "35mm", label: "35MM" },
] as const;

const ZOOM_STEPS = [2.6, 5.5] as const;
const CAROUSEL_GAP_PX = 24;

function computeFittedFrameSize(
  slideFrame: FrameRecord,
  border: BorderMode,
  vpSize: { w: number; h: number }
): { w: number; h: number } {
  const isPortrait = slideFrame.height > slideFrame.width;
  const aspect =
    slideFrame.width > 0 && slideFrame.height > 0
      ? slideFrame.width / slideFrame.height
      : isPortrait
        ? 2 / 3
        : 3 / 2;
  const padX = border === "paper" ? 36 : 0;
  const padY = border === "paper" ? 44 : 0;
  const maxBoxW = Math.max(160, Math.min(vpSize.w - 32 - padX, vpSize.w * 0.84, 620));
  const maxBoxH = Math.max(160, vpSize.h - 32 - padY);
  let fittedW = maxBoxW;
  let fittedH = fittedW / aspect;
  if (fittedH > maxBoxH) {
    fittedH = maxBoxH;
    fittedW = fittedH * aspect;
  }
  return { w: Math.round(fittedW), h: Math.round(fittedH) };
}

interface PrintSlideCardProps {
  slideFrame: FrameRecord;
  slotOffset: -1 | 0 | 1;
  border: BorderMode;
  isDemoMode: boolean;
  vpSize: { w: number; h: number };
  zoom: number;
  isLayoutZoomed: boolean;
  zoomedContentStyle?: {
    width: string;
    height: string;
    maxWidth: string;
    maxHeight: string;
  };
  sheetRef: RefObject<HTMLDivElement | null>;
  contentBoxRef: RefObject<HTMLDivElement | null>;
  imgRef: RefObject<HTMLImageElement | null>;
  onActiveFullLoaded: (frameId: string, loaded: boolean) => void;
}

/**
 * Single carousel slot keyed by `frame.id` so a peeking neighbor promoted into
 * center reuses its exact DOM node and GPU-decoded image textures (zero flash).
 */
function PrintSlideCard({
  slideFrame,
  slotOffset,
  border,
  isDemoMode,
  vpSize,
  zoom,
  isLayoutZoomed,
  zoomedContentStyle,
  sheetRef,
  contentBoxRef,
  imgRef,
  onActiveFullLoaded,
}: PrintSlideCardProps) {
  const isActive = slotOffset === 0;
  const isPortrait = slideFrame.height > slideFrame.width;
  const fullResUrl =
    !isDemoMode && slideFrame.print_url
      ? `${slideFrame.print_url}${slideFrame.print_url.includes("?") ? "&" : "?"}border=none`
      : slideFrame.print_url ?? slideFrame.contact_url ?? "";
  const thumbUrl = slideFrame.contact_thumb_url ?? "";
  const midUrl =
    slideFrame.contact_url &&
    slideFrame.contact_url !== thumbUrl &&
    slideFrame.contact_url !== fullResUrl
      ? slideFrame.contact_url
      : "";

  const [l1ReadyUrl, setL1ReadyUrl] = useState<string | null>(() =>
    midUrl && isImageDecoded(midUrl) ? midUrl : null
  );
  // Per-instance decode state: ALWAYS starts false on mount so iOS WebKit never hides L0/L1
  // while re-decoding a cached 15MB 24MP JPEG into a new <img> GPU texture.
  const [l2ReadyUrl, setL2ReadyUrl] = useState<string | null>(null);
  const [l2PaintedUrl, setL2PaintedUrl] = useState<string | null>(null);
  const [border35mmFallback, setBorder35mmFallback] = useState(false);

  const isL1Loaded = Boolean(midUrl) && (l1ReadyUrl === midUrl || isImageDecoded(midUrl));
  const isL2Loaded = Boolean(fullResUrl) && l2ReadyUrl === fullResUrl;
  const isL2Painted = Boolean(fullResUrl) && l2PaintedUrl === fullResUrl;
  const showUnderlay = !isL2Painted;
  const hasPlaceholder = Boolean(thumbUrl || midUrl);

  useEffect(() => {
    setBorder35mmFallback(false);
  }, [slideFrame.id, border]);

  // Keep L0/L1 mounted underneath until L2 finishes its 220ms opacity fade-in.
  useEffect(() => {
    if (!isActive || !isL2Loaded || !fullResUrl) return;
    if (prefersReducedMotion()) {
      setL2PaintedUrl(fullResUrl);
      return;
    }
    const timer = window.setTimeout(() => {
      setL2PaintedUrl(fullResUrl);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [fullResUrl, isActive, isL2Loaded]);

  useEffect(() => {
    if (isActive) {
      onActiveFullLoaded(slideFrame.id, isL2Loaded);
    }
  }, [isActive, isL2Loaded, onActiveFullLoaded, slideFrame.id]);

  const commitDecoded = useCallback(
    (el: HTMLImageElement | null, url: string, kind: "mid" | "full") => {
      if (!el || !url) return;
      const done = () => {
        markImageDecoded(url);
        if (kind === "full") {
          setL2ReadyUrl((prev) => (prev === url ? prev : url));
        } else {
          setL1ReadyUrl((prev) => (prev === url ? prev : url));
        }
      };
      if (typeof el.decode === "function") {
        el.decode().catch(() => undefined).finally(done);
      } else {
        done();
      }
    },
    []
  );

  const fittedSize = computeFittedFrameSize(slideFrame, border, vpSize);
  const photoFrameStyle =
    isActive && isLayoutZoomed && zoomedContentStyle
      ? zoomedContentStyle
      : {
          width: `${fittedSize.w}px`,
          height: `${fittedSize.h}px`,
        };
  const border35mmSrc = border35mmFallback
    ? "/borders/35mm/generic.webp"
    : getBorder35mmImage(slideFrame.params.stock);

  const slideClass = isActive ? "print-lb-sheet" : "print-lb-sheet-peek";
  const frameClass = isActive ? "print-lb-photo-frame" : "print-lb-photo-frame-peek";

  const layers = (
    <>
      {thumbUrl && showUnderlay && (
        <img
          src={thumbUrl}
          alt=""
          aria-hidden="true"
          className="print-lb-img-placeholder is-l0"
          decoding="sync"
          draggable={false}
        />
      )}
      {midUrl && showUnderlay && (
        <img
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0 && !isL1Loaded) {
              commitDecoded(el, midUrl, "mid");
            }
          }}
          src={midUrl}
          alt={isActive ? "" : slideFrame.original_filename}
          aria-hidden={isActive ? true : undefined}
          className={`print-lb-img-placeholder is-l1 ${isL1Loaded ? "is-loaded" : ""}`}
          decoding="async"
          draggable={false}
          onLoad={(e) => commitDecoded(e.currentTarget, midUrl, "mid")}
        />
      )}
      {isActive && fullResUrl && (
        <img
          ref={(el) => {
            imgRef.current = el;
            if (el && el.complete && el.naturalWidth > 0 && !isL2Loaded) {
              commitDecoded(el, fullResUrl, "full");
            }
          }}
          src={fullResUrl}
          alt={slideFrame.original_filename}
          className={`print-lb-img ${border === "35mm" ? "is-35mm-img" : ""} ${
            isL2Loaded ? "is-loaded" : ""
          }`}
          decoding="async"
          draggable={false}
          onLoad={(e) => commitDecoded(e.currentTarget, fullResUrl, "full")}
        />
      )}
      {!isL2Loaded && !hasPlaceholder && (
        <div className="print-lb-loading mono" aria-hidden="true">
          <span className="safelight-orb" />
        </div>
      )}
    </>
  );

  return (
    <div
      className="print-lb-carousel-slide"
      data-slot={slotOffset}
      style={{
        transform: `translate3d(calc(${slotOffset * 100}% + ${slotOffset * CAROUSEL_GAP_PX}px), 0, 0)`,
      }}
      aria-hidden={!isActive}
    >
      <div
        ref={isActive ? sheetRef : undefined}
        className={`${slideClass} is-mode-${border} ${
          isPortrait ? "is-portrait" : "is-landscape"
        } ${isActive && isLayoutZoomed ? "is-zoomed" : ""}`}
        style={isActive ? { cursor: zoom > 1.02 ? "grab" : "zoom-in" } : undefined}
      >
        {border === "35mm" ? (
          <div
            ref={isActive ? contentBoxRef : undefined}
            className={`print-lb-35mm-stage ${isPortrait ? "is-portrait" : "is-landscape"}`}
            style={isActive ? zoomedContentStyle : undefined}
          >
            <div className={`${frameClass} is-35mm-gate`}>{layers}</div>
            <img
              src={border35mmSrc}
              alt=""
              aria-hidden="true"
              className={`print-lb-35mm-overlay ${isPortrait ? "is-portrait" : ""}`}
              draggable={false}
              onError={() => {
                if (!border35mmFallback) setBorder35mmFallback(true);
              }}
            />
          </div>
        ) : (
          <div
            ref={isActive ? contentBoxRef : undefined}
            className={frameClass}
            style={photoFrameStyle}
          >
            {layers}
          </div>
        )}
      </div>
    </div>
  );
}

export function PrintLightboxModal({
  frames,
  activeIndex,
  printBorders,
  defaultBorder,
  isDemoMode,
  busyLabel,
  saveReadyKey = null,
  saveNotice = null,
  onPrefetchPrint,
  onDismissSaveNotice,
  onSelectIndex,
  onChangeBorder,
  onSavePrint,
  onClose,
}: PrintLightboxModalProps) {
  const frame = frames[activeIndex] ?? frames[0] ?? null;
  const [cleanMode, setCleanMode] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [settledZoom, setSettledZoom] = useState(1);
  const [activeFullLoadedId, setActiveFullLoadedId] = useState<string | null>(null);
  const [vpSize, setVpSize] = useState<{ w: number; h: number }>(() => {
    if (typeof window === "undefined") return { w: 390, h: 660 };
    return {
      w: window.innerWidth,
      h: Math.max(320, window.innerHeight - 130),
    };
  });

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const contentBoxRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const isClosingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const settledZoomRef = useRef(1);
  const baseSheetSizeRef = useRef<{ w: number; h: number } | null>(null);
  const baseContentSizeRef = useRef<{ w: number; h: number } | null>(null);

  const currentBorder = frame ? (printBorders[frame.id] ?? defaultBorder) : defaultBorder;

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const measure = () => {
      const r = vp.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        setVpSize((prev) =>
          Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1
            ? prev
            : { w: r.width, h: r.height }
        );
      }
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(vp);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!frame || !onPrefetchPrint) return;
    const timer = window.setTimeout(() => {
      onPrefetchPrint(frame, currentBorder);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [frame, currentBorder, onPrefetchPrint]);

  // Preload lightweight thumbs (±1 high, ±2 low) and contact_url (±1 low) — never 15MB masters.
  useEffect(() => {
    [activeIndex + 1, activeIndex - 1].forEach((idx) => {
      const f = frames[idx];
      if (!f) return;
      if (f.contact_thumb_url) void preloadImage(f.contact_thumb_url, "high");
      if (f.contact_url) void preloadImage(f.contact_url, "low");
    });
    [activeIndex + 2, activeIndex - 2].forEach((idx) => {
      const f = frames[idx];
      if (f?.contact_thumb_url) void preloadImage(f.contact_thumb_url, "low");
    });
  }, [activeIndex, frames]);

  const handleActiveFullLoaded = useCallback((frameId: string, loaded: boolean) => {
    setActiveFullLoadedId((prev) => {
      if (loaded) return prev === frameId ? prev : frameId;
      return prev === frameId ? null : prev;
    });
  }, []);

  const captureBaseSizes = useCallback(() => {
    const sheet = sheetRef.current;
    if (!sheet || !frame) return;
    if (settledZoomRef.current <= 1.02) {
      const sheetW = sheet.offsetWidth;
      const sheetH = sheet.offsetHeight;
      if (sheetW > 0 && sheetH > 0) {
        baseSheetSizeRef.current = { w: sheetW, h: sheetH };
      }
      const box = contentBoxRef.current ?? imgRef.current;
      if (box && box.offsetWidth > 0 && box.offsetHeight > 0) {
        baseContentSizeRef.current = { w: box.offsetWidth, h: box.offsetHeight };
      } else if (currentBorder !== "35mm") {
        baseContentSizeRef.current = computeFittedFrameSize(frame, currentBorder, vpSize);
      }
    }
  }, [currentBorder, frame, vpSize]);

  const getTransformStateRef = useRef<() => { scale: number; panX: number; panY: number }>(() => ({
    scale: 1,
    panX: 0,
    panY: 0,
  }));

  const handleAnimatedClose = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    const sheet = sheetRef.current;
    const backdrop = backdropRef.current;
    if (prefersReducedMotion() || !sheet || typeof sheet.animate !== "function") {
      onClose();
      return;
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      onClose();
    };

    const currentBackdropOpacity = backdrop
      ? parseFloat(backdrop.style.opacity || "1") || 1
      : 1;
    if (backdrop && typeof backdrop.animate === "function") {
      backdrop.animate([{ opacity: currentBackdropOpacity }, { opacity: 0 }], {
        duration: 240,
        easing: "ease-out",
        fill: "forwards",
      });
    }

    const { scale, panX, panY } = getTransformStateRef.current();
    const relScale = scale / Math.max(1, settledZoomRef.current);
    const anim = sheet.animate(
      [
        {
          transform: `translate3d(${panX.toFixed(2)}px, ${panY.toFixed(2)}px, 0) scale(${relScale.toFixed(4)})`,
          opacity: 1,
        },
        {
          transform: `translate3d(${panX.toFixed(2)}px, ${(panY + 32).toFixed(2)}px, 0) scale(${(relScale * 0.92).toFixed(4)})`,
          opacity: 0,
        },
      ],
      {
        duration: 240,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        fill: "forwards",
      }
    );
    anim.onfinish = finish;
    anim.oncancel = finish;
    closeTimerRef.current = window.setTimeout(finish, 280);
  }, [onClose]);

  const { getTransformState, syncTargetTransform, animateSwipeBy } = useZoomPanLightbox({
    enabled: Boolean(frame),
    viewportRef,
    targetRef: sheetRef,
    swipeTrackRef: trackRef,
    swipeSlideGapPx: CAROUSEL_GAP_PX,
    backdropRef,
    minScale: 1,
    maxScale: 8,
    zoomSteps: ZOOM_STEPS,
    canSwipePrev: activeIndex > 0,
    canSwipeNext: activeIndex < frames.length - 1,
    enablePullDismiss: true,
    resetKey: `${frame?.id ?? ""}:${currentBorder}`,
    getBaseSize: () => baseSheetSizeRef.current,
    getSettledScale: () => settledZoomRef.current,
    onCaptureBaseSize: captureBaseSizes,
    onScaleChange: setZoom,
    onZoomSettled: (finalScale) => {
      settledZoomRef.current = finalScale;
      setSettledZoom(finalScale);
    },
    onSingleTap: () => setCleanMode((c) => !c),
    onSwipePrev: () => {
      playMechanicalSound("detent");
      onSelectIndex(activeIndex - 1);
    },
    onSwipeNext: () => {
      playMechanicalSound("detent");
      onSelectIndex(activeIndex + 1);
    },
    onPullDismiss: () => {
      playMechanicalSound("detent");
      handleAnimatedClose();
    },
  });
  getTransformStateRef.current = getTransformState;

  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    const sheet = sheetRef.current;
    if (prefersReducedMotion()) return;
    if (backdrop && typeof backdrop.animate === "function") {
      backdrop.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 240,
        easing: "ease-out",
      });
    }
    if (sheet && typeof sheet.animate === "function") {
      sheet.animate(
        [
          { transform: "translate3d(0, 20px, 0) scale(0.95)", opacity: 0 },
          { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
        ],
        {
          duration: 300,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }
      );
    }
  }, []);

  // Reset base sizes strictly on frame/border change (NOT on cleanMode!)
  useEffect(() => {
    settledZoomRef.current = 1;
    baseSheetSizeRef.current = null;
    baseContentSizeRef.current = null;
  }, [frame?.id, currentBorder]);

  // Synchronously rebase GPU relative scale when layout dimensions resample at settledZoom
  useLayoutEffect(() => {
    syncTargetTransform();
  }, [settledZoom, syncTargetTransform]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") handleAnimatedClose();
      if (e.key === "ArrowLeft" && activeIndex > 0 && zoom <= 1.02) {
        playMechanicalSound("detent");
        animateSwipeBy("prev", () => onSelectIndex(activeIndex - 1));
      }
      if (e.key === "ArrowRight" && activeIndex < frames.length - 1 && zoom <= 1.02) {
        playMechanicalSound("detent");
        animateSwipeBy("next", () => onSelectIndex(activeIndex + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, animateSwipeBy, frames.length, handleAnimatedClose, onSelectIndex, zoom]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  if (!frame) return null;

  const isFullLoaded = activeFullLoadedId === frame.id;
  const stockMeta = getStockMeta(frame.params.stock);
  const exifText = formatExifSummary([
    frame.aperture,
    frame.shutter_speed,
    frame.iso ? `ISO ${frame.iso}` : null,
  ]);
  const isPortrait = frame.height > frame.width;

  const isLayoutZoomed = settledZoom > 1.05 && baseContentSizeRef.current !== null;
  const zoomedContentStyle = isLayoutZoomed
    ? {
        width: `${Math.round(baseContentSizeRef.current!.w * settledZoom)}px`,
        height: `${Math.round(baseContentSizeRef.current!.h * settledZoom)}px`,
        maxWidth: "none",
        maxHeight: "none",
      }
    : undefined;

  const dimsLabel =
    frame.width > 0 && frame.height > 0
      ? isPortrait
        ? `${Math.min(frame.width, frame.height)}×${Math.max(frame.width, frame.height)}`
        : `${Math.max(frame.width, frame.height)}×${Math.min(frame.width, frame.height)}`
      : "";

  const visibleSlides: Array<{ slideFrame: FrameRecord; slotOffset: -1 | 0 | 1 }> = [];
  if (frames[activeIndex - 1]) {
    visibleSlides.push({ slideFrame: frames[activeIndex - 1], slotOffset: -1 });
  }
  visibleSlides.push({ slideFrame: frame, slotOffset: 0 });
  if (frames[activeIndex + 1]) {
    visibleSlides.push({ slideFrame: frames[activeIndex + 1], slotOffset: 1 });
  }

  const modalNode = (
    <div
      ref={backdropRef}
      className={`print-lb-backdrop ${cleanMode ? "is-clean" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={`24MP PRINT ${frame.frame_number}`}
    >
      <header className="print-lb-topbar" aria-hidden={cleanMode}>
        <button
          type="button"
          className="topbar-icon-btn"
          tabIndex={cleanMode ? -1 : 0}
          onClick={handleAnimatedClose}
          aria-label="Back to Drying Line"
        >
          <IconBack size={18} />
        </button>

        <div className="print-lb-meta mono">
          <span className="frame-num">{frame.frame_number}</span>
          <span>·</span>
          <span>{stockMeta.shortName.toUpperCase()}</span>
          {exifText && (
            <>
              <span>·</span>
              <span>{exifText}</span>
            </>
          )}
          <span>·</span>
          <span>
            {isFullLoaded ? (
              dimsLabel ? `24MP · ${dimsLabel}` : "24MP"
            ) : (
              <span className="print-lb-loading-tag">24MP · LOADING</span>
            )}
            {zoom > 1.05 ? ` · ${zoom.toFixed(1)}×` : ""}
          </span>
        </div>

        <span className="print-lb-counter mono">
          {activeIndex + 1}/{frames.length}
        </span>
      </header>

      <div ref={viewportRef} className="print-lb-viewport">
        <div
          ref={trackRef}
          className={`print-lb-carousel-track ${zoom > 1.02 ? "is-zoomed-active" : ""}`}
        >
          {visibleSlides.map(({ slideFrame, slotOffset }) => (
            <PrintSlideCard
              key={slideFrame.id}
              slideFrame={slideFrame}
              slotOffset={slotOffset}
              border={printBorders[slideFrame.id] ?? defaultBorder}
              isDemoMode={isDemoMode}
              vpSize={vpSize}
              zoom={zoom}
              isLayoutZoomed={isLayoutZoomed}
              zoomedContentStyle={zoomedContentStyle}
              sheetRef={sheetRef}
              contentBoxRef={contentBoxRef}
              imgRef={imgRef}
              onActiveFullLoaded={handleActiveFullLoaded}
            />
          ))}
        </div>
      </div>

      {!cleanMode && (
        <DarkroomToast
          message={saveNotice}
          bottomOffset="calc(78px + var(--safe-bottom))"
          onDismiss={onDismissSaveNotice}
        />
      )}

      <footer className="print-lb-dock" aria-hidden={cleanMode}>
        <div className="print-lb-dock-inner">
          <div className="print-lb-border-switch">
            <SegmentedDetentControl<BorderMode>
              options={BORDER_MODE_OPTIONS}
              value={currentBorder}
              onChange={(mode) => onChangeBorder(frame.id, mode)}
            />
          </div>

          <button
            type="button"
            tabIndex={cleanMode ? -1 : 0}
            className={`btn btn-primary print-lb-save-btn mono ${
              saveReadyKey === `${frame.id}:${currentBorder}` ? "is-share-ready" : ""
            }`}
            disabled={!!busyLabel}
            onClick={() => {
              playMechanicalSound("switch");
              void onSavePrint(frame, currentBorder);
            }}
            aria-label={`Save ${frame.frame_number} (${currentBorder})`}
          >
            <IconExportTray size={15} />
            <span>
              {busyLabel
                ? busyLabel
                : saveReadyKey === `${frame.id}:${currentBorder}`
                  ? "SHARE"
                  : "SAVE"}
            </span>
          </button>
        </div>
      </footer>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
