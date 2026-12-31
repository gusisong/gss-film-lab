import { RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { filmLabApi } from "../api/client";
import { useZoomPanLightbox } from "../hooks/useZoomPanLightbox";
import {
  BorderMode,
  FrameRecord,
  ImmichEditionKind,
  ImmichLinkResponse,
  getStockMeta,
} from "../types/api";
import { FilmFrameBorderOverlay } from "./film/FilmFrameBorderOverlay";
import { SlideMount3DModal } from "./SlideMount3DModal";
import { requestGyroPermissionFromGesture } from "../utils/gyroscope";
import { formatExifSummary } from "../utils/dateFormat";
import {
  Prefetch24mpMode,
  get24mpPrefetchMode,
  isImageDecoded,
  markImageDecoded,
  preloadImage,
  record24mpLoadDurationMs,
  resolve24mpFetchPolicy,
  subscribe24mpPrefetchMode,
} from "../utils/imagePreload";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { prefersReducedMotion } from "../utils/motionPhysics";
import { SegmentedSwitch } from "./ui";
import {
  compositeFrameForShare,
  shareFileSynchronously,
  warmRebateFonts,
} from "../utils/borderExport";
import {
  IconBack,
  IconBorder35mm,
  IconBorderPaper,
  IconImmichAlbum,
  IconShareExport,
} from "./icons/EtchedIcons";

interface LoupeEnlargerInspectLayerProps {
  frames: FrameRecord[];
  activeIndex: number;
  isDemoMode: boolean;
  isOnline?: boolean;
  rawPurged?: boolean;
  onSelectIndex: (idx: number) => void;
  onSetFrameImmichEdition?: (
    frame: FrameRecord,
    edition: ImmichEditionKind,
    enabled: boolean
  ) => Promise<void>;
  onClose: () => void;
}

const BORDER_MODE_OPTIONS = [
  { id: "none", label: "FULL" },
  { id: "paper", label: "PAPER" },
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

interface InspectSlideCardProps {
  slideFrame: FrameRecord;
  slotOffset: -1 | 0 | 1;
  border: BorderMode;
  isDemoMode: boolean;
  isOnline: boolean;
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
  allowFullResLoad: boolean;
  onActiveFullLoaded: (frameId: string, loaded: boolean) => void;
}

/**
 * Single carousel slot keyed by `frame.id` so a peeking neighbor promoted into
 * center reuses its exact DOM node and GPU-decoded image textures (zero flash).
 * Strictly omits `will-change: transform` on zoomed 24MP containers (ADR-022 / ADR-023).
 */
function InspectSlideCard({
  slideFrame,
  slotOffset,
  border,
  isDemoMode,
  isOnline,
  vpSize,
  zoom,
  isLayoutZoomed,
  zoomedContentStyle,
  sheetRef,
  contentBoxRef,
  imgRef,
  allowFullResLoad,
  onActiveFullLoaded,
}: InspectSlideCardProps) {
  const isActive = slotOffset === 0;
  const isPortrait = slideFrame.height > slideFrame.width;
  const hasPrintMaster = Boolean(slideFrame.print_url);
  const fullResUrl = hasPrintMaster
    ? !isDemoMode && slideFrame.print_url
      ? `${slideFrame.print_url}${slideFrame.print_url.includes("?") ? "&" : "?"}border=none`
      : slideFrame.print_url ?? ""
    : slideFrame.contact_url ?? "";
  const showOfflineProof = !isOnline && hasPrintMaster;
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
  const [l2ReadyUrl, setL2ReadyUrl] = useState<string | null>(null);
  const fullLoadStartRef = useRef<number | null>(null);

  const isL1Loaded = Boolean(midUrl) && (l1ReadyUrl === midUrl || isImageDecoded(midUrl));
  const isL2Loaded = Boolean(fullResUrl) && l2ReadyUrl === fullResUrl;
  const shouldMountFullRes =
    isActive &&
    Boolean(fullResUrl) &&
    !showOfflineProof &&
    (allowFullResLoad || isImageDecoded(fullResUrl));
  const hasPlaceholder = Boolean(thumbUrl || midUrl);

  useEffect(() => {
    if (shouldMountFullRes && !isL2Loaded && fullLoadStartRef.current === null) {
      fullLoadStartRef.current = typeof performance !== "undefined" ? performance.now() : Date.now();
    } else if (!shouldMountFullRes) {
      fullLoadStartRef.current = null;
    }
  }, [isL2Loaded, shouldMountFullRes]);

  useEffect(() => {
    if (!isActive) {
      setL2ReadyUrl(null);
    }
  }, [isActive]);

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
          if (fullLoadStartRef.current !== null) {
            const now = typeof performance !== "undefined" ? performance.now() : Date.now();
            record24mpLoadDurationMs(now - fullLoadStartRef.current);
            fullLoadStartRef.current = null;
          }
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

  const slideClass = isActive ? "inspect-sheet" : "inspect-sheet-peek";
  const frameClass = isActive ? "inspect-photo-frame" : "inspect-photo-frame-peek";

  const layers = (
    <>
      {thumbUrl && (
        <img
          src={thumbUrl}
          alt=""
          aria-hidden="true"
          className="inspect-img-placeholder is-l0"
          loading="eager"
          decoding="sync"
          draggable={false}
        />
      )}
      {midUrl && (
        <img
          ref={(el) => {
            if (el && el.complete && el.naturalWidth > 0 && !isL1Loaded) {
              commitDecoded(el, midUrl, "mid");
            }
          }}
          src={midUrl}
          alt={isActive ? "" : slideFrame.original_filename}
          aria-hidden={isActive ? true : undefined}
          className={`inspect-img-placeholder is-l1 ${
            isL1Loaded || !thumbUrl ? "is-loaded" : ""
          }`}
          loading="eager"
          decoding="async"
          draggable={false}
          onLoad={(e) => commitDecoded(e.currentTarget, midUrl, "mid")}
        />
      )}
      {shouldMountFullRes && (
        <img
          ref={(el) => {
            imgRef.current = el;
            if (el && el.complete && el.naturalWidth > 0 && !isL2Loaded) {
              commitDecoded(el, fullResUrl, "full");
            }
          }}
          src={fullResUrl}
          alt={slideFrame.original_filename}
          className={`inspect-img ${border === "35mm" ? "is-35mm-img" : ""} ${
            isL2Loaded ? "is-loaded" : ""
          }`}
          decoding="async"
          draggable={false}
          onLoad={(e) => commitDecoded(e.currentTarget, fullResUrl, "full")}
        />
      )}
      {!isL2Loaded && !hasPlaceholder && (
        <div className="inspect-loading mono" aria-hidden="true">
          <span className="safelight-orb" />
        </div>
      )}
    </>
  );

  return (
    <div
      className="inspect-carousel-slide"
      data-slot={slotOffset}
      style={{
        left: `calc(${slotOffset * 100}% + ${slotOffset * CAROUSEL_GAP_PX}px)`,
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
            className={`inspect-35mm-stage ${isPortrait ? "is-portrait" : "is-landscape"}`}
            style={isActive ? zoomedContentStyle : undefined}
          >
            <div className={`${frameClass} is-35mm-gate`}>{layers}</div>
            <FilmFrameBorderOverlay
              stockId={slideFrame.params.stock}
              frameNumber={slideFrame.frame_number}
              frameSeed={slideFrame.id}
              rollSeed={slideFrame.roll_id}
              capturedAt={slideFrame.captured_at}
              isPortrait={isPortrait}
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

/**
 * Embedded Z-4 1:1 24MP Enlarger Inspection Layer launched from the 4× Optical Loupe.
 * Preserves battle-tested L0->L1->L2 decode, settledZoom layout resampling, upright portrait
 * rotation, Clean Mode, live FULL/PAPER/35MM edition preview, edition sync toggle latches,
 * and synchronous zero-await iOS `immich://` handoff links.
 */
export function LoupeEnlargerInspectLayer({
  frames,
  activeIndex,
  isDemoMode,
  isOnline = true,
  rawPurged = false,
  onSelectIndex,
  onSetFrameImmichEdition,
  onClose,
}: LoupeEnlargerInspectLayerProps) {
  const frame = frames[activeIndex] ?? frames[0] ?? null;
  const [cleanMode, setCleanMode] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [settledZoom, setSettledZoom] = useState(1);
  const [activeFullLoadedId, setActiveFullLoadedId] = useState<string | null>(null);
  const [previewBorder, setPreviewBorder] = useState<BorderMode>("none");
  const [editionBusy, setEditionBusy] = useState(false);
  const [slide3dOpen, setSlide3dOpen] = useState(false);
  const [prefetchMode, setPrefetchMode] = useState<Prefetch24mpMode>(() => get24mpPrefetchMode());
  const [manual24mpFrameIds, setManual24mpFrameIds] = useState<Set<string>>(() => new Set());
  const [dwellReadyFrameId, setDwellReadyFrameId] = useState<string | null>(null);
  const [exportState, setExportState] = useState<"idle" | "busy" | "ready_tap" | "saved">("idle");
  const [exportError, setExportError] = useState<string | null>(null);
  const [immichLink, setImmichLink] = useState<ImmichLinkResponse | null>(null);
  const [vpSize, setVpSize] = useState<{ w: number; h: number }>(() => {
    if (typeof window === "undefined") return { w: 390, h: 660 };
    return {
      w: window.innerWidth,
      h: Math.max(320, window.innerHeight - 140),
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
  const repollTimersRef = useRef<number[]>([]);
  const exportResetTimerRef = useRef<number | null>(null);
  const prebakedRef = useRef<{ key: string; file: File } | null>(null);
  const prebakeSeqRef = useRef(0);

  const settledZoomRef = useRef(1);
  const baseSheetSizeRef = useRef<{ w: number; h: number } | null>(null);
  const baseContentSizeRef = useRef<{ w: number; h: number } | null>(null);

  const currentBorder = previewBorder;
  const fetchPolicy = resolve24mpFetchPolicy(prefetchMode);
  const activeFullResUrl = frame?.print_url
    ? !isDemoMode
      ? `${frame.print_url}${frame.print_url.includes("?") ? "&" : "?"}border=none`
      : frame.print_url
    : frame?.contact_url ?? "";
  const isActive24mpAlreadyDecoded = Boolean(activeFullResUrl) && isImageDecoded(activeFullResUrl);
  const allowActive24mp = Boolean(
    frame &&
      (!fetchPolicy.deferActive24mp ||
        isActive24mpAlreadyDecoded ||
        manual24mpFrameIds.has(frame.id) ||
        zoom > 1.05 ||
        dwellReadyFrameId === frame.id)
  );

  useEffect(() => {
    return subscribe24mpPrefetchMode(() => setPrefetchMode(get24mpPrefetchMode()));
  }, []);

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

  // In AUTO weak-network mode, wait 650ms of dwell before pulling active 24MP master.
  // In OFF mode, never auto-trigger (requires explicit tap, zoom > 1.05x, or SAVE).
  useEffect(() => {
    if (!frame?.print_url || !isOnline || isDemoMode) {
      setDwellReadyFrameId(null);
      return;
    }
    if (fetchPolicy.mode !== "auto" || !fetchPolicy.deferActive24mp) {
      setDwellReadyFrameId(null);
      return;
    }
    const targetId = frame.id;
    setDwellReadyFrameId(null);
    const timer = window.setTimeout(() => {
      setDwellReadyFrameId(targetId);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [fetchPolicy.deferActive24mp, fetchPolicy.mode, frame?.id, frame?.print_url, isDemoMode, isOnline]);

  // Controlled neighbor prefetch: always fetch lightweight thumbs/1200px proofs;
  // only prefetch neighbor 24MP masters when policy allows and active frame finished loading.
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

  useEffect(() => {
    if (
      !fetchPolicy.allowNeighbor24mpPrefetch ||
      !isOnline ||
      isDemoMode ||
      !frame ||
      activeFullLoadedId !== frame.id
    ) {
      return;
    }
    [activeIndex + 1, activeIndex - 1].forEach((idx) => {
      const f = frames[idx];
      if (!f?.print_url) return;
      const neighborUrl = `${f.print_url}${f.print_url.includes("?") ? "&" : "?"}border=none`;
      void preloadImage(neighborUrl, "low");
    });
  }, [activeFullLoadedId, activeIndex, fetchPolicy.allowNeighbor24mpPrefetch, frame, frames, isDemoMode, isOnline]);

  // Pre-resolve synchronous immich:// link for the active frame & border edition
  const fetchImmichLink = useCallback(
    async (targetFrameId: string, border: BorderMode, signal?: { cancelled: boolean }) => {
      try {
        const res = await filmLabApi.getFrameImmichLink(targetFrameId, border);
        if (!signal?.cancelled) {
          setImmichLink(res);
        }
      } catch {
        if (!signal?.cancelled) {
          setImmichLink(null);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!frame || !frame.print_url) {
      setImmichLink(null);
      return;
    }
    const signal = { cancelled: false };
    void fetchImmichLink(frame.id, currentBorder, signal);
    return () => {
      signal.cancelled = true;
    };
  }, [
    currentBorder,
    fetchImmichLink,
    frame?.id,
    frame?.immich_35mm_enabled,
    frame?.immich_paper_enabled,
    frame?.print_url,
    frame?.status,
  ]);

  useEffect(() => {
    void warmRebateFonts();
    return () => {
      repollTimersRef.current.forEach((id) => window.clearTimeout(id));
      repollTimersRef.current = [];
      prebakedRef.current = null;
    };
  }, []);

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
        duration: 220,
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
          transform: `translate3d(${panX.toFixed(2)}px, ${panY.toFixed(2)}px, 0) scale(${(relScale * 0.88).toFixed(4)})`,
          opacity: 0,
        },
      ],
      {
        duration: 220,
        easing: "cubic-bezier(0.2, 0, 0, 1)",
        fill: "forwards",
      }
    );
    anim.onfinish = finish;
    anim.oncancel = finish;
    closeTimerRef.current = window.setTimeout(finish, 260);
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
    enableOpticalBlurPulse: true,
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
          { transform: "scale(0.91)", opacity: 0 },
          { transform: "scale(1)", opacity: 1 },
        ],
        {
          duration: 300,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }
      );
      sheet.animate(
        [{ filter: "blur(2px)" }, { filter: "blur(0px)" }],
        {
          duration: 180,
          easing: "ease-out",
        }
      );
    }
  }, []);

  useEffect(() => {
    settledZoomRef.current = 1;
    baseSheetSizeRef.current = null;
    baseContentSizeRef.current = null;
  }, [frame?.id, currentBorder]);

  useLayoutEffect(() => {
    syncTargetTransform();
  }, [settledZoom, syncTargetTransform]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      if (exportResetTimerRef.current !== null) {
        window.clearTimeout(exportResetTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        handleAnimatedClose();
      }
      if (e.key === "ArrowLeft" && activeIndex > 0 && zoom <= 1.02) {
        playMechanicalSound("detent");
        animateSwipeBy("prev", () => onSelectIndex(activeIndex - 1));
      }
      if (e.key === "ArrowRight" && activeIndex < frames.length - 1 && zoom <= 1.02) {
        playMechanicalSound("detent");
        animateSwipeBy("next", () => onSelectIndex(activeIndex + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [activeIndex, animateSwipeBy, frames.length, handleAnimatedClose, onSelectIndex, zoom]);

  if (!frame) return null;

  const isFullLoaded = activeFullLoadedId === frame.id;
  const stockMeta = getStockMeta(frame.params.stock);
  const exifText = formatExifSummary([
    frame.aperture,
    frame.shutter_speed,
    frame.iso ? `ISO ${frame.iso}` : null,
  ]);
  const hasPrintMaster = Boolean(frame.print_url);
  const isPrintQueued = frame.status === "print_queued";
  const paperEnabled = Boolean(frame.immich_paper_enabled);
  const film35Enabled = Boolean(frame.immich_35mm_enabled);
  const activeEdition: ImmichEditionKind | null =
    currentBorder === "paper" || currentBorder === "35mm" ? currentBorder : null;
  const activeEditionEnabled =
    activeEdition === "paper"
      ? paperEnabled
      : activeEdition === "35mm"
        ? film35Enabled
        : false;
  const immichUrl = immichLink?.asset_url || immichLink?.album_url || null;
  const isExactAsset = Boolean(immichLink?.asset_url);
  const canOpenImmich = Boolean(hasPrintMaster && immichUrl && isOnline);
  const canExport = hasPrintMaster || Boolean(frame.contact_url);
  const exportKey = `${frame.id}:${currentBorder}:${
    hasPrintMaster ? (isFullLoaded ? "24m" : "mid") : "proof"
  }`;

  // Background 1-slot ephemeral pre-bake so tapping SAVE invokes iOS Share Sheet
  // synchronously inside onClick (0ms async gap, zero ugly fallback modal).
  useEffect(() => {
    if (!canExport) {
      prebakedRef.current = null;
      return;
    }
    // Skip silent background 24MP fetch when deferred by weak-network / OFF policy.
    if (hasPrintMaster && isOnline && !allowActive24mp && !isFullLoaded) {
      prebakedRef.current = null;
      return;
    }
    const seq = ++prebakeSeqRef.current;
    prebakedRef.current = null;
    setExportState((prev) => (prev === "ready_tap" ? "idle" : prev));
    const timer = window.setTimeout(() => {
      const printUrl = frame.print_url
        ? !isDemoMode
          ? `${frame.print_url}${frame.print_url.includes("?") ? "&" : "?"}border=none`
          : frame.print_url
        : null;
      const candidates: Array<string | null | undefined> = isOnline
        ? [printUrl, frame.contact_url, frame.contact_thumb_url]
        : [frame.contact_url, frame.contact_thumb_url, printUrl];
      const overlaySvgEl =
        currentBorder === "35mm"
          ? sheetRef.current?.querySelector<SVGSVGElement>("svg.inspect-35mm-overlay") ?? null
          : null;
      const liveSourceImg =
        imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0 && isFullLoaded
          ? imgRef.current
          : null;
      void compositeFrameForShare({
        imageUrls: candidates,
        sourceImg: liveSourceImg,
        borderMode: currentBorder,
        frame,
        overlaySvgEl,
      })
        .then((res) => {
          if (prebakeSeqRef.current !== seq) return;
          prebakedRef.current = {
            key: exportKey,
            file: new File([res.blob], res.filename, { type: "image/jpeg" }),
          };
        })
        .catch(() => {
          // Silent background miss; click handler will retry cleanly.
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
    };
  }, [allowActive24mp, canExport, currentBorder, exportKey, frame, hasPrintMaster, isDemoMode, isFullLoaded, isOnline]);

  const isLayoutZoomed = settledZoom > 1.05 && baseContentSizeRef.current !== null;
  const zoomedContentStyle = isLayoutZoomed
    ? {
        width: `${Math.round(baseContentSizeRef.current!.w * settledZoom)}px`,
        height: `${Math.round(baseContentSizeRef.current!.h * settledZoom)}px`,
        maxWidth: "none",
        maxHeight: "none",
      }
    : undefined;

  const visibleSlides: Array<{ slideFrame: FrameRecord; slotOffset: -1 | 0 | 1 }> = [];
  if (frames[activeIndex - 1]) {
    visibleSlides.push({ slideFrame: frames[activeIndex - 1], slotOffset: -1 });
  }
  visibleSlides.push({ slideFrame: frame, slotOffset: 0 });
  if (frames[activeIndex + 1]) {
    visibleSlides.push({ slideFrame: frames[activeIndex + 1], slotOffset: 1 });
  }

  const handleToggleEdition = async () => {
    if (!activeEdition || !onSetFrameImmichEdition || !hasPrintMaster || editionBusy) return;
    playMechanicalSound("switch");
    setEditionBusy(true);
    const nextEnabled = !activeEditionEnabled;
    const targetFrameId = frame.id;
    const targetBorder = currentBorder;
    try {
      await onSetFrameImmichEdition(frame, activeEdition, nextEnabled);
      if (nextEnabled) {
        repollTimersRef.current.forEach((id) => window.clearTimeout(id));
        repollTimersRef.current = [];
        // Backend #2 triggers a debounced Immich library scan; re-poll at 1.5s and 4.5s.
        [1500, 4500].forEach((delayMs) => {
          const timerId = window.setTimeout(() => {
            repollTimersRef.current = repollTimersRef.current.filter((id) => id !== timerId);
            void fetchImmichLink(targetFrameId, targetBorder);
          }, delayMs);
          repollTimersRef.current.push(timerId);
        });
      }
    } finally {
      setEditionBusy(false);
    }
  };

  const finishShareOutcome = (outcome: "shared" | "downloaded" | "cancelled" | "needs_tap") => {
    if (outcome === "needs_tap") {
      setExportState("ready_tap");
      return;
    }
    if (outcome !== "cancelled") {
      setExportState("saved");
      playMechanicalSound("latch");
      exportResetTimerRef.current = window.setTimeout(() => {
        setExportState("idle");
      }, 1600);
    } else {
      setExportState("idle");
    }
  };

  const handleLocalExport = () => {
    if (exportState === "busy" || !canExport) return;
    setExportError(null);
    if (exportResetTimerRef.current !== null) {
      window.clearTimeout(exportResetTimerRef.current);
      exportResetTimerRef.current = null;
    }

    // Synchronous fast path: zero await before navigator.share keeps iOS gesture activation alive.
    const prebaked = prebakedRef.current;
    if (prebaked && prebaked.key === exportKey) {
      playMechanicalSound("switch");
      void shareFileSynchronously(prebaked.file).then(finishShareOutcome);
      return;
    }

    const printUrl = frame.print_url
      ? !isDemoMode
        ? `${frame.print_url}${frame.print_url.includes("?") ? "&" : "?"}border=none`
        : frame.print_url
      : null;
    const candidates: Array<string | null | undefined> = isOnline
      ? [printUrl, frame.contact_url, frame.contact_thumb_url]
      : [frame.contact_url, frame.contact_thumb_url, printUrl];
    if (!candidates.some((u) => Boolean(u))) {
      setExportError("NO IMAGE AVAILABLE");
      return;
    }

    playMechanicalSound("switch");
    setExportState("busy");
    if (frame.print_url) {
      setManual24mpFrameIds((prev) => {
        if (prev.has(frame.id)) return prev;
        const next = new Set(prev);
        next.add(frame.id);
        return next;
      });
    }
    const seq = prebakeSeqRef.current;
    const overlaySvgEl =
      currentBorder === "35mm"
        ? sheetRef.current?.querySelector<SVGSVGElement>("svg.inspect-35mm-overlay") ?? null
        : null;
    const liveSourceImg =
      imgRef.current && imgRef.current.complete && imgRef.current.naturalWidth > 0 && isFullLoaded
        ? imgRef.current
        : null;

    void compositeFrameForShare({
      imageUrls: candidates,
      sourceImg: liveSourceImg,
      borderMode: currentBorder,
      frame,
      overlaySvgEl,
    })
      .then((result) => {
        const file = new File([result.blob], result.filename, { type: "image/jpeg" });
        if (prebakeSeqRef.current === seq) {
          prebakedRef.current = { key: exportKey, file };
        }
        return shareFileSynchronously(file);
      })
      .then(finishShareOutcome)
      .catch((err) => {
        setExportState("idle");
        setExportError(err instanceof Error ? err.message : "EXPORT FAILED");
      });
  };

  const modalNode = (
    <div
      ref={backdropRef}
      className={`inspect-layer-backdrop ${cleanMode ? "is-clean" : ""}`}
      data-testid="loupe-enlarger-inspect"
      role="dialog"
      aria-modal="true"
      aria-label={`1:1 INSPECT ${frame.frame_number}`}
    >
      <header className="inspect-layer-topbar" aria-hidden={cleanMode}>
        <button
          type="button"
          className="topbar-icon-btn"
          tabIndex={cleanMode ? -1 : 0}
          onClick={handleAnimatedClose}
          aria-label="Back to 4× Loupe"
        >
          <IconBack size={18} />
        </button>

        <div className="inspect-layer-meta mono">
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
            {hasPrintMaster ? (
              !isOnline && !isFullLoaded ? (
                "LOCAL PROOF"
              ) : isFullLoaded ? (
                "24MP"
              ) : !allowActive24mp ? (
                <button
                  type="button"
                  className="l2-slide-3d-btn mono"
                  data-testid="inspect-load-24mp-btn"
                  style={{ height: "20px", padding: "0 6px", fontSize: "9px", verticalAlign: "middle" }}
                  onClick={() => {
                    playMechanicalSound("detent");
                    setManual24mpFrameIds((prev) => {
                      const next = new Set(prev);
                      next.add(frame.id);
                      return next;
                    });
                  }}
                >
                  LOAD 24MP
                </button>
              ) : (
                <span className="inspect-loading-tag">24MP · LOADING</span>
              )
            ) : (
              "PROOF"
            )}
            {zoom > 1.05 ? ` · ${zoom.toFixed(1)}×` : ""}
          </span>
        </div>

        <div style={{ display: "inline-flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
          {stockMeta.category === "positive" && (
            <button
              type="button"
              className="l2-slide-3d-btn mono"
              data-testid="inspect-slide-3d-btn"
              tabIndex={cleanMode ? -1 : 0}
              aria-label="Open 3D Slide Mount"
              onClick={() => {
                playMechanicalSound("detent");
                void requestGyroPermissionFromGesture();
                setSlide3dOpen(true);
              }}
            >
              3D
            </button>
          )}
          <span className="inspect-layer-counter mono">
            {activeIndex + 1}/{frames.length}
          </span>
        </div>
      </header>

      <div ref={viewportRef} className="inspect-layer-viewport">
        <div
          ref={trackRef}
          className={`inspect-carousel-track ${zoom > 1.02 ? "is-zoomed-active" : ""}`}
        >
          {visibleSlides.map(({ slideFrame, slotOffset }) => (
            <InspectSlideCard
              key={slideFrame.id}
              slideFrame={slideFrame}
              slotOffset={slotOffset}
              border={currentBorder}
              isDemoMode={isDemoMode}
              isOnline={isOnline}
              vpSize={vpSize}
              zoom={zoom}
              isLayoutZoomed={isLayoutZoomed}
              zoomedContentStyle={zoomedContentStyle}
              sheetRef={sheetRef}
              contentBoxRef={contentBoxRef}
              imgRef={imgRef}
              allowFullResLoad={allowActive24mp}
              onActiveFullLoaded={handleActiveFullLoaded}
            />
          ))}
        </div>
      </div>

      <footer className="inspect-layer-dock" aria-hidden={cleanMode}>
        {exportError && (
          <div className="inspect-export-error mono" role="alert">
            <span>{exportError}</span>
            <button type="button" onClick={() => setExportError(null)} aria-label="Dismiss error">
              ×
            </button>
          </div>
        )}
        <div className="inspect-layer-dock-inner">
          <div className="inspect-edition-bar">
            <div className="inspect-border-switch">
              <SegmentedSwitch<BorderMode>
                options={BORDER_MODE_OPTIONS}
                value={currentBorder}
                onChange={(mode) => setPreviewBorder(mode)}
                size="md"
                fullWidth
              />
              <div className="inspect-edition-pilots" aria-hidden="true">
                <span className="inspect-pilot-slot" />
                <span className="inspect-pilot-slot">
                  <span
                    className={`inspect-pilot-dot ${paperEnabled ? "is-on" : ""}`}
                    data-testid="edition-pilot-paper"
                  />
                </span>
                <span className="inspect-pilot-slot">
                  <span
                    className={`inspect-pilot-dot ${film35Enabled ? "is-on" : ""}`}
                    data-testid="edition-pilot-35mm"
                  />
                </span>
              </div>
            </div>
          </div>

          <div className="inspect-action-grid-3">
            {/* Slot 1: Permanent SYNC / BASE status */}
            {hasPrintMaster && activeEdition && !rawPurged && onSetFrameImmichEdition ? (
              <button
                type="button"
                tabIndex={cleanMode ? -1 : 0}
                className={`btn l2-deck-btn inspect-sync-latch mono ${activeEditionEnabled ? "is-on" : ""}`}
                data-testid={`edition-sync-latch-${activeEdition}`}
                aria-pressed={activeEditionEnabled}
                disabled={editionBusy || isPrintQueued}
                onClick={() => void handleToggleEdition()}
              >
                {activeEdition === "paper" ? (
                  <IconBorderPaper size={14} />
                ) : (
                  <IconBorder35mm size={14} />
                )}
                <span className={`latch-pilot ${activeEditionEnabled ? "is-on" : ""}`} aria-hidden="true" />
                <span>
                  {editionBusy
                    ? "..."
                    : activeEdition === "paper"
                      ? activeEditionEnabled
                        ? "ON"
                        : "SYNC"
                      : activeEditionEnabled
                        ? "ON"
                        : "SYNC"}
                </span>
              </button>
            ) : hasPrintMaster && currentBorder === "none" ? (
              <button
                type="button"
                className="btn l2-deck-btn inspect-sync-latch is-base-on mono"
                aria-disabled="true"
                disabled
              >
                <span className="latch-pilot is-on" aria-hidden="true" />
                <span>BASE</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn l2-deck-btn inspect-sync-latch is-dim mono"
                aria-disabled="true"
                disabled
              >
                {activeEdition === "paper" ? (
                  <IconBorderPaper size={14} />
                ) : activeEdition === "35mm" ? (
                  <IconBorder35mm size={14} />
                ) : null}
                <span>SYNC</span>
              </button>
            )}

            {/* Slot 2: Permanent 0ms pre-baked SAVE (Safari Canvas Physical Limit) */}
            <button
              type="button"
              tabIndex={cleanMode ? -1 : 0}
              className={`btn btn-primary l2-deck-btn inspect-export-btn mono ${
                exportState === "saved"
                  ? "is-saved"
                  : exportState === "ready_tap"
                    ? "is-ready-tap"
                    : ""
              }`}
              data-testid="inspect-local-export-btn"
              aria-label={`Save ${currentBorder.toUpperCase()} JPEG to Photos`}
              disabled={!canExport || exportState === "busy"}
              onClick={handleLocalExport}
            >
              <IconShareExport size={15} />
              <span>
                {exportState === "busy"
                  ? "..."
                  : exportState === "ready_tap"
                    ? "TAP SAVE"
                    : exportState === "saved"
                      ? "SAVED"
                      : "SAVE"}
              </span>
            </button>

            {/* Slot 3: Permanent IMMICH blind-tap link (lit / dim) */}
            {canOpenImmich && immichUrl ? (
              <a
                href={immichUrl}
                tabIndex={cleanMode ? -1 : 0}
                className={`btn l2-deck-btn l2-immich-btn is-lit mono ${isExactAsset ? "is-asset" : "is-album"}`}
                data-testid="inspect-immich-link"
                aria-label={isExactAsset ? "Open asset in Immich" : "Open album in Immich"}
                onClick={() => playMechanicalSound("detent")}
              >
                <span className="l2-immich-pilot" aria-hidden="true" />
                <IconImmichAlbum size={16} />
                <span>IMMICH</span>
              </a>
            ) : (
              <button
                type="button"
                className="btn l2-deck-btn l2-immich-btn is-dim mono"
                data-testid="inspect-immich-btn-disabled"
                aria-label="Immich unavailable until printed"
                aria-disabled="true"
                disabled
              >
                <IconImmichAlbum size={16} />
                <span>IMMICH</span>
              </button>
            )}
          </div>
        </div>
      </footer>

      {slide3dOpen && stockMeta.category === "positive" && (
        <SlideMount3DModal
          frame={frame}
          isDemoMode={isDemoMode}
          isOnline={isOnline}
          onClose={() => setSlide3dOpen(false)}
        />
      )}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
