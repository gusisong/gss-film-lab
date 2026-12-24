import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useZoomPanLightbox } from "../hooks/useZoomPanLightbox";
import { BorderMode, FrameRecord, getBorder35mmImage, getStockMeta } from "../types/api";
import { SegmentedDetentControl } from "./DarkroomControls";
import { DarkroomToast } from "./DarkroomToast";
import { IconBack, IconExportTray } from "./icons/EtchedIcons";
import { formatExifSummary } from "../utils/dateFormat";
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
  const [slideDir, setSlideDir] = useState<"prev" | "next" | null>(null);
  const [imgLoadedId, setImgLoadedId] = useState<string | null>(null);
  const [border35mmFallback, setBorder35mmFallback] = useState(false);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const contentBoxRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const isClosingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const settledZoomRef = useRef(1);
  const baseSheetSizeRef = useRef<{ w: number; h: number } | null>(null);
  const baseContentSizeRef = useRef<{ w: number; h: number } | null>(null);

  const currentBorder = frame ? (printBorders[frame.id] ?? defaultBorder) : defaultBorder;

  useEffect(() => {
    if (!frame || !onPrefetchPrint) return;
    const timer = window.setTimeout(() => {
      onPrefetchPrint(frame, currentBorder);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [frame, currentBorder, onPrefetchPrint]);

  const captureBaseSizes = useCallback(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    if (settledZoomRef.current <= 1.02) {
      const sheetW = sheet.offsetWidth;
      const sheetH = sheet.offsetHeight;
      if (sheetW > 0 && sheetH > 0) {
        baseSheetSizeRef.current = { w: sheetW, h: sheetH };
      }
      const box = currentBorder === "35mm" ? contentBoxRef.current : imgRef.current;
      if (box && box.offsetWidth > 0 && box.offsetHeight > 0) {
        baseContentSizeRef.current = { w: box.offsetWidth, h: box.offsetHeight };
      }
    }
  }, [currentBorder]);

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

  const { getTransformState, syncTargetTransform } = useZoomPanLightbox({
    enabled: Boolean(frame),
    viewportRef,
    targetRef: sheetRef,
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
      setSlideDir("prev");
      onSelectIndex(activeIndex - 1);
    },
    onSwipeNext: () => {
      playMechanicalSound("detent");
      setSlideDir("next");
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

  // Reset base sizes & fallback flags strictly on frame/border change (NOT on cleanMode!)
  useEffect(() => {
    settledZoomRef.current = 1;
    baseSheetSizeRef.current = null;
    baseContentSizeRef.current = null;
    setBorder35mmFallback(false);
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
      if (e.key === "ArrowLeft" && activeIndex > 0) {
        playMechanicalSound("detent");
        setSlideDir("prev");
        onSelectIndex(activeIndex - 1);
      }
      if (e.key === "ArrowRight" && activeIndex < frames.length - 1) {
        playMechanicalSound("detent");
        setSlideDir("next");
        onSelectIndex(activeIndex + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, frames.length, handleAnimatedClose, onSelectIndex]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  if (!frame) return null;

  const fullResUrl =
    !isDemoMode && frame.print_url
      ? `${frame.print_url}${frame.print_url.includes("?") ? "&" : "?"}border=none`
      : frame.print_url ?? frame.contact_url ?? "";
  const placeholderUrl = frame.contact_url ?? frame.contact_thumb_url ?? "";
  const isFullLoaded = imgLoadedId === frame.id;
  const stockMeta = getStockMeta(frame.params.stock);
  const exifText = formatExifSummary([
    frame.aperture,
    frame.shutter_speed,
    frame.iso ? `ISO ${frame.iso}` : null,
  ]);
  const isPortrait = frame.height > frame.width;
  const border35mmSrc = border35mmFallback
    ? "/borders/35mm/generic.webp"
    : getBorder35mmImage(frame.params.stock);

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

  const slideAnimClass =
    slideDir === "next" ? "is-slide-next" : slideDir === "prev" ? "is-slide-prev" : "";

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
            {isFullLoaded ? (dimsLabel ? `24MP · ${dimsLabel}` : "24MP") : "24MP · LOADING"}
            {zoom > 1.05 ? ` · ${zoom.toFixed(1)}×` : ""}
          </span>
        </div>

        <span className="print-lb-counter mono">
          {activeIndex + 1}/{frames.length}
        </span>
      </header>

      <div ref={viewportRef} className="print-lb-viewport">
        <div
          key={frame.id}
          ref={sheetRef}
          className={`print-lb-sheet is-mode-${currentBorder} ${
            isPortrait ? "is-portrait" : "is-landscape"
          } ${isLayoutZoomed ? "is-zoomed" : ""} ${slideAnimClass}`}
          style={{ cursor: zoom > 1.02 ? "grab" : "zoom-in" }}
        >
          {currentBorder === "35mm" ? (
            <div
              ref={contentBoxRef}
              className={`print-lb-35mm-stage ${isPortrait ? "is-portrait" : "is-landscape"}`}
              style={zoomedContentStyle}
            >
              <div className="print-lb-photo-frame is-35mm-gate">
                {placeholderUrl && !isFullLoaded && (
                  <img
                    src={placeholderUrl}
                    alt=""
                    aria-hidden="true"
                    className="print-lb-img-placeholder"
                    draggable={false}
                  />
                )}
                {fullResUrl && (
                  <img
                    ref={imgRef}
                    src={fullResUrl}
                    alt={frame.original_filename}
                    className="print-lb-img is-35mm-img"
                    decoding="async"
                    draggable={false}
                    onLoad={() => setImgLoadedId(frame.id)}
                  />
                )}
                {!isFullLoaded && !placeholderUrl && (
                  <div className="print-lb-loading mono" aria-hidden="true">
                    <span className="safelight-orb" />
                  </div>
                )}
              </div>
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
            <div className="print-lb-photo-frame">
              {placeholderUrl && !isFullLoaded && (
                <img
                  src={placeholderUrl}
                  alt=""
                  aria-hidden="true"
                  className="print-lb-img-placeholder"
                  draggable={false}
                />
              )}
              {fullResUrl && (
                <img
                  ref={imgRef}
                  src={fullResUrl}
                  alt={frame.original_filename}
                  className="print-lb-img"
                  style={zoomedContentStyle}
                  decoding="async"
                  draggable={false}
                  onLoad={() => setImgLoadedId(frame.id)}
                />
              )}
              {!isFullLoaded && !placeholderUrl && (
                <div className="print-lb-loading mono" aria-hidden="true">
                  <span className="safelight-orb" />
                </div>
              )}
            </div>
          )}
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
