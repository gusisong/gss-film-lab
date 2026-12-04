import { CSSProperties, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Flame,
  RotateCcw,
  Share,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  BorderMode,
  COLOR_TEMP_FILTER_OPTIONS,
  ColorTempFilterId,
  DIFFUSION_FILTER_OPTIONS,
  DarkroomParams,
  DiffusionFilterId,
  EXPOSURE_RATING_OPTIONS,
  FrameRecord,
  PROCESS_MODE_OPTIONS,
  getStockMeta,
  normalizeDarkroomParams,
} from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { DevelopingOverlay } from "./DevelopingOverlay";

interface LoupeDarkroomModalProps {
  frames: FrameRecord[];
  activeIndex: number;
  rawPurged: boolean;
  isDemoMode: boolean;
  onSelectIndex: (idx: number) => void;
  onClose: () => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onReproof: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onPrintFrame: (frame: FrameRecord) => Promise<void>;
}

function paramsEqual(a: DarkroomParams, b: DarkroomParams): boolean {
  const na = normalizeDarkroomParams(a);
  const nb = normalizeDarkroomParams(b);
  return (
    na.stock === nb.stock &&
    na.exposure_rating === nb.exposure_rating &&
    na.process_mode === nb.process_mode &&
    na.lens_filter.diffusion === nb.lens_filter.diffusion &&
    na.lens_filter.color_temp === nb.lens_filter.color_temp &&
    Math.abs(na.exposure_ev - nb.exposure_ev) < 1e-4
  );
}

interface SegOption<T extends string> {
  id: T;
  label: string;
}

