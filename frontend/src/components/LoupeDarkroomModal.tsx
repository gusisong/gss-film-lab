import { CSSProperties, PointerEvent as ReactPointerEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Flame,
  RotateCcw,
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
  ExposureRating,
  FrameRecord,
  PROCESS_MODE_OPTIONS,
  ProcessMode,
  STOCK_CATALOG,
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
          const isHalf = !isInt && Math.abs((t * 2) - Math.round(t * 2)) < 0.01;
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

  const activeStockMeta = getStockMeta(draft.stock);
  const activeRatingNote =
    EXPOSURE_RATING_OPTIONS.find((o) => o.id === draft.exposure_rating)?.note ?? "";
  const activeProcessNote =
    PROCESS_MODE_OPTIONS.find((o) => o.id === draft.process_mode)?.note ?? "";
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

  const handleSaveOrShare = async () => {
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

      if (!isDemoMode && typeof navigator.share === "function") {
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
      {/* Left: 10x Loupe Stage */}
      <div className="loupe-stage">
        <div className="loupe-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <span className="mono frame-num">{frame.frame_number}</span>
            <span className="mono" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              {frame.original_filename} · {frame.camera_model} · {frame.lens_model}
            </span>
            <span className="mono" style={{ fontSize: "12px", color: "var(--text-muted)" }}>
              {frame.aperture} · {frame.shutter_speed} · ISO {frame.iso}
            </span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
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
              title="切换 10x 放大检视 (双击图片)"
            >
              {zoom > 1 ? <ZoomOut size={14} /> : <ZoomIn size={14} />}
              <span className="mono">{zoom > 1 ? "1x" : "2.5x"}</span>
            </button>
            <button
              type="button"
              className={`cull-toggle-btn ${!frame.selected_for_print ? "culled" : ""}`}
              onClick={() => void onToggleSelection(frame)}
              title="红蜡笔挑片开关 (快捷键 X)"
            >
              {frame.selected_for_print ? "已选精冲" : "红蜡笔跳过"}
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
              {comparingOriginal ? "正在显示上一版原样" : "按住对比原样"}
            </button>
          )}
          {(isReproofing || isPrinting) && (
            <DevelopingOverlay
              message={
                isPrinting
                  ? `水洗定影归档中 · 精冲 24MP ${activeStockMeta.displayName} + ExifTool 回写...`
                  : `入罐显影（${activeStockMeta.processLabel}）· 光谱乳剂模拟 ${activeStockMeta.displayName}...`
              }
            />
          )}
        </div>
      </div>

      {/* Right: Strictly Locked 5 Physical Darkroom Controls (ADR-005 + Capability Matrix) */}
      <aside className="loupe-drawer">
        <div className="loupe-drawer-scroll">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "14px", fontWeight: 600 }}>物理暗房工作台（5 项）</div>
              <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                {rawPurged
                  ? "原片已清理 · 仅可浏览与导出终稿"
                  : "改参零算力消耗 · 仅点击「重新出样」送云端"}
              </div>
            </div>
            {hasPendingChanges && !rawPurged && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDraft(normalizeDarkroomParams(frame.params))}
                title="还原为当前小样参数"
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>

          {/* 1. Stock (12 locked stocks) */}
          <div className="control-block">
            <div className="control-label">
              <span>1. 胶卷型号（12 款锁定）</span>
              <span className="mono" style={{ fontSize: "11px", color: "var(--accent-safelight-bright)" }}>
                {activeStockMeta.processLabel}
              </span>
            </div>
            <div className="stock-selector-grid">
              {STOCK_CATALOG.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  disabled={rawPurged}
                  className={`stock-chip ${draft.stock === s.id ? "selected" : ""}`}
                  onClick={() => setDraft((prev) => normalizeDarkroomParams({ ...prev, stock: s.id }))}
                >
                  <span className="stock-dot" style={{ background: s.badgeVar }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {s.shortName}
                  </span>
                </button>
              ))}
            </div>
            <div className="control-note">{activeStockMeta.shortNote}</div>
          </div>

          {/* 2. Exposure Rating (capability-gated) */}
          {activeStockMeta.supportsOverexposureRating ? (
            <div className="control-block" data-testid="exposure-rating-control">
              <div className="control-label">
                <span>2. 曝光定调（过曝拉回）</span>
              </div>
              <SegmentedDetentControl<ExposureRating>
                options={EXPOSURE_RATING_OPTIONS}
                value={draft.exposure_rating}
                disabled={rawPurged}
                onChange={(next) => setDraft((prev) => ({ ...prev, exposure_rating: next }))}
              />
              <div className="control-note">{activeRatingNote}</div>
            </div>
          ) : (
            <div className="control-block">
              <div className="control-label">
                <span>2. 曝光定调</span>
                <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  反转片锁定 Box
                </span>
              </div>
              <div className="control-note">彩色反转片宽容度窄，按标准额定感光度（Box）直冲正片</div>
            </div>
          )}

          {/* 3. Process Mode (capability-gated) */}
          {activeStockMeta.supportsPushProcess ? (
            <div className="control-block" data-testid="process-mode-control">
              <div className="control-label">
                <span>3. 冲洗工艺（{activeStockMeta.processLabel}）</span>
              </div>
              <SegmentedDetentControl<ProcessMode>
                options={PROCESS_MODE_OPTIONS}
                value={draft.process_mode}
                disabled={rawPurged}
                onChange={(next) => setDraft((prev) => ({ ...prev, process_mode: next }))}
              />
              <div className="control-note">{activeProcessNote}</div>
            </div>
          ) : (
            <div className="control-block">
              <div className="control-label">
                <span>3. 冲洗工艺</span>
                <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  标准 E-6
                </span>
              </div>
              <div className="control-note">反转片锁定标准 E-6 首显与彩显，保留 D50 透射质感</div>
            </div>
          )}

          {/* 4. Lens Front Filters (Diffusion + capability-gated Color Temp) */}
          <div className="control-block">
            <div className="control-label">
              <span>4. 镜头前置滤镜</span>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
              <div>
                <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "4px" }}>
                  光学柔光镜（Black Pro-Mist）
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
                <div className="control-note">{activeDiffusionNote}</div>
              </div>

              {activeStockMeta.supportsColorTempFilter ? (
                <div data-testid="color-temp-control">
                  <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "4px" }}>
                    色温转换滤镜（相对 As-Shot 光学偏移）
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
                  <div className="control-note">{activeColorTempNote}</div>
                </div>
              ) : (
                <div className="control-note">黑白负片 v1.0 暂不开放光学色温转换镜</div>
              )}
            </div>
          </div>

          {/* 5. Print Exposure Compensation EV (Mechanical Vernier Dial) */}
          <div className="control-block">
            <div className="control-label">
              <span>5. 成片曝光补偿（EV）</span>
              <span className="mono" style={{ color: "var(--accent-safelight-bright)" }}>
                {draft.exposure_ev > 0 ? `+${draft.exposure_ev.toFixed(1)}` : draft.exposure_ev.toFixed(1)} EV
              </span>
            </div>
            <VernierEvDial
              value={draft.exposure_ev}
              disabled={rawPurged}
              onChange={(ev) => setDraft((prev) => ({ ...prev, exposure_ev: ev }))}
            />
            <div className="control-note">拖拽/点击机械刻度调节（双击归零 · 仅微调测光偏差）</div>
          </div>

          {/* Decoupled 35mm border export toggle */}
          <div className="control-block">
            <div className="control-label">
              <span>导出版式（零算力静态读取）</span>
              <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                {frame.border_35mm_status === "ready" ? "35mm 已预合成" : "纯净母版"}
              </span>
            </div>
            <SegmentedDetentControl<BorderMode>
              options={[
                { id: "35mm", label: "带 135 齿孔边条" },
                { id: "none", label: "无齿孔纯净全画幅" },
              ]}
              value={borderMode}
              onChange={setBorderMode}
            />
          </div>

          {/* Read-only EXIF & Recipe traceability card */}
          <div
            style={{
              padding: "10px 12px",
              borderRadius: "var(--radius-sm)",
              background: "var(--bg-canvas)",
              border: "1px solid var(--border-subtle)",
              fontSize: "11px",
              color: "var(--text-muted)",
            }}
          >
            <div style={{ color: "var(--text-secondary)", marginBottom: "4px", fontWeight: 500 }}>
              EXIF &amp; 伴生配方（只读）
            </div>
            <div className="mono">
              {frame.width}×{frame.height} · sRGB ICC · 36.0mm · Gen #{frame.render_generation}
            </div>
            <div className="mono">
              {frame.original_filename.replace(/\.dng$/i, "")}_{frame.params.stock}.recipe.json
            </div>
          </div>
        </div>

        {/* Drawer Footer */}
        <div className="loupe-drawer-footer">
          <button
            type="button"
            className="btn btn-primary"
            disabled={rawPurged || !hasPendingChanges || isReproofing || isPrinting}
            onClick={() => void handleReproofClick()}
          >
            <Sparkles size={14} />
            {rawPurged
              ? "原片已清理 · 不可重出样"
              : isReproofing
                ? "正在重新出样..."
                : hasPendingChanges
                  ? "重新出样（1200px）"
                  : "参数未修改（零算力消耗）"}
          </button>

          <div style={{ display: "flex", gap: "8px" }}>
            <button
              type="button"
              className="btn"
              style={{ flex: 1 }}
              disabled={rawPurged || isReproofing || isPrinting}
              onClick={() => void handlePrintClick()}
            >
              <Flame size={14} />
              {frame.print_dirty
                ? "重冲此张 24MP"
                : frame.status === "print_ready"
                  ? "重新精冲 24MP"
                  : "精冲此张 24MP"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={isSaving || !displayImgUrl}
              onClick={() => void handleSaveOrShare()}
              title="保存 / 分享到相册"
            >
              <Download size={14} />
              {isSaving ? "准备中..." : "存相册"}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
