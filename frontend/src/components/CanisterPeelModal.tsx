import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";
import { filmLabApi } from "../api/client";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import {
  DonorShellMeta,
  PeelDonorShellResponse,
  RollDonorShellInspectResponse,
  RollSummary,
  ShellCollectionEntry,
  StockId,
  UNEXPOSED_CANISTER_IMAGE,
  getStockMeta,
} from "../types/api";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { IconReplayPeel } from "./icons/EtchedIcons";

export type CanisterPeelModalState =
  | { mode: "roll"; roll: RollSummary }
  | { mode: "specimen"; entry: ShellCollectionEntry };

interface CanisterPeelModalProps {
  state: CanisterPeelModalState;
  onClose: () => void;
  onPeeled?: (resp: PeelDonorShellResponse) => void;
  onOpenRoll?: (rollId: string) => void;
}

const PEEL_THRESHOLD = 0.62;

// Exact measured ~13.5° cylinder label geometry on normalized 660x840 canister canvas.
const CYL_CX = 340;
const CYL_RX = 177;
const X_START = 517;
const X_END = 128;
const CYL_MIN_X = CYL_CX - CYL_RX;
const SAMPLES = 8;

function cylArcYTop(x: number): number {
  const u = Math.max(-1, Math.min(1, (x - CYL_CX) / CYL_RX));
  return 213 + 32 * Math.sqrt(Math.max(0, 1 - u * u));
}

function cylArcYBot(x: number): number {
  const u = Math.max(-1, Math.min(1, (x - CYL_CX) / CYL_RX));
  return 717 + 49 * Math.sqrt(Math.max(0, 1 - u * u));
}

function buildCurvedRibbonPath(
  x0: number,
  x1: number,
  liftTop: number,
  liftBot: number
): string {
  const clamped0 = Math.max(CYL_MIN_X, Math.min(X_START, x0));
  const clamped1 = Math.max(clamped0 + 0.5, Math.min(X_START + 14, x1));
  const topPts: string[] = [];
  const botPts: string[] = [];
  for (let i = 0; i <= SAMPLES; i += 1) {
    const t = i / SAMPLES;
    const x = clamped0 + (clamped1 - clamped0) * t;
    const liftT = Math.pow(t, 1.35);
    const yt = cylArcYTop(Math.min(X_START, x)) - liftTop * liftT;
    const yb = cylArcYBot(Math.min(X_START, x)) - liftBot * liftT;
    topPts.push(`${x.toFixed(1)},${yt.toFixed(1)}`);
    botPts.unshift(`${x.toFixed(1)},${yb.toFixed(1)}`);
  }
  return `M ${topPts[0]} L ${topPts.slice(1).join(" L ")} L ${botPts.join(" L ")} Z`;
}

function buildIdleSeamPath(): string {
  const ptsTop: string[] = [];
  const ptsBot: string[] = [];
  for (let i = 0; i <= 4; i += 1) {
    const t = i / 4;
    const x = X_START - 5 + t * 5;
    ptsTop.push(`${x.toFixed(1)},${(cylArcYTop(x) + 1).toFixed(1)}`);
    ptsBot.unshift(`${x.toFixed(1)},${(cylArcYBot(x) - 1).toFixed(1)}`);
  }
  return `M ${ptsTop[0]} L ${ptsTop.slice(1).join(" L ")} L ${ptsBot.join(" L ")} Z`;
}

const IDLE_SEAM_PATH = buildIdleSeamPath();

function getStatusPillClass(shell: DonorShellMeta): string {
  if (shell.tier === "chrome") return "is-chrome";
  if (shell.discontinued_year) return "is-discontinued";
  return "";
}

