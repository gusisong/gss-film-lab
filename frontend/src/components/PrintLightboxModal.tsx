import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BorderMode, FrameRecord, getBorder35mmImage, getStockMeta } from "../types/api";
import { SegmentedDetentControl } from "./DarkroomControls";
import { DarkroomToast } from "./DarkroomToast";
import { IconBack, IconExportTray } from "./icons/EtchedIcons";
import { formatExifSummary } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";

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

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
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
  const [imgLoadedId, setImgLoadedId] = useState<string | null>(null);
  const [border35mmFallback, setBorder35mmFallback] = useState(false);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const contentBoxRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const isClosingRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);

  const scaleRef = useRef(1);
  const settledZoomRef = useRef(1);
  const panXRef = useRef(0);
  const panYRef = useRef(0);
  const baseSheetSizeRef = useRef<{ w: number; h: number } | null>(null);
  const baseContentSizeRef = useRef<{ w: number; h: number } | null>(null);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const framesLengthRef = useRef(frames.length);
  framesLengthRef.current = frames.length;
  const onSelectIndexRef = useRef(onSelectIndex);
  onSelectIndexRef.current = onSelectIndex;

  const dragRef = useRef<{
    x: number;
    y: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);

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
      const box =
        currentBorder === "35mm" ? contentBoxRef.current : imgRef.current;
      if (box && box.offsetWidth > 0 && box.offsetHeight > 0) {
        baseContentSizeRef.current = { w: box.offsetWidth, h: box.offsetHeight };
      }
    }
  }, [currentBorder]);

  const writeSheetTransform = useCallback(
    (x: number, y: number, totalScale: number, animate: boolean) => {
      const el = sheetRef.current;
      if (!el) return;
      const relScale = totalScale / Math.max(1, settledZoomRef.current);
      el.style.transition = animate
        ? "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)"
        : "none";
      el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${relScale.toFixed(4)})`;
    },
    []
  );

  const clampPan = useCallback((x: number, y: number, totalScale: number) => {
    const vp = viewportRef.current;
    const sheet = sheetRef.current;
    if (!vp || !sheet || totalScale <= 1.001) return { x: 0, y: 0 };
    const vpRect = vp.getBoundingClientRect();
    const baseW =
      baseSheetSizeRef.current?.w ??
      sheet.offsetWidth / Math.max(1, settledZoomRef.current);
    const baseH =
      baseSheetSizeRef.current?.h ??
      sheet.offsetHeight / Math.max(1, settledZoomRef.current);
    const maxX = Math.max(0, (baseW * totalScale - vpRect.width) / 2 + 24);
    const maxY = Math.max(0, (baseH * totalScale - vpRect.height) / 2 + 24);
    return {
      x: Math.max(-maxX, Math.min(maxX, x)),
      y: Math.max(-maxY, Math.min(maxY, y)),
    };
  }, []);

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

    if (backdrop && typeof backdrop.animate === "function") {
      backdrop.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 360,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      });
    }
    const anim = sheet.animate(
      [
        {
          transform: `translate3d(${panXRef.current.toFixed(2)}px, ${panYRef.current.toFixed(2)}px, 0) scale(${scaleRef.current.toFixed(4)})`,
          opacity: 1,
        },
        { transform: "translate3d(0, 28px, 0) scale(0.94)", opacity: 0 },
      ],
      {
        duration: 360,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards",
      }
    );
    anim.onfinish = finish;
    anim.oncancel = finish;
    closeTimerRef.current = window.setTimeout(finish, 400);
  }, [onClose]);

  const onCloseRef = useRef(handleAnimatedClose);
  onCloseRef.current = handleAnimatedClose;

  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    const sheet = sheetRef.current;
    if (prefersReducedMotion()) return;
    if (backdrop && typeof backdrop.animate === "function") {
      backdrop.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 420,
        easing: "ease-out",
      });
    }
    if (sheet && typeof sheet.animate === "function") {
      sheet.animate(
        [
          { transform: "translate3d(0, 24px, 0) scale(0.95)", opacity: 0 },
          { transform: "translate3d(0, 0, 0) scale(1)", opacity: 1 },
        ],
        {
          duration: 480,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }
      );
    }
  }, []);

  useEffect(() => {
    scaleRef.current = 1;
    settledZoomRef.current = 1;
    panXRef.current = 0;
    panYRef.current = 0;
    baseSheetSizeRef.current = null;
    baseContentSizeRef.current = null;
    setZoom(1);
    setSettledZoom(1);
    setBorder35mmFallback(false);
    writeSheetTransform(0, 0, 1, false);
  }, [frame?.id, currentBorder, cleanMode, writeSheetTransform]);

  useLayoutEffect(() => {
    writeSheetTransform(panXRef.current, panYRef.current, scaleRef.current, false);
  }, [settledZoom, writeSheetTransform]);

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
        onSelectIndex(activeIndex - 1);
      }
      if (e.key === "ArrowRight" && activeIndex < frames.length - 1) {
        playMechanicalSound("detent");
        onSelectIndex(activeIndex + 1);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, frames.length, handleAnimatedClose, onSelectIndex]);

  const toggleDoubleTapZoom = useCallback(
    (clientX: number, clientY: number) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const curS = scaleRef.current;
      if (curS >= 4.5) {
        scaleRef.current = 1;
        settledZoomRef.current = 1;
        panXRef.current = 0;
        panYRef.current = 0;
        setZoom(1);
        setSettledZoom(1);
        writeSheetTransform(0, 0, 1, false);
        return;
      }
      captureBaseSizes();
      const nextS = curS <= 1.05 ? 2.6 : 5.5;
      const r = vp.getBoundingClientRect();
      const cx = clientX - (r.left + r.width / 2);
      const cy = clientY - (r.top + r.height / 2);
      const k = nextS / Math.max(1, curS);
      const rawX = cx - (cx - panXRef.current) * k;
      const rawY = cy - (cy - panYRef.current) * k;
      const clamped = clampPan(rawX, rawY, nextS);
      scaleRef.current = nextS;
      settledZoomRef.current = nextS;
      panXRef.current = clamped.x;
      panYRef.current = clamped.y;
      setZoom(nextS);
      setSettledZoom(nextS);
    },
    [captureBaseSizes, clampPan, writeSheetTransform]
  );

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    let mode: "none" | "pinch" | "pan" | "swipe_frame" | "pull_exit" = "none";
    let startX = 0;
    let startY = 0;
    let latestDx = 0;
    let latestDy = 0;
    let startPanX = 0;
    let startPanY = 0;
    let startScale = 1;
    let startPinchDist = 0;
    let pinchMidX = 0;
    let pinchMidY = 0;
    let lastTapInfo: { x: number; y: number; t: number } | null = null;
    let singleTapTimer: number | null = null;
    let rafId: number | null = null;
    const samples: Array<{ x: number; y: number; t: number }> = [];

    const clearSingleTap = () => {
      if (singleTapTimer !== null) {
        window.clearTimeout(singleTapTimer);
        singleTapTimer = null;
      }
    };

    const scheduleRender = (fn: () => void) => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        fn();
      });
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) {
        clearSingleTap();
        captureBaseSizes();
        mode = "pinch";
        const [t0, t1] = [e.touches[0], e.touches[1]];
        startPinchDist = Math.max(10, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY));
        startScale = scaleRef.current;
        startPanX = panXRef.current;
        startPanY = panYRef.current;
        const r = vp.getBoundingClientRect();
        pinchMidX = (t0.clientX + t1.clientX) / 2 - (r.left + r.width / 2);
        pinchMidY = (t0.clientY + t1.clientY) / 2 - (r.top + r.height / 2);
        return;
      }
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      latestDx = 0;
      latestDy = 0;
      startPanX = panXRef.current;
      startPanY = panYRef.current;
      samples.length = 0;
      samples.push({ x: t.clientX, y: t.clientY, t: performance.now() });
      mode = scaleRef.current > 1.02 ? "pan" : "none";
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && mode === "pinch") {
        e.preventDefault();
        const [t0, t1] = [e.touches[0], e.touches[1]];
        const dist = Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY);
        const nextScale = Math.max(1, Math.min(8, startScale * (dist / startPinchDist)));
        const k = nextScale / startScale;
        const rawX = pinchMidX - (pinchMidX - startPanX) * k;
        const rawY = pinchMidY - (pinchMidY - startPanY) * k;
        const clamped = nextScale <= 1.005 ? { x: 0, y: 0 } : clampPan(rawX, rawY, nextScale);
        scaleRef.current = nextScale;
        panXRef.current = clamped.x;
        panYRef.current = clamped.y;
        scheduleRender(() => writeSheetTransform(clamped.x, clamped.y, nextScale, false));
        return;
      }

      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      latestDx = dx;
      latestDy = dy;
      samples.push({ x: t.clientX, y: t.clientY, t: performance.now() });
      if (samples.length > 5) samples.shift();

      if (mode === "pan") {
        e.preventDefault();
        const clamped = clampPan(startPanX + dx, startPanY + dy, scaleRef.current);
        panXRef.current = clamped.x;
        panYRef.current = clamped.y;
        scheduleRender(() => writeSheetTransform(clamped.x, clamped.y, scaleRef.current, false));
        return;
      }

      if (mode === "none") {
        if (Math.hypot(dx, dy) < 8) return;
        clearSingleTap();
        if (Math.abs(dy) > Math.abs(dx) * 1.2 && dy > 0) {
          mode = "pull_exit";
        } else {
          mode = "swipe_frame";
        }
      }

      if (mode === "swipe_frame") {
        e.preventDefault();
        const idx = activeIndexRef.current;
        const total = framesLengthRef.current;
        const atEdge = (dx > 0 && idx <= 0) || (dx < 0 && idx >= total - 1);
        const visualDx = atEdge ? dx * 0.35 : dx;
        scheduleRender(() => writeSheetTransform(visualDx, 0, 1, false));
      } else if (mode === "pull_exit") {
        e.preventDefault();
        const clampedDy = Math.max(0, dy);
        const s = Math.max(0.86, 1 - clampedDy / 900);
        scheduleRender(() => writeSheetTransform(0, clampedDy, s, false));
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (mode === "pinch") {
        if (e.touches.length === 0) {
          const finalScale = scaleRef.current <= 1.03 ? 1 : scaleRef.current;
          scaleRef.current = finalScale;
          settledZoomRef.current = finalScale;
          if (finalScale === 1) {
            panXRef.current = 0;
            panYRef.current = 0;
            writeSheetTransform(0, 0, 1, false);
          } else {
            const clamped = clampPan(panXRef.current, panYRef.current, finalScale);
            panXRef.current = clamped.x;
            panYRef.current = clamped.y;
          }
          setZoom(finalScale);
          setSettledZoom(finalScale);
          mode = "none";
        }
        return;
      }

      if (e.touches.length > 0) return;
      const curMode = mode;
      mode = "none";

      if (curMode === "pan") {
        if (Math.hypot(latestDx, latestDy) < 8) {
          const now = performance.now();
          if (lastTapInfo && now - lastTapInfo.t < 260) {
            lastTapInfo = null;
            clearSingleTap();
            toggleDoubleTapZoom(startX, startY);
          } else {
            lastTapInfo = { x: startX, y: startY, t: now };
            clearSingleTap();
            singleTapTimer = window.setTimeout(() => {
              singleTapTimer = null;
              lastTapInfo = null;
              setCleanMode((c) => !c);
            }, 240);
          }
        }
        return;
      }

      let vx = 0;
      let vy = 0;
      if (samples.length >= 2) {
        const recent = samples.slice(-3);
        const dt = recent[recent.length - 1].t - recent[0].t;
        const sinceLast = performance.now() - recent[recent.length - 1].t;
        if (dt > 0 && sinceLast < 90) {
          vx = (recent[recent.length - 1].x - recent[0].x) / dt;
          vy = (recent[recent.length - 1].y - recent[0].y) / dt;
        }
      }

      if (curMode === "swipe_frame") {
        const idx = activeIndexRef.current;
        const total = framesLengthRef.current;
        if ((latestDx > 48 || vx > 0.4) && idx > 0) {
          playMechanicalSound("detent");
          onSelectIndexRef.current(idx - 1);
          return;
        }
        if ((latestDx < -48 || vx < -0.4) && idx < total - 1) {
          playMechanicalSound("detent");
          onSelectIndexRef.current(idx + 1);
          return;
        }
        writeSheetTransform(0, 0, 1, true);
        return;
      }

      if (curMode === "pull_exit") {
        if (latestDy > 80 || vy > 0.45) {
          playMechanicalSound("detent");
          onCloseRef.current();
        } else {
          writeSheetTransform(0, 0, 1, true);
        }
        return;
      }

      if (curMode === "none") {
        const now = performance.now();
        if (
          lastTapInfo &&
          now - lastTapInfo.t < 260 &&
          Math.hypot(startX - lastTapInfo.x, startY - lastTapInfo.y) < 28
        ) {
          lastTapInfo = null;
          clearSingleTap();
          toggleDoubleTapZoom(startX, startY);
        } else {
          lastTapInfo = { x: startX, y: startY, t: now };
          clearSingleTap();
          singleTapTimer = window.setTimeout(() => {
            singleTapTimer = null;
            lastTapInfo = null;
            setCleanMode((c) => !c);
          }, 240);
        }
      }
    };

    vp.addEventListener("touchstart", onTouchStart, { passive: true });
    vp.addEventListener("touchmove", onTouchMove, { passive: false });
    vp.addEventListener("touchend", onTouchEnd, { passive: true });
    vp.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      clearSingleTap();
      if (rafId !== null) cancelAnimationFrame(rafId);
      vp.removeEventListener("touchstart", onTouchStart);
      vp.removeEventListener("touchmove", onTouchMove);
      vp.removeEventListener("touchend", onTouchEnd);
      vp.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [captureBaseSizes, clampPan, toggleDoubleTapZoom, writeSheetTransform]);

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

  const modalNode = (
    <div
      ref={backdropRef}
      className={`print-lb-backdrop ${cleanMode ? "is-clean" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={`24MP PRINT ${frame.frame_number}`}
    >
      {!cleanMode && (
        <header className="print-lb-topbar">
          <button
            type="button"
            className="topbar-icon-btn"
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
      )}

      <div
        ref={viewportRef}
        className="print-lb-viewport"
        onPointerDown={(e) => {
          if (e.pointerType === "touch") return;
          dragRef.current = {
            x: e.clientX,
            y: e.clientY,
            startX: panXRef.current,
            startY: panYRef.current,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          if (e.pointerType === "touch" || !dragRef.current) return;
          const dx = e.clientX - dragRef.current.x;
          const dy = e.clientY - dragRef.current.y;
          if (Math.hypot(dx, dy) > 5) dragRef.current.moved = true;
          if (scaleRef.current <= 1.02) return;
          const clamped = clampPan(
            dragRef.current.startX + dx,
            dragRef.current.startY + dy,
            scaleRef.current
          );
          panXRef.current = clamped.x;
          panYRef.current = clamped.y;
          writeSheetTransform(clamped.x, clamped.y, scaleRef.current, false);
        }}
        onPointerUp={(e) => {
          if (e.pointerType === "touch") return;
          const moved = dragRef.current?.moved ?? false;
          dragRef.current = null;
          if (!moved) {
            if (e.detail === 2) {
              toggleDoubleTapZoom(e.clientX, e.clientY);
            } else {
              setCleanMode((v) => !v);
            }
          }
        }}
        onPointerCancel={(e) => {
          if (e.pointerType === "touch") return;
          dragRef.current = null;
        }}
      >
        <div
          ref={sheetRef}
          className={`print-lb-sheet is-mode-${currentBorder} ${
            isPortrait ? "is-portrait" : "is-landscape"
          } ${isLayoutZoomed ? "is-zoomed" : ""}`}
          style={{ cursor: zoom > 1 ? "grab" : "zoom-in" }}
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

      {!cleanMode && (
        <footer className="print-lb-dock">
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
      )}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
