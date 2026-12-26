import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CreateRollInput, DevelopRollOptions } from "../api/client";
import { CanisterCard, isRollUndeveloped } from "../components/CanisterCard";
import { FilmStockDrawer } from "../components/FilmStockDrawer";
import { IconDevTank, IconPeelCorner, IconPencil, IconReRoll, IconTrash } from "../components/icons/EtchedIcons";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import { usePinchHierarchy } from "../hooks/usePinchHierarchy";
import {
  ExposureRating,
  ModalStatusResponse,
  ProcessMode,
  RollSummary,
  StockId,
  StorageStatusResponse,
} from "../types/api";
import { getRollYearMonth } from "../utils/dateFormat";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { decayAt60Hz, prefersReducedMotion } from "../utils/motionPhysics";
import { RollTaskIndicators } from "../utils/taskIndicators";

interface RollsListPageProps {
  rolls: RollSummary[];
  isActive?: boolean;
  modalStatus?: ModalStatusResponse | null;
  storageStatus?: StorageStatusResponse | null;
  rollIndicatorsById?: Record<string, RollTaskIndicators>;
  onOpenRoll: (rollId: string) => void;
  onCreateRoll: (input: CreateRollInput) => Promise<void>;
  onSwitchToShadowbox?: () => void;
  onOpenStatusDrawer?: () => void;
  onRenameRollById?: (rollId: string, title: string) => Promise<void>;
  onDeleteRollById?: (rollId: string) => Promise<void>;
  onDevelopRollById?: (rollId: string, opts: DevelopRollOptions) => Promise<void>;
  onOpenPeelRoll?: (roll: RollSummary) => void;
  onApplyRollStockById?: (
    rollId: string,
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode; auto_exposure?: boolean }
  ) => Promise<void>;
}

const PULL_THRESHOLD = 68;
const PULL_LIMIT = 96;
const PULL_DAMPING_K = 140;
const BOTTOM_FELT_LIMIT = 56;
const BOTTOM_FELT_K = 120;
const BACKPLATE_TILE_PX = 280;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function getShelfColumns(): number {
  if (typeof window === "undefined") return 6;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isPortrait = h >= w;
  if (isPortrait) {
    if (w <= 599) return 3;
    if (w <= 1024) return w >= 820 ? 5 : 4;
    return 6;
  }
  if (h <= 500) return 5;
  if (w <= 1024) return 5;
  return 6;
}

