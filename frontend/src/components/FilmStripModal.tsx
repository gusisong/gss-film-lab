import { useEffect, useRef, useState } from "react";
import { Share, X, ZoomIn } from "lucide-react";
import { BorderMode, FrameRecord, getStockMeta } from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { DevelopingOverlay } from "./DevelopingOverlay";

interface FilmStripModalProps {
  frames: FrameRecord[];
  stripIndex: number;
  totalStrips: number;
  onSelectStrip: (idx: number) => void;
  onOpenLoupe: (globalFrameIndex: number) => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onSaveFrame: (frame: FrameRecord, border: BorderMode) => void;
  onClose: () => void;
}

function frameStatusText(frame: FrameRecord): { text: string; tone: string } {
  if (frame.status === "latent_ready") {
    return { text: "安全灯潜影", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.status === "contact_queued" || frame.status === "print_queued") {
    return { text: "显影中", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.print_dirty || frame.status === "print_dirty") {
    return { text: "小样已改 · 需重冲", tone: "var(--accent-safelight-bright)" };
  }
  if (frame.status === "print_ready") {
    return { text: "24MP 已精冲", tone: "var(--state-ready)" };
  }
  if (frame.status === "failed" || frame.status === "halted") {
    return { text: "中断", tone: "var(--accent-china-red)" };
  }
  return { text: "1200px 小样", tone: "var(--text-secondary)" };
}

export function FilmStripModal({
  frames,
  stripIndex,
  totalStrips,
  onSelectStrip,
  onOpenLoupe,
  onToggleSelection,
  onSaveFrame,
  onClose,
}: FilmStripModalProps) {
  const stripStart = stripIndex * 6;
  const stripFrames = frames.slice(stripStart, stripStart + 6);
  const firstMeta = stripFrames[0] ? getStockMeta(stripFrames[0].params.stock) : null;
  const isSlide = firstMeta?.category === "positive";

  const [activeOffset, setActiveOffset] = useState(0);
  const [borderMode] = useState<BorderMode>("35mm");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const frameRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    setActiveOffset(0);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ left: 0, behavior: "auto" });
    }
  }, [stripIndex]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowUp" && stripIndex > 0) onSelectStrip(stripIndex - 1);
      if (e.key === "ArrowDown" && stripIndex < totalStrips - 1) onSelectStrip(stripIndex + 1);
      if (e.key === "ArrowLeft" && activeOffset > 0) {
        const next = activeOffset - 1;
        setActiveOffset(next);
        frameRefs.current[next]?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
      if (e.key === "ArrowRight" && activeOffset < stripFrames.length - 1) {
        const next = activeOffset + 1;
        setActiveOffset(next);
        frameRefs.current[next]?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeOffset, onClose, onSelectStrip, stripFrames.length, stripIndex, totalStrips]);

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container || stripFrames.length === 0) return;
    const centerX = container.scrollLeft + container.clientWidth / 2;
    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    frameRefs.current.forEach((el, idx) => {
      if (!el || idx >= stripFrames.length) return;
      const elCenter = el.offsetLeft + el.offsetWidth / 2;
      const dist = Math.abs(centerX - elCenter);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = idx;
      }
    });
    setActiveOffset(bestIdx);
  };

  const activeFrame = stripFrames[Math.min(activeOffset, Math.max(0, stripFrames.length - 1))];
  const activeGlobalIndex = stripStart + Math.min(activeOffset, Math.max(0, stripFrames.length - 1));
  const activeStatus = activeFrame ? frameStatusText(activeFrame) : null;

  return (
    <div
      className="strip-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`胶片条检视 STRIP ${stripIndex + 1}/${totalStrips}`}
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

        <button type="button" className="btn btn-sm" onClick={onClose} aria-label="返回底片袋">
          <X size={14} />
          <span>返回</span>
        </button>
      </div>

      {/* Top Spotlight Rail: ▲ STRIP */}
      {totalStrips > 1 && (
        <div className="strip-rail-bar">
          <button
            type="button"
            className="strip-rail-btn mono"
            disabled={stripIndex <= 0}
            onClick={() => onSelectStrip(stripIndex - 1)}
            aria-label="上一条胶片带"
          >
            ▲ STRIP {stripIndex > 0 ? `${stripIndex}/${totalStrips}` : "—"}
          </button>
        </div>
      )}

      {/* Seamless Authentic 35mm Celluloid Film Strip (ZERO text/buttons/pills inside) */}
      <div className="strip-scroll-stage" ref={scrollRef} onScroll={handleScroll}>
        <div className={`celluloid-strip ${isSlide ? "is-slide" : "is-negative"}`}>
          {stripFrames.map((frame, offset) => {
            const isCulled = !frame.selected_for_print;
            const imgUrl = frame.contact_url ?? frame.latent_url ?? "";
            const isQueued =
              frame.status === "contact_queued" || frame.status === "print_queued";
            const stockEdge = getStockMeta(frame.params.stock).edgeMark;
            const isFocused = offset === activeOffset;

            return (
              <div
                key={frame.id}
                className={`celluloid-frame-bay ${isFocused ? "is-focused" : ""}`}
              >
                {/* Top Outer Rabbet: Stock Edge Mark + 8 Authentic KS Sprocket Holes */}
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

                {/* Pure 3:2 Photograph (Zero overlays except China-Red slash or developing pulse) */}
                <button
                  ref={(el) => {
                    frameRefs.current[offset] = el;
                  }}
                  type="button"
                  className={`celluloid-picture-window ${isCulled ? "culled" : ""}`}
                  onClick={() => {
                    if (offset === activeOffset) {
                      onOpenLoupe(stripStart + offset);
                    } else {
                      setActiveOffset(offset);
                      frameRefs.current[offset]?.scrollIntoView({
                        behavior: "smooth",
                        inline: "center",
                        block: "nearest",
                      });
                    }
                  }}
                  aria-label={`底片 ${frame.frame_number}`}
                >
                  {imgUrl ? (
                    <img
                      src={imgUrl}
                      alt={frame.original_filename}
                      className="celluloid-photo"
                      draggable={false}
                    />
                  ) : null}
                  {isCulled && <ChinaRedSlash />}
                  {isQueued && (
                    <DevelopingOverlay
                      message={`${getStockMeta(frame.params.stock).processLabel} 显影中...`}
                    />
                  )}
                </button>

                {/* Bottom Outer Rabbet: 8 Authentic KS Sprocket Holes + Frame Number */}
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

      {/* Bottom Spotlight Rail: ▼ STRIP */}
      {totalStrips > 1 && (
        <div className="strip-rail-bar">
          <button
            type="button"
            className="strip-rail-btn mono"
            disabled={stripIndex >= totalStrips - 1}
            onClick={() => onSelectStrip(stripIndex + 1)}
            aria-label="下一条胶片带"
          >
            ▼ STRIP {stripIndex < totalStrips - 1 ? `${stripIndex + 2}/${totalStrips}` : "—"}
          </button>
        </div>
      )}

      {/* External Active-Frame Metadata & Thumb-Zone Dock (Outside Film Strip) */}
      {activeFrame && activeStatus && (
        <div className="strip-external-dock">
          <div className="strip-external-exif mono">
            <span className="frame-num">{activeFrame.frame_number}</span>
            <span>·</span>
            <span>
              {activeFrame.aperture} · {activeFrame.shutter_speed} · ISO {activeFrame.iso}
            </span>
            <span>·</span>
            <span style={{ color: activeStatus.tone }}>{activeStatus.text}</span>
          </div>

          <div className="strip-external-actions">
            <button
              type="button"
              className={`cull-toggle-btn ${!activeFrame.selected_for_print ? "culled" : ""}`}
              onClick={() => void onToggleSelection(activeFrame)}
            >
              {activeFrame.selected_for_print ? "红蜡笔划除" : "取消划除"}
            </button>

            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenLoupe(activeGlobalIndex)}
            >
              <ZoomIn size={14} />
              <span>放大检视</span>
            </button>

            {activeFrame.print_url && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onSaveFrame(activeFrame, borderMode)}
              >
                <Share size={14} />
                <span>存至相册</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
