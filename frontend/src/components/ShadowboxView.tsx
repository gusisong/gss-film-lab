import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronUp, X } from "lucide-react";
import {
  ArchiveStatsResponse,
  RollSummary,
  STOCK_CATALOG,
  UNEXPOSED_CANISTER_THUMB,
  getStockMeta,
} from "../types/api";
import { formatRollDateFull } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface ShadowboxViewProps {
  rolls: RollSummary[];
  archiveStats: ArchiveStatsResponse | null;
  onOpenRoll: (rollId: string) => void;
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

export function ShadowboxView({
  rolls,
  archiveStats,
  onOpenRoll,
}: ShadowboxViewProps) {
  const [isLandscape, setIsLandscape] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth > window.innerHeight : false
  );
  const [selectedRoll, setSelectedRoll] = useState<RollSummary | null>(null);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const plaqueTouchYRef = useRef<number | null>(null);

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

  const rollCountLabel = `${stats.valid_roll_count} ${stats.valid_roll_count === 1 ? "ROLL" : "ROLLS"}`;
  const frameCountLabel = `${stats.total_frame_count.toLocaleString()} ${stats.total_frame_count === 1 ? "FRAME" : "FRAMES"}`;

  return (
    <section className="shadowbox-root" aria-label="Collector Shadowbox">
      <div className="shadowbox-frame-outer">
        <div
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
            const isSelected = selectedRoll?.id === roll.id;
            return (
              <button
                key={roll.id}
                type="button"
                className={`shadowbox-cell is-filled ${isSelected ? "is-selected" : ""}`}
                onClick={() => setSelectedRoll(roll)}
                aria-label={`${roll.title} · ${meta.shortName} · ${roll.total_frames}/${roll.max_frames}`}
              >
                <img
                  src={meta.canisterThumbImage}
                  alt={meta.shortName}
                  className="shadowbox-thumb"
                  loading="eager"
                  decoding="async"
                  draggable={false}
                  onError={(e) => {
                    if (e.currentTarget.dataset.fallbackApplied) return;
                    e.currentTarget.dataset.fallbackApplied = "1";
                    e.currentTarget.src = UNEXPOSED_CANISTER_THUMB;
                  }}
                />
              </button>
            );
          })}
        </div>

        {/* Minimal floating canister inspection popover */}
        {selectedRoll && (
          <div
            className="shadowbox-popover"
            role="dialog"
            aria-label={selectedRoll.title}
          >
            <div className="shadowbox-popover-main">
              <div className="shadowbox-popover-title">{selectedRoll.title}</div>
              <div className="shadowbox-popover-meta mono">
                {getStockMeta(selectedRoll.default_stock).shortName.toUpperCase()} ·{" "}
                {formatRollDateFull(selectedRoll.captured_at, selectedRoll.created_at)} ·{" "}
                {selectedRoll.total_frames}/{selectedRoll.max_frames}
              </div>
            </div>
            <div className="shadowbox-popover-actions">
              <button
                type="button"
                className="btn btn-primary btn-sm mono"
                onClick={() => {
                  playMechanicalSound("switch");
                  onOpenRoll(selectedRoll.id);
                }}
              >
                OPEN
              </button>
              <button
                type="button"
                className="topbar-icon-btn"
                onClick={() => setSelectedRoll(null)}
                aria-label="Dismiss"
              >
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Etched Archive Plaque + 6px Emulsion Spectrum Strip */}
      <button
        type="button"
        className="archive-plaque"
        onClick={() => setShowBreakdown(true)}
        onTouchStart={(e) => {
          if (e.touches.length === 1) plaqueTouchYRef.current = e.touches[0].clientY;
        }}
        onTouchEnd={(e) => {
          if (plaqueTouchYRef.current !== null && e.changedTouches.length === 1) {
            const dy = plaqueTouchYRef.current - e.changedTouches[0].clientY;
            if (dy > 24) setShowBreakdown(true);
          }
          plaqueTouchYRef.current = null;
        }}
        aria-label="Archive Plaque — Open Emulsion Breakdown"
      >
        <div className="archive-plaque-row mono">
          <span className="archive-plaque-span">{dateSpan}</span>
          <span className="archive-plaque-totals">
            <span>
              {rollCountLabel} · {frameCountLabel}
            </span>
            <ChevronUp size={13} strokeWidth={1.5} className="archive-plaque-caret" />
          </span>
        </div>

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

      {/* Stock Breakdown Pull-up Drawer */}
      {showBreakdown && (
        <div
          className="breakdown-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Archive Emulsion Breakdown"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowBreakdown(false);
          }}
        >
          <div className="breakdown-sheet">
            <div className="breakdown-handle" aria-hidden="true" />
            <div className="breakdown-header">
              <div className="breakdown-header-meta mono">
                <span className="breakdown-title">ARCHIVE · EMULSIONS</span>
                <span className="breakdown-sub">
                  {dateSpan} · {rollCountLabel} · {frameCountLabel}
                </span>
              </div>
              <button
                type="button"
                className="topbar-icon-btn"
                onClick={() => setShowBreakdown(false)}
                aria-label="Close"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <div className="breakdown-list">
              {activeStocks.length === 0 ? (
                <div className="breakdown-empty mono">NO DEVELOPED ROLLS</div>
              ) : (
                activeStocks.map((s) => {
                  const meta = getStockMeta(s.stock_id);
                  const ratioPct =
                    stats.total_frame_count > 0
                      ? (s.frame_count / stats.total_frame_count) * 100
                      : 0;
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
              )}
            </div>

            <div className="breakdown-footer mono">
              {activeStocks.length} / {STOCK_CATALOG.length} EMULSIONS
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
