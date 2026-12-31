import {
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import {
  DarkroomParams,
  EXPOSURE_RATING_OPTIONS,
  ExposureRating,
  FrameRecord,
  OutputMediumId,
  PROCESS_MODE_OPTIONS,
  ProcessMode,
  STOCK_CATALOG,
  StockId,
  StockMeta,
  UNEXPOSED_CANISTER_THUMB,
  getOutputMediaForStock,
  getStockMeta,
  normalizeDarkroomParams,
  resolveOutputMediumForStock,
} from "../types/api";
import { localDarkroomEngine } from "../engine/localDarkroomEngine";
import { fetchFrameLinearProxy } from "../engine/proxyMemoryCache";
import { useRollProxyPreparation } from "../hooks/useRollProxyPreparation";
import {
  IconDevTank,
  IconExposureRating,
  IconLock,
  IconPushFlask,
  IconReRoll,
} from "./icons/EtchedIcons";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import {
  decayAt60Hz,
  prefersReducedMotion,
  rubberBand,
} from "../utils/motionPhysics";
import { ChipStrip, DrawerHeader, SegmentedSwitch } from "./ui";

interface FilmStockDrawerProps {
  open: boolean;
  mode: "dev" | "reroll";
  rollId?: string | null;
  initialStock: StockId;
  initialOutputMedium?: OutputMediumId | null;
  initialRating: ExposureRating;
  initialProcess: ProcessMode;
  initialAutoExposure?: boolean;
  previewFrame?: FrameRecord | null;
  isDemoMode?: boolean;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    stock: StockId;
    output_medium: OutputMediumId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
    auto_exposure: boolean;
  }) => Promise<void>;
}

type ProcessFilterKey = "C-41" | "E-6" | "CINE" | "B&W";

interface StockGroup {
  key: ProcessFilterKey;
  label: string;
  stocks: readonly StockId[];
}

const PROCESS_GROUP_KEYS: readonly ProcessFilterKey[] = ["C-41", "E-6", "CINE", "B&W"];

// Derived from shared/stock_catalog.json SSOT via STOCK_CATALOG (ADR-045).
const PROCESS_GROUPS: readonly StockGroup[] = PROCESS_GROUP_KEYS.map((key) => ({
  key,
  label: key,
  stocks: STOCK_CATALOG.filter((s) => s.drawerGroup === key)
    .sort((a, b) => a.drawerOrder - b.drawerOrder)
    .map((s) => s.id),
}));

const TUNGSTEN_STOCK_IDS = new Set<string>(
  STOCK_CATALOG.filter((s) => s.isTungsten).map((s) => s.id)
);

function findProcessForStock(stockId: StockId): ProcessFilterKey {
  for (const grp of PROCESS_GROUPS) {
    if (grp.stocks.includes(stockId)) {
      return grp.key;
    }
  }
  return "C-41";
}

function getSpecimenPresentation(meta: StockMeta): {
  microBadge: string | null;
  isTungsten: boolean;
  subLabel: string;
} {
  const isTungsten =
    TUNGSTEN_STOCK_IDS.has(meta.id) ||
    meta.shortNote.includes("3200K") ||
    meta.shortNote.includes("3100K");

  let microBadge: string | null = null;
  if (isTungsten) {
    microBadge = meta.shortNote.includes("3100K") ? "3100K" : "3200K";
  } else if (meta.emulsionCode) {
    microBadge = meta.emulsionCode;
  }

  const subLabel = `${meta.brand.toUpperCase()} · ${meta.processLabel}`;
  return { microBadge, isTungsten, subLabel };
}

interface DialOption<T extends string> {
  id: T;
  label: string;
}

const DIAL_STEP_PX = 58;
const BOUNDARY_LIMIT_PX = 28;
const BOUNDARY_DAMPING_K = 60;

