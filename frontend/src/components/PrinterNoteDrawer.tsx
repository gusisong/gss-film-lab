import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import { AiRollRecommendation, FrameRecord, StockId, getStockMeta } from "../types/api";
import { IconPrinterNote, IconRefresh } from "./icons/EtchedIcons";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { DrawerHeader, TactileIconButton } from "./ui";

interface PrinterNoteDrawerProps {
  open: boolean;
  rollId: string;
  rollTitle: string;
  frameCount: number;
  currentStock: StockId;
  isUnexposed: boolean;
  frames: FrameRecord[];
  recommendation: AiRollRecommendation | null;
  loading: boolean;
  error: string | null;
  busy?: boolean;
  onRequestRecommendation: (forceRefresh: boolean) => Promise<void>;
  onJumpToFrame: (frame: FrameRecord) => void;
  onAdoptSuggestedTitle: (nextTitle: string) => Promise<void>;
  onClose: () => void;
}

const LOADING_PHASES = [
  "正在拼装 3×3 成片接触印相",
  "把整卷摊在老友灯箱上",
  "主力模型可能排队 2–5 分钟，可安心锁屏",
  "回信落笔后会第一时间推送通知",
] as const;

const LOUPE_SPROCKET_SLOTS = [0, 1, 2, 3, 4, 5];

const FRAME_ANCHOR_RE = /#?(\d{1,2}[A-Z])\b/g;

function normalizeFrameKey(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/^#/, "");
  const m = /^(\d{1,2})([A-Z]?)$/.exec(clean);
  if (!m) return clean;
  return `${m[1].padStart(2, "0")}${m[2]}`;
}

function formatElapsedTime(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function renderBoldAndFrameAnchors(
  text: string,
  frameByKey: Map<string, FrameRecord>,
  onJump: (frame: FrameRecord) => void
) {
  const boldSegments = text.split(/(\*\*[^*]+\*\*)/g);
  return boldSegments.map((seg, bIdx) => {
    const isBold = seg.startsWith("**") && seg.endsWith("**") && seg.length > 4;
    const content = isBold ? seg.slice(2, -2) : seg;
    const nodes: ReactNode[] = [];
    let lastIndex = 0;
    FRAME_ANCHOR_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = FRAME_ANCHOR_RE.exec(content)) !== null) {
      const fullMatch = match[0];
      const token = match[1];
      const target = frameByKey.get(normalizeFrameKey(token));
      if (!target) continue;
      if (match.index > lastIndex) {
        nodes.push(content.slice(lastIndex, match.index));
      }
      nodes.push(
        <button
          key={`anchor-${bIdx}-${match.index}-${token}`}
          type="button"
          className="printer-frame-anchor mono"
          onClick={() => {
            playMechanicalSound("detent");
            onJump(target);
          }}
          title={`跳转至 ${target.frame_number} 观片器`}
        >
          {fullMatch}
        </button>
      );
      lastIndex = match.index + fullMatch.length;
    }
    if (lastIndex < content.length) {
      nodes.push(content.slice(lastIndex));
    }
    if (isBold) {
      return (
        <mark key={`b-${bIdx}`} className="printer-journal-hl">
          {nodes}
        </mark>
      );
    }
    return <Fragment key={`t-${bIdx}`}>{nodes}</Fragment>;
  });
}