function getTodayRollTitle(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}.${m}.${d} NEW ROLL`;
}

function formatYearMonthDisplay(ym: string): string {
  const parts = ym.split("-");
  if (parts.length === 2) return `${parts[0]} · ${parts[1]}`;
  return ym;
}

interface MonthGroup {
  yearMonth: string;
  label: string;
  rolls: RollSummary[];
}

interface QuickMenuState {
  roll: RollSummary;
  left: number;
  top: number;
}

export function RollsListPage({
  rolls,
  isActive = true,
  modalStatus = null,
  storageStatus = null,
  rollIndicatorsById,
  onOpenRoll,
  onCreateRoll,
  onSwitchToShadowbox,
  onOpenStatusDrawer,
  onRenameRollById,
  onDeleteRollById,
  onDevelopRollById,
  onOpenPeelRoll,
  onApplyRollStockById,
}: RollsListPageProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [showJumpOverlay, setShowJumpOverlay] = useState(false);
  const [title, setTitle] = useState<string>(() => getTodayRollTitle());
  const [submitting, setSubmitting] = useState(false);
  const [cols, setCols] = useState<number>(() => getShelfColumns());
  const [pullReady, setPullReady] = useState(false);

  const [quickMenu, setQuickMenu] = useState<QuickMenuState | null>(null);
  const [quickStockModal, setQuickStockModal] = useState<{
    roll: RollSummary;
    mode: "dev" | "reroll";
  } | null>(null);
  const [quickRenameRoll, setQuickRenameRoll] = useState<RollSummary | null>(null);
  const [quickRenameValue, setQuickRenameValue] = useState("");
  const [quickDiscardRoll, setQuickDiscardRoll] = useState<RollSummary | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);

  const rootRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const backplateRef = useRef<HTMLDivElement | null>(null);
  const contentWrapRef = useRef<HTMLDivElement | null>(null);
  const slotRef = useRef<HTMLDivElement | null>(null);
  const slotInnerRef = useRef<HTMLDivElement | null>(null);
  const monthRefs = useRef<Record<string, HTMLElement | null>>({});
  const tierRefs = useRef<Array<HTMLDivElement | null>>([]);
  const plankRefs = useRef<Array<HTMLDivElement | null>>([]);
  const gridRefs = useRef<Array<HTMLDivElement | null>>([]);
  const shadeRefs = useRef<Array<HTMLDivElement | null>>([]);
  const jumpBackdropRef = useRef<HTMLDivElement | null>(null);
  const jumpSheetRef = useRef<HTMLDivElement | null>(null);
  const jumpListRef = useRef<HTMLDivElement | null>(null);
  const plinthTouchRef = useRef<{ x: number; y: number } | null>(null);
  const suppressPlinthClickRef = useRef(false);

  const health = modalStatus?.health_state ?? "ready";
  const plinthLedTone =
    health === "halted" || modalStatus?.halted_90_triggered || storageStatus?.low_disk_halted
      ? "halted"
      : health === "degraded" || modalStatus?.warn_80_triggered
        ? "degraded"
        : health === "active"
          ? "active"
          : "ready";

  const anyModalOpen =
    showCreate ||
    showJumpOverlay ||
    Boolean(quickMenu) ||
    Boolean(quickStockModal) ||
    Boolean(quickRenameRoll) ||
    Boolean(quickDiscardRoll);

  const modalOpenRef = useRef(false);
  modalOpenRef.current = anyModalOpen;

  const { dismissAnimated: dismissJumpAnimated } = useBottomDrawerDrag({
    open: showJumpOverlay,
    sheetRef: jumpSheetRef,
    backdropRef: jumpBackdropRef,
    scrollRef: jumpListRef,
    onClose: () => setShowJumpOverlay(false),
  });

  usePinchHierarchy({
    targetRef: scrollRef,
    feedbackRef: contentWrapRef,
    enabled: isActive && !anyModalOpen && Boolean(onSwitchToShadowbox),
    onPinchIn: onSwitchToShadowbox,
  });

  useEffect(() => {
    const onResize = () => setCols(getShelfColumns());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const monthGroups = useMemo<MonthGroup[]>(() => {
    const map = new Map<string, RollSummary[]>();
    for (const r of rolls) {
      const ym = getRollYearMonth(r.captured_at, r.created_at, r.year_month);
      const list = map.get(ym);
      if (list) list.push(r);
      else map.set(ym, [r]);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => b.localeCompare(a))
      .map(([ym, groupRolls]) => ({
        yearMonth: ym,
        label: formatYearMonthDisplay(ym),
        rolls: groupRolls,
      }));
  }, [rolls]);

  const openCreateModal = useCallback(() => {
    setTitle(getTodayRollTitle());
    setShowCreate(true);
  }, []);

  // 120Hz GPU pure rAF 2.5D diorama shelf parallax (0.65x backplate + leaf-node deck breathing)
  useEffect(() => {
    const scrollEl = scrollRef.current;
    if (!scrollEl) return;

    let rafId: number | null = null;
    let prevScrollTop = scrollEl.scrollTop;
    let lastFrameTime = performance.now();
    let vel = 0;
    let vpHeight = Math.max(1, scrollEl.clientHeight || window.innerHeight || 844);
    let tierMetrics: Array<{ top: number; height: number } | null> = [];

    const measureTiers = () => {
      const vpEl = rootRef.current ?? scrollEl;
      const vpRect = vpEl.getBoundingClientRect();
      const winH = typeof window !== "undefined" ? window.innerHeight : vpRect.height;
      vpHeight = Math.max(1, Math.min(vpRect.height || winH, winH || vpRect.height));
      const baseTop = vpRect.top - scrollEl.scrollTop;
      tierMetrics = tierRefs.current.map((el) => {
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return {
          top: rect.top - baseTop,
          height: Math.max(120, rect.height || 160),
        };
      });
    };

    const clearTierVisuals = (idx: number) => {
      const plank = plankRefs.current[idx];
      if (plank) {
        plank.style.removeProperty("--shelf-deck-tilt");
        plank.style.removeProperty("--shelf-deck-scale");
      }
      const grid = gridRefs.current[idx];
      if (grid && grid.style.transform !== "") {
        grid.style.transform = "";
      }
      const shade = shadeRefs.current[idx];
      if (shade && shade.style.opacity !== "") {
        shade.style.opacity = "";
      }
    };

    const tick = (now: number) => {
      rafId = null;
      const scroller = scrollRef.current;
      if (!scroller) return;

      const dtMs = Math.min(48, Math.max(1, now - lastFrameTime));
      lastFrameTime = now;

      const scrollTop = scroller.scrollTop;
      const dyScroll = scrollTop - prevScrollTop;
      prevScrollTop = scrollTop;

      const reduced = prefersReducedMotion();
      if (reduced) {
        vel = 0;
      } else if (Math.abs(dyScroll) > 0.1) {
        vel = clamp(dyScroll * 0.22 * (16.6667 / dtMs), -6, 6);
      } else {
        vel = decayAt60Hz(vel, 0.85, dtMs);
        if (Math.abs(vel) < 0.015) vel = 0;
      }

      const backplate = backplateRef.current;
      if (backplate) {
        const offset = -((scrollTop * 0.65) % BACKPLATE_TILE_PX);
        backplate.style.transform = `translate3d(0, ${offset.toFixed(2)}px, 0)`;
      }

      // Pure arithmetic parallax using cached tier metrics (zero forced layout reads in rAF)
      const y0 = 0.34 * vpHeight;
      const halfVp = 0.5 * vpHeight;

      for (let i = 0; i < tierMetrics.length; i += 1) {
        const m = tierMetrics[i];
        if (!m) continue;
        const rowH = m.height;
        const relTop = m.top - scrollTop;
        const relBottom = relTop + rowH;

        if (relBottom < -rowH || relTop > vpHeight + rowH) {
          clearTierVisuals(i);
          continue;
        }

        const yCenter = (relTop + relBottom) * 0.5;
        const d = clamp((yCenter - y0) / halfVp, -1, 1);
        const normY = clamp(yCenter / Math.max(1, vpHeight), 0, 1);

        const deckTilt = clamp(63 - d * 5 - vel * 0.25, 56, 69);
        const deckScale = clamp(1.0 + d * 0.14 + vel * 0.008, 0.84, 1.16);
        const canisterParallaxY = clamp(d * -2.2 + vel * 0.18, -3.5, 3.5);
        const tierShade = clamp(normY * 0.36, 0, 0.38);

        // Write ONLY to leaf nodes so scrolling never triggers subtree CSS variable cascades
        const plank = plankRefs.current[i];
        if (plank) {
          plank.style.setProperty("--shelf-deck-tilt", `${deckTilt.toFixed(2)}deg`);
          plank.style.setProperty("--shelf-deck-scale", deckScale.toFixed(3));
        }
        const grid = gridRefs.current[i];
        if (grid) {
          grid.style.transform = `translate3d(0, ${canisterParallaxY.toFixed(2)}px, 0)`;
        }
        const shade = shadeRefs.current[i];
        if (shade) {
          shade.style.opacity = tierShade.toFixed(3);
        }
      }

      if (vel !== 0 || Math.abs(dyScroll) > 0.1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    const schedule = () => {
      if (rafId === null) {
        lastFrameTime = performance.now();
        rafId = requestAnimationFrame(tick);
      }
    };

    const onResize = () => {
      measureTiers();
      schedule();
    };

    measureTiers();
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            measureTiers();
            schedule();
          })
        : null;
    ro?.observe(scrollEl);
    if (contentWrapRef.current) ro?.observe(contentWrapRef.current);

    schedule();
    scrollEl.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", onResize);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro?.disconnect();
      scrollEl.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", onResize);
    };
  }, [monthGroups, cols]);

  // Unified 120fps Pull-to-Load + Bottom Felt Stop (zero layout reflow, zero per-frame setState)
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;

    let startX = 0;
    let startY = 0;
    let lock: "none" | "pull_top" | "pull_bottom" | "ignore" = "none";
    let crossed = false;
    let latestVisualY = 0;
    let rafId: number | null = null;
    let settleTimer: number | null = null;

    const clearSettleTimer = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
    };

    const applyVisualTransform = () => {
      rafId = null;
      const wrap = contentWrapRef.current;
      const slot = slotRef.current;
      const inner = slotInnerRef.current;
      if (wrap) {
        wrap.style.transform = `translate3d(0, ${latestVisualY.toFixed(2)}px, 0)`;
      }
      if (latestVisualY > 0) {
        const progress = Math.min(1, latestVisualY / PULL_THRESHOLD);
        if (slot) {
          slot.style.opacity = latestVisualY > 1 ? String(Math.min(1, progress * 1.15)) : "0";
        }
        if (inner) {
          const scale = 0.94 + progress * 0.06;
          inner.style.transform = `scale(${scale.toFixed(3)})`;
        }
      } else {
        if (slot) slot.style.opacity = "0";
        if (inner) inner.style.transform = "";
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (modalOpenRef.current || e.touches.length !== 1) {
        lock = "ignore";
        return;
      }
      clearSettleTimer();
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      lock = "none";
      crossed = false;
      latestVisualY = 0;

      const wrap = contentWrapRef.current;
      if (wrap) {
        wrap.style.transition = "none";
        wrap.style.willChange = "transform";
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (lock === "ignore" || modalOpenRef.current) return;
      if (e.touches.length !== 1) {
        if (lock === "pull_top" || lock === "pull_bottom") finishPull();
        lock = "ignore";
        return;
      }

      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;

      if (lock === "none") {
        if (Math.hypot(dx, dy) < 6) return;
        const st = scroller.scrollTop;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        const atTop = st <= 1;
        const atBottom = maxScroll > 2 && st >= maxScroll - 2;
        if (atTop && dy > 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          lock = "pull_top";
        } else if (atBottom && dy < 0 && Math.abs(dy) > Math.abs(dx) * 1.15) {
          lock = "pull_bottom";
        } else {
          lock = "ignore";
          return;
        }
      }

      if (lock === "pull_top") {
        if (e.cancelable) e.preventDefault();
        const clampedTouch = Math.max(0, dy);
        latestVisualY = PULL_LIMIT * Math.tanh(clampedTouch / PULL_DAMPING_K);

        const isOver = latestVisualY >= PULL_THRESHOLD;
        if (isOver !== crossed) {
          crossed = isOver;
          setPullReady(isOver);
          if (isOver) {
            playMechanicalSound("latch");
            if (typeof navigator !== "undefined" && navigator.vibrate) {
              navigator.vibrate(10);
            }
          }
        }

        if (rafId === null) {
          rafId = requestAnimationFrame(applyVisualTransform);
        }
      } else if (lock === "pull_bottom") {
        if (e.cancelable) e.preventDefault();
        const clampedPullUp = Math.max(0, -dy);
        latestVisualY = -BOTTOM_FELT_LIMIT * Math.tanh(clampedPullUp / BOTTOM_FELT_K);
        if (rafId === null) {
          rafId = requestAnimationFrame(applyVisualTransform);
        }
      }
    };

    const finishPull = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      const wasTopPull = lock === "pull_top";
      const shouldTrigger = wasTopPull && crossed;
      lock = "none";
      crossed = false;
      latestVisualY = 0;
      setPullReady(false);

      const wrap = contentWrapRef.current;
      const slot = slotRef.current;
      const inner = slotInnerRef.current;
      const reduced = prefersReducedMotion();

      if (wrap) {
        wrap.style.transition = reduced
          ? "none"
          : "transform 360ms cubic-bezier(0.22, 1.04, 0.36, 1)";
        wrap.style.transform = "translate3d(0, 0, 0)";
        clearSettleTimer();
        settleTimer = window.setTimeout(() => {
          if (contentWrapRef.current) {
            contentWrapRef.current.style.transform = "";
            contentWrapRef.current.style.transition = "";
            contentWrapRef.current.style.willChange = "";
          }
        }, reduced ? 20 : 380);
      }
      if (slot) slot.style.opacity = "0";
      if (inner) inner.style.transform = "";

      if (shouldTrigger) {
        openCreateModal();
      }
    };

    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: false });
    scroller.addEventListener("touchend", finishPull, { passive: true });
    scroller.addEventListener("touchcancel", finishPull, { passive: true });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      clearSettleTimer();
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
      scroller.removeEventListener("touchend", finishPull);
      scroller.removeEventListener("touchcancel", finishPull);
    };
  }, [openCreateModal]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    playMechanicalSound("switch");
    setSubmitting(true);
    try {
      await onCreateRoll({
        title: title.trim() || getTodayRollTitle(),
      });
      setShowCreate(false);
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleJumpToMonth = (ym: string) => {
    setShowJumpOverlay(false);
    const el = monthRefs.current[ym];
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleCardLongPress = useCallback((roll: RollSummary, anchorEl: HTMLElement) => {
    const rect = anchorEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const barW = 224;
    const left = clamp(rect.left + rect.width / 2 - barW / 2, 12, Math.max(12, vw - barW - 12));
    const preferTop = rect.top > 130 ? rect.top - 52 : Math.min(vh - 64, rect.bottom + 8);
    setQuickMenu({ roll, left, top: preferTop });
  }, []);

  const handleQuickRenameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!quickRenameRoll || !onRenameRollById || quickBusy) return;
    const trimmed = quickRenameValue.trim();
    if (!trimmed) return;
    setQuickBusy(true);
    try {
      await onRenameRollById(quickRenameRoll.id, trimmed);
      setQuickRenameRoll(null);
      playMechanicalSound("latch");
    } finally {
      setQuickBusy(false);
    }
  };

  const handleQuickDiscardConfirm = async () => {
    if (!quickDiscardRoll || !onDeleteRollById || quickBusy) return;
    setQuickBusy(true);
    try {
      await onDeleteRollById(quickDiscardRoll.id);
      setQuickDiscardRoll(null);
      playMechanicalSound("switch");
    } finally {
      setQuickBusy(false);
    }
  };

  const handleQuickStockSubmit = async (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
    auto_exposure: boolean;
  }) => {
    if (!quickStockModal || quickBusy) return;
    setQuickBusy(true);
    try {
      if (quickStockModal.mode === "dev" && onDevelopRollById) {
        await onDevelopRollById(quickStockModal.roll.id, payload);
      } else if (quickStockModal.mode === "reroll" && onApplyRollStockById) {
        await onApplyRollStockById(quickStockModal.roll.id, payload.stock, "all", {
          exposure_rating: payload.exposure_rating,
          process_mode: payload.process_mode,
          auto_exposure: payload.auto_exposure,
        });
      }
      setQuickStockModal(null);
    } finally {
      setQuickBusy(false);
    }
  };

  let runningTierIdx = 0;

  return (
    <section ref={rootRef} className="dry-cabinet-root cabinet-enter">
      {/* 0.65x Parallax Grain Backplate */}
      <div ref={backplateRef} className="dry-cabinet-backplate" aria-hidden="true" />

      {/* Fixed Inner Cabinet Side Walls (Depth Framing) */}
      <div className="dry-cabinet-wall dry-cabinet-wall-left" aria-hidden="true" />
      <div className="dry-cabinet-wall dry-cabinet-wall-right" aria-hidden="true" />

      <div ref={scrollRef} className="dry-cabinet-scroll">
        <div ref={contentWrapRef} className="dry-cabinet-pull-wrap">
          {/* Zero-footprint Pull-to-Load recessed slot (fixed 76px above wrapper, zero reflow) */}
          <div
            ref={slotRef}
            className={`pull-to-load-slot ${pullReady ? "is-ready" : ""}`}
            aria-hidden="true"
          >
            <div ref={slotInnerRef} className="pull-to-load-inner">
              <svg
                className="pull-load-icon"
                width="20"
                height="16"
                viewBox="0 0 20 16"
                fill="none"
              >
                <rect
                  x="1.5"
                  y="2.5"
                  width="7"
                  height="11"
                  rx="1"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path
                  d="M8.5 5H17.5C18.05 5 18.5 5.45 18.5 6V10C18.5 10.55 18.05 11 17.5 11H8.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <line x1="5" y1="0.75" x2="5" y2="2.5" stroke="currentColor" strokeWidth="1.5" />
              </svg>
              <span className="pull-load-text mono">
                {pullReady ? "RELEASE TO LOAD" : "↓ PULL TO LOAD"}
              </span>
            </div>
          </div>

          {rolls.length === 0 ? (
            <div className="dry-cabinet-empty-stage">
              <button
                type="button"
                className="empty-load-trigger"
                onClick={openCreateModal}
              >
                <svg
                  className="empty-ghost-canister"
                  width="66"
                  height="84"
                  viewBox="0 0 66 84"
                  fill="none"
                  aria-hidden="true"
                >
                  <rect
                    x="14"
                    y="12"
                    width="38"
                    height="62"
                    rx="4"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeDasharray="3 3"
                  />
                  <path
                    d="M14 24H8.5V62H14"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <rect x="27" y="6" width="12" height="6" rx="1" stroke="currentColor" strokeWidth="1.5" />
                  <line x1="33" y1="36" x2="33" y2="50" stroke="currentColor" strokeWidth="1.5" />
                  <line x1="26" y1="43" x2="40" y2="43" stroke="currentColor" strokeWidth="1.5" />
                </svg>
                <span className="empty-load-label mono">LOAD FIRST ROLL</span>
              </button>
            </div>
          ) : (
            <div className="dry-cabinet-interior">
              {monthGroups.map((group) => {
                const tiers: RollSummary[][] = [];
                for (let i = 0; i < group.rolls.length; i += cols) {
                  tiers.push(group.rolls.slice(i, i + cols));
                }
                const rollWord = group.rolls.length === 1 ? "ROLL" : "ROLLS";
                return (
                  <div
                    key={group.yearMonth}
                    className="cabinet-month-section"
                    ref={(el) => {
                      monthRefs.current[group.yearMonth] = el;
                    }}
                  >
                    <button
                      type="button"
                      className="cabinet-month-sticky mono"
                      onClick={() => {
                        blurActiveElement();
                        setShowJumpOverlay(true);
                      }}
                      aria-label={`${group.label}, ${group.rolls.length} ${rollWord}. Open timeline jump.`}
                    >
                      <span className="month-label">{group.label}</span>
                      <span className="month-count">
                        {group.rolls.length} {rollWord}
                      </span>
                    </button>

                    <div className="cabinet-tiers">
                      {tiers.map((tierRolls, idx) => {
                        const myTierIdx = runningTierIdx;
                        runningTierIdx += 1;
                        return (
                          <div
                            key={`${group.yearMonth}-tier-${idx}`}
                            ref={(el) => {
                              tierRefs.current[myTierIdx] = el;
                            }}
                            className="dry-cabinet-tier"
                          >
                            <div
                              ref={(el) => {
                                gridRefs.current[myTierIdx] = el;
                              }}
                              className="dry-cabinet-tier-grid"
                              style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                            >
                              {tierRolls.map((roll, colIdx) => {
                                const edgeSide =
                                  cols <= 1
                                    ? "both"
                                    : colIdx === 0
                                      ? "left"
                                      : colIdx === cols - 1
                                        ? "right"
                                        : null;
                                return (
                                  <CanisterCard
                                    key={roll.id}
                                    roll={roll}
                                    indicators={rollIndicatorsById?.[roll.id] ?? null}
                                    onOpenRoll={onOpenRoll}
                                    onLongPress={handleCardLongPress}
                                    isQuickMenuOpen={quickMenu?.roll.id === roll.id}
                                    edgeSide={edgeSide}
                                  />
                                );
                              })}
                            </div>
                            <div
                              ref={(el) => {
                                plankRefs.current[myTierIdx] = el;
                              }}
                              className="dry-cabinet-plank"
                              aria-hidden="true"
                            />
                            <div
                              ref={(el) => {
                                shadeRefs.current[myTierIdx] = el;
                              }}
                              className="dry-cabinet-tier-shade"
                              aria-hidden="true"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              {(() => {
                tierRefs.current.length = runningTierIdx;
                plankRefs.current.length = runningTierIdx;
                gridRefs.current.length = runningTierIdx;
                shadeRefs.current.length = runningTierIdx;
                return null;
              })()}
            </div>
          )}
        </div>
      </div>

      {/* Viewport-Locked Overhead Warm-White Light Cone + Side Vignette */}
      <div className="dry-cabinet-light-cone" aria-hidden="true" />

      {/* Fixed Interactive Dry Cabinet Dehumidifier Base Plinth */}
      <button
        type="button"
        className="dry-cabinet-plinth is-interactive"
        data-testid="dry-cabinet-plinth"
        aria-label="Dry Cabinet status — Tap for Modal Ledger or swipe up for Shadowbox"
        onTouchStart={(e) => {
          if (e.touches.length === 1) {
            plinthTouchRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            suppressPlinthClickRef.current = false;
          }
        }}
        onTouchEnd={(e) => {
          const start = plinthTouchRef.current;
          plinthTouchRef.current = null;
          if (!start || e.changedTouches.length !== 1) return;
          const dx = e.changedTouches[0].clientX - start.x;
          const dy = e.changedTouches[0].clientY - start.y;
          if (dy < -40 && Math.abs(dy) > Math.abs(dx) * 1.2) {
            suppressPlinthClickRef.current = true;
            playMechanicalSound("detent");
            onSwitchToShadowbox?.();
          }
        }}
        onClick={() => {
          if (suppressPlinthClickRef.current) {
            suppressPlinthClickRef.current = false;
            return;
          }
          playMechanicalSound("detent");
          onOpenStatusDrawer?.();
        }}
      >
        <span className="dry-cabinet-plinth-grille" aria-hidden="true" />
        <span className="dry-cabinet-plinth-center mono">
          <span className={`plinth-led-dot ${plinthLedTone}`} aria-hidden="true" />
          <span className="dry-cabinet-plinth-label">DRY CABINET · 45% RH</span>
        </span>
        <span className="dry-cabinet-plinth-grille" aria-hidden="true" />
      </button>

      {/* Long-Press In-Place Canister Quick Action Bar */}
      {quickMenu && (
        <div
          className="canister-quick-backdrop"
          onClick={() => setQuickMenu(null)}
        >
          <div
            className="canister-quick-bar mono"
            role="menu"
            aria-label={quickMenu.roll.title}
            style={{ left: `${quickMenu.left}px`, top: `${quickMenu.top}px` }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className="canister-quick-btn"
              onClick={() => {
                const target = quickMenu.roll;
                setQuickMenu(null);
                blurActiveElement();
                setQuickRenameValue(target.title);
                setQuickRenameRoll(target);
              }}
            >
              <IconPencil size={13} />
              <span>RENAME</span>
            </button>

            {quickMenu.roll.total_frames === 0 ? (
              <button
                type="button"
                className="canister-quick-btn is-danger"
                onClick={() => {
                  const target = quickMenu.roll;
                  setQuickMenu(null);
                  blurActiveElement();
                  setQuickDiscardRoll(target);
                }}
              >
                <IconTrash size={13} />
                <span>DISCARD</span>
              </button>
            ) : isRollUndeveloped(quickMenu.roll) ? (
              <button
                type="button"
                className="canister-quick-btn is-accent"
                disabled={quickMenu.roll.raw_purged}
                onClick={() => {
                  const target = quickMenu.roll;
                  setQuickMenu(null);
                  blurActiveElement();
                  setQuickStockModal({ roll: target, mode: "dev" });
                }}
              >
                <IconDevTank size={13} />
                <span>DEV</span>
              </button>
            ) : (
              <button
                type="button"
                className="canister-quick-btn is-accent"
                disabled={quickMenu.roll.raw_purged}
                onClick={() => {
                  const target = quickMenu.roll;
                  setQuickMenu(null);
                  blurActiveElement();
                  setQuickStockModal({ roll: target, mode: "reroll" });
                }}
              >
                <IconReRoll size={13} />
                <span>RE-ROLL</span>
              </button>
            )}

            {onOpenPeelRoll &&
              (quickMenu.roll.donor_shell?.peel_available ||
                quickMenu.roll.donor_shell?.peeled) && (
                <button
                  type="button"
                  className={`canister-quick-btn ${
                    quickMenu.roll.donor_shell.peel_available ? "is-accent" : ""
                  }`}
                  onClick={() => {
                    const target = quickMenu.roll;
                    setQuickMenu(null);
                    blurActiveElement();
                    playMechanicalSound("detent");
                    onOpenPeelRoll(target);
                  }}
                >
                  <IconPeelCorner size={13} />
                  <span>{quickMenu.roll.donor_shell.peel_available ? "PEEL" : "SHELL"}</span>
                </button>
              )}
          </div>
        </div>
      )}

      {/* Minimalist 1-Step Create Roll Confirmation Modal */}
      {showCreate && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Load New Roll"
          onClick={(e) => {
            if (e.target === e.currentTarget && !submitting) setShowCreate(false);
          }}
        >
          <form className="modal-card modal-card-compact" onSubmit={(e) => void handleSubmit(e)}>
            <div className="modal-head-row">
              <span className="modal-code-title mono">LOAD NEW ROLL</span>
            </div>

            <div className="create-roll-preview">
              <span className="create-roll-title mono">{title}</span>
              <span className="create-roll-hint mono">TAP LABEL INSIDE SLEEVE TO RENAME</span>
            </div>

            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                onClick={() => setShowCreate(false)}
                disabled={submitting}
              >
                CANCEL
              </button>
              <button type="submit" className="btn btn-primary mono" disabled={submitting} autoFocus>
                {submitting ? "LOADING..." : "LOAD"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Rename Roll Modal */}
      {quickRenameRoll && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="RENAME ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget && !quickBusy) setQuickRenameRoll(null);
          }}
        >
          <form
            className="modal-card modal-card-compact"
            onSubmit={(e) => void handleQuickRenameSubmit(e)}
          >
            <div className="modal-head-row">
              <span className="modal-code-title mono">RENAME ROLL</span>
            </div>
            <input
              type="text"
              className="text-input mono"
              maxLength={120}
              value={quickRenameValue}
              onChange={(e) => setQuickRenameValue(e.target.value)}
              placeholder="ROLL LABEL"
              autoFocus
            />
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={quickBusy}
                onClick={() => setQuickRenameRoll(null)}
              >
                CANCEL
              </button>
              <button
                type="submit"
                className="btn btn-primary mono"
                disabled={quickBusy || !quickRenameValue.trim()}
              >
                SAVE
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Discard Empty Roll Confirmation Modal */}
      {quickDiscardRoll && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="DISCARD ROLL"
          onClick={(e) => {
            if (e.target === e.currentTarget && !quickBusy) setQuickDiscardRoll(null);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                DISCARD EMPTY ROLL
              </span>
            </div>
            <p
              className="mono"
              style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}
            >
              REMOVE EMPTY CANISTER {quickDiscardRoll.title}
            </p>
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={quickBusy}
                onClick={() => setQuickDiscardRoll(null)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn btn-danger mono"
                disabled={quickBusy}
                onClick={() => void handleQuickDiscardConfirm()}
              >
                <IconTrash size={14} />
                <span>DISCARD</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* In-Place Film Stock Drawer for Long-Press DEV / RE-ROLL */}
      <FilmStockDrawer
        open={quickStockModal !== null}
        mode={quickStockModal?.mode ?? "dev"}
        initialStock={quickStockModal?.roll.default_stock ?? "kodak_portra_400"}
        initialRating={quickStockModal?.roll.exposure_rating ?? "box"}
        initialProcess={quickStockModal?.roll.process_mode ?? "normal"}
        initialAutoExposure={quickStockModal?.roll.auto_exposure ?? true}
        busy={quickBusy}
        onClose={() => setQuickStockModal(null)}
        onSubmit={handleQuickStockSubmit}
      />

      {/* Year/Month Quick-Jump Bottom Sheet */}
      {showJumpOverlay && (
        <div
          ref={jumpBackdropRef}
          className="breakdown-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Timeline Index"
          onClick={(e) => {
            if (e.target === e.currentTarget) dismissJumpAnimated();
          }}
        >
          <div ref={jumpSheetRef} className="breakdown-sheet">
            <div className="drawer-handle-bar" aria-hidden="true" />
            <div className="drawer-head-bar">
              <div className="drawer-title-row mono">
                <span className="drawer-title-dot" aria-hidden="true" />
                <span>TIMELINE INDEX</span>
              </div>
            </div>

            <div ref={jumpListRef} className="timeline-jump-list">
              {monthGroups.map((g) => (
                <button
                  key={g.yearMonth}
                  type="button"
                  className="timeline-jump-item mono"
                  onClick={() => handleJumpToMonth(g.yearMonth)}
                >
                  <span>{g.label}</span>
                  <span className="timeline-jump-count">
                    {g.rolls.length} {g.rolls.length === 1 ? "ROLL" : "ROLLS"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
