import { FormEvent, useCallback, useMemo, useRef, useState } from "react";
import { CreateRollInput, DevelopRollOptions } from "../api/client";
import { CanisterCard } from "../components/CanisterCard";
import {
  CanisterQuickActions,
  QuickMenuState,
} from "../components/cabinet/CanisterQuickActions";
import { RollCreateModal, getTodayRollTitle } from "../components/cabinet/RollCreateModal";
import { MonthGroup, TimelineJumpDrawer } from "../components/cabinet/TimelineJumpDrawer";
import { StickySectionHeader } from "../components/ui";
import { clampNumber, useDryCabinetParallax } from "../hooks/useDryCabinetParallax";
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
    scope: "all",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode; auto_exposure?: boolean }
  ) => Promise<void>;
  packedRollIds?: Set<string>;
  packingRollId?: string | null;
  packingProgress?: { done: number; total: number; label: string; phase?: string } | null;
  pendingCountByRoll?: Record<string, number>;
  onPackRoll?: (rollId: string) => Promise<void>;
  onUnpackRoll?: (rollId: string) => Promise<void>;
  onSyncRoll?: (rollId: string) => Promise<void>;
}

function formatYearMonthDisplay(ym: string): string {
  const parts = ym.split("-");
  if (parts.length === 2) return `${parts[0]} · ${parts[1]}`;
  return ym;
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
  packedRollIds,
  packingRollId = null,
  packingProgress = null,
  pendingCountByRoll,
  onPackRoll,
  onUnpackRoll,
  onSyncRoll,
}: RollsListPageProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [showJumpOverlay, setShowJumpOverlay] = useState(false);
  const [title, setTitle] = useState<string>(() => getTodayRollTitle());
  const [submitting, setSubmitting] = useState(false);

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

  const groupKey = useMemo(
    () => monthGroups.map((g) => `${g.yearMonth}:${g.rolls.length}`).join(","),
    [monthGroups]
  );

  const openCreateModal = useCallback(() => {
    setTitle(getTodayRollTitle());
    setShowCreate(true);
  }, []);

  const { cols, pullReady } = useDryCabinetParallax({
    rootRef,
    scrollRef,
    backplateRef,
    contentWrapRef,
    slotRef,
    slotInnerRef,
    tierRefs,
    plankRefs,
    gridRefs,
    shadeRefs,
    modalOpenRef,
    groupKey,
    onPullTrigger: openCreateModal,
  });

  usePinchHierarchy({
    targetRef: scrollRef,
    feedbackRef: contentWrapRef,
    enabled: isActive && !anyModalOpen && Boolean(onSwitchToShadowbox),
    onPinchIn: onSwitchToShadowbox,
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    playMechanicalSound("switch");
    setSubmitting(true);
    try {
      await onCreateRoll({ title: title.trim() || getTodayRollTitle() });
      setShowCreate(false);
      scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleJumpToMonth = (ym: string) => {
    setShowJumpOverlay(false);
    const el = monthRefs.current[ym];
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const handleCardLongPress = useCallback((roll: RollSummary, anchorEl: HTMLElement) => {
    const rect = anchorEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const estW = 280;
    const left = clampNumber(rect.left + rect.width / 2 - estW / 2, 12, Math.max(12, vw - estW - 12));
    const preferTop = rect.top > 130 ? rect.top - 52 : Math.min(vh - 64, rect.bottom + 8);
    setQuickMenu({
      roll,
      left,
      top: preferTop,
      anchorX: rect.left + rect.width / 2,
      anchorTop: rect.top,
      anchorBottom: rect.bottom,
    });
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
      <div ref={backplateRef} className="dry-cabinet-backplate" aria-hidden="true" />
      <div className="dry-cabinet-wall dry-cabinet-wall-left" aria-hidden="true" />
      <div className="dry-cabinet-wall dry-cabinet-wall-right" aria-hidden="true" />

      <div ref={scrollRef} className="dry-cabinet-scroll">
        <div ref={contentWrapRef} className="dry-cabinet-pull-wrap">
          <div
            ref={slotRef}
            className={`pull-to-load-slot ${pullReady ? "is-ready" : ""}`}
            aria-hidden="true"
          >
            <div ref={slotInnerRef} className="pull-to-load-inner">
              <svg className="pull-load-icon" width="20" height="16" viewBox="0 0 20 16" fill="none">
                <rect x="1.5" y="2.5" width="7" height="11" rx="1" stroke="currentColor" strokeWidth="1.5" />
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
              <button type="button" className="empty-load-trigger" onClick={openCreateModal}>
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
                  <path d="M14 24H8.5V62H14" stroke="currentColor" strokeWidth="1.5" />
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
                    <StickySectionHeader
                      variant="cabinet"
                      className="cabinet-month-sticky"
                      label={group.label}
                      labelClassName="month-label"
                      count={`${group.rolls.length} ${rollWord}`}
                      countClassName="month-count"
                      onClick={() => {
                        blurActiveElement();
                        setShowJumpOverlay(true);
                      }}
                      ariaLabel={`${group.label}, ${group.rolls.length} ${rollWord}. Open timeline jump.`}
                    />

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
                                    isPackedLocal={Boolean(packedRollIds?.has(roll.id))}
                                    isPacking={packingRollId === roll.id}
                                    pendingSyncCount={pendingCountByRoll?.[roll.id] ?? 0}
                                    transferProgress={
                                      packingRollId === roll.id && packingProgress
                                        ? {
                                            done: packingProgress.done,
                                            total: packingProgress.total,
                                            label:
                                              packingProgress.phase === "preparing"
                                                ? "PREP"
                                                : packingProgress.phase === "syncing"
                                                  ? "SYNC"
                                                  : "DL",
                                          }
                                        : null
                                    }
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

      <div className="dry-cabinet-light-cone" aria-hidden="true" />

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

      <CanisterQuickActions
        quickMenu={quickMenu}
        quickStockModal={quickStockModal}
        quickRenameRoll={quickRenameRoll}
        quickRenameValue={quickRenameValue}
        quickDiscardRoll={quickDiscardRoll}
        quickBusy={quickBusy}
        onCloseMenu={() => setQuickMenu(null)}
        onOpenRename={(roll) => {
          setQuickRenameValue(roll.title);
          setQuickRenameRoll(roll);
        }}
        onChangeRenameValue={setQuickRenameValue}
        onSubmitRename={(e) => void handleQuickRenameSubmit(e)}
        onCloseRename={() => setQuickRenameRoll(null)}
        onOpenDiscard={setQuickDiscardRoll}
        onConfirmDiscard={() => void handleQuickDiscardConfirm()}
        onCloseDiscard={() => setQuickDiscardRoll(null)}
        onOpenStock={(roll, mode) => setQuickStockModal({ roll, mode })}
        onSubmitStock={handleQuickStockSubmit}
        onCloseStock={() => setQuickStockModal(null)}
        onOpenPeelRoll={onOpenPeelRoll}
        packedRollIds={packedRollIds}
        packingRollId={packingRollId}
        pendingCountByRoll={pendingCountByRoll}
        onPackRoll={onPackRoll}
        onUnpackRoll={onUnpackRoll}
        onSyncRoll={onSyncRoll}
      />

      <RollCreateModal
        open={showCreate}
        title={title}
        submitting={submitting}
        onClose={() => setShowCreate(false)}
        onSubmit={(e) => void handleSubmit(e)}
      />

      <TimelineJumpDrawer
        open={showJumpOverlay}
        monthGroups={monthGroups}
        onJump={handleJumpToMonth}
        onClose={() => setShowJumpOverlay(false)}
      />
    </section>
  );
}