export function CanisterPeelModal({
  state,
  onClose,
  onPeeled,
  onOpenRoll,
}: CanisterPeelModalProps) {
  const [inspectData, setInspectData] = useState<RollDonorShellInspectResponse | null>(null);
  const [loading, setLoading] = useState(state.mode === "roll");
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(state.mode === "specimen");
  const [committing, setCommitting] = useState(false);
  const [isFirstDiscovery, setIsFirstDiscovery] = useState(false);
  const [replayMode, setReplayMode] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [donorImgFallback, setDonorImgFallback] = useState(false);

  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const labelImgRef = useRef<HTMLImageElement | null>(null);
  const ribbonSvgRef = useRef<SVGSVGElement | null>(null);
  const ribbonPathRef = useRef<SVGPathElement | null>(null);
  const shadowPathRef = useRef<SVGPathElement | null>(null);

  const dragRef = useRef<{
    active: boolean;
    pointerId: number;
    startX: number;
    width: number;
    progress: number;
    lastTickBucket: number;
    rafId: number | null;
  }>({
    active: false,
    pointerId: -1,
    startX: 0,
    width: 160,
    progress: 0,
    lastTickBucket: 0,
    rafId: null,
  });

  const { dismissAnimated } = useBottomDrawerDrag({
    open: true,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    disabled: isDragging,
    onClose,
  });

  // Pure ref-driven 120fps update for clip-path + curved 3D SVG paper ribbon (zero re-renders).
  const setPeelVisual = useCallback((rawVal: number) => {
    const val = Math.max(0, Math.min(1, rawVal));
    const labelEl = labelImgRef.current;
    const ribbonPath = ribbonPathRef.current;
    const shadowPath = shadowPathRef.current;
    const ribbonSvg = ribbonSvgRef.current;

    if (labelEl) {
      if (val <= 0.001) {
        labelEl.style.clipPath = "none";
        labelEl.style.setProperty("-webkit-clip-path", "none");
        labelEl.style.opacity = "1";
      } else {
        const xPeel = X_START - val * (X_START - X_END);
        const rightInsetPct = Math.max(0, Math.min(100, ((660 - xPeel) / 660) * 100));
        const clip = `inset(0 ${rightInsetPct.toFixed(3)}% 0 0)`;
        labelEl.style.clipPath = clip;
        labelEl.style.setProperty("-webkit-clip-path", clip);
        const fade = val > 0.84 ? Math.max(0, 1 - (val - 0.84) / 0.16) : 1;
        labelEl.style.opacity = fade.toFixed(3);
      }
    }

    if (ribbonPath && shadowPath && ribbonSvg) {
      if (val <= 0.002 || val >= 0.995) {
        ribbonSvg.style.opacity = "0";
      } else {
        const xPeel = X_START - val * (X_START - X_END);
        const x0 = Math.max(CYL_MIN_X, Math.min(X_START, xPeel));
        const ribbonW = Math.sin(Math.min(1, val * 1.12) * Math.PI) * 56;
        const x1 = Math.min(X_START + 14, x0 + Math.max(2, ribbonW));
        const fadeOut = val > 0.82 ? Math.max(0, 1 - (val - 0.82) / 0.18) : 1;
        const fadeIn = Math.min(1, val * 14);
        ribbonSvg.style.opacity = (fadeIn * fadeOut).toFixed(3);
        ribbonPath.setAttribute(
          "d",
          buildCurvedRibbonPath(x0, x1, 5.5 * fadeIn, 4.0 * fadeIn)
        );
        shadowPath.setAttribute(
          "d",
          buildCurvedRibbonPath(Math.max(CYL_MIN_X, x1 - 4), Math.min(X_START + 2, x1 + 24), 0, 0)
        );
      }
    }
  }, []);

  // Load donor shell metadata when opening for a roll
  useEffect(() => {
    if (state.mode !== "roll") {
      setLoading(false);
      setRevealed(true);
      setReplayMode(false);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDonorImgFallback(false);
    setIsFirstDiscovery(false);
    setReplayMode(false);

    filmLabApi
      .getRollDonorShell(state.roll.id)
      .then((resp) => {
        if (cancelled) return;
        setInspectData(resp);
        setRevealed(resp.peeled);
        dragRef.current.progress = resp.peeled ? 1 : 0;
        requestAnimationFrame(() => setPeelVisual(resp.peeled ? 1 : 0));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [setPeelVisual, state]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissAnimated]);

  const animatePeelTo = useCallback(
    (from: number, to: number, durationMs: number, onDone?: () => void) => {
      if (dragRef.current.rafId !== null) {
        cancelAnimationFrame(dragRef.current.rafId);
        dragRef.current.rafId = null;
      }
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced || durationMs <= 0) {
        dragRef.current.progress = to;
        setPeelVisual(to);
        onDone?.();
        return;
      }
      const startTs = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startTs) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        const cur = from + (to - from) * eased;
        dragRef.current.progress = cur;
        setPeelVisual(cur);
        if (t < 1) {
          dragRef.current.rafId = requestAnimationFrame(step);
        } else {
          dragRef.current.rafId = null;
          onDone?.();
        }
      };
      dragRef.current.rafId = requestAnimationFrame(step);
    },
    [setPeelVisual]
  );

  useEffect(() => {
    const d = dragRef.current;
    return () => {
      if (d.rafId !== null) cancelAnimationFrame(d.rafId);
    };
  }, []);

  const commitReveal = useCallback(async () => {
    if (committing) return;
    playMechanicalSound("peel_release");
    if (typeof navigator !== "undefined" && navigator.vibrate) {
      navigator.vibrate(14);
    }

    const from = dragRef.current.progress;
    const duration = from < 0.05 ? 460 : 280;
    animatePeelTo(from, 1, duration, () => {
      setRevealed(true);
      setReplayMode(false);
    });

    if (state.mode === "roll" && inspectData && !inspectData.peeled && !replayMode) {
      setCommitting(true);
      try {
        const resp = await filmLabApi.peelRollDonorShell(state.roll.id);
        setIsFirstDiscovery(resp.is_first_discovery);
        setInspectData({
          roll_id: resp.roll.id,
          roll_title: resp.roll.title,
          source_stock: state.roll.default_stock,
          peeled: true,
          dx_mismatch: resp.dx_mismatch,
          peeled_at: resp.roll.donor_shell?.peeled_at ?? new Date().toISOString(),
          shell: resp.shell,
        });
        onPeeled?.(resp);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setCommitting(false);
      }
    }
  }, [animatePeelTo, committing, inspectData, onPeeled, replayMode, state]);

  const canPeelNow =
    !loading &&
    !error &&
    !committing &&
    (!revealed || replayMode) &&
    (state.mode === "roll" || replayMode);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!canPeelNow || e.button > 0) return;
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (dragRef.current.rafId !== null) {
      cancelAnimationFrame(dragRef.current.rafId);
      dragRef.current.rafId = null;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current.active = true;
    dragRef.current.pointerId = e.pointerId;
    dragRef.current.startX = e.clientX;
    dragRef.current.width = Math.max(100, rect.width * 0.56);
    dragRef.current.lastTickBucket = Math.floor(dragRef.current.progress / 0.08);
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    const dx = d.startX - e.clientX;
    const raw = Math.max(0, Math.min(1, dx / d.width));
    d.progress = raw;
    setPeelVisual(raw);
    const bucket = Math.floor(raw / 0.08);
    if (bucket !== d.lastTickBucket && raw > 0.02 && raw < 0.98) {
      d.lastTickBucket = bucket;
      playMechanicalSound("peel_tick");
    }
  };

  const finishPointerDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    d.active = false;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors
    }
    if (d.progress >= PEEL_THRESHOLD) {
      void commitReveal();
    } else {
      animatePeelTo(d.progress, 0, 260);
    }
  };

  const handleReplay = () => {
    setReplayMode(true);
    setRevealed(false);
    dragRef.current.progress = 0;
    requestAnimationFrame(() => setPeelVisual(0));
    playMechanicalSound("detent");
  };

  const activeShell: DonorShellMeta | null =
    state.mode === "specimen" ? state.entry.shell : (inspectData?.shell ?? null);
  const sourceStockId: StockId =
    state.mode === "roll"
      ? (inspectData?.source_stock ?? state.roll.default_stock)
      : (state.entry.rolls[0]?.source_stock ?? "kodak_vision3_250d");
  const sourceMeta = getStockMeta(sourceStockId);
  const donorWebp = activeShell?.image_url ?? UNEXPOSED_CANISTER_IMAGE;
  const donorSrc = donorImgFallback ? donorWebp.replace(/\.webp(?=$|\?)/i, ".png") : donorWebp;
  const labelSrc = sourceMeta.canisterImage.replace(/\.png(?=$|\?)/i, ".webp");
  const dxMismatch =
    state.mode === "roll"
      ? Boolean(inspectData?.dx_mismatch)
      : state.entry.dx_mismatch_count > 0 &&
        state.entry.dx_mismatch_count === state.entry.count;

  const isRevealedView = revealed && !replayMode;
  const headTitle =
    state.mode === "roll"
      ? state.roll.title
      : activeShell?.short_name.toUpperCase() ?? "SPECIMEN";
  const headSubtitle =
    state.mode === "roll"
      ? sourceMeta.shortName.toUpperCase()
      : `COLLECTED ×${state.entry.count}`;

  return createPortal(
    <div
      ref={backdropRef}
      className="peel-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Donor Shell Peel Bench"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissAnimated();
      }}
    >
      <div ref={sheetRef} className="peel-modal-shell">
        <div className="drawer-handle-bar" aria-hidden="true" />
        <div className="drawer-head-bar peel-drawer-head">
          <div className="drawer-title-stack mono">
            <span className="drawer-title-row">
              <span className="drawer-title-dot" aria-hidden="true" />
              <span className="peel-head-title">{headTitle}</span>
            </span>
            <span className="drawer-subtitle">{headSubtitle}</span>
          </div>

          {isRevealedView && activeShell && (
            <button
              type="button"
              className="peel-replay-icon-btn"
              onClick={handleReplay}
              aria-label="Replay peel animation"
              title="REPLAY PEEL"
            >
              <IconReplayPeel size={15} />
            </button>
          )}
        </div>

        <div ref={bodyRef} className="peel-modal-body">
          {loading ? (
            <div className="peel-loading-state mono">INSPECTING RETURNED CANISTER...</div>
          ) : error && !activeShell ? (
            <div className="peel-error-state mono">{error}</div>
          ) : activeShell ? (
            <>
              <div className="peel-stage-wrap">
                <div className="peel-spotlight-ring" aria-hidden="true" />
                <div
                  ref={stageRef}
                  className={`peel-canister-stage ${canPeelNow ? "is-peelable" : ""} ${
                    isDragging ? "is-dragging" : ""
                  } ${isRevealedView ? "is-revealed" : ""}`}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishPointerDrag}
                  onPointerCancel={finishPointerDrag}
                >
                  <img
                    src={donorSrc}
                    alt={isRevealedView ? activeShell.display_name : "Underlying donor canister"}
                    className="peel-layer-img peel-layer-donor"
                    draggable={false}
                    onError={() => {
                      if (!donorImgFallback) setDonorImgFallback(true);
                    }}
                  />
                  {!isRevealedView && (
                    <>
                      <img
                        ref={labelImgRef}
                        src={labelSrc}
                        alt={sourceMeta.displayName}
                        className="peel-layer-img peel-layer-label"
                        draggable={false}
                      />

                      {/* Dynamic 20° curved cylindrical paper backing ribbon (zero rectangle bleed) */}
                      <svg
                        ref={ribbonSvgRef}
                        className="peel-ribbon-svg"
                        viewBox="0 0 660 840"
                        preserveAspectRatio="xMidYMax meet"
                        style={{ opacity: 0 }}
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient id="peelPaperGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                            <stop offset="0%" stopColor="#9C9282" />
                            <stop offset="28%" stopColor="#E6DFCE" />
                            <stop offset="56%" stopColor="#F4EFE3" />
                            <stop offset="84%" stopColor="#CFC6B5" />
                            <stop offset="100%" stopColor="#8F8678" />
                          </linearGradient>
                          <filter id="peelShadowBlur" x="-30%" y="-10%" width="160%" height="120%">
                            <feGaussianBlur stdDeviation="5.5" />
                          </filter>
                        </defs>
                        <path
                          ref={shadowPathRef}
                          fill="rgba(0, 0, 0, 0.56)"
                          filter="url(#peelShadowBlur)"
                        />
                        <path
                          ref={ribbonPathRef}
                          fill="url(#peelPaperGrad)"
                          stroke="rgba(120, 108, 92, 0.38)"
                          strokeWidth="0.9"
                        />
                      </svg>

                      {/* Idle right-edge vertical seam gleam matching right-to-left peel axis */}
                      {canPeelNow && !isDragging && (
                        <svg
                          className="peel-idle-seam-svg"
                          viewBox="0 0 660 840"
                          preserveAspectRatio="xMidYMax meet"
                          aria-hidden="true"
                        >
                          <defs>
                            <linearGradient id="peelSeamGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                              <stop offset="0%" stopColor="rgba(12, 10, 8, 0.55)" />
                              <stop offset="55%" stopColor="rgba(236, 228, 210, 0.85)" />
                              <stop offset="100%" stopColor="rgba(200, 188, 166, 0.35)" />
                            </linearGradient>
                          </defs>
                          <path d={IDLE_SEAM_PATH} fill="url(#peelSeamGrad)" />
                        </svg>
                      )}
                    </>
                  )}
                </div>

                {/* Pure geometric etched swipe rail (zero English sentences) */}
                {canPeelNow && (
                  <button
                    type="button"
                    className="peel-swipe-rail"
                    onClick={() => void commitReveal()}
                    aria-label="Peel cinema sticker"
                  >
                    <span className="peel-rail-line" aria-hidden="true" />
                    <svg
                      className="peel-rail-chevrons"
                      width="42"
                      height="12"
                      viewBox="0 0 42 12"
                      fill="none"
                      aria-hidden="true"
                    >
                      <polyline className="peel-chev c3" points="35 2 31 6 35 10" />
                      <polyline className="peel-chev c2" points="23 2 19 6 23 10" />
                      <polyline className="peel-chev c1" points="11 2 7 6 11 10" />
                    </svg>
                    <span className="peel-rail-line" aria-hidden="true" />
                  </button>
                )}
              </div>

              {isRevealedView && (
                <div className="shell-dossier-card">
                  <div className="shell-dossier-eyebrow mono">
                    <span className="shell-dossier-brand">
                      {activeShell.brand} · {activeShell.process_label}
                    </span>
                    <span className={`shell-status-pill ${getStatusPillClass(activeShell)}`}>
                      {activeShell.status_badge}
                    </span>
                  </div>

                  <div className="shell-dossier-title-row">
                    <h2 className="shell-dossier-name">{activeShell.display_name}</h2>
                    {(isFirstDiscovery || dxMismatch) && (
                      <div className="shell-inline-tags mono">
                        {isFirstDiscovery && (
                          <span className="shell-status-pill is-new">NEW</span>
                        )}
                        {dxMismatch && (
                          <span className="shell-status-pill is-mixed">MIXED</span>
                        )}
                      </div>
                    )}
                  </div>

                  {activeShell.history_zh && (
                    <div className="shell-history-box">
                      <p className="shell-history-zh">{activeShell.history_zh}</p>
                      <span className="shell-history-source mono">WIKIPEDIA ARCHIVE</span>
                    </div>
                  )}

                  {state.mode === "specimen" && state.entry.rolls.length > 0 && (
                    <div className="shell-dossier-rolls">
                      <div className="shell-roll-chip-list">
                        {state.entry.rolls.map((ref, idx) => (
                          <button
                            key={`${ref.roll_id ?? "deleted"}-${idx}`}
                            type="button"
                            className="shell-roll-chip mono"
                            disabled={!ref.roll_id || !onOpenRoll}
                            onClick={() => {
                              if (ref.roll_id && onOpenRoll) {
                                dismissAnimated();
                                onOpenRoll(ref.roll_id);
                              }
                            }}
                          >
                            {ref.roll_title} ·{" "}
                            {getStockMeta(ref.source_stock).shortName.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {error && <div className="peel-error-state mono">{error}</div>}
            </>
          ) : null}
        </div>
      </div>
    </div>,
    document.body
  );
}