function KnurledDrumDial<T extends string>({
  kind,
  options,
  value,
  disabled,
  onChange,
}: {
  kind: "EI" | "PUSH";
  options: readonly DialOption<T>[];
  value: T;
  disabled?: boolean;
  onChange: (next: T) => void;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((o) => o.id === value)
  );
  const maxIdx = options.length - 1;
  const minTranslateX = -maxIdx * DIAL_STEP_PX;

  const [isDragging, setIsDragging] = useState(false);

  const stripRef = useRef<HTMLDivElement | null>(null);
  const sheenRef = useRef<HTMLDivElement | null>(null);
  const currentXRef = useRef<number>(-activeIdx * DIAL_STEP_PX);
  const animRafRef = useRef<number | null>(null);
  const valueRef = useRef<T>(value);
  valueRef.current = value;

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    baseTranslateX: number;
    samples: Array<{ x: number; t: number }>;
    moved: boolean;
    lastDetentIdx: number;
  } | null>(null);

  const cancelAnim = useCallback(() => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  }, []);

  const setStripPosition = useCallback((x: number) => {
    currentXRef.current = x;
    if (stripRef.current) {
      stripRef.current.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0)`;
    }
    if (sheenRef.current) {
      sheenRef.current.style.transform = `translate3d(${(x * 0.35).toFixed(2)}px, 0, 0)`;
    }
  }, []);

  useEffect(() => {
    if (dragRef.current || animRafRef.current !== null) return;
    setStripPosition(-activeIdx * DIAL_STEP_PX);
  }, [activeIdx, setStripPosition]);

  useEffect(() => () => cancelAnim(), [cancelAnim]);

  const commitIndex = useCallback(
    (rawIdx: number) => {
      const clamped = Math.max(0, Math.min(maxIdx, Math.round(rawIdx)));
      const next = options[clamped];
      if (next && next.id !== valueRef.current) {
        onChange(next.id);
      }
      return clamped;
    },
    [maxIdx, onChange, options]
  );

  const runBallDetentSnap = useCallback(
    (targetIdx: number, directionSign: number) => {
      cancelAnim();
      const clampedIdx = commitIndex(targetIdx);
      const targetX = -clampedIdx * DIAL_STEP_PX;
      const startX = currentXRef.current;

      if (prefersReducedMotion() || Math.abs(targetX - startX) < 0.25) {
        setStripPosition(targetX);
        return;
      }

      const dir = directionSign !== 0 ? Math.sign(directionSign) : Math.sign(targetX - startX) || 1;
      const overshootX = targetX + dir * 1.8;
      const durationMs = 150;
      const t0 = performance.now();

      const tick = (now: number) => {
        const p = Math.min(1, (now - t0) / durationMs);
        let nextX: number;
        if (p < 0.48) {
          const k = p / 0.48;
          const eased = 1 - Math.pow(1 - k, 2);
          nextX = startX + (overshootX - startX) * eased;
        } else {
          const k = (p - 0.48) / 0.52;
          const eased = 1 - Math.pow(1 - k, 3);
          nextX = overshootX + (targetX - overshootX) * eased;
        }
        setStripPosition(nextX);
        if (p < 1) {
          animRafRef.current = requestAnimationFrame(tick);
        } else {
          animRafRef.current = null;
          setStripPosition(targetX);
        }
      };

      animRafRef.current = requestAnimationFrame(tick);
    },
    [cancelAnim, commitIndex, setStripPosition]
  );

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    cancelAnim();
    e.currentTarget.setPointerCapture(e.pointerId);
    const now = performance.now();
    const startDetent = Math.max(
      0,
      Math.min(maxIdx, Math.round(-currentXRef.current / DIAL_STEP_PX))
    );
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      baseTranslateX: currentXRef.current,
      samples: [{ x: e.clientX, t: now }],
      moved: false,
      lastDetentIdx: startDetent,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId || disabled) return;

    const now = performance.now();
    state.samples.push({ x: e.clientX, t: now });
    if (state.samples.length > 4) state.samples.shift();

    const totalDx = e.clientX - state.startX;
    if (Math.abs(totalDx) > 5) {
      state.moved = true;
    }

    const rawX = state.baseTranslateX + totalDx;
    let visualX = rawX;
    if (rawX > 0) {
      visualX = rubberBand(rawX, BOUNDARY_LIMIT_PX, BOUNDARY_DAMPING_K);
    } else if (rawX < minTranslateX) {
      const over = minTranslateX - rawX;
      visualX = minTranslateX - rubberBand(over, BOUNDARY_LIMIT_PX, BOUNDARY_DAMPING_K);
    }

    const nearestIdx = Math.max(0, Math.min(maxIdx, Math.round(-visualX / DIAL_STEP_PX)));
    if (nearestIdx !== state.lastDetentIdx) {
      state.lastDetentIdx = nearestIdx;
      playMechanicalSound("detent");
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(6);
      }
    }

    setStripPosition(visualX);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);

    if (!state.moved) {
      const rect = e.currentTarget.getBoundingClientRect();
      const relX = e.clientX - rect.left - rect.width / 2;
      if (Math.abs(relX) > 18) {
        const nextIdx = Math.max(0, Math.min(maxIdx, activeIdx + (relX > 0 ? 1 : -1)));
        if (nextIdx !== activeIdx) playMechanicalSound("detent");
        runBallDetentSnap(nextIdx, relX > 0 ? -1 : 1);
      } else {
        runBallDetentSnap(activeIdx, 0);
      }
      return;
    }

    let vPerFrame = 0;
    const s = state.samples;
    if (s.length >= 2) {
      const recent = s.slice(-3);
      const dt = recent[recent.length - 1].t - recent[0].t;
      const sinceLast = performance.now() - recent[recent.length - 1].t;
      if (dt > 0 && sinceLast < 90) {
        const dx = recent[recent.length - 1].x - recent[0].x;
        vPerFrame = (dx / dt) * 16.67;
      }
    }

    if (Math.abs(vPerFrame) > 0.6 && !prefersReducedMotion()) {
      let x = currentXRef.current;
      let v = Math.max(-22, Math.min(22, vPerFrame));
      let lastDetent = state.lastDetentIdx;
      let lastT = performance.now();

      const stepMomentum = (now: number) => {
        const dtMs = Math.min(48, Math.max(1, now - lastT));
        lastT = now;
        const outOfBounds = x > 0 || x < minTranslateX;
        v = decayAt60Hz(v, outOfBounds ? 0.25 : 0.9, dtMs);
        x += v * (dtMs / 16.6667);

        if (x > BOUNDARY_LIMIT_PX) x = BOUNDARY_LIMIT_PX;
        if (x < minTranslateX - BOUNDARY_LIMIT_PX) x = minTranslateX - BOUNDARY_LIMIT_PX;

        const nearest = Math.max(0, Math.min(maxIdx, Math.round(-x / DIAL_STEP_PX)));
        if (nearest !== lastDetent) {
          lastDetent = nearest;
          playMechanicalSound("detent");
          if (typeof navigator !== "undefined" && navigator.vibrate) {
            navigator.vibrate(5);
          }
        }
        setStripPosition(x);

        const stopThresh = outOfBounds ? 0.75 : 0.45;
        if (Math.abs(v) > stopThresh) {
          animRafRef.current = requestAnimationFrame(stepMomentum);
        } else {
          animRafRef.current = null;
          runBallDetentSnap(nearest, Math.sign(v) || 1);
        }
      };

      animRafRef.current = requestAnimationFrame(stepMomentum);
    } else {
      const nearest = Math.max(
        0,
        Math.min(maxIdx, Math.round(-currentXRef.current / DIAL_STEP_PX))
      );
      runBallDetentSnap(nearest, Math.sign(vPerFrame));
    }
  };

  return (
    <div className={`knurled-dial-row ${disabled ? "is-locked" : ""}`}>
      <div className="knurled-dial-label" aria-hidden="true" title={kind}>
        {kind === "EI" ? <IconExposureRating size={16} /> : <IconPushFlask size={16} />}
      </div>

      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={kind}
        aria-valuemin={0}
        aria-valuemax={maxIdx}
        aria-valuenow={activeIdx}
        aria-valuetext={options[activeIdx]?.label}
        data-no-drawer-drag="true"
        className={`knurled-dial-window ${isDragging ? "is-dragging" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            const next = Math.max(0, activeIdx - 1);
            if (next !== activeIdx) playMechanicalSound("detent");
            runBallDetentSnap(next, 1);
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            const next = Math.min(maxIdx, activeIdx + 1);
            if (next !== activeIdx) playMechanicalSound("detent");
            runBallDetentSnap(next, -1);
          }
        }}
      >
        <div className="knurled-specular-sheen" aria-hidden="true">
          <div ref={sheenRef} className="knurled-specular-sheen-inner" />
        </div>
        <span className="knurled-red-triangle" aria-hidden="true" />
        <div
          ref={stripRef}
          className="knurled-drum-strip"
          style={{
            transform: `translate3d(${-activeIdx * DIAL_STEP_PX}px, 0, 0)`,
          }}
        >
          {options.map((opt, idx) => {
            const isActive = idx === activeIdx;
            const isHot = idx > 0;
            return (
              <span
                key={opt.id}
                className={`knurled-drum-tick mono ${isActive ? "is-active" : ""} ${
                  isHot ? "is-hot" : ""
                }`}
                style={{ width: `${DIAL_STEP_PX}px` }}
              >
                {opt.label}
              </span>
            );
          })}
        </div>
        <div className="knurled-drum-vignette" aria-hidden="true" />
      </div>
    </div>
  );
}

