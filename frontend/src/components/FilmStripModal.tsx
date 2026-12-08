import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Share, ZoomIn } from "lucide-react";
import { BorderMode, FrameRecord, getStockMeta } from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { DevelopingOverlay } from "./DevelopingOverlay";
import { formatExifSummary } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface FilmStripModalProps {
  frames: FrameRecord[];
  strips: FrameRecord[][];
  stripIndex: number;
  onSelectStrip: (idx: number) => void;
  onOpenLoupe: (frame: FrameRecord) => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onSaveFrame: (frame: FrameRecord, border: BorderMode) => void;
  onClose: () => void;
}

function frameStatusBadge(frame: FrameRecord): { text: string; tone: string } {
  if (frame.status === "latent_ready") {
    return { text: "LATENT", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.status === "contact_queued" || frame.status === "print_queued") {
    return { text: "DEV", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.print_dirty || frame.status === "print_dirty") {
    return { text: "RE-DEV", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.status === "print_ready") {
    return { text: "24M", tone: "var(--state-ready)" };
  }
  if (frame.status === "failed" || frame.status === "halted") {
    return { text: "FAIL", tone: "var(--accent-china-red)" };
  }
  return { text: "PROOF", tone: "var(--text-secondary)" };
}

export function FilmStripModal({
  frames,
  strips,
  stripIndex,
  onSelectStrip,
  onOpenLoupe,
  onToggleSelection,
  onSaveFrame,
  onClose,
}: FilmStripModalProps) {
  const totalStrips = strips.length;
  const activeStripFrames = strips[stripIndex] ?? [];
  const firstMeta = activeStripFrames[0] ? getStockMeta(activeStripFrames[0].params.stock) : null;

  const [activeOffset, setActiveOffset] = useState(0);
  const [verticalDragY, setVerticalDragY] = useState(0);
  const [minimapProgress, setMinimapProgress] = useState(0);

  const stageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const frameRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const rafRef = useRef<number | null>(null);

  const touchStateRef = useRef<{
    mode: "none" | "vertical" | "horizontal" | "pinch";
    startX: number;
    startY: number;
    lastY: number;
    startPinchDist: number;
    pinchTriggered: boolean;
  } | null>(null);

  // Build 6x6 slot occupancy map for the top-right minimap
  const occupiedSlots = useMemo(() => {
    const set = new Set<number>();
    for (const f of frames) set.add(f.frame_index);
    return set;
  }, [frames]);

  const activePhysicalRow = useMemo(() => {
    const f = activeStripFrames[0];
    return f ? Math.floor((f.frame_index - 1) / 6) : stripIndex;
  }, [activeStripFrames, stripIndex]);

  const syncScrollAndMinimap = useCallback(
    (sIdx: number) => {
      const container = stageRefs.current[sIdx];
      const rowFrames = strips[sIdx] ?? [];
      if (!container || rowFrames.length === 0) return;

      const maxScroll = Math.max(1, container.scrollWidth - container.clientWidth);
      const ratio = Math.max(0, Math.min(1, container.scrollLeft / maxScroll));
      setMinimapProgress(ratio);

      const centerX = container.scrollLeft + container.clientWidth / 2;
      let bestIdx = 0;
      let bestDist = Number.POSITIVE_INFINITY;
      rowFrames.forEach((f, idx) => {
        const el = frameRefs.current[f.id];
        if (!el) return;
        const elCenter = el.offsetLeft + el.offsetWidth / 2;
        const dist = Math.abs(centerX - elCenter);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx;
        }
      });
      setActiveOffset(bestIdx);
    },
    [strips]
  );

  useEffect(() => {
    setActiveOffset(0);
    setVerticalDragY(0);
    const container = stageRefs.current[stripIndex];
    if (container) {
      container.scrollTo({ left: 0, behavior: "auto" });
      setMinimapProgress(0);
    }
  }, [stripIndex]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowUp" && stripIndex > 0) onSelectStrip(stripIndex - 1);
      if (e.key === "ArrowDown" && stripIndex < totalStrips - 1) onSelectStrip(stripIndex + 1);
      if (e.key === "ArrowLeft" && activeOffset > 0) {
        const next = activeOffset - 1;
        setActiveOffset(next);
        const f = activeStripFrames[next];
        if (f) {
          frameRefs.current[f.id]?.scrollIntoView({
            behavior: "smooth",
            inline: "center",
            block: "nearest",
          });
        }
      }
      if (e.key === "ArrowRight" && activeOffset < activeStripFrames.length - 1) {
        const next = activeOffset + 1;
        setActiveOffset(next);
        const f = activeStripFrames[next];
        if (f) {
          frameRefs.current[f.id]?.scrollIntoView({
            behavior: "smooth",
            inline: "center",
            block: "nearest",
          });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeOffset, activeStripFrames, onClose, onSelectStrip, stripIndex, totalStrips]);

  const handleStageScroll = (sIdx: number) => {
    if (sIdx !== stripIndex) return;
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      syncScrollAndMinimap(sIdx);
    });
  };

  const handleViewportTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStateRef.current = {
        mode: "pinch",
        startX: 0,
        startY: 0,
        lastY: 0,
        startPinchDist: Math.hypot(dx, dy),
        pinchTriggered: false,
      };
      return;
    }
    if (e.touches.length === 1) {
      touchStateRef.current = {
        mode: "none",
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastY: e.touches[0].clientY,
        startPinchDist: 0,
        pinchTriggered: false,
      };
    }
  };

  const handleViewportTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const state = touchStateRef.current;
    if (!state) return;

    if (e.touches.length === 2 && state.mode === "pinch") {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (!state.pinchTriggered && state.startPinchDist - dist > 40) {
        state.pinchTriggered = true;
        onClose();
      }
      return;
    }

    if (e.touches.length !== 1) return;
    const cx = e.touches[0].clientX;
    const cy = e.touches[0].clientY;
    const dx = cx - state.startX;
    const dy = cy - state.startY;

    if (state.mode === "none") {
      if (Math.hypot(dx, dy) < 9) return;
      state.mode = Math.abs(dy) > Math.abs(dx) * 1.25 ? "vertical" : "horizontal";
    }

    if (state.mode === "vertical") {
      state.lastY = cy;
      let damped = dy;
      if ((stripIndex === 0 && dy > 0) || (stripIndex === totalStrips - 1 && dy < 0)) {
        damped = Math.sign(dy) * 72 * Math.tanh(Math.abs(dy) / 140);
      }
      setVerticalDragY(damped);
    }
  };

  const handleViewportTouchEnd = () => {
    const state = touchStateRef.current;
    touchStateRef.current = null;
    if (!state || state.mode !== "vertical") {
      setVerticalDragY(0);
      return;
    }
    const dy = state.lastY - state.startY;
    setVerticalDragY(0);
    if (dy < -54 && stripIndex < totalStrips - 1) {
      playMechanicalSound("detent");
      onSelectStrip(stripIndex + 1);
    } else if (dy > 54 && stripIndex > 0) {
      playMechanicalSound("detent");
      onSelectStrip(stripIndex - 1);
    }
  };

  const activeFrame =
    activeStripFrames[Math.min(activeOffset, Math.max(0, activeStripFrames.length - 1))];
  const activeStatus = activeFrame ? frameStatusBadge(activeFrame) : null;

  // Position amber dot along the active strip row in the 6x6 minimap
  const activeCount = Math.max(1, activeStripFrames.length);
  const firstCol = activeStripFrames[0] ? (activeStripFrames[0].frame_index - 1) % 6 : 0;
  const lastCol = activeStripFrames[activeCount - 1]
    ? (activeStripFrames[activeCount - 1].frame_index - 1) % 6
    : activeCount - 1;
  const dotCol = firstCol + minimapProgress * Math.max(0, lastCol - firstCol);
  const dotLeftPct = ((dotCol + 0.5) / 6) * 100;
  const dotTopPct = ((activePhysicalRow + 0.5) / 6) * 100;

  return (
    <div
      className="strip-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`STRIP ${stripIndex + 1}/${totalStrips}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {/* Top Bar (Strictly Outside the Celluloid Strip) */}
      <div className="strip-modal-topbar">
        <div className="strip-top-meta">
          <span className="mono strip-counter-pill">
            STRIP {stripIndex + 1}/{totalStrips}
          </span>
          {firstMeta && (
            <span className="mono strip-stock-tag">
              {firstMeta.edgeMark} · {firstMeta.processLabel}
            </span>
          )}
        </div>

        {/* 6x6 Etched Minimap with rAF Amber Dot (tap to exit) */}
        <button
          type="button"
          className="l2-minimap-btn"
          onClick={onClose}
          aria-label="Close Strip View"
          title="EXIT"
        >
          <div className="l2-minimap-grid" aria-hidden="true">
            {Array.from({ length: 36 }, (_, idx) => {
              const slotNum = idx + 1;
              const rowIdx = Math.floor(idx / 6);
              const isOccupied = occupiedSlots.has(slotNum);
              const isRowActive = rowIdx === activePhysicalRow;
              return (
                <span
                  key={slotNum}
                  className={`l2-minimap-cell ${isOccupied ? "is-occupied" : ""} ${
                    isRowActive ? "is-active-row" : ""
                  }`}
                />
              );
            })}
            <span
              className="l2-minimap-amber-dot"
              style={{ left: `${dotLeftPct}%`, top: `${dotTopPct}%` }}
            />
          </div>
        </button>
      </div>

      {/* l2-middle-viewport: Vertical Track + Horizontal Celluloid Strip */}
      <div
        className="l2-middle-viewport"
        onTouchStart={handleViewportTouchStart}
        onTouchMove={handleViewportTouchMove}
        onTouchEnd={handleViewportTouchEnd}
        onTouchCancel={handleViewportTouchEnd}
        onClick={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className="l2-vertical-track"
          style={{
            transform: `translate3d(0, calc(${-stripIndex * 100}% + ${verticalDragY}px), 0)`,
            transition:
              verticalDragY === 0
                ? "transform 360ms var(--ease-mechanical)"
                : "none",
          }}
        >
          {strips.map((stripFrames, sIdx) => {
            const meta = stripFrames[0] ? getStockMeta(stripFrames[0].params.stock) : null;
            const isSlide = meta?.category === "positive";
            return (
              <div
                key={`l2-strip-${sIdx}`}
                className="l2-strip-page"
                onClick={(e) => {
                  if (e.target === e.currentTarget) onClose();
                }}
              >
                <div
                  className="strip-scroll-stage"
                  ref={(el) => {
                    stageRefs.current[sIdx] = el;
                  }}
                  onScroll={() => handleStageScroll(sIdx)}
                  onClick={(e) => {
                    if (e.target === e.currentTarget) onClose();
                  }}
                >
                  <div className={`celluloid-strip ${isSlide ? "is-slide" : "is-negative"}`}>
                    {stripFrames.map((frame, offset) => {
                      const isCulled = !frame.selected_for_print;
                      const imgUrl = frame.contact_url ?? frame.latent_url ?? "";
                      const isQueued =
                        frame.status === "contact_queued" || frame.status === "print_queued";
                      const stockEdge = getStockMeta(frame.params.stock).edgeMark;
                      const isFocused = sIdx === stripIndex && offset === activeOffset;

                      return (
                        <div
                          key={frame.id}
                          className={`celluloid-frame-bay ${isFocused ? "is-focused" : ""}`}
                        >
                          <div className="celluloid-rabbet top" aria-hidden="true">
                            <div className="rabbet-edge-text mono">
                              <span>{stockEdge}</span>
                              <span>{frame.frame_number}</span>
                            </div>
                            <div className="ks-perforations">
                              {Array.from({ length: 8 }).map((_, p) => (
                                <span key={p} className="ks-hole" />
                              ))}
                            </div>
                          </div>

                          <button
                            ref={(el) => {
                              frameRefs.current[frame.id] = el;
                            }}
                            type="button"
                            className={`celluloid-picture-window ${isCulled ? "culled" : ""}`}
                            onClick={() => {
                              if (sIdx === stripIndex && offset === activeOffset) {
                                onOpenLoupe(frame);
                              } else {
                                onSelectStrip(sIdx);
                                setActiveOffset(offset);
                                frameRefs.current[frame.id]?.scrollIntoView({
                                  behavior: "smooth",
                                  inline: "center",
                                  block: "nearest",
                                });
                              }
                            }}
                            aria-label={`FRAME ${frame.frame_number}`}
                          >
                            {imgUrl ? (
                              <span
                                className={`celluloid-photo-frame ${
                                  frame.height > frame.width ? "is-portrait" : "is-landscape"
                                }`}
                                style={{
                                  aspectRatio: `${frame.width || 3} / ${frame.height || 2}`,
                                }}
                              >
                                <img
                                  src={imgUrl}
                                  alt={frame.original_filename}
                                  className="celluloid-photo"
                                  draggable={false}
                                />
                              </span>
                            ) : null}
                            {isCulled && <ChinaRedSlash />}
                            {isQueued && (
                              <DevelopingOverlay
                                message={`${getStockMeta(frame.params.stock).processLabel} · DEV`}
                              />
                            )}
                          </button>

                          <div className="celluloid-rabbet bottom" aria-hidden="true">
                            <div className="ks-perforations">
                              {Array.from({ length: 8 }).map((_, p) => (
                                <span key={p} className="ks-hole" />
                              ))}
                            </div>
                            <div className="rabbet-edge-text mono">
                              <span>{frame.frame_number}</span>
                              <span>ISO 1007</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* External Active-Frame Metadata & Thumb-Zone Dock (Strictly Outside Film Strip) */}
      {activeFrame && activeStatus && (() => {
        const exifText = formatExifSummary([
          activeFrame.aperture,
          activeFrame.shutter_speed,
          activeFrame.iso ? `ISO ${activeFrame.iso}` : null,
        ]);
        return (
          <div className="strip-external-dock">
            <div className="strip-external-exif mono">
              <span className="frame-num">{activeFrame.frame_number}</span>
              {exifText && (
                <>
                  <span>·</span>
                  <span>{exifText}</span>
                </>
              )}
              <span>·</span>
              <span style={{ color: activeStatus.tone }}>{activeStatus.text}</span>
            </div>

            <div className="strip-external-actions">
              <button
                type="button"
                className={`cull-toggle-btn mono ${!activeFrame.selected_for_print ? "culled" : ""}`}
                onClick={() => {
                  playMechanicalSound("switch");
                  void onToggleSelection(activeFrame);
                }}
              >
                {activeFrame.selected_for_print ? "CULL" : "RESTORE"}
              </button>

              <button
                type="button"
                className="btn btn-primary btn-sm mono"
                onClick={() => {
                  playMechanicalSound("switch");
                  onOpenLoupe(activeFrame);
                }}
              >
                <ZoomIn size={14} strokeWidth={1.5} />
                <span>10×</span>
              </button>

              {activeFrame.print_url && (
                <button
                  type="button"
                  className="btn btn-sm mono"
                  onClick={() => {
                    playMechanicalSound("switch");
                    onSaveFrame(activeFrame, "none");
                  }}
                >
                  <Share size={14} strokeWidth={1.5} />
                  <span>SAVE</span>
                </button>
              )}
            </div>
          </div>
        );
      })()}
    </div>
  );
}
