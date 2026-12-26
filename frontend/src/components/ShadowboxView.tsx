import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import { usePinchHierarchy } from "../hooks/usePinchHierarchy";
import { getDonorShellVisual } from "../config/donorShells";
import {
  ArchiveStatsResponse,
  RollSummary,
  STOCK_CATALOG,
  ShellCollectionEntry,
  ShellCollectionStatsResponse,
  UNEXPOSED_CANISTER_THUMB,
  getStockMeta,
} from "../types/api";
import { ShadowboxDisplayMode } from "./TopBar";
import { formatRollDateFull } from "../utils/dateFormat";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { SegmentedDetentControl } from "./DarkroomControls";
import { IconChevronUp } from "./icons/EtchedIcons";

interface ShadowboxViewProps {
  rolls: RollSummary[];
  isActive?: boolean;
  archiveStats: ArchiveStatsResponse | null;
  shellStats?: ShellCollectionStatsResponse | null;
  displayMode?: ShadowboxDisplayMode;
  onOpenRoll: (rollId: string) => void;
  onSwitchToCabinet?: () => void;
  onRequestShellStats?: () => void;
  onSelectShellSpecimen?: (entry: ShellCollectionEntry) => void;
}

function computeShadowboxGrid(
  count: number,
  isLandscape: boolean
): { cols: number; rows: number; totalSlots: number } {
  let c = 5;
  let r = Math.round(c / 0.78);
  while (c * r < count) {
    c += 1;
    r = Math.round(c / 0.78);
  }
  if (isLandscape) {
    return { cols: r, rows: c, totalSlots: r * c };
  }
  return { cols: c, rows: r, totalSlots: c * r };
}

function formatYearMonthDot(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const m = iso.match(/^(\d{4})-(\d{2})/);
  if (m) return `${m[1]}.${m[2]}`;
  return null;
}

type BreakdownTab = "emulsions" | "optics" | "shells";

const BREAKDOWN_TAB_OPTIONS = [
  { id: "emulsions", label: "EMULSIONS" },
  { id: "optics", label: "OPTICS" },
  { id: "shells", label: "SHELLS" },
] as const;