export function PrinterNoteDrawer({
  open,
  rollId,
  rollTitle,
  frameCount,
  currentStock,
  isUnexposed,
  frames,
  recommendation,
  loading,
  error,
  busy = false,
  onRequestRecommendation,
  onJumpToFrame,
  onAdoptSuggestedTitle,
  onClose,
}: PrinterNoteDrawerProps) {
  const [loadingPhaseIdx, setLoadingPhaseIdx] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [adoptingTitle, setAdoptingTitle] = useState(false);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const autoTriggeredRef = useRef(false);

  const frameByKey = useMemo(() => {
    const map = new Map<string, FrameRecord>();
    for (const f of frames) {
      const label = (f.frame_number || `${String(f.frame_index).padStart(2, "0")}A`).toUpperCase();
      map.set(normalizeFrameKey(label), f);
      map.set(label, f);
    }
    return map;
  }, [frames]);

  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    disabled: busy || adoptingTitle,
    onClose,
  });

  useEffect(() => {
    if (!open) {
      autoTriggeredRef.current = false;
      return;
    }
    blurActiveElement();
  }, [open, rollId]);

  useEffect(() => {
    if (!open || isUnexposed) {
      autoTriggeredRef.current = false;
      return;
    }
    if (!recommendation && !loading && !error && !autoTriggeredRef.current) {
      autoTriggeredRef.current = true;
      void onRequestRecommendation(false);
    }
  }, [error, isUnexposed, loading, onRequestRecommendation, open, recommendation]);

  useEffect(() => {
    if (!open || !loading) {
      setLoadingPhaseIdx(0);
      setElapsedSec(0);
      return;
    }
    const phaseTimer = window.setInterval(() => {
      setLoadingPhaseIdx((prev) => (prev + 1) % LOADING_PHASES.length);
    }, 6000);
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
      if (e.key === "Escape" && !busy && !adoptingTitle) dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [adoptingTitle, busy, dismissAnimated, open]);

  if (!open) return null;

  const letter = recommendation?.letter ?? null;
  const legacyJournal = recommendation?.master_journal ?? null;
  const suggestedTitle = recommendation?.suggested_title?.trim() || "";
  const isTitleAdopted = Boolean(suggestedTitle && rollTitle.trim() === suggestedTitle);
  const stockMeta = getStockMeta(currentStock);
  const modelRouteLabel = recommendation
    ? `${recommendation.model_used}${recommendation.fallback_used ? " · FB" : ""}`
    : "";

  const handleAdopt = async () => {
    if (!suggestedTitle || isTitleAdopted || adoptingTitle) return;
    setAdoptingTitle(true);
    try {
      playMechanicalSound("latch");
      await onAdoptSuggestedTitle(suggestedTitle);
    } finally {
      setAdoptingTitle(false);
    }
  };

  const drawerNode = (
    <div
      ref={backdropRef}
      className="film-drawer-backdrop"
      onClick={() => {
        if (!busy && !adoptingTitle) dismissAnimated();
      }}
    >
      <div
        ref={sheetRef}
        className="film-drawer-sheet printer-note-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="老友暗房来信"
      >
        <DrawerHeader
          title="PRINTER'S NOTE"
          subtitle={`${rollTitle} · ${stockMeta.shortName.toUpperCase()} · ${frameCount}F`}
          leadingIcon={<IconPrinterNote size={15} />}
          className="printer-note-head"
          titleClassName="printer-note-title"
          subtitleClassName="printer-note-sub"
          actions={
            !isUnexposed && recommendation && !loading ? (
              <TactileIconButton
                disabled={busy || loading}
                onClick={() => {
                  playMechanicalSound("detent");
                  if (bodyRef.current) bodyRef.current.scrollTop = 0;
                  void onRequestRecommendation(true);
                }}
                aria-label="重写一封"
                title="请老友重写一封"
              >
                <IconRefresh size={14} />
              </TactileIconButton>
            ) : null
          }
        />

        <div className="printer-note-body-wrap">
          <div className="printer-journal-roll-shadow printer-journal-roll-shadow--top" aria-hidden="true" />
          <div ref={bodyRef} className="printer-note-body is-journal-view">
            {isUnexposed ? (
              <article className="printer-journal-paper is-open" aria-label="等待冲片">
                <div className="printer-journal-panel printer-journal-panel--top">
                  <div className="printer-journal-top">
                    <div className="printer-journal-stamp-title mono">LETTER PENDING</div>
                    <div className="printer-journal-stamp-meta mono">{rollTitle}</div>
                  </div>
                  <p className="printer-journal-prose">
                    这卷还没有显影成片。先挑一卷喜欢的胶片冲出接触印相，再寄给老友一起在灯箱下慢慢看。
                  </p>
                </div>
              </article>
            ) : loading ? (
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
                    {LOADING_PHASES[loadingPhaseIdx]}
                  </div>
                  <div className="printer-loupe-progress" aria-hidden="true">
                    <span className="printer-loupe-progress-fill" />
                  </div>
                  <div className="printer-loupe-meta mono">
                    <span>
                      0{loadingPhaseIdx + 1}/0{LOADING_PHASES.length} · 正在等主力模型回信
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
            ) : letter ? (
              <article className="printer-journal-paper is-open" aria-label="老友暗房来信">
                <div className="printer-journal-lamp-glow" aria-hidden="true" />
                <div className="printer-journal-panel printer-journal-panel--top">
                  <div className="printer-journal-top">
                    <div className="printer-journal-stamp-title mono">DARKROOM LETTER</div>
                    <div className="printer-journal-stamp-meta mono">
                      {rollTitle} · {frameCount}F
                    </div>
                  </div>
                  <p className="printer-letter-greeting">
                    {renderBoldAndFrameAnchors(letter.greeting, frameByKey, onJumpToFrame)}
                  </p>
                </div>

                <div className="printer-journal-crease printer-journal-crease--top" aria-hidden="true" />

                <div className="printer-journal-panel printer-journal-panel--mid">
                  {letter.paragraphs.map((para, idx) => (
                    <p key={`p-${idx}`} className="printer-journal-prose printer-letter-para">
                      {renderBoldAndFrameAnchors(para, frameByKey, onJumpToFrame)}
                    </p>
                  ))}
                </div>

                <div className="printer-journal-crease printer-journal-crease--bottom" aria-hidden="true" />

                <div className="printer-journal-panel printer-journal-panel--bot">
                  <p className="printer-letter-closing">
                    {renderBoldAndFrameAnchors(letter.closing, frameByKey, onJumpToFrame)}
                  </p>

                  {suggestedTitle && (
                    <div className="printer-suggested-title-row">
                      <div className="printer-suggested-title-text">
                        <span className="printer-suggested-label mono">备选卷名</span>
                        <span className="printer-suggested-name">《{suggestedTitle}》</span>
                      </div>
                      <button
                        type="button"
                        className={`printer-adopt-title-btn mono ${isTitleAdopted ? "is-adopted" : ""}`}
                        disabled={isTitleAdopted || adoptingTitle}
                        onClick={() => void handleAdopt()}
                      >
                        {isTitleAdopted ? "已采纳" : adoptingTitle ? "保存中..." : "采纳"}
                      </button>
                    </div>
                  )}

                  <div className="printer-journal-foot">
                    <span className="printer-journal-sign">— 暗房来信 · 老友书</span>
                    <span className="mono printer-journal-route">{modelRouteLabel}</span>
                  </div>
                </div>
              </article>
            ) : legacyJournal ? (
              <article className="printer-journal-paper is-open" aria-label="历史暗房手记">
                <div className="printer-journal-panel printer-journal-panel--top">
                  <div className="printer-journal-top">
                    <div className="printer-journal-stamp-title mono">ARCHIVED PRINT LOG</div>
                    <div className="printer-journal-stamp-meta mono">
                      {rollTitle} · {frameCount}F
                    </div>
                  </div>
                  <p className="printer-journal-prose">
                    {renderBoldAndFrameAnchors(
                      legacyJournal.itinerary_and_light,
                      frameByKey,
                      onJumpToFrame
                    )}
                  </p>
                  {legacyJournal.exposure_assessment && (
                    <p className="printer-journal-prose">
                      {renderBoldAndFrameAnchors(
                        legacyJournal.exposure_assessment,
                        frameByKey,
                        onJumpToFrame
                      )}
                    </p>
                  )}
                  <p className="printer-journal-prose">
                    {renderBoldAndFrameAnchors(
                      legacyJournal.visual_notes,
                      frameByKey,
                      onJumpToFrame
                    )}
                  </p>
                  <div className="printer-journal-foot">
                    <span className="printer-journal-sign">— 历史手记 · 点击右上角可请老友重写</span>
                    <span className="mono printer-journal-route">{modelRouteLabel}</span>
                  </div>
                </div>
              </article>
            ) : (
              <div className="printer-note-error">
                <button
                  type="button"
                  className="btn btn-primary mono"
                  onClick={() => {
                    playMechanicalSound("detent");
                    void onRequestRecommendation(false);
                  }}
                >
                  <span>寄给老友看看</span>
                </button>
              </div>
            )}
          </div>
          <div className="printer-journal-roll-shadow printer-journal-roll-shadow--bottom" aria-hidden="true" />
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(drawerNode, document.body) : drawerNode;
}
