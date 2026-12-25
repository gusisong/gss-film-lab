import {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import {
  EXPOSURE_RATING_OPTIONS,
  ExposureRating,
  PROCESS_MODE_OPTIONS,
  ProcessMode,
  StockId,
  StockMeta,
  UNEXPOSED_CANISTER_THUMB,
  getStockMeta,
} from "../types/api";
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

interface FilmStockDrawerProps {
  open: boolean;
  mode: "dev" | "reroll";
  initialStock: StockId;
  initialRating: ExposureRating;
  initialProcess: ProcessMode;
  initialAutoExposure?: boolean;
  busy?: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    stock: StockId;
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

const PROCESS_GROUPS: readonly StockGroup[] = [
  {
    key: "C-41",
    label: "C-41",
    stocks: [
      "kodak_portra_160",
      "kodak_portra_400",
      "kodak_portra_800",
      "kodak_ektar_100",
      "kodak_gold_200",
      "kodak_ultramax_400",
      "kodak_aerocolor_iv_2460",
      "fuji_pro_400h",
      "fuji_superia_xtra_400",
      "fuji_c200",
      "harman_phoenix_200",
    ],
  },
  {
    key: "E-6",
    label: "E-6",
    stocks: ["fuji_provia_100f", "fuji_velvia_50", "fuji_velvia_100", "kodak_ektachrome_e100"],
  },
  {
    key: "CINE",
    label: "CINE",
    stocks: [
      "kodak_vision3_50d",
      "kodak_vision3_250d",
      "kodak_vision3_200t",
      "kodak_vision3_500t",
      "cinestill_50d",
      "cinestill_400d",
      "cinestill_800t",
    ],
  },
  {
    key: "B&W",
    label: "B&W",
    stocks: [
      "ilford_fp4_plus",
      "ilford_hp5_plus",
      "ilford_delta_3200",
      "kodak_tmax_100",
      "kodak_trix_400",
      "kodak_double_x_5222",
      "fuji_acros_100_ii",
    ],
  },
];

const TUNGSTEN_STOCK_IDS = new Set<string>([
  "cinestill_800t",
  "kodak_vision3_200t",
  "kodak_vision3_500t",
]);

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
  initialStock,
  initialRating,
  initialProcess,
  initialAutoExposure = true,
  busy = false,
  onClose,
  onSubmit,
}: FilmStockDrawerProps) {
  const [selectedStock, setSelectedStock] = useState<StockId>(initialStock);
  const [rating, setRating] = useState<ExposureRating>(initialRating);
  const [processMode, setProcessMode] = useState<ProcessMode>(initialProcess);
  const [autoExposure, setAutoExposure] = useState<boolean>(initialAutoExposure);
  const [failedCanisters, setFailedCanisters] = useState<Record<string, boolean>>({});
  const [activeProcess, setActiveProcess] = useState<ProcessFilterKey>(() =>
    findProcessForStock(initialStock)
  );
  const [activeBrand, setActiveBrand] = useState<string>("ALL");

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const wallRef = useRef<HTMLDivElement | null>(null);
  const selectedTileRef = useRef<HTMLButtonElement | null>(null);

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
  }, [initialAutoExposure, initialProcess, initialRating, initialStock, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, dismissAnimated, open]);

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
  const activeProcessIdx = Math.max(
    0,
    PROCESS_GROUPS.findIndex((g) => g.key === activeProcess)
  );

  const handleSelectStock = (stockId: StockId) => {
    playMechanicalSound("detent");
    setSelectedStock(stockId);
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
        <div className="drawer-handle-bar" aria-hidden="true" />

        {/* 1. Unified Sticky Header (RAW LIBRARY darkroom hierarchy) */}
        <div className="drawer-head-bar film-drawer-header">
          <div className="drawer-title-stack mono">
            <span className="drawer-title-row">
              <span className="drawer-title-dot" aria-hidden="true" />
              <span>{mode === "dev" ? "DEV" : "RE-ROLL"}</span>
            </span>
            <span className="drawer-subtitle">
              {meta.shortName.toUpperCase()} · {meta.processLabel}
            </span>
          </div>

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
        </div>

        {/* Filter Controls: Recessed Segmented Process Switch + Horizontal Brand Chips */}
        <div className="film-filter-deck">
          <nav
            className="film-process-seg"
            aria-label="Film Process Filter"
            style={
              {
                "--seg-count": PROCESS_GROUPS.length,
                "--seg-index": activeProcessIdx,
              } as CSSProperties
            }
          >
            <span className="film-process-seg-thumb" aria-hidden="true" />
            {PROCESS_GROUPS.map((grp) => {
              const isActive = activeProcess === grp.key;
              return (
                <button
                  key={grp.key}
                  type="button"
                  data-testid={`film-process-tab-${grp.key}`}
                  className={`film-process-seg-btn mono ${isActive ? "is-active" : ""}`}
                  onClick={() => handleProcessChange(grp.key)}
                  aria-pressed={isActive}
                >
                  <span>{grp.label}</span>
                  <span className="film-process-seg-count">{grp.stocks.length}</span>
                </button>
              );
            })}
          </nav>

          {brandChips.length >= 2 && (
            <div
              className="film-brand-strip"
              role="group"
              aria-label="Film Brand Filter"
              data-no-drawer-drag="true"
            >
              <button
                type="button"
                className={`film-brand-chip mono ${activeBrand === "ALL" ? "is-active" : ""}`}
                onClick={() => handleBrandChange("ALL")}
                aria-pressed={activeBrand === "ALL"}
              >
                <span>ALL</span>
                <span className="film-brand-count">{activeGroup.stocks.length}</span>
              </button>
              {brandChips.map(({ brand, count }) => {
                const isActive = activeBrand === brand;
                return (
                  <button
                    key={brand}
                    type="button"
                    className={`film-brand-chip mono ${isActive ? "is-active" : ""}`}
                    onClick={() => handleBrandChange(brand)}
                    aria-pressed={isActive}
                  >
                    <span>{brand}</span>
                    <span className="film-brand-count">{count}</span>
                  </button>
                );
              })}
            </div>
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

            {/* Brushed Metal E-6 LOCK Plate */}
            <div className={`e6-lock-plate ${isE6Locked ? "is-engaged" : ""}`} aria-hidden={!isE6Locked}>
              <IconLock size={15} />
              <span className="mono">E-6 LOCK</span>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary film-drawer-trigger mono"
            disabled={busy}
            onClick={() => void handleSubmit()}
          >
            {mode === "dev" ? <IconDevTank size={16} /> : <IconReRoll size={16} />}
            <span>
              {busy
                ? mode === "dev"
                  ? "DEV..."
                  : "RE-ROLL..."
                : `${mode === "dev" ? "DEV" : "RE-ROLL"} · ${meta.shortName.toUpperCase()}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
