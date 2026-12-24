import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import {
  AiRecommendationTier,
  AiRollRecommendation,
  AiStockRecommendationItem,
  ExposureRating,
  FrameRecord,
  ProcessMode,
  StockId,
  getStockMeta,
} from "../types/api";
import {
  IconDevTank,
  IconFoldLetter,
  IconPrinterNote,
  IconRefresh,
  IconTestStrip,
} from "./icons/EtchedIcons";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { decayAt60Hz, prefersReducedMotion } from "../utils/motionPhysics";
import { PilotLampState } from "../utils/taskIndicators";

interface PrinterNoteDrawerProps {
  open: boolean;
  rollId: string;
  mode: "dev" | "reroll";
  rawPurged?: boolean;
  rollTitle: string;
  frameCount: number;
  frames?: FrameRecord[];
  currentStock: StockId;
  currentExposureRating: ExposureRating;
  currentProcessMode: ProcessMode;
  recommendation: AiRollRecommendation | null;
  loading: boolean;
  error: string | null;
  busy?: boolean;
  testStripLamp?: PilotLampState;
  onRequestRecommendation: (forceRefresh: boolean) => Promise<void>;
  onOpenTestStrip?: () => void;
  onDevelop: (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  }) => Promise<void>;
  onClose: () => void;
}

type PrinterViewMode = "cards" | "journal";
type JournalPhase = "idle" | "unfolding" | "open" | "folding";

interface PrinterNoteUiMemory {
  viewMode: PrinterViewMode;
  tier: AiRecommendationTier;
  scrollTop: number;
}

// Persist each roll's last viewed card/letter state and scroll position across closes/re-renders.
const printerNoteUiMemory = new Map<string, PrinterNoteUiMemory>();

function savePrinterNoteUiMemory(rollId: string, patch: Partial<PrinterNoteUiMemory>) {
  const prev = printerNoteUiMemory.get(rollId) ?? {
    viewMode: "cards" as PrinterViewMode,
    tier: "primary" as AiRecommendationTier,
    scrollTop: 0,
  };
  printerNoteUiMemory.set(rollId, { ...prev, ...patch });
}

const TIER_DISPLAY_ORDER: AiRecommendationTier[] = ["character", "primary", "alternate"];

const TIER_LABELS: Record<AiStockRecommendationItem["tier"], string> = {
  primary: "★ BEST MATCH",
  character: "CHARACTER",
  alternate: "CONTRAST",
};

const LOADING_PHASES = [
  "ASSEMBLING CONTACT SHEETS",
  "READING MULTI-DAY LIGHT & EXIF",
  "WEIGHING 27 EMULSIONS",
  "DRAFTING PRINT LOG",
] as const;

const LOUPE_SPROCKET_SLOTS = [0, 1, 2, 3, 4, 5];

