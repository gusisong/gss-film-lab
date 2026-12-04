import { useEffect } from "react";
import { ZoomIn, X } from "lucide-react";
import { FrameRecord, getStockMeta } from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { DevelopingOverlay } from "./DevelopingOverlay";

interface FilmStripModalProps {
  frames: FrameRecord[];
  stripIndex: number;
  totalStrips: number;
  onSelectStrip: (idx: number) => void;
  onOpenLoupe: (globalFrameIndex: number) => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onClose: () => void;
}

function stripStatusBadge(frame: FrameRecord): { text: string; cls: string } {
  if (frame.status === "latent_ready") {
    return { text: "安全灯潜影", cls: "latent" };
  }
  if (frame.status === "contact_queued" || frame.status === "print_queued") {
    return { text: "显影中...", cls: "queued" };
  }
  if (frame.print_dirty || frame.status === "print_dirty") {
    return { text: "↻ 需重冲", cls: "dirty" };
  }
  if (frame.status === "print_ready") {
    return { text: "✓ 24MP 已精冲", cls: "ready" };
  }
  if (frame.status === "failed" || frame.status === "halted") {
    return { text: "! 中断", cls: "dirty" };
  }
  return { text: "1200px 小样", cls: "" };
}

export function FilmStripModal({
  frames,
  stripIndex,
  totalStrips,
  onSelectStrip,
  onOpenLoupe,
  onToggleSelection,
  onClose,
}: FilmStripModalProps) {
  const stripStart = stripIndex * 6;
  const stripFrames = frames.slice(stripStart, stripStart + 6);
  const firstMeta = stripFrames[0] ? getStockMeta(stripFrames[0].params.stock) : null;
  const isSlide = firstMeta?.category === "positive";

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowUp" && stripIndex > 0) onSelectStrip(stripIndex - 1);
      if (e.key === "ArrowDown" && stripIndex < totalStrips - 1) onSelectStrip(stripIndex + 1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, onSelectStrip, stripIndex, totalStrips]);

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
      <div className="strip-modal-topbar">
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <span className="mono strip-counter-pill">
            STRIP {stripIndex + 1}/{totalStrips}
          </span>
          {firstMeta && (
            <span className="mono" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              {firstMeta.edgeMark} · {firstMeta.processLabel}
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <button type="button" className="btn btn-sm" onClick={onClose} aria-label="返回 6×6 底片袋">
            <X size={14} />
            返回底片袋
          </button>
        </div>
      </div>

      {/* Top Spotlight Rail: ▲ STRIP */}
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

      {/* Authentic 35mm Strip Viewport with CSS Scroll-Snap */}
      <div className="strip-scroll-stage">
        <div className={`film-strip-ribbon ${isSlide ? "slide-strip" : "neg-strip"}`}>
          {/* Top ISO 1007 sprocket holes & edge markings */}
          <div className="sprocket-row" aria-hidden="true">
            {stripFrames.map((f) => (
              <div key={`${f.id}-top-perf`} className="sprocket-cell">
                <span className="edge-marking mono">{getStockMeta(f.params.stock).edgeMark}</span>
                <div className="sprocket-holes">
                  {Array.from({ length: 8 }).map((_, p) => (
                    <span key={p} className="sprocket-hole" />
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* 6-frame horizontal snap frames */}
          <div className="strip-frames-track">
            {stripFrames.map((frame, offset) => {
              const globalIdx = stripStart + offset;
              const isCulled = !frame.selected_for_print;
              const badge = stripStatusBadge(frame);
              const imgUrl = frame.contact_url ?? frame.latent_url ?? "";
              const isQueued =
                frame.status === "contact_queued" || frame.status === "print_queued";

              return (
                <article
                  key={frame.id}
                  className={`strip-frame-card ${isCulled ? "culled" : ""}`}
                >
                  <div className="strip-frame-head">
                    <span className="mono frame-num">{frame.frame_number}</span>
                    <span className={`status-pill ${badge.cls}`}>{badge.text}</span>
                    <button
                      type="button"
                      className={`cull-toggle-btn ${isCulled ? "culled" : ""}`}
                      onClick={() => void onToggleSelection(frame)}
                      aria-label={`红蜡笔挑片 ${frame.frame_number}`}
                    >
                      {isCulled ? "跳过" : "保留"}
                    </button>
                  </div>

                  <button
                    type="button"
                    className="strip-frame-media"
                    onClick={() => onOpenLoupe(globalIdx)}
                    title="进入 10× 观片放大镜与 5 项物理暗房台"
                  >
                    {imgUrl ? (
                      <img
                        src={imgUrl}
                        alt={frame.original_filename}
                        className="strip-frame-img"
                        draggable={false}
                      />
                    ) : null}
                    {isCulled && <ChinaRedSlash />}
                    {isQueued && (
                      <DevelopingOverlay
                        message={`显影槽处理中 · ${getStockMeta(frame.params.stock).shortName}`}
                      />
                    )}
                    <span className="strip-loupe-hint mono">
                      <ZoomIn size={12} /> 10×
                    </span>
                  </button>

                  <div className="strip-frame-foot mono">
                    <span>{frame.original_filename}</span>
                    <span>
                      {frame.aperture} · {frame.shutter_speed}
                    </span>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Bottom ISO 1007 sprocket holes & frame numbers */}
          <div className="sprocket-row" aria-hidden="true">
            {stripFrames.map((f) => (
              <div key={`${f.id}-bot-perf`} className="sprocket-cell">
                <div className="sprocket-holes">
                  {Array.from({ length: 8 }).map((_, p) => (
                    <span key={p} className="sprocket-hole" />
                  ))}
                </div>
                <span className="edge-marking mono">{f.frame_number}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Bottom Spotlight Rail: ▼ STRIP */}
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

      <div className="strip-modal-hint mono">
        左右滑动审视 6 帧 · 上下导轨切换 STRIP · 点击「保留 / 跳过」红蜡笔挑片 · 点击画面进入 10× 放大镜
      </div>
    </div>
  );
}
