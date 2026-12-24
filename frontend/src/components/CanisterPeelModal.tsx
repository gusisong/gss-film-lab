import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { filmLabApi } from "../api/client";
import { getDxContactMatrix } from "../config/donorShells";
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
import { IconPeelCorner } from "./icons/EtchedIcons";

export type CanisterPeelModalState =
  | { mode: "roll"; roll: RollSummary }
  | { mode: "specimen"; entry: ShellCollectionEntry };

interface CanisterPeelModalProps {
  state: CanisterPeelModalState;
  onClose: () => void;
  onPeeled?: (resp: PeelDonorShellResponse) => void;
  onOpenRoll?: (rollId: string) => void;
}

const PEEL_THRESHOLD = 0.65;

function DxContactMatrixSvg({
  iso,
  processLabel,
}: {
  iso: number;
  processLabel: string;
}) {
  const matrix = useMemo(() => getDxContactMatrix(iso, processLabel), [iso, processLabel]);
  const cellW = 16;
  const cellH = 14;
  const gap = 2.5;
  const startX = 2;
  const row1Y = 3;
  const row2Y = 21;

  return (
    <svg
      className="shell-dx-svg"
      viewBox="0 0 112 44"
      role="img"
      aria-label={`ISO 1007 DX code for ISO ${iso}`}
    >
      <rect x="0.5" y="0.5" width="111" height="43" rx="2.5" fill="#171614" stroke="rgba(194,166,121,0.22)" />
      {matrix.row1.map((silver, i) => (
        <rect
          key={`r1-${i}`}
          x={startX + i * (cellW + gap)}
          y={row1Y}
          width={cellW}
          height={cellH}
          rx="1"
          fill={silver ? "#D2CEC3" : "#0A0A0B"}
          stroke={silver ? "rgba(255,255,255,0.25)" : "rgba(194,166,121,0.16)"}
          strokeWidth="0.6"
        />
      ))}
      {matrix.row2.map((silver, i) => (
        <rect
          key={`r2-${i}`}
          x={startX + i * (cellW + gap)}
          y={row2Y}
          width={cellW}
          height={cellH}
          rx="1"
          fill={silver ? "#D2CEC3" : "#0A0A0B"}
          stroke={silver ? "rgba(255,255,255,0.25)" : "rgba(194,166,121,0.16)"}
          strokeWidth="0.6"
        />
      ))}
      <text
        x="4"
        y="40.5"
        fontSize="5.2"
        letterSpacing="0.5"
        fill="#8E8678"
        fontFamily="var(--font-mono)"
      >
        ISO 1007 · CAS
      </text>
    </svg>
  );
}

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

  const stageRef = useRef<HTMLDivElement | null>(null);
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

  const setPeelVar = useCallback((val: number) => {
    const el = stageRef.current;
    if (el) {
      el.style.setProperty("--peel", val.toFixed(4));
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
        setPeelVar(resp.peeled ? 1 : 0);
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
  }, [setPeelVar, state]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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
        setPeelVar(to);
        onDone?.();
        return;
      }
      const startTs = performance.now();
      const step = (now: number) => {
        const t = Math.min(1, (now - startTs) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        const cur = from + (to - from) * eased;
        dragRef.current.progress = cur;
        setPeelVar(cur);
        if (t < 1) {
          dragRef.current.rafId = requestAnimationFrame(step);
        } else {
          dragRef.current.rafId = null;
          onDone?.();
        }
      };
      dragRef.current.rafId = requestAnimationFrame(step);
    },
    [setPeelVar]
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
    animatePeelTo(from, 1, 280, () => {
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
    const dx = d.startX - e.clientX; // drag right -> left to peel off sticker
    const raw = Math.max(0, Math.min(1, dx / d.width));
    d.progress = raw;
    setPeelVar(raw);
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
    requestAnimationFrame(() => setPeelVar(0));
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
  const donorSrc = donorImgFallback ? donorWebp.replace(/\.webp$/i, ".png") : donorWebp;
  const labelSrc = sourceMeta.canisterImage.replace(/\.png$/i, ".webp");
  const dxMismatch =
    state.mode === "roll"
      ? Boolean(inspectData?.dx_mismatch)
      : state.entry.dx_mismatch_count > 0 &&
        state.entry.dx_mismatch_count === state.entry.count;

  const headTitle =
    state.mode === "roll"
      ? `${state.roll.title} · ${sourceMeta.shortName.toUpperCase()}`
      : `SPECIMEN · ${activeShell?.short_name.toUpperCase() ?? "SHELL"}`;

  return createPortal(
    <div
      className="peel-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Donor Shell Peel Bench"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="peel-modal-shell">
        <div className="peel-modal-head mono">
          <div className="peel-head-meta">
            <IconPeelCorner size={14} />
            <span className="peel-head-title">{headTitle}</span>
          </div>
          <button type="button" className="peel-close-btn mono" onClick={onClose}>
            DONE
          </button>
        </div>

        <div className="peel-modal-body">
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
                  } ${revealed && !replayMode ? "is-revealed" : ""}`}
                  style={{ "--peel": revealed && !replayMode ? 1 : 0 } as React.CSSProperties}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={finishPointerDrag}
                  onPointerCancel={finishPointerDrag}
                >
                  <img
                    src={donorSrc}
                    alt={revealed ? activeShell.display_name : "Underlying donor canister"}
                    className="peel-layer-img peel-layer-donor"
                    draggable={false}
                    onError={() => {
                      if (!donorImgFallback) setDonorImgFallback(true);
                    }}
                  />
                  {(!revealed || replayMode) && (
                    <>
                      <img
                        src={labelSrc}
                        alt={sourceMeta.displayName}
                        className="peel-layer-img peel-layer-label"
                        draggable={false}
                      />
                      <div className="peel-curl-flap" aria-hidden="true" />
                      {!isDragging && (
                        <svg
                          className="peel-idle-corner"
                          viewBox="0 0 32 32"
                          fill="none"
                          aria-hidden="true"
                        >
                          <path d="M12 0L32 0L32 20Z" fill="#0B0A08" fillOpacity="0.92" />
                          <path d="M12 0C16 7 18 11 19 15C23 16 27 17 32 20L12 0Z" fill="#EAE2D0" />
                          <path
                            d="M12 0L19 15L32 20"
                            stroke="rgba(160,145,120,0.65)"
                            strokeWidth="0.8"
                          />
                        </svg>
                      )}
                    </>
                  )}
                </div>

                {canPeelNow && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="peel-drag-prompt mono">← DRAG LABEL TO PEEL</span>
                    <button
                      type="button"
                      className="peel-drag-prompt-btn mono"
                      onClick={() => void commitReveal()}
                    >
                      PEEL
                    </button>
                  </div>
                )}
              </div>

              {revealed && !replayMode && (
                <div className="shell-dossier-card">
                  <div className="shell-dossier-top">
                    <div className="shell-dossier-identity">
                      <span className="shell-dossier-brand mono">
                        {activeShell.brand} · {activeShell.process_label}
                        {activeShell.introduced_year ? ` · ${activeShell.introduced_year}` : ""}
                        {activeShell.discontinued_year ? `–${activeShell.discontinued_year}` : ""}
                      </span>
                      <h2 className="shell-dossier-name">{activeShell.display_name}</h2>
                    </div>
                    <div className="shell-dossier-badges mono">
                      {isFirstDiscovery && (
                        <span className="shell-status-pill is-new">NEW ENTRY</span>
                      )}
                      <span className={`shell-status-pill ${getStatusPillClass(activeShell)}`}>
                        {activeShell.status_badge}
                      </span>
                    </div>
                  </div>

                  {activeShell.iso_dx !== null && (
                    <div className="shell-dx-panel">
                      <DxContactMatrixSvg
                        iso={activeShell.iso_dx}
                        processLabel={activeShell.process_label}
                      />
                      <div className="shell-dx-meta mono">
                        <span className="shell-dx-iso">DX {activeShell.iso_dx} · 36 EXP</span>
                        <span
                          className={`shell-dx-match ${dxMismatch ? "is-mismatch" : ""}`}
                        >
                          {dxMismatch
                            ? "NON-DX MIX · MANUAL BODY"
                            : "MATCHED DX · STANDARD"}
                        </span>
                      </div>
                    </div>
                  )}

                  {activeShell.history_zh && (
                    <div className="shell-history-box">
                      <p className="shell-history-zh">{activeShell.history_zh}</p>
                      <span className="shell-history-source mono">
                        SOURCE · WIKIPEDIA
                        {activeShell.wikipedia_title
                          ? ` — ${activeShell.wikipedia_title.toUpperCase()}`
                          : ""}
                      </span>
                    </div>
                  )}

                  {state.mode === "specimen" && state.entry.rolls.length > 0 && (
                    <div className="shell-dossier-rolls">
                      <span className="shell-dossier-rolls-label mono">
                        UNWRAPPED FROM ({state.entry.count})
                      </span>
                      <div className="shell-roll-chip-list">
                        {state.entry.rolls.map((ref, idx) => (
                          <button
                            key={`${ref.roll_id ?? "deleted"}-${idx}`}
                            type="button"
                            className="shell-roll-chip mono"
                            disabled={!ref.roll_id || !onOpenRoll}
                            onClick={() => {
                              if (ref.roll_id && onOpenRoll) {
                                onClose();
                                onOpenRoll(ref.roll_id);
                              }
                            }}
                          >
                            {ref.roll_title} · {getStockMeta(ref.source_stock).shortName.toUpperCase()}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="shell-dossier-foot mono">
                    <span>
                      {state.mode === "roll"
                        ? `FROM ${sourceMeta.shortName.toUpperCase()}`
                        : `COLLECTED ×${state.entry.count}`}
                    </span>
                    <button
                      type="button"
                      className="peel-replay-btn mono"
                      onClick={handleReplay}
                    >
                      <IconPeelCorner size={12} />
                      <span>REPLAY PEEL</span>
                    </button>
                  </div>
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