export function FilmStockDrawer({
  open,
  mode,
  rollId = null,
  initialStock,
  initialOutputMedium = null,
  initialRating,
  initialProcess,
  initialAutoExposure = true,
  previewFrame = null,
  isDemoMode = false,
  busy = false,
  onClose,
  onSubmit,
}: FilmStockDrawerProps) {
  const [selectedStock, setSelectedStock] = useState<StockId>(initialStock);
  const [outputMedium, setOutputMedium] = useState<OutputMediumId>(() =>
    resolveOutputMediumForStock(initialStock, initialOutputMedium)
  );
  const [rating, setRating] = useState<ExposureRating>(initialRating);
  const [processMode, setProcessMode] = useState<ProcessMode>(initialProcess);
  const [autoExposure, setAutoExposure] = useState<boolean>(initialAutoExposure);
  const [failedCanisters, setFailedCanisters] = useState<Record<string, boolean>>({});
  const [activeProcess, setActiveProcess] = useState<ProcessFilterKey>(() =>
    findProcessForStock(initialStock)
  );
  const [activeBrand, setActiveBrand] = useState<string>("ALL");
  const [liveProxyBuf, setLiveProxyBuf] = useState<{ frameId: string; buf: ArrayBuffer } | null>(
    null
  );
  const [liveCanvasReady, setLiveCanvasReady] = useState(false);
  const [liveRenderInfo, setLiveRenderInfo] = useState<{
    elapsedMs: number;
    wantsExtended: boolean;
  } | null>(null);
  const [liveRenderError, setLiveRenderError] = useState(false);

  const gateByPrep = Boolean(rollId) && !isDemoMode;
  const {
    state: prepState,
    isReady: prepReady,
    retry: retryPrep,
  } = useRollProxyPreparation(rollId, open && gateByPrep, isDemoMode);
  const submitDisabled = busy || (gateByPrep && !prepReady);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const wallRef = useRef<HTMLDivElement | null>(null);
  const selectedTileRef = useRef<HTMLButtonElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewSeqRef = useRef(0);

  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef,
    backdropRef,
    scrollRef: wallRef,
    disabled: busy,
    onClose,
  });

  useEffect(() => {
    if (!open) return;
    blurActiveElement();
    setSelectedStock(initialStock);
    setOutputMedium(resolveOutputMediumForStock(initialStock, initialOutputMedium));
    const meta = getStockMeta(initialStock);
    setRating(meta.supportsOverexposureRating ? initialRating : "box");
    setProcessMode(meta.supportsPushProcess ? initialProcess : "normal");
    setAutoExposure(initialAutoExposure);
    setActiveProcess(findProcessForStock(initialStock));
    setActiveBrand("ALL");

    const raf = requestAnimationFrame(() => {
      selectedTileRef.current?.scrollIntoView({ block: "nearest", behavior: "auto" });
    });
    return () => cancelAnimationFrame(raf);
  }, [initialAutoExposure, initialOutputMedium, initialProcess, initialRating, initialStock, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, dismissAnimated, open]);

  // Attach/detach dedicated WebGPU live preview layer ("drawer-preview")
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!open || !canvas || !previewFrame) {
      localDarkroomEngine.detachLiveCanvas("drawer-preview");
      setLiveCanvasReady(false);
      setLiveRenderInfo(null);
      setLiveRenderError(false);
      return;
    }
    const canTryGpu =
      !isDemoMode &&
      Boolean(previewFrame.linear_proxy_url) &&
      typeof navigator !== "undefined" &&
      "gpu" in navigator;
    if (!canTryGpu) {
      localDarkroomEngine.detachLiveCanvas("drawer-preview");
      setLiveCanvasReady(false);
      return;
    }
    localDarkroomEngine.attachLiveCanvas("drawer-preview", canvas);
    return () => {
      localDarkroomEngine.detachLiveCanvas("drawer-preview");
    };
  }, [isDemoMode, open, previewFrame]);

  // Load representative frame linear proxy (.flp3.gz) once per open drawer (and after prep finishes)
  useEffect(() => {
    if (!open || isDemoMode || !previewFrame?.linear_proxy_url) {
      setLiveProxyBuf(null);
      return;
    }
    if (typeof navigator === "undefined" || !("gpu" in navigator)) {
      setLiveProxyBuf(null);
      return;
    }
    let cancelled = false;
    const frameId = previewFrame.id;
    const url = previewFrame.linear_proxy_url;
    setLiveRenderError(false);
    void fetchFrameLinearProxy(frameId, url).then((buf) => {
      if (!cancelled && buf) {
        setLiveProxyBuf({ frameId, buf });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isDemoMode, open, prepState.status, previewFrame?.id, previewFrame?.linear_proxy_url]);

  const effectiveMediumForPreview = useMemo(
    () => resolveOutputMediumForStock(selectedStock, outputMedium),
    [outputMedium, selectedStock]
  );

  // Instant zero-readback Vogel WebGPU re-render on stock / medium / EI / PUSH / AE change
  useEffect(() => {
    if (
      !open ||
      isDemoMode ||
      !previewFrame ||
      !liveProxyBuf ||
      liveProxyBuf.frameId !== previewFrame.id ||
      !previewCanvasRef.current
    ) {
      return;
    }
    const metaForPreview = getStockMeta(selectedStock);
    const nextParams: DarkroomParams = normalizeDarkroomParams({
      ...previewFrame.params,
      stock: selectedStock,
      output_medium: effectiveMediumForPreview,
      exposure_rating: metaForPreview.supportsOverexposureRating ? rating : "box",
      process_mode: metaForPreview.supportsPushProcess ? processMode : "normal",
      auto_exposure: autoExposure,
    });
    const seq = ++previewSeqRef.current;
    localDarkroomEngine.scheduleLiveCanvasRender(
      previewFrame.id,
      liveProxyBuf.buf,
      nextParams,
      ["drawer-preview"],
      (info) => {
        if (previewSeqRef.current === seq) {
          setLiveCanvasReady(true);
          setLiveRenderError(false);
          setLiveRenderInfo(info);
        }
      },
      () => {
        if (previewSeqRef.current === seq) {
          setLiveCanvasReady(false);
          setLiveRenderError(true);
        }
      }
    );
  }, [
    autoExposure,
    effectiveMediumForPreview,
    isDemoMode,
    liveProxyBuf,
    open,
    previewFrame,
    processMode,
    rating,
    selectedStock,
  ]);

  const activeGroup = useMemo(
    () => PROCESS_GROUPS.find((g) => g.key === activeProcess) ?? PROCESS_GROUPS[0],
    [activeProcess]
  );

  const brandChips = useMemo(() => {
    const counts = new Map<string, number>();
    for (const stockId of activeGroup.stocks) {
      const brand = getStockMeta(stockId).brand.toUpperCase();
      counts.set(brand, (counts.get(brand) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([brand, count]) => ({ brand, count }));
  }, [activeGroup]);

  const visibleStocks = useMemo(() => {
    if (activeBrand === "ALL") return activeGroup.stocks;
    return activeGroup.stocks.filter(
      (stockId) => getStockMeta(stockId).brand.toUpperCase() === activeBrand
    );
  }, [activeBrand, activeGroup]);

  if (!open) return null;

  const meta = getStockMeta(selectedStock);
  const isE6Locked = !meta.supportsOverexposureRating && !meta.supportsPushProcess;
  const availableMedia = getOutputMediaForStock(selectedStock);
  const effectiveMedium = resolveOutputMediumForStock(selectedStock, outputMedium);

  const handleSelectStock = (stockId: StockId) => {
    playMechanicalSound("detent");
    setSelectedStock(stockId);
    setOutputMedium((prev) => resolveOutputMediumForStock(stockId, prev));
    const nextMeta = getStockMeta(stockId);
    if (!nextMeta.supportsOverexposureRating) setRating("box");
    if (!nextMeta.supportsPushProcess) setProcessMode("normal");
  };

  const handleProcessChange = (key: ProcessFilterKey) => {
    if (key === activeProcess) return;
    playMechanicalSound("detent");
    setActiveProcess(key);
    setActiveBrand("ALL");
    if (wallRef.current) {
      wallRef.current.scrollTop = 0;
    }
  };

  const handleBrandChange = (brand: string) => {
    if (brand === activeBrand) return;
    playMechanicalSound("detent");
    setActiveBrand(brand);
    if (wallRef.current) {
      wallRef.current.scrollTop = 0;
    }
  };

  const handleSubmit = async () => {
    if (busy) return;
    playMechanicalSound("switch");
    await onSubmit({
      stock: selectedStock,
      output_medium: effectiveMedium,
      exposure_rating: meta.supportsOverexposureRating ? rating : "box",
      process_mode: meta.supportsPushProcess ? processMode : "normal",
      auto_exposure: autoExposure,
    });
  };

  return (
    <div
      ref={backdropRef}
      className="film-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={mode === "dev" ? "DEV" : "RE-ROLL"}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) dismissAnimated();
      }}
    >
      <div ref={sheetRef} className="film-drawer-sheet">
        <DrawerHeader
          title={mode === "dev" ? "DEV" : "RE-ROLL"}
          subtitle={`${meta.shortName.toUpperCase()} · ${meta.processLabel}`}
          className="film-drawer-header"
          actions={
            <button
              type="button"
              role="switch"
              aria-checked={autoExposure}
              aria-label="Auto Meter"
              data-testid="film-drawer-auto-meter"
              className={`film-drawer-ae-toggle mono ${autoExposure ? "is-on" : ""}`}
              disabled={busy}
              onClick={() => {
                playMechanicalSound("detent");
                setAutoExposure((v) => !v);
              }}
            >
              <span className="film-drawer-ae-dot" aria-hidden="true" />
              <span>AUTO METER</span>
            </button>
          }
        />

        {/* Compact Representative-Frame Live Spectral Preview Strip (zero-readback WebGPU) */}
        {previewFrame && (
          <div className="film-live-preview-bar" data-no-drawer-drag="true">
            <div className="film-live-preview-frame">
              {(previewFrame.contact_thumb_url ||
                previewFrame.contact_url ||
                previewFrame.latent_url) && (
                <img
                  src={
                    previewFrame.contact_url ||
                    previewFrame.contact_thumb_url ||
                    previewFrame.latent_url ||
                    ""
                  }
                  alt={`Frame ${previewFrame.frame_number}`}
                  className={`film-live-preview-img ${liveCanvasReady ? "is-hidden" : ""}`}
                  draggable={false}
                />
              )}
              <canvas
                ref={previewCanvasRef}
                className={`film-live-preview-canvas ${liveCanvasReady ? "is-live" : ""}`}
                aria-label="Live film simulation preview"
              />
              <div className="film-live-preview-telemetry mono" aria-hidden="true">
                <span>#{previewFrame.frame_number}</span>
                {liveCanvasReady && liveRenderInfo ? (
                  <>
                    <span>{Math.round(liveRenderInfo.elapsedMs)} ms</span>
                    <span className={liveRenderInfo.wantsExtended ? "is-edr" : ""}>
                      {liveRenderInfo.wantsExtended ? "EDR" : "SDR"}
                    </span>
                  </>
                ) : (
                  <span>{liveRenderError ? "FALLBACK" : "STATIC"}</span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Filter Controls: Recessed Segmented Process Switch + Horizontal Brand Chips */}
        <div className="film-filter-deck">
          <SegmentedSwitch<ProcessFilterKey>
            ariaLabel="Film Process Filter"
            role="group"
            size="md"
            fullWidth
            brassActive
            sound={false}
            value={activeProcess}
            onChange={handleProcessChange}
            options={PROCESS_GROUPS.map((grp) => ({
              id: grp.key,
              label: grp.label,
              count: grp.stocks.length,
              testId: `film-process-tab-${grp.key}`,
            }))}
          />

          {brandChips.length >= 2 && (
            <ChipStrip<string>
              variant="rect"
              ariaLabel="Film Brand Filter"
              role="group"
              className="film-brand-strip-pad"
              items={[
                {
                  id: "ALL",
                  label: "ALL",
                  count: activeGroup.stocks.length,
                  active: activeBrand === "ALL",
                },
                ...brandChips.map(({ brand, count }) => ({
                  id: brand,
                  label: brand,
                  count,
                  active: activeBrand === brand,
                })),
              ]}
              onSelect={handleBrandChange}
            />
          )}
        </div>

        {/* 2. Scrollable 3D Canister Specimen Tray */}
        <div ref={wallRef} className="film-drawer-wall">
          <div className="film-specimen-grid">
            {visibleStocks.map((stockId) => {
              const s = getStockMeta(stockId);
              const active = selectedStock === stockId;
              const isFailed = Boolean(failedCanisters[stockId]);
              const { microBadge, isTungsten, subLabel } = getSpecimenPresentation(s);
              return (
                <button
                  key={stockId}
                  ref={active ? selectedTileRef : null}
                  type="button"
                  data-testid={`film-specimen-${stockId}`}
                  className={`film-specimen-tile ${active ? "is-selected" : ""}`}
                  onClick={() => handleSelectStock(stockId)}
                  aria-label={s.displayName}
                  aria-pressed={active}
                >
                  <span className="film-specimen-pilot" aria-hidden="true" />
                  {microBadge && (
                    <span
                      className={`film-specimen-badge mono ${isTungsten ? "is-tungsten" : ""}`}
                      aria-hidden="true"
                    >
                      {microBadge}
                    </span>
                  )}

                  <div className="film-specimen-stage" aria-hidden="true">
                    <span className="film-specimen-shadow" />
                    <img
                      src={isFailed ? UNEXPOSED_CANISTER_THUMB : s.canisterThumbImage}
                      alt=""
                      className="film-specimen-canister"
                      loading="lazy"
                      draggable={false}
                      onError={() =>
                        setFailedCanisters((prev) =>
                          prev[stockId] ? prev : { ...prev, [stockId]: true }
                        )
                      }
                    />
                  </div>

                  <div className="film-specimen-plate">
                    <span className="film-specimen-name mono">{s.shortName.toUpperCase()}</span>
                    <span className="film-specimen-brand mono">{subLabel}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Permanently Pinned Anodized Aluminum Control Deck */}
        <div className="film-drawer-deck">
          <div className="film-dials-stage">
            <KnurledDrumDial<ExposureRating>
              kind="EI"
              options={EXPOSURE_RATING_OPTIONS}
              value={isE6Locked ? "box" : rating}
              disabled={isE6Locked || busy}
              onChange={setRating}
            />
            <KnurledDrumDial<ProcessMode>
              kind="PUSH"
              options={PROCESS_MODE_OPTIONS}
              value={isE6Locked ? "normal" : processMode}
              disabled={isE6Locked || busy}
              onChange={setProcessMode}
            />

            {/* Brushed Metal E-6 / K-14 LOCK Plate */}
            <div className={`e6-lock-plate ${isE6Locked ? "is-engaged" : ""}`} aria-hidden={!isE6Locked}>
              <IconLock size={15} />
              <span className="mono">
                {meta.processLabel === "K-14" ? "K-14 LOCK" : "E-6 LOCK"}
              </span>
            </div>
          </div>

          {availableMedia.length > 1 && (
            <div className="film-medium-row" data-no-drawer-drag="true">
              <span className="film-medium-label mono">MEDIUM</span>
              <ChipStrip<OutputMediumId>
                variant="rect"
                ariaLabel="Output Medium"
                role="group"
                className="film-medium-strip"
                items={availableMedia.map((m) => ({
                  id: m.id,
                  label: m.shortLabel,
                  active: effectiveMedium === m.id,
                }))}
                onSelect={(nextMedium) => {
                  if (busy || nextMedium === effectiveMedium) return;
                  playMechanicalSound("detent");
                  setOutputMedium(nextMedium);
                }}
              />
            </div>
          )}

          {gateByPrep && (
            <div
              className={`film-prep-bar is-${prepState.status}`}
              data-no-drawer-drag="true"
              aria-live="polite"
            >
              <div className="film-prep-row mono">
                <span className="film-prep-status">
                  <span className="film-prep-dot" aria-hidden="true" />
                  <span>
                    {prepState.status === "ready"
                      ? `NEGATIVES READY · ${prepState.total}/${prepState.total} · CACHED`
                      : prepState.status === "error"
                        ? `NEGATIVES INCOMPLETE · ${prepState.ready}/${prepState.total}`
                        : prepState.total > 0
                          ? `PREPARING NEGATIVES · ${prepState.ready}/${prepState.total}`
                          : "PREPARING NEGATIVES..."}
                  </span>
                </span>
                {prepState.status === "error" && (
                  <button
                    type="button"
                    className="film-prep-retry mono"
                    onClick={retryPrep}
                  >
                    RETRY
                  </button>
                )}
              </div>
              {prepState.status !== "ready" && (
                <div className="film-prep-track" aria-hidden="true">
                  <div
                    className="film-prep-fill"
                    style={{
                      width: `${
                        prepState.total > 0
                          ? Math.max(4, Math.min(100, Math.round((prepState.ready / prepState.total) * 100)))
                          : 8
                      }%`,
                    }}
                  />
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            className="btn btn-primary film-drawer-trigger mono"
            disabled={submitDisabled}
            onClick={() => void handleSubmit()}
          >
            {mode === "dev" ? <IconDevTank size={16} /> : <IconReRoll size={16} />}
            <span>
              {busy
                ? mode === "dev"
                  ? "DEV..."
                  : "RE-ROLL..."
                : gateByPrep && !prepReady
                  ? prepState.status === "error"
                    ? "NEGATIVES INCOMPLETE"
                    : prepState.total > 0
                      ? `PREPARING · ${prepState.ready}/${prepState.total}`
                      : "PREPARING..."
                  : `${mode === "dev" ? "DEV" : "RE-ROLL"} · ${meta.shortName.toUpperCase()}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