function SegmentedDetentControl<T extends string>({
  options,
  value,
  disabled,
  onChange,
}: {
  options: readonly SegOption<T>[];
  value: T;
  disabled?: boolean;
  onChange: (next: T) => void;
}) {
  const activeIdx = Math.max(
    0,
    options.findIndex((opt) => opt.id === value)
  );
  const style = {
    "--seg-count": options.length,
    "--seg-index": activeIdx,
  } as CSSProperties;

  return (
    <div className="segmented-row" style={style}>
      <span className="seg-thumb" aria-hidden="true" />
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          disabled={disabled}
          className={`seg-btn ${value === opt.id ? "active" : ""}`}
          onClick={() => onChange(opt.id)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

const EV_TICKS = Array.from({ length: 41 }, (_, idx) => Number((-2.0 + idx * 0.1).toFixed(1)));

function VernierEvDial({
  value,
  disabled,
  onChange,
}: {
  value: number;
  disabled?: boolean;
  onChange: (ev: number) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<number>(0);

  const clampStep = (raw: number) => {
    const clamped = Math.max(-2.0, Math.min(2.0, raw));
    return Number((Math.round(clamped * 10) / 10).toFixed(1));
  };

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onChange(clampStep(-2.0 + ratio * 4.0));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    const now = performance.now();
    if (now - lastTapRef.current < 280) {
      onChange(0);
      lastTapRef.current = 0;
      return;
    }
    lastTapRef.current = now;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    updateFromClientX(e.clientX);
  };

  const pct = ((value + 2.0) / 4.0) * 100;

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="曝光补偿 EV"
      aria-valuemin={-2}
      aria-valuemax={2}
      aria-valuenow={value}
      className={`ev-vernier-dial ${disabled ? "is-disabled" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onDoubleClick={() => {
        if (!disabled) onChange(0);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onChange(clampStep(value - 0.1));
        } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onChange(clampStep(value + 0.1));
        } else if (e.key === "0" || e.key === "Home") {
          e.preventDefault();
          onChange(0);
        }
      }}
      title="拖拽或点击刻度调节 EV · 双击归零"
    >
      <div className="ev-vernier-zero-notch" aria-hidden="true" />
      <div className="ev-vernier-ticks" aria-hidden="true">
        {EV_TICKS.map((t) => {
          const isInt = Math.abs(t - Math.round(t)) < 0.01;
          const isHalf = !isInt && Math.abs(t * 2 - Math.round(t * 2)) < 0.01;
          return (
            <span
              key={t}
              className={`ev-tick ${isInt ? "major" : isHalf ? "half" : "minor"} ${
                t === 0 ? "zero" : ""
              }`}
            />
          );
        })}
      </div>
      <div className="ev-vernier-labels mono" aria-hidden="true">
        <span>-2</span>
        <span>-1</span>
        <span className="zero-label">0</span>
        <span>+1</span>
        <span>+2</span>
      </div>
      <div className="ev-vernier-needle" style={{ left: `${pct}%` }} aria-hidden="true" />
    </div>
  );
}

export function LoupeDarkroomModal({
  frames,
  activeIndex,
  rawPurged,
  isDemoMode,
  onSelectIndex,
  onClose,
  onToggleSelection,
  onReproof,
  onPrintFrame,
}: LoupeDarkroomModalProps) {
  const frame = frames[activeIndex];
  const [draft, setDraft] = useState<DarkroomParams>(() => normalizeDarkroomParams(frame.params));
  const [borderMode, setBorderMode] = useState<BorderMode>("35mm");
  const [isReproofing, setIsReproofing] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [prevContactMap, setPrevContactMap] = useState<Record<string, string>>({});
  const lastSeenContactRef = useRef<Record<string, string>>({});
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);

  useEffect(() => {
    setDraft(normalizeDarkroomParams(frame.params));
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setComparingOriginal(false);
  }, [frame.id, frame.params]);

  useEffect(() => {
    const cur = frame.contact_url;
    if (!cur) return;
    const prevSeen = lastSeenContactRef.current[frame.id];
    if (prevSeen && prevSeen !== cur) {
      setPrevContactMap((m) => ({ ...m, [frame.id]: prevSeen }));
    }
    lastSeenContactRef.current[frame.id] = cur;
  }, [frame.id, frame.contact_url]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && activeIndex > 0) onSelectIndex(activeIndex - 1);
      if (e.key === "ArrowRight" && activeIndex < frames.length - 1) {
        onSelectIndex(activeIndex + 1);
      }
      if (e.key.toLowerCase() === "x") {
        void onToggleSelection(frame);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, frame, frames.length, onClose, onSelectIndex, onToggleSelection]);

  const hasPendingChanges = useMemo(
    () => !paramsEqual(draft, frame.params),
    [draft, frame.params]
  );

  const rollStockMeta = getStockMeta(frame.params.stock);
  const ratingLabel =
    EXPOSURE_RATING_OPTIONS.find((o) => o.id === frame.params.exposure_rating)?.label ?? "Box";
  const processLabel =
    PROCESS_MODE_OPTIONS.find((o) => o.id === frame.params.process_mode)?.label ??
    rollStockMeta.processLabel;
  const activeDiffusionNote =
    DIFFUSION_FILTER_OPTIONS.find((o) => o.id === draft.lens_filter.diffusion)?.note ?? "";
  const activeColorTempNote =
    COLOR_TEMP_FILTER_OPTIONS.find((o) => o.id === draft.lens_filter.color_temp)?.note ?? "";

  const handleReproofClick = async () => {
    if (rawPurged) return;
    setIsReproofing(true);
    try {
      await onReproof(frame, normalizeDarkroomParams(draft));
    } finally {
      setIsReproofing(false);
    }
  };

  const handlePrintClick = async () => {
    if (rawPurged) return;
    setIsPrinting(true);
    try {
      await onPrintFrame(frame);
    } finally {
      setIsPrinting(false);
    }
  };

  const handleSaveToPhotos = async () => {
    setIsSaving(true);
    try {
      const baseUrl = frame.print_url ?? frame.contact_url ?? frame.latent_url ?? "";
      if (!baseUrl) return;
      const targetUrl =
        !isDemoMode && frame.print_url
          ? `/api/v1/frames/${encodeURIComponent(frame.id)}/print?border=${borderMode}&v=${frame.render_generation}`
          : baseUrl;
      const stem = frame.original_filename.replace(/\.dng$/i, "");
      const filename = `${stem}_${frame.params.stock}${borderMode === "35mm" ? "_35mm" : ""}.jpg`;

      if (typeof navigator.share === "function") {
        const resp = await fetch(targetUrl, { credentials: "include" });
        if (resp.ok) {
          const blob = await resp.blob();
          const file = new File([blob], filename, { type: "image/jpeg" });
          const nav = navigator as Navigator & {
            canShare?: (data: ShareData) => boolean;
          };
          if (!nav.canShare || nav.canShare({ files: [file] })) {
            await navigator.share({ files: [file], title: filename });
            return;
          }
        }
      }

      const link = document.createElement("a");
      link.href = targetUrl;
      link.download = filename;
      link.click();
    } finally {
      setIsSaving(false);
    }
  };

  const prevContactUrl = prevContactMap[frame.id] ?? null;
  const activeUrl = frame.contact_url ?? frame.latent_url ?? "";
  const displayImgUrl = comparingOriginal && prevContactUrl ? prevContactUrl : activeUrl;

  return (
    <div className="loupe-backdrop" role="dialog" aria-modal="true" aria-label="10x 暗房观片放大镜">
      {/* Left: 10x Loupe Stage (#161618 neutral anti-OLED matte surround) */}
      <div className="loupe-stage">
        <div className="loupe-topbar">
          <div className="loupe-frame-meta mono">
            <span className="frame-num">{frame.frame_number}</span>
            <span>·</span>
            <span>
              {frame.aperture} · {frame.shutter_speed} · ISO {frame.iso}
            </span>
          </div>

          <div className="loupe-top-actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={activeIndex <= 0}
              onClick={() => onSelectIndex(activeIndex - 1)}
              title="上一张 (←)"
            >
              <ChevronLeft size={14} />
            </button>
            <span className="mono" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              {activeIndex + 1}/{frames.length}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={activeIndex >= frames.length - 1}
              onClick={() => onSelectIndex(activeIndex + 1)}
              title="下一张 (→)"
            >
              <ChevronRight size={14} />
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setZoom((z) => (z > 1 ? 1 : 2.5));
                setPan({ x: 0, y: 0 });
              }}
              title="切换放大检视 (双击图片)"
            >
              {zoom > 1 ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
            </button>
            <button
              type="button"
              className={`cull-toggle-btn ${!frame.selected_for_print ? "culled" : ""}`}
              onClick={() => void onToggleSelection(frame)}
              title="红蜡笔挑片 (快捷键 X)"
            >
              {frame.selected_for_print ? "保留" : "跳过"}
            </button>
            <button type="button" className="btn btn-sm" onClick={onClose} title="关闭 (Esc)">
              <X size={14} />
            </button>
          </div>
        </div>

        <div
          className="loupe-viewport"
          onDoubleClick={() => {
            setZoom((z) => (z > 1 ? 1 : 2.5));
            setPan({ x: 0, y: 0 });
          }}
          onPointerDown={(e) => {
            if (zoom <= 1) return;
            dragRef.current = { x: e.clientX, y: e.clientY, startX: pan.x, startY: pan.y };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            setPan({
              x: dragRef.current.startX + (e.clientX - dragRef.current.x),
              y: dragRef.current.startY + (e.clientY - dragRef.current.y),
            });
          }}
          onPointerUp={() => {
            dragRef.current = null;
          }}
        >
          {displayImgUrl && (
            <img
              src={displayImgUrl}
              alt={frame.original_filename}
              className="loupe-img"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                cursor: zoom > 1 ? "grab" : "zoom-in",
                opacity: frame.selected_for_print ? 1 : 0.35,
                filter: frame.selected_for_print ? undefined : "saturate(0.2)",
              }}
              draggable={false}
            />
          )}
          {!frame.selected_for_print && <ChinaRedSlash />}
          {prevContactUrl && (
            <button
              type="button"
              className={`compare-original-pill mono ${comparingOriginal ? "is-holding" : ""}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                setComparingOriginal(true);
              }}
              onPointerUp={() => setComparingOriginal(false)}
              onPointerLeave={() => setComparingOriginal(false)}
              onPointerCancel={() => setComparingOriginal(false)}
            >
              {comparingOriginal ? "正在显示上一版" : "按住对比原样"}
            </button>
          )}
          {(isReproofing || isPrinting) && (
            <DevelopingOverlay
              message={
                isPrinting
                  ? `精冲 24MP ${rollStockMeta.shortName} · ExifTool 归档...`
                  : `放大机重新出样 · ${rollStockMeta.shortName}...`
              }
            />
          )}
        </div>
      </div>

      {/* Right: Physical-Roll Enlarger Bench (EV + Lens Filters ONLY; Stock/Process locked per roll) */}
      <aside className="loupe-drawer">
        <div className="loupe-drawer-scroll">
          {/* Read-only Roll Engraving */}
          <div className="roll-engraving-bar">
            <div>
              <div className="mono" style={{ fontSize: "12px", color: "var(--text-primary)" }}>
                {rollStockMeta.shortName.toUpperCase()} · {rollStockMeta.processLabel}
              </div>
              <div className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                {ratingLabel} · {processLabel} · 36.0mm
              </div>
            </div>
            {hasPendingChanges && !rawPurged && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDraft(normalizeDarkroomParams(frame.params))}
                title="还原参数"
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>

          {/* 1. Enlarger Exposure Compensation EV (Mechanical Vernier Dial) */}
          <div className="control-block">
            <div className="control-label">
              <span>放大机曝光补偿（EV）</span>
              <span className="mono" style={{ color: "var(--accent-safelight-bright)" }}>
                {draft.exposure_ev > 0 ? `+${draft.exposure_ev.toFixed(1)}` : draft.exposure_ev.toFixed(1)} EV
              </span>
            </div>
            <VernierEvDial
              value={draft.exposure_ev}
              disabled={rawPurged}
              onChange={(ev) => setDraft((prev) => ({ ...prev, exposure_ev: ev }))}
            />
            <div className="control-note">左右滑动刻度 · 双击归零</div>
          </div>

          {/* 2. Lens Front Filters (Diffusion + capability-gated Color Temp) */}
          <div className="control-block">
            <div className="control-label">
              <span>镜头前置滤镜</span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div>
                <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "5px" }}>
                  黑柔镜（Black Pro-Mist）
                </div>
                <SegmentedDetentControl<DiffusionFilterId>
                  options={DIFFUSION_FILTER_OPTIONS}
                  value={draft.lens_filter.diffusion}
                  disabled={rawPurged}
                  onChange={(next) =>
                    setDraft((prev) => ({
                      ...prev,
                      lens_filter: { ...prev.lens_filter, diffusion: next },
                    }))
                  }
                />
                {activeDiffusionNote && <div className="control-note">{activeDiffusionNote}</div>}
              </div>

              {rollStockMeta.supportsColorTempFilter && (
                <div data-testid="color-temp-control">
                  <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "5px" }}>
                    色温转换滤镜
                  </div>
                  <SegmentedDetentControl<ColorTempFilterId>
                    options={COLOR_TEMP_FILTER_OPTIONS.map((opt) => ({
                      id: opt.id,
                      label: opt.id === "none" ? "无" : opt.label,
                    }))}
                    value={draft.lens_filter.color_temp}
                    disabled={rawPurged}
                    onChange={(next) =>
                      setDraft((prev) => ({
                        ...prev,
                        lens_filter: { ...prev.lens_filter, color_temp: next },
                      }))
                    }
                  />
                  {activeColorTempNote && <div className="control-note">{activeColorTempNote}</div>}
                </div>
              )}
            </div>
          </div>

          {/* Export Border Switch (for 24MP print saved to Apple Photos) */}
          {frame.print_url && (
            <div className="control-block">
              <div className="control-label">
                <span>相册导出版式</span>
              </div>
              <SegmentedDetentControl<BorderMode>
                options={[
                  { id: "35mm", label: "35mm 齿孔版" },
                  { id: "none", label: "纯净全画幅" },
                ]}
                value={borderMode}
                onChange={setBorderMode}
              />
            </div>
          )}

          {/* Subtle EXIF Readout */}
          <div className="loupe-exif-footnote mono">
            {frame.camera_model} · {frame.lens_model} · {frame.width}×{frame.height} · sRGB
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="loupe-drawer-footer">
          {!rawPurged && hasPendingChanges && (
            <button
              type="button"
              className="btn btn-primary"
              disabled={isReproofing || isPrinting}
              onClick={() => void handleReproofClick()}
            >
              <Sparkles size={14} />
              <span>{isReproofing ? "出样中..." : "重新出样（1200px）"}</span>
            </button>
          )}

          <div style={{ display: "flex", gap: "8px" }}>
            {!rawPurged && (
              <button
                type="button"
                className={`btn ${!hasPendingChanges && !frame.print_url ? "btn-primary" : ""}`}
                style={{ flex: 1 }}
                disabled={isReproofing || isPrinting}
                onClick={() => void handlePrintClick()}
              >
                <Flame size={14} />
                <span>
                  {frame.print_dirty
                    ? "重冲 24MP"
                    : frame.status === "print_ready"
                      ? "重冲 24MP"
                      : "精冲 24MP"}
                </span>
              </button>
            )}

            {frame.print_url && (
              <button
                type="button"
                className="btn btn-primary"
                style={{ flex: 1 }}
                disabled={isSaving || !displayImgUrl}
                onClick={() => void handleSaveToPhotos()}
              >
                <Share size={14} />
                <span>{isSaving ? "准备中..." : "存至相册"}</span>
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
