import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { CreateRollInput } from "../api/client";
import { RollSummary } from "../types/api";
import { CanisterCard } from "../components/CanisterCard";

interface RollsListPageProps {
  rolls: RollSummary[];
  onOpenRoll: (rollId: string) => void;
  onCreateRoll: (input: CreateRollInput) => Promise<void>;
}

const PULL_DAMPING = 0.45;
const PULL_THRESHOLD = 68;
const PULL_MAX = 92;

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
  return `${y}.${m}.${d}`;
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

export function RollsListPage({
  rolls,
  onOpenRoll,
  onCreateRoll,
}: RollsListPageProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [showJumpOverlay, setShowJumpOverlay] = useState(false);
  const [title, setTitle] = useState<string>(() => getTodayRollTitle());
  const [submitting, setSubmitting] = useState(false);
  const [cols, setCols] = useState<number>(() => getShelfColumns());

  const [pullOffset, setPullOffset] = useState(0);
  const [pullReady, setPullReady] = useState(false);

  const touchStartYRef = useRef<number | null>(null);
  const isPullingRef = useRef(false);
  const crossedThresholdRef = useRef(false);
  const monthRefs = useRef<Record<string, HTMLElement | null>>({});

  useEffect(() => {
    const onResize = () => setCols(getShelfColumns());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const monthGroups = useMemo<MonthGroup[]>(() => {
    const map = new Map<string, RollSummary[]>();
    for (const r of rolls) {
      const ym = r.year_month || (r.captured_at ?? r.created_at).slice(0, 7);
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

  const openCreateModal = () => {
    setTitle(getTodayRollTitle());
    setShowCreate(true);
  };

  const resetPull = () => {
    touchStartYRef.current = null;
    isPullingRef.current = false;
    crossedThresholdRef.current = false;
    setPullOffset(0);
    setPullReady(false);
  };

  const startPullAt = (clientY: number) => {
    if (showCreate || showJumpOverlay) return;
    if (window.scrollY > 0) return;
    touchStartYRef.current = clientY;
    isPullingRef.current = false;
    crossedThresholdRef.current = false;
  };

  const movePullTo = (clientY: number) => {
    if (touchStartYRef.current === null) return;
    if (window.scrollY > 0 && !isPullingRef.current) {
      touchStartYRef.current = null;
      return;
    }
    const delta = clientY - touchStartYRef.current;
    if (delta <= 0) {
      if (isPullingRef.current) {
        setPullOffset(0);
        setPullReady(false);
      }
      return;
    }
    isPullingRef.current = true;
    const damped = Math.min(PULL_MAX, delta * PULL_DAMPING);
    const over = damped >= PULL_THRESHOLD;
    if (over && !crossedThresholdRef.current) {
      crossedThresholdRef.current = true;
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(10);
      }
    } else if (!over && crossedThresholdRef.current) {
      crossedThresholdRef.current = false;
    }
    setPullOffset(damped);
    setPullReady(over);
  };

  const endPull = () => {
    if (!isPullingRef.current) {
      resetPull();
      return;
    }
    const shouldTrigger = crossedThresholdRef.current;
    resetPull();
    if (shouldTrigger) {
      openCreateModal();
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onCreateRoll({
        title: title.trim() || getTodayRollTitle(),
      });
      setShowCreate(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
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

  const pullProgress = Math.min(1, pullOffset / PULL_THRESHOLD);

  return (
    <section
      className="dry-cabinet-root"
      onTouchStart={(e) => {
        if (e.touches.length === 1) startPullAt(e.touches[0].clientY);
      }}
      onTouchMove={(e) => {
        if (e.touches.length === 1) movePullTo(e.touches[0].clientY);
      }}
      onTouchEnd={endPull}
      onTouchCancel={resetPull}
    >
      {/* Zero-footprint Pull-to-Load recessed slot */}
      <div
        className={`pull-to-load-slot ${pullReady ? "is-ready" : ""}`}
        style={{
          height: `${pullOffset}px`,
          opacity: pullOffset > 2 ? Math.min(1, pullProgress * 1.15) : 0,
        }}
        aria-hidden="true"
      >
        <div className="pull-to-load-inner">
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
                  onClick={() => setShowJumpOverlay(true)}
                  aria-label={`${group.label}, ${group.rolls.length} ${rollWord}. Open timeline jump.`}
                >
                  <span className="month-label">{group.label}</span>
                  <span className="month-count">
                    {group.rolls.length} {rollWord}
                  </span>
                </button>

                <div className="cabinet-tiers">
                  {tiers.map((tierRolls, idx) => (
                    <div key={`${group.yearMonth}-tier-${idx}`} className="dry-cabinet-tier">
                      <div
                        className="dry-cabinet-tier-grid"
                        style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
                      >
                        {tierRolls.map((roll) => (
                          <CanisterCard key={roll.id} roll={roll} onOpenRoll={onOpenRoll} />
                        ))}
                      </div>
                      <div className="dry-cabinet-plank" aria-hidden="true" />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Minimalist Create Roll Modal (title only, zero stock selection) */}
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
              <span className="modal-code-title mono">LOAD ROLL</span>
              <button
                type="button"
                className="topbar-icon-btn"
                onClick={() => setShowCreate(false)}
                disabled={submitting}
                aria-label="Close"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <div className="control-block">
              <label className="control-label mono" htmlFor="roll-title-input">
                <span>ROLL LABEL</span>
              </label>
              <input
                id="roll-title-input"
                type="text"
                className="text-input mono"
                placeholder="YYYY.MM.DD"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
              />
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
              <button type="submit" className="btn btn-primary mono" disabled={submitting}>
                {submitting ? "LOADING..." : "LOAD"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Year/Month Quick-Jump Overlay */}
      {showJumpOverlay && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Timeline Index"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowJumpOverlay(false);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono">TIMELINE INDEX</span>
              <button
                type="button"
                className="topbar-icon-btn"
                onClick={() => setShowJumpOverlay(false)}
                aria-label="Close"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            <div className="timeline-jump-list">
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
