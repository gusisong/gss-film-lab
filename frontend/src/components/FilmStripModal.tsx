import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { filmLabApi } from "../api/client";
import { localDarkroomEngine } from "../engine/localDarkroomEngine";
import { fetchFrameLinearProxy } from "../engine/proxyMemoryCache";
import {
  DarkroomParams,
  FrameRecord,
  ImmichEditionKind,
  ImmichLinkResponse,
  LensFilterParams,
  getStockMeta,
  isFrameAdjusted,
  normalizeDarkroomParams,
} from "../types/api";
import { formatExifSummary, formatFrameDateTimeShort } from "../utils/dateFormat";
import { isImageDecoded, preloadImage } from "../utils/imagePreload";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { DarkroomToast } from "./DarkroomToast";
import { paramsEqual } from "./DarkroomControls";
import { LoupeEnlargerInspectLayer } from "./LoupeEnlargerInspectLayer";
import { SlideMount3DModal } from "./SlideMount3DModal";
import { WestGermanLoupe4xOverlay } from "./WestGermanLoupe4xOverlay";
import { requestGyroPermissionFromGesture } from "../utils/gyroscope";
import { IconMore, IconTrash } from "./icons/EtchedIcons";
import { IsoFilmStripSvg } from "./loupe/IsoFilmStripSvg";
import { LoupeControlDeck } from "./loupe/LoupeControlDeck";
import { LoupeMinimap } from "./loupe/LoupeMinimap";
import {
  FALLBACK_DRAFT_PARAMS,
  StripSlot,
  formatSlotNumber,
  resolveOpticalState,
} from "./loupe/loupeStripGeometry";
import { useLoupeStripPhysics } from "./loupe/useLoupeStripPhysics";

export type { StripSlot };

interface FilmStripModalProps {
  frames: FrameRecord[];
  strips: StripSlot[][];
  stripIndex: number;
  isDemoMode?: boolean;
  isOnline?: boolean;
  isUnexposed?: boolean;
  rawPurged?: boolean;
  initialFrameId?: string | null;
  initialSlotNumber?: number | null;
  initialInspect24m?: boolean;
  originRect?: DOMRect | null;
  getSlotRect?: (slotNumber: number) => DOMRect | null;
  onFocusChange?: (stripIdx: number, frameId: string | null, slotNumber: number) => void;
  onSelectStrip: (idx: number) => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onLocalEvLivePreview?: (frame: FrameRecord, params: DarkroomParams) => Promise<string | null>;
  onCommitLocalParams: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onSetFrameImmichEdition?: (
    frame: FrameRecord,
    edition: ImmichEditionKind,
    enabled: boolean
  ) => Promise<void>;
  onDeleteFrame: (frame: FrameRecord) => Promise<void>;
  onClose: () => void;
}