function formatElapsedTime(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDialBadges(rating: ExposureRating, process: ProcessMode): string {
  const parts: string[] = [];
  if (rating === "over_2_3") parts.push("+⅔ EI");
  else if (rating === "over_1") parts.push("+1 EI");
  if (process === "push_1") parts.push("PUSH +1");
  else if (process === "push_2") parts.push("PUSH +2");
  return parts.join(" · ");
}

function renderHighlightedText(text: string, markClassName: string) {
  const segments = text.split(/(\*\*[^*]+\*\*)/g);
  return segments.map((seg, idx) => {
    if (seg.startsWith("**") && seg.endsWith("**") && seg.length > 4) {
      return (
        <mark key={idx} className={markClassName}>
          {seg.slice(2, -2)}
        </mark>
      );
    }
    return <Fragment key={idx}>{seg}</Fragment>;
  });
}

export function PrinterNoteDrawer({
  open,
  rollId,
  mode,
  rawPurged = false,
  rollTitle,
  frameCount,
  frames = [],
  currentStock,
  currentExposureRating,
  currentProcessMode,
  recommendation,
  loading,
  error,
  busy = false,
  testStripLamp = null,
  onRequestRecommendation,
  onOpenTestStrip,
  onDevelop,
  onClose,
}: PrinterNoteDrawerProps) {
  const [activeTier, setActiveTier] = useState<AiRecommendationTier>("primary");
  const [viewMode, setViewMode] = useState<PrinterViewMode>("cards");
  const [journalPhase, setJournalPhase] = useState<JournalPhase>("idle");
  const [loadingPhaseIdx, setLoadingPhaseIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyWrapRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const deckRef = useRef<HTMLDivElement | null>(null);
  const paperRef = useRef<HTMLElement | null>(null);
  const lampGlowRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Partial<Record<AiRecommendationTier, HTMLElement | null>>>({});
  const autoTriggeredRef = useRef(false);
  const pendingRestoreScrollRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef(0);
  const foldTimerRef = useRef<number | null>(null);
  const activeTierRef = useRef(activeTier);
  activeTierRef.current = activeTier;

  const rawItems = recommendation?.recommendations ?? [];
  const orderedItems = [...rawItems].sort(
    (a, b) => TIER_DISPLAY_ORDER.indexOf(a.tier) - TIER_DISPLAY_ORDER.indexOf(b.tier)
  );
  const activeItem =
    orderedItems.find((it) => it.tier === activeTier) ??
    orderedItems.find((it) => it.tier === "primary") ??
    orderedItems[0] ??
    null;
  const activeMeta = activeItem ? getStockMeta(activeItem.stock_id) : null;
  const effectiveRating: ExposureRating =
    activeItem && activeMeta?.supportsOverexposureRating ? activeItem.exposure_rating : "box";
  const effectiveProcess: ProcessMode =
    activeItem && activeMeta?.supportsPushProcess ? activeItem.process_mode : "normal";
  const effectiveDialLabel = formatDialBadges(effectiveRating, effectiveProcess);
  const recipeLabel = activeMeta
    ? `${activeMeta.shortName.toUpperCase()}${effectiveDialLabel ? ` · ${effectiveDialLabel}` : ""}`
    : "";
  const isCurrentRecipeApplied =
    mode === "reroll" &&
    !!activeItem &&
    activeItem.stock_id === currentStock &&
    effectiveRating === currentExposureRating &&
    effectiveProcess === currentProcessMode;
  const journal = recommendation?.master_journal ?? null;
  const effectiveView: PrinterViewMode = journal ? viewMode : "cards";
  const modelRouteLabel = recommendation
    ? `${recommendation.model_used}${recommendation.fallback_used ? " · FB" : ""}`
    : "";
  const showTestStrip = Boolean(
    onOpenTestStrip && !rawPurged && orderedItems.length >= 2 && frames.length > 0
  );

  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    disabled: busy,
    onClose,
  });

  const clearFoldTimer = () => {
    if (foldTimerRef.current !== null) {
      window.clearTimeout(foldTimerRef.current);
      foldTimerRef.current = null;
    }
  };

  useEffect(() => clearFoldTimer, []);

  useEffect(() => {
    if (!open) {
      pendingRestoreScrollRef.current = null;
      clearFoldTimer();
      setJournalPhase("idle");
      return;
    }
    blurActiveElement();
    const saved = printerNoteUiMemory.get(rollId);
    const savedView = saved?.viewMode ?? "cards";
    setActiveTier(saved?.tier ?? "primary");
    setViewMode(savedView);
    setJournalPhase(savedView === "journal" ? "open" : "idle");
    pendingRestoreScrollRef.current = saved?.scrollTop ?? 0;
  }, [open, rollId]);

  useEffect(() => {
    if (!open) {
      autoTriggeredRef.current = false;
      return;
    }
    if (!recommendation && !loading && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void onRequestRecommendation(false);
    }
  }, [loading, onRequestRecommendation, open, recommendation]);

  useEffect(() => {
    if (!open || loading || pendingRestoreScrollRef.current === null) return;
    const targetScroll = pendingRestoreScrollRef.current;
    pendingRestoreScrollRef.current = null;
    const rafId = window.requestAnimationFrame(() => {
      const el = bodyRef.current;
      if (el) el.scrollTop = targetScroll;
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [effectiveView, loading, open, recommendation]);

  // Synchronously center remembered card BEFORE first paint when opening or folding back from Print Log.
  useLayoutEffect(() => {
    if (!open || loading || effectiveView !== "cards" || !activeItem) return;
    const deck = deckRef.current;
    const card = cardRefs.current[activeItem.tier];
    if (!deck || !card) return;
    programmaticScrollUntilRef.current = performance.now() + 260;
    const targetLeft = card.offsetLeft - (deck.clientWidth - card.clientWidth) / 2;
    deck.scrollLeft = Math.max(0, targetLeft);
    // Only re-snap on open / view switch / recommendation load / roll switch, not while scrolling deck.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveView, loading, open, recommendation, rollId]);

  // 120Hz pure rAF physical paper scroll lighting, curled edge shadow, and inertial crease response.
  useEffect(() => {
    if (!open || loading || error || effectiveView !== "journal") {
      if (bodyWrapRef.current) {
        bodyWrapRef.current.style.setProperty("--paper-top-curl", "0");
        bodyWrapRef.current.style.setProperty("--paper-bot-curl", "0");
      }
      return;
    }
    const scroller = bodyRef.current;
    if (!scroller) return;

    let rafId: number | null = null;
    let prevScrollTop = scroller.scrollTop;
    let lastFrameT = performance.now();
    let smoothedVel = 0;

    const tick = (now: number) => {
      rafId = null;
      const el = bodyRef.current;
      const wrap = bodyWrapRef.current;
      const paper = paperRef.current;
      if (!el || !wrap) return;

      const dtMs = Math.min(48, Math.max(1, now - lastFrameT));
      lastFrameT = now;

      const top = el.scrollTop;
      const dy = top - prevScrollTop;
      prevScrollTop = top;
      const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      const hasOverflow = el.scrollHeight > el.clientHeight + 2;

      if (prefersReducedMotion()) {
        smoothedVel = 0;
      } else if (Math.abs(dy) > 0.2) {
        smoothedVel = Math.max(-1, Math.min(1, smoothedVel * 0.45 + (dy / 26) * 0.55));
      } else {
        smoothedVel = decayAt60Hz(smoothedVel, 0.84, dtMs);
        if (Math.abs(smoothedVel) < 0.015) smoothedVel = 0;
      }

      const ratio = hasOverflow ? Math.min(1, Math.max(0, top / maxScroll)) : 0;
      const topCurl = hasOverflow ? Math.min(1, Math.max(0, top / 56)) : 0;
      const botCurl = hasOverflow ? Math.min(1, Math.max(0, (maxScroll - top) / 56)) : 0;

      wrap.style.setProperty("--paper-top-curl", topCurl.toFixed(3));
      wrap.style.setProperty("--paper-bot-curl", botCurl.toFixed(3));
      if (lampGlowRef.current && paper) {
        const travel = Math.max(0, paper.offsetHeight - 240);
        lampGlowRef.current.style.transform = `translate3d(0, ${(ratio * travel).toFixed(1)}px, 0)`;
      }
      if (paper) {
        paper.style.setProperty("--paper-crease-tilt", smoothedVel.toFixed(3));
      }

      if (smoothedVel !== 0 || Math.abs(dy) > 0.2) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const schedule = () => {
      if (rafId === null) {
        lastFrameT = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    schedule();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [effectiveView, error, journal, loading, open]);

  useEffect(() => {
    if (!open || !loading) {
      setLoadingPhaseIdx(0);
      setElapsedSec(0);
      return;
    }
    const phaseTimer = window.setInterval(() => {
      setLoadingPhaseIdx((prev) => (prev + 1) % LOADING_PHASES.length);
    }, 5500);
    const secTimer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => {
      window.clearInterval(phaseTimer);
      window.clearInterval(secTimer);
    };
  }, [loading, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, dismissAnimated, open]);

  if (!open) return null;

  const selectDeckTier = (tier: AiRecommendationTier) => {
    if (tier !== activeTier) {
      playMechanicalSound("detent");
    }
    setActiveTier(tier);
    savePrinterNoteUiMemory(rollId, { tier });
    const card = cardRefs.current[tier];
    if (card) {
      programmaticScrollUntilRef.current = performance.now() + 420;
      card.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  };

  const handleDeckScroll = () => {
    if (performance.now() < programmaticScrollUntilRef.current) return;
    const deck = deckRef.current;
    if (!deck || orderedItems.length === 0) return;
    const viewportCenter = deck.scrollLeft + deck.clientWidth / 2;
    let closestTier: AiRecommendationTier | null = null;
    let minDistance = Infinity;
    for (const item of orderedItems) {
      const el = cardRefs.current[item.tier];
      if (!el) continue;
      const center = el.offsetLeft + el.clientWidth / 2;
      const dist = Math.abs(center - viewportCenter);
      if (dist < minDistance) {
        minDistance = dist;
        closestTier = item.tier;
      }
    }
    if (closestTier && closestTier !== activeTierRef.current) {
      playMechanicalSound("detent");
      setActiveTier(closestTier);
      savePrinterNoteUiMemory(rollId, { tier: closestTier });
    }
  };

  const handleOpenPrintLog = () => {
    if (!journal || journalPhase === "folding") return;
    clearFoldTimer();
    playMechanicalSound("detent");
    setViewMode("journal");
    savePrinterNoteUiMemory(rollId, { viewMode: "journal", scrollTop: 0 });
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (prefersReducedMotion()) {
      setJournalPhase("open");
      return;
    }
    setJournalPhase("unfolding");
    foldTimerRef.current = window.setTimeout(() => {
      foldTimerRef.current = null;
      setJournalPhase("open");
    }, 580);
  };

  const handleFoldPrintLog = () => {
    if (journalPhase === "folding") return;
    clearFoldTimer();
    playMechanicalSound("detent");
    if (prefersReducedMotion()) {
      setViewMode("cards");
      setJournalPhase("idle");
      savePrinterNoteUiMemory(rollId, { viewMode: "cards", scrollTop: 0 });
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
      return;
    }
    setJournalPhase("folding");
    foldTimerRef.current = window.setTimeout(() => {
      foldTimerRef.current = null;
      setViewMode("cards");
      setJournalPhase("idle");
      savePrinterNoteUiMemory(rollId, { viewMode: "cards", scrollTop: 0 });
      if (bodyRef.current) bodyRef.current.scrollTop = 0;
    }, 500);
  };

  const drawerNode = (
    <div
      ref={backdropRef}
      className="film-drawer-backdrop"
      onClick={() => {
        if (!busy) dismissAnimated();
      }}
    >
      <div
        ref={sheetRef}
        className="film-drawer-sheet printer-note-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Printer's Note"
      >
        <div className="drawer-handle-bar" aria-hidden="true" />

        <div className="drawer-head-bar printer-note-head">
          <div className="printer-note-title-wrap">
            <IconPrinterNote size={15} />
            <div className="drawer-title-stack">
              <div className="drawer-title-row printer-note-title mono">
                <span className="drawer-title-dot" aria-hidden="true" />
                <span>PRINTER&apos;S NOTE</span>
              </div>
              <div className="drawer-subtitle printer-note-sub mono">
                {rollTitle} · {frameCount} {frameCount === 1 ? "FRAME" : "FRAMES"}
              </div>
            </div>
          </div>

          {effectiveView === "journal" && journal ? (
            <button
              type="button"
              className="hw-icon-btn printer-fold-icon-btn"
              disabled={busy || journalPhase === "folding"}
              onClick={handleFoldPrintLog}
              aria-label="Fold archival letter"
              title="收起暗房手记"
            >
              <IconFoldLetter size={15} />
            </button>
          ) : recommendation && !loading ? (
            <button
              type="button"
              className="hw-icon-btn"
              disabled={busy || loading}
              onClick={() => {
                playMechanicalSound("detent");
                savePrinterNoteUiMemory(rollId, { scrollTop: 0 });
                if (bodyRef.current) bodyRef.current.scrollTop = 0;
                void onRequestRecommendation(true);
              }}
              aria-label="Re-examine roll"
              title="重新阅卷"
            >
              <IconRefresh size={14} />
            </button>
          ) : null}
        </div>

        <div ref={bodyWrapRef} className="printer-note-body-wrap">
          <div className="printer-journal-roll-shadow printer-journal-roll-shadow--top" aria-hidden="true" />
          <div
            ref={bodyRef}
            className={`printer-note-body ${effectiveView === "journal" ? "is-journal-view" : ""}`}
            onScroll={(e) => {
              if (effectiveView === "journal") {
                savePrinterNoteUiMemory(rollId, { scrollTop: e.currentTarget.scrollTop });
              }
            }}
          >
            {loading ? (
              <div className="printer-loupe-stage" role="status" aria-live="polite">
                <div className="printer-loupe-lightbox" aria-hidden="true">
                  <div className="printer-loupe-strip">
                    <div className="printer-loupe-track">
                      {[0, 1].map((dup) => (
                        <div key={dup} className="printer-loupe-frames">
                          {LOUPE_SPROCKET_SLOTS.map((slot) => (
                            <div key={`${dup}-${slot}`} className="printer-loupe-frame">
                              <span className="printer-loupe-sprocket top" />
                              <span className="printer-loupe-image" />
                              <span className="printer-loupe-sprocket bottom" />
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="printer-loupe-ring">
                    <span className="printer-loupe-glass" />
                  </div>
                </div>

                <div className="printer-loupe-status">
                  <div className="mono printer-note-loading-title">
                    EXAMINING NEGATIVES · {frameCount} {frameCount === 1 ? "FRAME" : "FRAMES"}
                  </div>
                  <div className="printer-loupe-progress" aria-hidden="true">
                    <span className="printer-loupe-progress-fill" />
                  </div>
                  <div className="printer-loupe-meta mono">
                    <span>
                      0{loadingPhaseIdx + 1}/0{LOADING_PHASES.length} · {LOADING_PHASES[loadingPhaseIdx]}
                    </span>
                    <span className="printer-loupe-timer">{formatElapsedTime(elapsedSec)}</span>
                  </div>
                </div>
              </div>
            ) : error ? (
              <div className="printer-note-error">
                <div className="mono printer-note-error-msg">{error}</div>
                <button
                  type="button"
                  className="btn btn-ghost mono"
                  onClick={() => {
                    playMechanicalSound("detent");
                    void onRequestRecommendation(true);
                  }}
                >
                  <IconRefresh size={13} />
                  <span>RETRY</span>
                </button>
              </div>
            ) : effectiveView === "journal" && journal ? (
              <article
                ref={paperRef}
                className={`printer-journal-paper ${
                  journalPhase === "unfolding"
                    ? "is-unfolding"
                    : journalPhase === "folding"
                      ? "is-folding"
                      : "is-open"
                }`}
                aria-label="暗房手记"
              >
                <div ref={lampGlowRef} className="printer-journal-lamp-glow" aria-hidden="true" />
                <div className="printer-journal-panel printer-journal-panel--top">
                  <div className="printer-journal-top">
                    <div className="printer-journal-stamp-title mono">DARKROOM PRINT LOG</div>
                    <div className="printer-journal-stamp-meta mono">
                      {rollTitle} · {frameCount}F
                    </div>
                  </div>

                  <section className="printer-journal-section">
                    <h4 className="printer-journal-heading">01 · 行程与光影脉络</h4>
                    <p className="printer-journal-prose">
                      {renderHighlightedText(journal.itinerary_and_light, "printer-journal-hl")}
                    </p>
                  </section>
                </div>

                <div className="printer-journal-crease printer-journal-crease--top" aria-hidden="true" />

                <div className="printer-journal-panel printer-journal-panel--mid">
                  {journal.exposure_assessment?.trim() && (
                    <section className="printer-journal-section">
                      <h4 className="printer-journal-heading">02 · 整卷曝光与测光复盘</h4>
                      <p className="printer-journal-prose">
                        {renderHighlightedText(journal.exposure_assessment, "printer-journal-hl")}
                      </p>
                    </section>
                  )}

                  <section className="printer-journal-section">
                    <h4 className="printer-journal-heading">
                      {journal.exposure_assessment?.trim() ? "03" : "02"} · 镜头与画面观察
                    </h4>
                    <p className="printer-journal-prose">
                      {renderHighlightedText(journal.visual_notes, "printer-journal-hl")}
                    </p>
                  </section>
                </div>

                <div className="printer-journal-crease printer-journal-crease--bottom" aria-hidden="true" />

                <div className="printer-journal-panel printer-journal-panel--bot">
                  <section className="printer-journal-section">
                    <h4 className="printer-journal-heading">
                      {journal.exposure_assessment?.trim() ? "04" : "03"} · 三卷选型与显影逻辑
                    </h4>
                    <p className="printer-journal-prose">
                      {renderHighlightedText(journal.selection_logic, "printer-journal-hl")}
                    </p>
                  </section>

                  <div className="printer-journal-foot">
                    <span className="printer-journal-sign">— 暗房手记 · Printer&apos;s Desk</span>
                    <span className="mono printer-journal-route">{modelRouteLabel}</span>
                  </div>
                </div>
              </article>
            ) : orderedItems.length > 0 ? (
              <div className="printer-deck-stage">
                <div
                  ref={deckRef}
                  className="printer-card-deck"
                  data-no-drawer-drag="true"
                  onScroll={handleDeckScroll}
                  role="listbox"
                  aria-label="Recommended film recipes"
                >
                  {orderedItems.map((item) => {
                    const meta = getStockMeta(item.stock_id);
                    const active = activeItem?.tier === item.tier;
                    const cardBadges = formatDialBadges(
                      meta.supportsOverexposureRating ? item.exposure_rating : "box",
                      meta.supportsPushProcess ? item.process_mode : "normal"
                    );
                    return (
                      <article
                        key={`${item.tier}-${item.stock_id}`}
                        ref={(el) => {
                          cardRefs.current[item.tier] = el;
                        }}
                        role="option"
                        aria-selected={active}
                        tabIndex={0}
                        className={`printer-deck-card ${active ? "is-active" : ""} ${
                          item.tier === "primary" ? "is-primary" : ""
                        }`}
                        onClick={() => {
                          if (!active) selectDeckTier(item.tier);
                        }}
                        onKeyDown={(e) => {
                          if ((e.key === "Enter" || e.key === " ") && !active) {
                            e.preventDefault();
                            selectDeckTier(item.tier);
                          }
                        }}
                      >
                        <div className="printer-deck-card-head">
                          <div className="printer-deck-head-left">
                            <span className="printer-deck-tier mono">{TIER_LABELS[item.tier]}</span>
                            <div className="printer-deck-stock-row">
                              <span
                                className="printer-note-dot"
                                style={{ backgroundColor: meta.badgeVar }}
                                aria-hidden="true"
                              />
                              <span className="printer-deck-stock mono">
                                {meta.displayName.toUpperCase()}
                              </span>
                            </div>
                          </div>
                          <span className="printer-deck-recipe mono">
                            {`${meta.processLabel} · ${cardBadges || "BOX"}`}
                          </span>
                        </div>

                        <div className="printer-deck-card-body">
                          <p className="printer-note-en">
                            {renderHighlightedText(item.note_en, "printer-note-stock-hl")}
                          </p>
                          <p className="printer-note-zh">
                            {renderHighlightedText(item.note_zh, "printer-note-stock-hl")}
                          </p>
                        </div>

                        <div className="printer-note-card-foot">
                          <span className="printer-note-sign">— Printer&apos;s Desk</span>
                          <span className="mono printer-note-route">{modelRouteLabel}</span>
                        </div>
                      </article>
                    );
                  })}
                </div>

                <div className="printer-deck-dots" role="tablist" aria-label="Card index">
                  {orderedItems.map((item) => {
                    const active = activeItem?.tier === item.tier;
                    return (
                      <button
                        key={`dot-${item.tier}`}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        aria-label={TIER_LABELS[item.tier]}
                        className={`printer-deck-dot ${active ? "is-active" : ""} ${
                          item.tier === "primary" ? "is-primary" : ""
                        }`}
                        onClick={() => selectDeckTier(item.tier)}
                      />
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
          <div className="printer-journal-roll-shadow printer-journal-roll-shadow--bottom" aria-hidden="true" />
        </div>

        {effectiveView === "cards" && !loading && !error && journal && (
          <div className="printer-folded-letter-dock">
            <button
              type="button"
              className="printer-folded-letter"
              aria-label="Open Darkroom Print Log"
              onClick={handleOpenPrintLog}
            >
              <span className="printer-folded-letter-fold" aria-hidden="true" />
              <span className="printer-folded-letter-left">
                <span className="printer-folded-seal" aria-hidden="true" />
                <span className="printer-folded-letter-label mono">PRINT LOG</span>
              </span>
              <svg
                className="printer-folded-unfold-icon"
                width="15"
                height="15"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <rect
                  x="2.2"
                  y="3"
                  width="11.6"
                  height="10"
                  rx="1"
                  stroke="currentColor"
                  strokeWidth="1.25"
                />
                <path
                  d="M2.2 8H13.8M5.8 5.6L8 3.6L10.2 5.6M5.8 10.4L8 12.4L10.2 10.4"
                  stroke="currentColor"
                  strokeWidth="1.15"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        )}

        <div className={`printer-note-footer ${showTestStrip ? "has-dual-actions" : ""}`}>
          {showTestStrip && (
            <button
              type="button"
              className="btn mono printer-note-strip-btn"
              disabled={busy || loading}
              onClick={() => {
                playMechanicalSound("detent");
                onOpenTestStrip?.();
              }}
            >
              <IconTestStrip size={15} />
              <span>TEST STRIP</span>
              {testStripLamp && (
                <span
                  className={`btn-pilot-lamp pilot-lamp is-${testStripLamp}`}
                  data-testid="test-strip-lamp"
                  aria-hidden="true"
                />
              )}
            </button>
          )}
          <button
            key={`dev-cta-${activeItem?.tier ?? "none"}-${isCurrentRecipeApplied ? "applied" : "ready"}`}
            type="button"
            className={`btn btn-primary mono printer-note-dev-btn${
              isCurrentRecipeApplied ? " is-applied" : ""
            }`}
            disabled={
              busy || loading || rawPurged || !activeItem || !activeMeta || isCurrentRecipeApplied
            }
            onClick={() => {
              if (!activeItem || isCurrentRecipeApplied) return;
              playMechanicalSound("switch");
              void onDevelop({
                stock: activeItem.stock_id,
                exposure_rating: effectiveRating,
                process_mode: effectiveProcess,
              });
            }}
          >
            <IconDevTank size={15} />
            <span>
              {busy
                ? mode === "reroll"
                  ? "RE-ROLLING..."
                  : "DEVELOPING RECIPE..."
                : isCurrentRecipeApplied
                  ? `APPLIED · ${recipeLabel}`
                  : mode === "reroll"
                    ? recipeLabel
                      ? `RE-ROLL · ${recipeLabel}`
                      : "RE-ROLL"
                    : recipeLabel
                      ? `DEV RECIPE · ${recipeLabel}`
                      : "DEV RECIPE"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(drawerNode, document.body) : drawerNode;
}