export function ShadowboxView({
  rolls,
  isActive = true,
  archiveStats,
  shellStats = null,
  displayMode = "shells",
  onOpenRoll,
  onSwitchToCabinet,
  onRequestShellStats,
  onSelectShellSpecimen,
}: ShadowboxViewProps) {
  const [isLandscape, setIsLandscape] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth > window.innerHeight : false
  );
  const [scrubRoll, setScrubRoll] = useState<RollSummary | null>(null);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>("emulsions");

  const rootRef = useRef<HTMLElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const breakdownBackdropRef = useRef<HTMLDivElement | null>(null);
  const breakdownSheetRef = useRef<HTMLDivElement | null>(null);
  const breakdownListRef = useRef<HTMLDivElement | null>(null);
  const plaqueTouchYRef = useRef<number | null>(null);
  const topBezelTouchRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);

  const { dismissAnimated: dismissBreakdownAnimated } = useBottomDrawerDrag({
    open: showBreakdown,
    sheetRef: breakdownSheetRef,
    backdropRef: breakdownBackdropRef,
    scrollRef: breakdownListRef,
    onClose: () => setShowBreakdown(false),
  });

  usePinchHierarchy({
    targetRef: rootRef,
    feedbackRef: rootRef,
    enabled: isActive && !showBreakdown && Boolean(onSwitchToCabinet),
    onPinchOut: onSwitchToCabinet,
  });

  // Top-bezel pull-down steps forward into Dry Cabinet without conflicting with grid Zero-Scroll Scrubbing
  useEffect(() => {
    const root = rootRef.current;
    if (!root || !isActive || showBreakdown || !onSwitchToCabinet) return;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        topBezelTouchRef.current = null;
        return;
      }
      const rect = root.getBoundingClientRect();
      const t = e.touches[0];
      if (t.clientY - rect.top <= 72) {
        topBezelTouchRef.current = { x: t.clientX, y: t.clientY };
      } else {
        topBezelTouchRef.current = null;
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      const start = topBezelTouchRef.current;
      topBezelTouchRef.current = null;
      if (!start || e.changedTouches.length !== 1) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (dy > 40 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        suppressNextClickRef.current = true;
        playMechanicalSound("detent");
        onSwitchToCabinet();
      }
    };

    const onTouchCancel = () => {
      topBezelTouchRef.current = null;
    };

    root.addEventListener("touchstart", onTouchStart, { passive: true });
    root.addEventListener("touchend", onTouchEnd, { passive: true });
    root.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      root.removeEventListener("touchstart", onTouchStart);
      root.removeEventListener("touchend", onTouchEnd);
      root.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [isActive, onSwitchToCabinet, showBreakdown]);

  useEffect(() => {
    if (!showBreakdown) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissBreakdownAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissBreakdownAnimated, showBreakdown]);

  useEffect(() => {
    const onResize = () => {
      setIsLandscape(window.innerWidth > window.innerHeight);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Only valid developed rolls (total_frames > 0 && stock_locked), sorted chronologically ascending
  const validRolls = useMemo(() => {
    return rolls
      .filter((r) => r.stock_locked && r.total_frames > 0)
      .sort((a, b) => {
        const ta = a.captured_at ?? a.sort_timestamp ?? a.created_at;
        const tb = b.captured_at ?? b.sort_timestamp ?? b.created_at;
        return ta.localeCompare(tb);
      });
  }, [rolls]);

  const rollById = useMemo(() => {
    const map = new Map<string, RollSummary>();
    for (const r of validRolls) map.set(r.id, r);
    return map;
  }, [validRolls]);

  const rollByIdRef = useRef(rollById);
  rollByIdRef.current = rollById;
  const onOpenRollRef = useRef(onOpenRoll);
  onOpenRollRef.current = onOpenRoll;

  const { cols, rows, totalSlots } = useMemo(
    () => computeShadowboxGrid(validRolls.length, isLandscape),
    [isLandscape, validRolls.length]
  );

  const slots = useMemo<(RollSummary | null)[]>(() => {
    const arr: (RollSummary | null)[] = new Array(totalSlots).fill(null);
    for (let i = 0; i < validRolls.length && i < totalSlots; i += 1) {
      arr[i] = validRolls[i];
    }
    return arr;
  }, [totalSlots, validRolls]);

  // Zero-Scroll Scrubbing: tap (<180ms & <8px) opens roll directly; hold >=180ms or drag >=8px scrubs
  // and previews roll metadata in the bottom archive plaque; >=2 fingers immediately aborts for pinch.
  useEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;

    let active = false;
    let scrubbing = false;
    let startX = 0;
    let startY = 0;
    let startRollId: string | null = null;
    let currentScrubId: string | null = null;
    let holdTimer: number | null = null;

    const clearHoldTimer = () => {
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const hitTestRoll = (clientX: number, clientY: number): RollSummary | null => {
      const hitEl = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
      const cell = hitEl?.closest<HTMLElement>("[data-shadowbox-roll-id]");
      const id = cell?.dataset.shadowboxRollId;
      return id ? rollByIdRef.current.get(id) ?? null : null;
    };

    const enterScrubAt = (clientX: number, clientY: number) => {
      scrubbing = true;
      suppressNextClickRef.current = true;
      const hit = hitTestRoll(clientX, clientY);
      const nextId = hit?.id ?? null;
      if (nextId !== currentScrubId) {
        currentScrubId = nextId;
        setScrubRoll(hit);
        if (hit) playMechanicalSound("detent");
      }
    };

    const resetScrub = () => {
      clearHoldTimer();
      active = false;
      scrubbing = false;
      startRollId = null;
      if (currentScrubId !== null) {
        currentScrubId = null;
        setScrubRoll(null);
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        suppressNextClickRef.current = true;
        resetScrub();
        return;
      }
      if (e.touches.length !== 1) return;

      const touch = e.touches[0];
      const cell = (touch.target as HTMLElement | null)?.closest<HTMLElement>(
        "[data-shadowbox-roll-id]"
      );
      active = true;
      scrubbing = false;
      startX = touch.clientX;
      startY = touch.clientY;
      startRollId = cell?.dataset.shadowboxRollId ?? null;
      currentScrubId = null;
      suppressNextClickRef.current = false;

      clearHoldTimer();
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        if (!active) return;
        enterScrubAt(startX, startY);
      }, 180);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        suppressNextClickRef.current = true;
        resetScrub();
        return;
      }
      if (!active || e.touches.length !== 1) return;

      const touch = e.touches[0];
      if (!scrubbing) {
        if (Math.hypot(touch.clientX - startX, touch.clientY - startY) >= 8) {
          clearHoldTimer();
          enterScrubAt(touch.clientX, touch.clientY);
        }
        return;
      }

      const hit = hitTestRoll(touch.clientX, touch.clientY);
      const nextId = hit?.id ?? null;
      if (nextId !== currentScrubId) {
        currentScrubId = nextId;
        setScrubRoll(hit);
        if (hit) playMechanicalSound("detent");
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length > 0) {
        if (e.touches.length >= 2) resetScrub();
        return;
      }
      clearHoldTimer();
      const wasActive = active;
      const wasScrubbing = scrubbing;
      const tapRollId = startRollId;
      resetScrub();

      if (wasActive && !wasScrubbing && tapRollId) {
        suppressNextClickRef.current = true;
        playMechanicalSound("switch");
        onOpenRollRef.current(tapRollId);
      }
    };

    const onTouchCancel = () => {
      resetScrub();
    };

    grid.addEventListener("touchstart", onTouchStart, { passive: true });
    grid.addEventListener("touchmove", onTouchMove, { passive: true });
    grid.addEventListener("touchend", onTouchEnd, { passive: true });
    grid.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      clearHoldTimer();
      grid.removeEventListener("touchstart", onTouchStart);
      grid.removeEventListener("touchmove", onTouchMove);
      grid.removeEventListener("touchend", onTouchEnd);
      grid.removeEventListener("touchcancel", onTouchCancel);
    };
  }, []);

  // Archive stats fallback if backend stats are still loading
  const stats = useMemo<ArchiveStatsResponse>(() => {
    if (archiveStats) return archiveStats;
    let totalFrames = 0;
    const dates: string[] = [];
    const map = new Map<string, { rollCount: number; frameCount: number }>();
    for (const r of validRolls) {
      totalFrames += r.total_frames;
      const dt = r.captured_at ?? r.sort_timestamp;
      if (dt) dates.push(dt);
      const cur = map.get(r.default_stock) ?? { rollCount: 0, frameCount: 0 };
      cur.rollCount += 1;
      cur.frameCount += r.total_frames;
      map.set(r.default_stock, cur);
    }
    dates.sort();
    return {
      valid_roll_count: validRolls.length,
      total_frame_count: totalFrames,
      earliest_captured_at: dates[0] ?? null,
      latest_captured_at: dates[dates.length - 1] ?? null,
      stocks: Array.from(map.entries())
        .map(([stockId, s]) => {
          const meta = getStockMeta(stockId as RollSummary["default_stock"]);
          return {
            stock_id: meta.id,
            display_name: meta.displayName,
            short_name: meta.shortName,
            roll_count: s.rollCount,
            frame_count: s.frameCount,
          };
        })
        .sort((a, b) => b.frame_count - a.frame_count || b.roll_count - a.roll_count),
    };
  }, [archiveStats, validRolls]);

  const startYm = formatYearMonthDot(stats.earliest_captured_at);
  const endYm = formatYearMonthDot(stats.latest_captured_at);
  const dateSpan =
    startYm && endYm ? (startYm === endYm ? startYm : `${startYm} — ${endYm}`) : "—";

  const activeStocks = useMemo(
    () => stats.stocks.filter((s) => s.roll_count > 0),
    [stats.stocks]
  );
  const activeLenses = useMemo(() => stats.lenses ?? [], [stats.lenses]);
  const totalPrints = stats.total_print_count ?? 0;
  const overallKeeperPct =
    stats.total_frame_count > 0
      ? Math.round(
          (stats.overall_keeper_rate ?? totalPrints / stats.total_frame_count) * 100
        )
      : 0;

  const rollCountLabel = `${stats.valid_roll_count} ${stats.valid_roll_count === 1 ? "ROLL" : "ROLLS"}`;
  const frameCountLabel = `${stats.total_frame_count.toLocaleString()} ${stats.total_frame_count === 1 ? "FRAME" : "FRAMES"}`;

  return (
    <section ref={rootRef} className="shadowbox-root" aria-label="Collector Shadowbox">
      <div className="shadowbox-frame-outer">
        <div
          ref={gridRef}
          className="shadowbox-grid"
          style={{
            gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`,
          }}
        >
          {slots.map((roll, idx) => {
            if (!roll) {
              return (
                <div
                  key={`empty-${idx}`}
                  className="shadowbox-cell is-empty"
                  aria-hidden="true"
                />
              );
            }
            const meta = getStockMeta(roll.default_stock);
            const isUnexposedAsset =
              !roll.stock_locked || (roll.total_frames === 0 && !roll.raw_purged);
            const isScrubActive = scrubRoll?.id === roll.id;
            const showPeeledShell =
              displayMode === "shells" &&
              !isUnexposedAsset &&
              Boolean(roll.donor_shell?.peeled && roll.donor_shell.shell_id);
            const shellVisual =
              showPeeledShell && roll.donor_shell?.shell_id
                ? getDonorShellVisual(roll.donor_shell.shell_id)
                : null;
            const thumbSrc = isUnexposedAsset
              ? UNEXPOSED_CANISTER_THUMB
              : shellVisual
                ? shellVisual.thumbUrl
                : meta.canisterThumbImage;
            const thumbAlt = isUnexposedAsset
              ? "UNEXPOSED"
              : shellVisual
                ? `${shellVisual.shortName} Shell`
                : meta.shortName;
            const showPeelCue =
              !isUnexposedAsset && Boolean(roll.donor_shell?.peel_available);
            return (
              <button
                key={roll.id}
                type="button"
                data-shadowbox-roll-id={roll.id}
                className={`shadowbox-cell is-filled ${isScrubActive ? "is-scrub-active" : ""}`}
                onContextMenu={(e) => e.preventDefault()}
                onClick={() => {
                  if (suppressNextClickRef.current) {
                    suppressNextClickRef.current = false;
                    return;
                  }
                  playMechanicalSound("switch");
                  onOpenRoll(roll.id);
                }}
                aria-label={`${roll.title} · ${thumbAlt} · ${roll.total_frames}/${roll.max_frames}`}
              >
                <div className="shadowbox-thumb-frame">
                  <img
                    src={thumbSrc}
                    alt={thumbAlt}
                    className={`shadowbox-thumb ${isUnexposedAsset ? "is-unexposed-asset" : ""}`}
                    loading="eager"
                    decoding="async"
                    draggable={false}
                    onError={(e) => {
                      if (e.currentTarget.dataset.fallbackApplied) return;
                      e.currentTarget.dataset.fallbackApplied = "1";
                      e.currentTarget.src = shellVisual
                        ? meta.canisterThumbImage
                        : UNEXPOSED_CANISTER_THUMB;
                      if (!shellVisual) {
                        e.currentTarget.classList.add("is-unexposed-asset");
                      }
                    }}
                  />
                  {showPeelCue && (
                    <svg
                      className="shadowbox-peel-cue"
                      viewBox="0 0 28 28"
                      fill="none"
                      aria-hidden="true"
                    >
                      <path d="M12 1L27 1L27 16Z" fill="#0B0A08" fillOpacity="0.9" />
                      <path
                        d="M12 1C15.2 6.8 17.1 10.6 18 14C21.4 14.9 24.4 15.6 27 16L12 1Z"
                        fill="#EAE2D0"
                      />
                    </svg>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Etched Archive Plaque + 6px Emulsion Spectrum Strip (live-switches on Scrub) */}
      <button
        type="button"
        className={`archive-plaque ${scrubRoll ? "is-scrubbing" : ""}`}
        onClick={() => {
          if (scrubRoll) return;
          blurActiveElement();
          setShowBreakdown(true);
        }}
        onTouchStart={(e) => {
          if (e.touches.length === 1) plaqueTouchYRef.current = e.touches[0].clientY;
        }}
        onTouchEnd={(e) => {
          if (plaqueTouchYRef.current !== null && e.changedTouches.length === 1) {
            const dy = plaqueTouchYRef.current - e.changedTouches[0].clientY;
            if (dy > 24) {
              blurActiveElement();
              setShowBreakdown(true);
            }
          }
          plaqueTouchYRef.current = null;
        }}
        aria-label="Archive Plaque — Open Emulsion Breakdown"
      >
        {scrubRoll ? (
          <div className="archive-plaque-row archive-plaque-scrub mono">
            <span className="archive-scrub-title">{scrubRoll.title}</span>
            <span className="archive-scrub-meta">
              {formatRollDateFull(scrubRoll.captured_at, scrubRoll.created_at)} ·{" "}
              {scrubRoll.donor_shell?.peeled && scrubRoll.donor_shell.shell_id
                ? `${getDonorShellVisual(scrubRoll.donor_shell.shell_id).shortName.toUpperCase()} SHELL · `
                : ""}
              {getStockMeta(scrubRoll.default_stock).shortName.toUpperCase()} ·{" "}
              {scrubRoll.total_frames}/{scrubRoll.max_frames}
            </span>
          </div>
        ) : (
          <div className="archive-plaque-row mono">
            <span className="archive-plaque-span">{dateSpan}</span>
            <span className="archive-plaque-totals">
              <span>
                {rollCountLabel} · {frameCountLabel}
              </span>
              <IconChevronUp size={13} className="archive-plaque-caret" />
            </span>
          </div>
        )}

        <div className="emulsion-spectrum-strip" aria-hidden="true">
          {stats.total_frame_count > 0 && activeStocks.length > 0 ? (
            activeStocks.map((s) => {
              const meta = getStockMeta(s.stock_id);
              const pct = (s.frame_count / stats.total_frame_count) * 100;
              return (
                <span
                  key={s.stock_id}
                  className="emulsion-spectrum-segment"
                  style={{
                    width: `${pct}%`,
                    background: meta.badgeVar,
                  }}
                />
              );
            })
          ) : (
            <span className="emulsion-spectrum-empty" />
          )}
        </div>
      </button>

      {/* Stock & Optics Yearbook Pull-up Drawer */}
      {showBreakdown &&
        createPortal(
          <div
            ref={breakdownBackdropRef}
            className="breakdown-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Archive Yearbook"
            onClick={(e) => {
              if (e.target === e.currentTarget) dismissBreakdownAnimated();
            }}
          >
            <div ref={breakdownSheetRef} className="breakdown-sheet">
              <div className="drawer-handle-bar" aria-hidden="true" />
              <div className="drawer-head-bar breakdown-header">
                <div className="drawer-title-stack mono">
                  <span className="drawer-title-row">
                    <span className="drawer-title-dot" aria-hidden="true" />
                    <span>
                      {breakdownTab === "emulsions"
                        ? "EMULSIONS"
                        : breakdownTab === "optics"
                          ? "OPTICS"
                          : "SHELLS"}
                    </span>
                  </span>
                  <span className="drawer-subtitle">
                    {breakdownTab === "shells" && shellStats
                      ? `${shellStats.unlocked_shell_count} / ${shellStats.total_available_shells} SHELLS · ${shellStats.total_peeled_count} PEELED${
                          shellStats.non_dx_mix_count > 0
                            ? ` · ${shellStats.non_dx_mix_count} MIX`
                            : ""
                        }`
                      : `${dateSpan} · ${rollCountLabel} · ${frameCountLabel}${
                          totalPrints > 0 ? ` · ${overallKeeperPct}% 24M` : ""
                        }`}
                  </span>
                </div>
              </div>

              <div className="breakdown-tab-bar">
                <div className="breakdown-tab-switch">
                  <SegmentedDetentControl<BreakdownTab>
                    options={BREAKDOWN_TAB_OPTIONS}
                    value={breakdownTab}
                    onChange={(tab) => {
                      setBreakdownTab(tab);
                      if (tab === "shells") onRequestShellStats?.();
                      if (breakdownListRef.current) breakdownListRef.current.scrollTop = 0;
                    }}
                  />
                </div>
              </div>

              <div ref={breakdownListRef} className="breakdown-list">
                {breakdownTab === "emulsions" ? (
                  activeStocks.length === 0 ? (
                    <div className="breakdown-empty mono">NO DEVELOPED ROLLS</div>
                  ) : (
                    activeStocks.map((s) => {
                      const meta = getStockMeta(s.stock_id);
                      const ratioPct =
                        stats.total_frame_count > 0
                          ? (s.frame_count / stats.total_frame_count) * 100
                          : 0;
                      const printCount = s.print_count ?? 0;
                      const keeperPct = Math.round(
                        (s.keeper_rate ?? (s.frame_count > 0 ? printCount / s.frame_count : 0)) *
                          100
                      );
                      return (
                        <div key={s.stock_id} className="breakdown-row">
                          <div className="breakdown-row-top">
                            <div className="breakdown-stock-id">
                              <span
                                className="breakdown-swatch"
                                style={{ background: meta.badgeVar }}
                              />
                              <span className="breakdown-stock-name mono">
                                {meta.shortName.toUpperCase()}
                              </span>
                            </div>
                            <span className="breakdown-stock-nums mono">
                              {printCount > 0 && (
                                <span className="breakdown-keeper-tag">
                                  {keeperPct}% · {printCount}P{" · "}
                                </span>
                              )}
                              {s.roll_count}R · {s.frame_count.toLocaleString()}F
                            </span>
                          </div>
                          <div className="breakdown-hairline-track">
                            <div
                              className="breakdown-hairline-fill"
                              style={{
                                width: `${Math.max(2, ratioPct)}%`,
                                background: meta.badgeVar,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })
                  )
                ) : breakdownTab === "optics" ? (
                  activeLenses.length === 0 ? (
                    <div className="breakdown-empty mono">NO OPTICS EXIF RECORDED</div>
                  ) : (
                  activeLenses.map((lens) => {
                    const maxBucket = Math.max(
                      1,
                      ...lens.aperture_histogram.map((b) => b.count)
                    );
                    const keeperPct = Math.round(lens.keeper_rate * 100);
                    return (
                      <div key={lens.lens_key} className="optics-card">
                        <div className="optics-card-head">
                          <div className="optics-lens-title-wrap">
                            <span className="optics-lens-name mono">{lens.lens_label}</span>
                            {lens.lens_code_6bit && (
                              <span className="optics-code-pill mono">{lens.lens_code_6bit}</span>
                            )}
                          </div>
                          <span className="optics-lens-stats mono">
                            {lens.print_count > 0 && (
                              <span className="breakdown-keeper-tag">
                                {keeperPct}% ({lens.print_count}P) ·{" "}
                              </span>
                            )}
                            {lens.frame_count.toLocaleString()}F
                          </span>
                        </div>

                        <div className="optics-aperture-hist" aria-label="Aperture Distribution">
                          {lens.aperture_histogram.map((b) => {
                            const barPct = b.count > 0 ? Math.max(10, (b.count / maxBucket) * 100) : 0;
                            return (
                              <div key={b.label} className="optics-hist-col">
                                <span className="optics-hist-count mono">
                                  {b.count > 0 ? b.count : ""}
                                </span>
                                <div className="optics-hist-track">
                                  {b.count > 0 && (
                                    <span
                                      className="optics-hist-fill"
                                      style={{ height: `${barPct}%` }}
                                    />
                                  )}
                                </div>
                                <span className="optics-hist-label mono">
                                  {b.label.replace("f/", "")}
                                </span>
                              </div>
                            );
                          })}
                        </div>

                        {lens.top_stocks.length > 0 && (
                          <div className="optics-top-stocks mono">
                            {lens.top_stocks.map((st) => {
                              const meta = getStockMeta(st.stock_id);
                              return (
                                <span key={st.stock_id} className="optics-stock-chip">
                                  <span
                                    className="printer-note-dot"
                                    style={{ backgroundColor: meta.badgeVar }}
                                    aria-hidden="true"
                                  />
                                  <span>{st.short_name.toUpperCase()}</span>
                                  <em>{st.frame_count}F</em>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })
                  )
                ) : !shellStats ? (
                  <div className="breakdown-empty mono">LOADING SHELL ARCHIVE...</div>
                ) : (
                  <>
                    <div className="shells-summary-bar mono">
                      <span>
                        {shellStats.unlocked_shell_count} / {shellStats.total_available_shells} COLLECTED
                      </span>
                      <span>
                        {shellStats.total_peeled_count} PEELED
                        {shellStats.non_dx_mix_count > 0
                          ? ` · ${shellStats.non_dx_mix_count} NON-DX`
                          : ""}
                      </span>
                    </div>
                    <div className="shells-museum-grid">
                      {shellStats.shells.map((entry) => {
                        const visual = getDonorShellVisual(entry.shell_id);
                        return (
                          <button
                            key={entry.shell_id}
                            type="button"
                            disabled={!entry.unlocked || !onSelectShellSpecimen}
                            className={`shell-slot-card ${
                              entry.unlocked ? "is-unlocked" : "is-locked"
                            }`}
                            onClick={() => {
                              if (!entry.unlocked || !onSelectShellSpecimen) return;
                              playMechanicalSound("detent");
                              onSelectShellSpecimen(entry);
                            }}
                          >
                            {entry.unlocked && entry.count > 1 && (
                              <span className="shell-slot-count mono">×{entry.count}</span>
                            )}
                            <div className="shell-slot-thumb-wrap">
                              {entry.unlocked ? (
                                <img
                                  src={entry.shell.thumb_url ?? visual.thumbUrl}
                                  alt={entry.shell.display_name}
                                  className="shell-slot-thumb"
                                  loading="lazy"
                                  draggable={false}
                                  onError={(e) => {
                                    if (e.currentTarget.dataset.fallbackApplied) return;
                                    e.currentTarget.dataset.fallbackApplied = "1";
                                    e.currentTarget.src = UNEXPOSED_CANISTER_THUMB;
                                  }}
                                />
                              ) : (
                                <div
                                  className="shell-silhouette-halo"
                                  role="img"
                                  aria-label="Locked donor shell"
                                >
                                  <span className="shell-silhouette-mask" aria-hidden="true" />
                                </div>
                              )}
                            </div>
                            <span className="shell-slot-name mono">
                              {entry.unlocked
                                ? entry.shell.short_name.toUpperCase()
                                : "UNKNOWN"}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <div className="breakdown-footer mono">
                {breakdownTab === "emulsions"
                  ? `${activeStocks.length} / ${STOCK_CATALOG.length} EMULSIONS`
                  : breakdownTab === "optics"
                    ? `${activeLenses.length} ${activeLenses.length === 1 ? "LENS" : "LENSES"} · ${totalPrints} / ${stats.total_frame_count} 24M (${overallKeeperPct}%)`
                    : `${shellStats?.unlocked_shell_count ?? 0} / ${shellStats?.total_available_shells ?? 0} DONOR SHELLS`}
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
}