export function FilmStripModal({
  frames,
  strips,
  stripIndex,
  isDemoMode = false,
  isOnline = true,
  isUnexposed = false,
  rawPurged = false,
  initialFrameId = null,
  initialSlotNumber = null,
  initialInspect24m = false,
  originRect = null,
  getSlotRect,
  onFocusChange,
  onSelectStrip,
  onToggleSelection,
  onLocalEvLivePreview,
  onCommitLocalParams,
  onSetFrameImmichEdition,
  onDeleteFrame,
  onClose,
}: FilmStripModalProps) {
  const totalStrips = strips.length;
  const activeStripSlots = strips[stripIndex] ?? [];
  const firstFrameInActive = activeStripSlots.find((s) => s.frame !== null)?.frame ?? null;
  const firstMeta = firstFrameInActive ? getStockMeta(firstFrameInActive.params.stock) : null;

  const [activeOffset, setActiveOffset] = useState(0);
  const activeOffsetRef = useRef(0);
  activeOffsetRef.current = activeOffset;

  const [inspectOpen, setInspectOpen] = useState(initialInspect24m);
  const [slide3dOpen, setSlide3dOpen] = useState(false);
  const [immichLink, setImmichLink] = useState<ImmichLinkResponse | null>(null);
  const [showOverflow, setShowOverflow] = useState(false);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isComparingAB, setIsComparingAB] = useState(false);
  const [isRenderingLive, setIsRenderingLive] = useState(false);
  const [livePreviewUrl, setLivePreviewUrl] = useState<string | null>(null);
  const [liveCanvasActive, setLiveCanvasActive] = useState(false);
  const [loupeNotice, setLoupeNotice] = useState<{ kind: "warn" | "info"; text: string } | null>(
    null
  );
  const [, setDecodedTick] = useState(0);
  const [draft, setDraft] = useState<DarkroomParams>(() =>
    normalizeDarkroomParams(firstFrameInActive?.params ?? FALLBACK_DRAFT_PARAMS)
  );

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const topbarRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const overflowWrapRef = useRef<HTMLDivElement | null>(null);
  const isComparingABRef = useRef(false);
  const verticalTrackRef = useRef<HTMLDivElement | null>(null);
  const magVerticalTrackRef = useRef<HTMLDivElement | null>(null);
  const loupeOverlayRef = useRef<HTMLDivElement | null>(null);
  const magClipRef = useRef<HTMLDivElement | null>(null);
  const minimapDotRef = useRef<HTMLSpanElement | null>(null);
  const stageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const stripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const magStripRefs = useRef<Array<HTMLDivElement | null>>([]);
  const desiredColRef = useRef<number>(0);

  const previewTimerRef = useRef<number | null>(null);
  const commitTimerRef = useRef<number | null>(null);
  const previewSeqRef = useRef(0);
  const livePreviewUrlRef = useRef<string | null>(null);
  const pendingRevokeBlobsRef = useRef<Set<string>>(new Set());
  const pendingCommitRef = useRef<{ frame: FrameRecord; params: DarkroomParams } | null>(null);
  const liveProxyRef = useRef<{ frameId: string; buf: ArrayBuffer | null }>({
    frameId: "",
    buf: null,
  });
  const liveCanvasAttachedRef = useRef<{ table: HTMLCanvasElement | null; mag: HTMLCanvasElement | null }>({
    table: null,
    mag: null,
  });
  const onCommitLocalParamsRef = useRef(onCommitLocalParams);
  onCommitLocalParamsRef.current = onCommitLocalParams;

  const handleAttachLiveCanvas = useCallback(
    (variant: "table" | "mag", canvas: HTMLCanvasElement | null) => {
      const layerName = variant === "mag" ? "loupe-mag" : "loupe-table";
      const prev = liveCanvasAttachedRef.current[variant];
      if (prev === canvas) return;
      liveCanvasAttachedRef.current[variant] = canvas;
      if (canvas) {
        localDarkroomEngine.attachLiveCanvas(layerName, canvas);
      } else {
        localDarkroomEngine.detachLiveCanvas(layerName);
      }
    },
    []
  );

  const setComparingAB = useCallback((next: boolean) => {
    if (isComparingABRef.current === next) return;
    isComparingABRef.current = next;
    setIsComparingAB(next);
  }, []);

  const revokeAllPendingBlobs = useCallback(() => {
    pendingRevokeBlobsRef.current.forEach((url) => URL.revokeObjectURL(url));
    pendingRevokeBlobsRef.current.clear();
  }, []);

  const replaceLivePreviewUrl = useCallback((nextUrl: string | null) => {
    const prev = livePreviewUrlRef.current;
    livePreviewUrlRef.current = nextUrl;
    setLivePreviewUrl(nextUrl);
    if (prev && prev !== nextUrl && prev.startsWith("blob:")) {
      // Hold revocation until DoubleBufferedFrameImage settles on the newer URL.
      pendingRevokeBlobsRef.current.add(prev);
    }
  }, []);

  const handleLivePreviewSettled = useCallback((settledUrl: string) => {
    const toRevoke: string[] = [];
    pendingRevokeBlobsRef.current.forEach((url) => {
      if (url !== settledUrl && url !== livePreviewUrlRef.current) {
        toRevoke.push(url);
      }
    });
    for (const url of toRevoke) {
      pendingRevokeBlobsRef.current.delete(url);
      URL.revokeObjectURL(url);
    }
  }, []);

  const clearPendingEvTimers = useCallback(() => {
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
  }, []);

  const flushPendingCommit = useCallback(() => {
    if (commitTimerRef.current !== null) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const pending = pendingCommitRef.current;
    pendingCommitRef.current = null;
    if (!pending) return;
    void onCommitLocalParamsRef.current(pending.frame, pending.params).catch((err) => {
      setLoupeNotice({
        kind: "warn",
        text: err instanceof Error ? err.message : "LOCAL RENDER FAILED",
      });
    });
  }, []);

  const activeSlot =
    activeStripSlots[Math.min(activeOffset, Math.max(0, activeStripSlots.length - 1))] ?? null;
  const activeFrame = activeSlot?.frame ?? null;
  const activeOpticalState = isRenderingLive ? "active" : resolveOpticalState(activeFrame);
  const canInspectActiveFrame = Boolean(
    activeFrame &&
      !isUnexposed &&
      activeFrame.status !== "uploading" &&
      activeFrame.status !== "latent_ready"
  );
  const activeIsAdjusted = activeFrame ? isFrameAdjusted(activeFrame) : false;
  const activeBaselineUrl = activeFrame?.baseline_contact_url ?? null;
  const activeIsReDeveloping = activeFrame
    ? activeFrame.status === "uploading" ||
      activeFrame.status === "latent_ready" ||
      activeFrame.status === "contact_queued"
    : false;
  const canCompareAB = Boolean(
    activeFrame && activeBaselineUrl && activeIsAdjusted && !activeIsReDeveloping
  );

  const inspectFrames = useMemo(
    () => frames.filter((f) => f.status !== "uploading" && f.status !== "latent_ready"),
    [frames]
  );
  const inspectActiveIndex = useMemo(() => {
    if (!activeFrame) return 0;
    const idx = inspectFrames.findIndex((f) => f.id === activeFrame.id);
    return idx >= 0 ? idx : 0;
  }, [activeFrame, inspectFrames]);

  const openInspectLayer = useCallback(() => {
    if (!canInspectActiveFrame || inspectFrames.length === 0) return;
    flushPendingCommit();
    playMechanicalSound("detent");
    setInspectOpen(true);
  }, [canInspectActiveFrame, flushPendingCommit, inspectFrames.length]);

  const handleCloseModal = useCallback(() => {
    flushPendingCommit();
    clearPendingEvTimers();
    replaceLivePreviewUrl(null);
    onClose();
  }, [clearPendingEvTimers, flushPendingCommit, onClose, replaceLivePreviewUrl]);

  const {
    abTimerRef,
    abTriggeredDuringPressRef,
    clearAbTimer,
    findOffsetForDesiredCol,
    snapToSlotOffset,
    handleAnimatedClose,
    handleViewportWheel,
  } = useLoupeStripPhysics({
    strips,
    stripIndex,
    initialFrameId,
    initialSlotNumber,
    originRect,
    getSlotRect,
    onFocusChange,
    onSelectStrip,
    onClose: handleCloseModal,
    activeOffset,
    activeOffsetRef,
    setActiveOffset,
    desiredColRef,
    canCompareAB,
    canInspectActiveFrame,
    onSetComparingAB: setComparingAB,
    onOpenInspectLayer: openInspectLayer,
    backdropRef,
    topbarRef,
    viewportRef,
    dockRef,
    verticalTrackRef,
    magVerticalTrackRef,
    loupeOverlayRef,
    minimapDotRef,
    stageRefs,
    stripRefs,
    magStripRefs,
  });

  const { occupiedSlots, culledSlots, adjustedSlots, printedSlots, dirtySlots } = useMemo(() => {
    const occ = new Set<number>();
    const culled = new Set<number>();
    const adj = new Set<number>();
    const printed = new Set<number>();
    const dirty = new Set<number>();
    for (const f of frames) {
      occ.add(f.frame_index);
      if (!f.selected_for_print) culled.add(f.frame_index);
      if (isFrameAdjusted(f)) adj.add(f.frame_index);
      if (f.print_dirty || f.status === "print_dirty") dirty.add(f.frame_index);
      else if (f.status === "print_ready") printed.add(f.frame_index);
    }
    return {
      occupiedSlots: occ,
      culledSlots: culled,
      adjustedSlots: adj,
      printedSlots: printed,
      dirtySlots: dirty,
    };
  }, [frames]);

  const activePhysicalRow = useMemo(() => {
    const s = activeStripSlots[0];
    return s ? Math.floor((s.slotNumber - 1) / 6) : stripIndex;
  }, [activeStripSlots, stripIndex]);

  useEffect(() => {
    return () => {
      flushPendingCommit();
      clearPendingEvTimers();
      replaceLivePreviewUrl(null);
      revokeAllPendingBlobs();
    };
  }, [clearPendingEvTimers, flushPendingCommit, replaceLivePreviewUrl, revokeAllPendingBlobs]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (inspectOpen) return;
      if (e.key === "Escape") {
        if (showRemoveConfirm) {
          if (!isRemoving) setShowRemoveConfirm(false);
        } else if (showOverflow) {
          setShowOverflow(false);
        } else {
          handleAnimatedClose();
        }
        return;
      }
      if (showRemoveConfirm) return;
      if (e.key === "ArrowUp" && stripIndex > 0) onSelectStrip(stripIndex - 1);
      if (e.key === "ArrowDown" && stripIndex < totalStrips - 1) onSelectStrip(stripIndex + 1);
      if (e.key === "ArrowLeft" && activeOffset > 0)
        snapToSlotOffset(stripIndex, activeOffset - 1, true);
      if (e.key === "ArrowRight" && activeOffset < activeStripSlots.length - 1) {
        snapToSlotOffset(stripIndex, activeOffset + 1, true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeOffset,
    activeStripSlots.length,
    handleAnimatedClose,
    inspectOpen,
    isRemoving,
    onSelectStrip,
    showOverflow,
    showRemoveConfirm,
    snapToSlotOffset,
    stripIndex,
    totalStrips,
  ]);

  const handleSelectInspectIndex = useCallback(
    (nextIdx: number) => {
      const target = inspectFrames[nextIdx];
      if (!target) return;
      for (let sIdx = 0; sIdx < strips.length; sIdx += 1) {
        const slotOff = strips[sIdx].findIndex((s) => s.frame?.id === target.id);
        if (slotOff >= 0) {
          desiredColRef.current = (strips[sIdx][slotOff].slotNumber - 1) % 6;
          if (sIdx !== stripIndex) onSelectStrip(sIdx);
          snapToSlotOffset(sIdx, slotOff, false);
          break;
        }
      }
    },
    [inspectFrames, onSelectStrip, snapToSlotOffset, stripIndex, strips]
  );

  useEffect(() => {
    if (!activeFrame || !activeFrame.print_url || !isOnline) {
      setImmichLink(null);
      return;
    }
    let cancelled = false;
    void filmLabApi
      .getFrameImmichLink(activeFrame.id, "none")
      .then((res) => {
        if (!cancelled) setImmichLink(res);
      })
      .catch(() => {
        if (!cancelled) setImmichLink(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFrame?.id, activeFrame?.print_url, activeFrame?.status, isOnline]);

  useEffect(() => {
    if (!showOverflow) return;
    const onPointerDown = (e: PointerEvent) => {
      const wrap = overflowWrapRef.current;
      if (wrap && !wrap.contains(e.target as Node)) setShowOverflow(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [showOverflow]);

  const prevFrameIdRef = useRef<string | null>(activeFrame?.id ?? null);
  useEffect(() => {
    const nextId = activeFrame?.id ?? null;
    if (prevFrameIdRef.current !== nextId) {
      flushPendingCommit();
      clearPendingEvTimers();
      replaceLivePreviewUrl(null);
      revokeAllPendingBlobs();
      setLiveCanvasActive(false);
      setIsRenderingLive(false);
      prevFrameIdRef.current = nextId;
    }
    setShowOverflow(false);
    setShowRemoveConfirm(false);
    setComparingAB(false);
    if (activeFrame) {
      setDraft(normalizeDarkroomParams(activeFrame.params));
    }
  }, [
    activeFrame?.id,
    activeFrame?.params,
    clearPendingEvTimers,
    flushPendingCommit,
    replaceLivePreviewUrl,
    revokeAllPendingBlobs,
    setComparingAB,
  ]);

  // Pre-fetch active frame linear proxy for zero-latency WebGPU drags.
  useEffect(() => {
    if (isDemoMode || !activeFrame?.linear_proxy_url || isUnexposed || rawPurged) {
      liveProxyRef.current = { frameId: activeFrame?.id ?? "", buf: null };
      return;
    }
    let cancelled = false;
    const frameId = activeFrame.id;
    const proxyUrl = activeFrame.linear_proxy_url;
    liveProxyRef.current = { frameId, buf: null };
    void fetchFrameLinearProxy(frameId, proxyUrl).then((buf) => {
      if (!cancelled && buf) {
        liveProxyRef.current = { frameId, buf };
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeFrame?.id, activeFrame?.linear_proxy_url, isDemoMode, isUnexposed, rawPurged]);

  // Clear transient live preview / WebGPU overlay once committed params catch up.
  useEffect(() => {
    if (!activeFrame) return;
    if (paramsEqual(draft, activeFrame.params) && !isRenderingLive) {
      if (livePreviewUrl) replaceLivePreviewUrl(null);
      if (liveCanvasActive) setLiveCanvasActive(false);
    }
  }, [activeFrame, draft, isRenderingLive, liveCanvasActive, livePreviewUrl, replaceLivePreviewUrl]);

  useEffect(() => {
    if (activeFrame?.baseline_contact_url) {
      void preloadImage(activeFrame.baseline_contact_url, "low");
    }
  }, [activeFrame?.baseline_contact_url]);

  // Strict P0 -> P1 bandwidth scheduler
  useEffect(() => {
    let cancelled = false;
    const p0Url = activeFrame?.contact_url ?? null;
    const p1Urls: string[] = [];
    const seen = new Set<string>();
    if (p0Url) seen.add(p0Url);
    const pushP1 = (url?: string | null) => {
      if (!url || seen.has(url) || isImageDecoded(url)) return;
      seen.add(url);
      p1Urls.push(url);
    };

    const curSlots = strips[stripIndex] ?? [];
    pushP1(curSlots[activeOffset + 1]?.frame?.contact_url);
    pushP1(curSlots[activeOffset - 1]?.frame?.contact_url);
    [stripIndex + 1, stripIndex - 1].forEach((adjIdx) => {
      const adjSlots = strips[adjIdx];
      if (!adjSlots || adjSlots.length === 0) return;
      pushP1(adjSlots[findOffsetForDesiredCol(adjSlots, desiredColRef.current)]?.frame?.contact_url);
    });

    const run = async () => {
      if (p0Url && !isImageDecoded(p0Url)) {
        await preloadImage(p0Url, "high");
        if (cancelled) return;
        setDecodedTick((n) => n + 1);
      }
      if (cancelled || p1Urls.length === 0) return;
      for (let i = 0; i < p1Urls.length; i += 2) {
        if (cancelled) return;
        await Promise.all(p1Urls.slice(i, i + 2).map((u) => preloadImage(u, "low")));
        if (!cancelled) setDecodedTick((n) => n + 1);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [activeFrame?.contact_url, activeOffset, findOffsetForDesiredCol, stripIndex, strips]);

  const scheduleInstantParamsRender = useCallback(
    (frame: FrameRecord, nextParamsRaw: DarkroomParams) => {
      const nextParams = normalizeDarkroomParams(nextParamsRaw);
      setDraft(nextParams);

      if (paramsEqual(nextParams, frame.params)) {
        clearPendingEvTimers();
        pendingCommitRef.current = null;
        setIsRenderingLive(false);
        setLiveCanvasActive(false);
        replaceLivePreviewUrl(null);
        return;
      }

      pendingCommitRef.current = { frame, params: nextParams };

      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }

      const canUseWebGpuZeroCopy =
        !isDemoMode &&
        Boolean(frame.linear_proxy_url) &&
        typeof navigator !== "undefined" &&
        "gpu" in navigator &&
        liveProxyRef.current.frameId === frame.id &&
        liveProxyRef.current.buf !== null;

      if (canUseWebGpuZeroCopy) {
        const seq = ++previewSeqRef.current;
        setIsRenderingLive(true);
        localDarkroomEngine.scheduleLiveCanvasRender(
          frame.id,
          liveProxyRef.current.buf,
          nextParams,
          ["loupe-mag", "loupe-table"],
          () => {
            if (previewSeqRef.current === seq) {
              setLiveCanvasActive(true);
              setIsRenderingLive(false);
            }
          },
          () => {
            if (previewSeqRef.current === seq && onLocalEvLivePreview) {
              void onLocalEvLivePreview(frame, nextParams)
                .then((url) => {
                  if (previewSeqRef.current === seq && url) replaceLivePreviewUrl(url);
                  else if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
                })
                .catch(() => undefined)
                .finally(() => {
                  if (previewSeqRef.current === seq) setIsRenderingLive(false);
                });
            } else if (previewSeqRef.current === seq) {
              setIsRenderingLive(false);
            }
          }
        );
      } else if (onLocalEvLivePreview && !isDemoMode) {
        const seq = ++previewSeqRef.current;
        setIsRenderingLive(true);
        previewTimerRef.current = window.setTimeout(() => {
          previewTimerRef.current = null;
          void onLocalEvLivePreview(frame, nextParams)
            .then((url) => {
              if (previewSeqRef.current !== seq) {
                if (url && url.startsWith("blob:")) URL.revokeObjectURL(url);
                return;
              }
              if (url) {
                replaceLivePreviewUrl(url);
              }
            })
            .catch((err) => {
              if (previewSeqRef.current === seq) {
                setLoupeNotice({
                  kind: "warn",
                  text: err instanceof Error ? err.message : "LIVE PREVIEW FAILED",
                });
              }
            })
            .finally(() => {
              if (previewSeqRef.current === seq) {
                setIsRenderingLive(false);
              }
            });
        }, 100);
      }

      if (commitTimerRef.current !== null) {
        window.clearTimeout(commitTimerRef.current);
      }
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null;
        const pending = pendingCommitRef.current;
        pendingCommitRef.current = null;
        if (!pending) return;
        setIsRenderingLive(true);
        void onCommitLocalParams(pending.frame, pending.params)
          .catch((err) => {
            setLoupeNotice({
              kind: "warn",
              text: err instanceof Error ? err.message : "LOCAL RENDER FAILED",
            });
          })
          .finally(() => {
            setIsRenderingLive(false);
          });
      }, 420);
    },
    [
      clearPendingEvTimers,
      isDemoMode,
      onCommitLocalParams,
      onLocalEvLivePreview,
      replaceLivePreviewUrl,
    ]
  );

  const handleConfirmRemove = async () => {
    if (!activeFrame || isRemoving) return;
    setIsRemoving(true);
    playMechanicalSound("switch");
    try {
      await onDeleteFrame(activeFrame);
      setShowRemoveConfirm(false);
    } finally {
      setIsRemoving(false);
    }
  };

  const handleSelectSlot = useCallback(
    (sIdx: number, slotNumber: number, offset: number) => {
      if (sIdx !== stripIndex) onSelectStrip(sIdx);
      desiredColRef.current = (slotNumber - 1) % 6;
      snapToSlotOffset(sIdx, offset, true);
    },
    [onSelectStrip, snapToSlotOffset, stripIndex]
  );

  const handleDecoded = useCallback(() => setDecodedTick((n) => n + 1), []);

  const initialDotCol = activeStripSlots[0] ? (activeStripSlots[0].slotNumber - 1) % 6 : 0;
  const initialDotTransform = `translate3d(${(((initialDotCol + 0.5) / 6) * 42).toFixed(2)}px, ${(((activePhysicalRow + 0.5) / 6) * 30).toFixed(2)}px, 0) translate(-50%, -50%)`;
  const isActiveSlide = !isUnexposed && firstMeta?.category === "positive";

  const activeMeta = activeFrame ? getStockMeta(activeFrame.params.stock) : firstMeta;
  const frameCode = activeFrame
    ? activeFrame.frame_number
    : activeSlot
      ? formatSlotNumber(activeSlot.slotNumber)
      : "";
  const capturedShort = activeFrame ? formatFrameDateTimeShort(activeFrame.captured_at) : "";
  const topExifText = activeFrame
    ? formatExifSummary([
        activeFrame.aperture,
        activeFrame.shutter_speed,
        activeFrame.iso ? `ISO ${activeFrame.iso}` : null,
      ])
    : "";

  const modalNode = (
    <div
      ref={backdropRef}
      className="strip-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`STRIP ${stripIndex + 1}/${totalStrips}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleAnimatedClose();
      }}
    >
      <div ref={topbarRef} className="strip-modal-topbar">
        <div className="l2-top-engraving">
          <div className="l2-top-line-primary mono">
            <span className="l2-top-stock-name">
              {isUnexposed ? "UNEXPOSED" : activeMeta ? activeMeta.shortName.toUpperCase() : "FILM"}
            </span>
            {frameCode && (
              <>
                <span className="l2-top-sep">·</span>
                <span className="l2-top-frame-num">{frameCode}</span>
              </>
            )}
            {capturedShort && (
              <>
                <span className="l2-top-sep">·</span>
                <span className="l2-top-datetime">{capturedShort}</span>
              </>
            )}
          </div>
          <div className="l2-top-line-exif mono">
            {activeFrame ? topExifText || "—" : activeSlot ? "CUT SLOT" : ""}
          </div>
        </div>

        <div className="l2-topbar-actions">
          {isComparingAB && canCompareAB && (
            <span className="l2-before-pill mono" data-testid="loupe-before-pill">
              BEFORE
            </span>
          )}
          {isActiveSlide && activeFrame && !isUnexposed && (
            <button
              type="button"
              className="l2-slide-3d-btn mono"
              data-testid="loupe-slide-3d-btn"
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
          {activeFrame && !isUnexposed && isOnline && (
            <div ref={overflowWrapRef} className="overflow-menu-wrap">
              <button
                type="button"
                className="topbar-icon-btn"
                aria-label="Frame Menu"
                aria-expanded={showOverflow}
                onClick={() => setShowOverflow((v) => !v)}
              >
                <IconMore size={18} />
              </button>
              {showOverflow && (
                <div className="overflow-menu mono" role="menu">
                  <button
                    type="button"
                    className="overflow-item danger"
                    onClick={() => {
                      setShowOverflow(false);
                      setShowRemoveConfirm(true);
                    }}
                  >
                    <IconTrash size={14} />
                    <span>REMOVE</span>
                  </button>
                </div>
              )}
            </div>
          )}

          <LoupeMinimap
            occupiedSlots={occupiedSlots}
            culledSlots={culledSlots}
            adjustedSlots={adjustedSlots}
            printedSlots={printedSlots}
            dirtySlots={dirtySlots}
            activePhysicalRow={activePhysicalRow}
            initialDotTransform={initialDotTransform}
            minimapDotRef={minimapDotRef}
            onClose={handleAnimatedClose}
          />
        </div>
      </div>

      <div
        ref={viewportRef}
        className={`l2-middle-viewport ${isActiveSlide ? "is-slide" : "is-negative"}`}
        onMouseDown={(e) => {
          if (e.button !== 0 || !canCompareAB) return;
          clearAbTimer();
          abTriggeredDuringPressRef.current = false;
          abTimerRef.current = window.setTimeout(() => {
            abTimerRef.current = null;
            abTriggeredDuringPressRef.current = true;
            setComparingAB(true);
            playMechanicalSound("detent");
          }, 200);
        }}
        onMouseUp={() => {
          clearAbTimer();
          setComparingAB(false);
        }}
        onMouseLeave={() => {
          clearAbTimer();
          setComparingAB(false);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onWheel={handleViewportWheel}
        onDoubleClick={() => {
          if (canInspectActiveFrame) openInspectLayer();
        }}
        onClick={(e) => {
          if (abTriggeredDuringPressRef.current) {
            abTriggeredDuringPressRef.current = false;
            return;
          }
          if (e.target === e.currentTarget) handleAnimatedClose();
        }}
      >
        <div
          ref={verticalTrackRef}
          className="l2-vertical-track"
          style={{
            transform: `translate3d(0, ${-stripIndex * 100}%, 0)`,
            transition: "transform 340ms var(--ease-mechanical)",
          }}
        >
          {strips.map((stripSlots, sIdx) => (
            <div
              key={`l2-strip-${sIdx}`}
              className="l2-strip-page"
              onClick={(e) => {
                if (e.target === e.currentTarget) handleAnimatedClose();
              }}
            >
              <div
                className="strip-scroll-stage"
                ref={(el) => {
                  stageRefs.current[sIdx] = el;
                }}
                onClick={(e) => {
                  if (e.target === e.currentTarget) handleAnimatedClose();
                }}
              >
                {Math.abs(sIdx - stripIndex) <= 1 ? (
                  <IsoFilmStripSvg
                    stripSlots={stripSlots}
                    stripIdx={sIdx}
                    activeStripIndex={stripIndex}
                    activeOffset={activeOffset}
                    variant="table"
                    isUnexposed={isUnexposed}
                    activeFrame={activeFrame}
                    isComparingAB={isComparingAB}
                    canCompareAB={canCompareAB}
                    activeBaselineUrl={activeBaselineUrl}
                    activeLivePreviewUrl={livePreviewUrl}
                    liveCanvasActive={liveCanvasActive}
                    onAttachLiveCanvas={handleAttachLiveCanvas}
                    setStripElement={(el) => {
                      stripRefs.current[sIdx] = el;
                    }}
                    onSelectSlot={handleSelectSlot}
                    onDecoded={handleDecoded}
                    onLivePreviewSettled={handleLivePreviewSettled}
                  />
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <div ref={magClipRef} className="l2-loupe-magnifier-clip" aria-hidden="true">
          <div
            ref={magVerticalTrackRef}
            className="l2-mag-vertical-track"
            style={{
              transform: `translate3d(0, ${-stripIndex * 100}%, 0)`,
              transition: "transform 340ms var(--ease-mechanical)",
            }}
          >
            {strips.map((stripSlots, sIdx) => (
              <div key={`l2-mag-strip-${sIdx}`} className="l2-mag-strip-page">
                {Math.abs(sIdx - stripIndex) <= 1 ? (
                  <IsoFilmStripSvg
                    stripSlots={stripSlots}
                    stripIdx={sIdx}
                    activeStripIndex={stripIndex}
                    activeOffset={activeOffset}
                    variant="mag"
                    isUnexposed={isUnexposed}
                    activeFrame={activeFrame}
                    isComparingAB={isComparingAB}
                    canCompareAB={canCompareAB}
                    activeBaselineUrl={activeBaselineUrl}
                    activeLivePreviewUrl={livePreviewUrl}
                    liveCanvasActive={liveCanvasActive}
                    onAttachLiveCanvas={handleAttachLiveCanvas}
                    setStripElement={(el) => {
                      magStripRefs.current[sIdx] = el;
                    }}
                    onSelectSlot={handleSelectSlot}
                    onDecoded={handleDecoded}
                  />
                ) : null}
              </div>
            ))}
          </div>
        </div>

        <WestGermanLoupe4xOverlay overlayRef={loupeOverlayRef} opticalState={activeOpticalState} />
      </div>

      <div ref={dockRef} className="strip-external-dock">
        <LoupeControlDeck
          activeFrame={activeFrame}
          activeSlot={activeSlot}
          isUnexposed={isUnexposed}
          rawPurged={rawPurged}
          draft={draft}
          isOnline={isOnline}
          immichLink={immichLink}
          onResetEv={() => {
            if (activeFrame && Math.abs(draft.exposure_ev) >= 0.05) {
              playMechanicalSound("detent");
              scheduleInstantParamsRender(activeFrame, { ...draft, exposure_ev: 0.0 });
            }
          }}
          onChangeDraftEv={(ev) => {
            if (activeFrame) {
              scheduleInstantParamsRender(activeFrame, { ...draft, exposure_ev: ev });
            }
          }}
          onChangeLensFilter={(patch: Partial<LensFilterParams>) => {
            if (activeFrame) {
              scheduleInstantParamsRender(activeFrame, {
                ...draft,
                lens_filter: { ...draft.lens_filter, ...patch },
              });
            }
          }}
          onResetFilters={() => {
            if (activeFrame) {
              scheduleInstantParamsRender(activeFrame, {
                ...draft,
                lens_filter: { diffusion: "none", color_temp: "none", bw_contrast: "none" },
              });
            }
          }}
          onToggleCull={(frame) => {
            playMechanicalSound("switch");
            void onToggleSelection(frame);
          }}
        />
      </div>

      {inspectOpen && inspectFrames.length > 0 && (
        <LoupeEnlargerInspectLayer
          frames={inspectFrames}
          activeIndex={inspectActiveIndex}
          isDemoMode={isDemoMode}
          isOnline={isOnline}
          rawPurged={rawPurged}
          onSelectIndex={handleSelectInspectIndex}
          onSetFrameImmichEdition={onSetFrameImmichEdition}
          onClose={() => setInspectOpen(false)}
        />
      )}

      {slide3dOpen && activeFrame && isActiveSlide && (
        <SlideMount3DModal
          frame={activeFrame}
          isDemoMode={isDemoMode}
          isOnline={isOnline}
          onClose={() => setSlide3dOpen(false)}
        />
      )}

      {showRemoveConfirm && activeFrame && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="REMOVE FRAME"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isRemoving) setShowRemoveConfirm(false);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                REMOVE {activeFrame.frame_number}
              </span>
            </div>
            <p
              className="mono"
              style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}
            >
              PERMANENTLY DELETE {activeFrame.original_filename} · SURVIVING FRAME NUMBERS STAY
              FROZEN
            </p>
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={isRemoving}
                onClick={() => setShowRemoveConfirm(false)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn btn-danger mono"
                disabled={isRemoving}
                onClick={() => void handleConfirmRemove()}
              >
                <IconTrash size={14} />
                <span>{isRemoving ? "REMOVING..." : "REMOVE"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <DarkroomToast
        message={loupeNotice}
        bottomOffset="calc(152px + var(--safe-bottom))"
        onDismiss={() => setLoupeNotice(null)}
      />
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
