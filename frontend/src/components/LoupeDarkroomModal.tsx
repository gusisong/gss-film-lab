import { useEffect, useMemo, useRef, useState } from "react";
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
  DarkroomParams,
  FrameRecord,
  GrainLevel,
  HalationLevel,
  PAPER_CATALOG,
  PaperId,
  STOCK_CATALOG,
  getStockMeta,
  isPositiveStock,
} from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { DevelopingOverlay } from "./DevelopingOverlay";

interface LoupeDarkroomModalProps {
  frames: FrameRecord[];
  activeIndex: number;
  onSelectIndex: (idx: number) => void;
  onClose: () => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onReproof: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onPrintFrame: (frame: FrameRecord) => Promise<void>;
}

function paramsEqual(a: DarkroomParams, b: DarkroomParams): boolean {
  return (
    a.stock === b.stock &&
    Math.abs(a.exposure_ev - b.exposure_ev) < 1e-4 &&
    Math.abs(a.temp_shift - b.temp_shift) < 1e-4 &&
    Math.abs(a.tint_shift - b.tint_shift) < 1e-4 &&
    a.halation === b.halation &&
    a.grain === b.grain &&
    a.paper === b.paper
  );
}

export function LoupeDarkroomModal({
  frames,
  activeIndex,
  onSelectIndex,
  onClose,
  onToggleSelection,
  onReproof,
  onPrintFrame,
}: LoupeDarkroomModalProps) {
  const frame = frames[activeIndex];
  const [draft, setDraft] = useState<DarkroomParams>(frame.params);
  const [isReproofing, setIsReproofing] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);

  useEffect(() => {
    setDraft({ ...frame.params });
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [frame.id, frame.params]);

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

  const isPositive = isPositiveStock(draft.stock);
  const activeStockMeta = getStockMeta(draft.stock);

  const handleReproofClick = async () => {
    setIsReproofing(true);
    try {
      await onReproof(frame, draft);
    } finally {
      setIsReproofing(false);
    }
  };

  const handlePrintClick = async () => {
    setIsPrinting(true);
    try {
      await onPrintFrame(frame);
    } finally {
      setIsPrinting(false);
    }
  };

  const handleDownloadDemo = () => {
    const src = frame.print_url ?? frame.contact_url;
    const link = document.createElement("a");
    link.href = src;
    link.download = `${frame.original_filename.replace(/\.dng$/i, "")}_${frame.params.stock}.jpg`;
    link.click();
  };

  return (
    <div className="loupe-backdrop" role="dialog" aria-modal="true" aria-label="10x 暗房观片放大镜">
      {/* Left: 10x Loupe Stage */}
      <div className="loupe-stage">
        <div className="loupe-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
            <span className="mono frame-num">{frame.frame_number}</span>
            <span className="mono" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              {frame.original_filename} · {frame.camera_model} · {frame.lens_model} ({frame.lens_code_6bit})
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
          <img
            src={frame.contact_url}
            alt={frame.original_filename}
            className="loupe-img"
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              cursor: zoom > 1 ? "grab" : "zoom-in",
              filter: frame.selected_for_print ? undefined : "grayscale(0.75) brightness(0.45)",
            }}
            draggable={false}
          />
          {!frame.selected_for_print && <ChinaRedSlash />}
          {(isReproofing || isPrinting) && (
            <DevelopingOverlay
              message={
                isPrinting
                  ? `正在精冲 24MP 成片 · ${activeStockMeta.displayName} + ExifTool 回写...`
                  : `正在送入显影罐 · 模拟 ${activeStockMeta.displayName} 染料层...`
              }
            />
          )}
        </div>
      </div>

      {/* Right: Strictly Locked 5-Param Darkroom Drawer (ADR-005) */}
      <aside className="loupe-drawer">
        <div className="loupe-drawer-scroll">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "14px", fontWeight: 600 }}>极简暗房参数（5 项）</div>
              <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                拖动滑块零算力消耗 · 仅点击「重新出样」送云端计算
              </div>
            </div>
            {hasPendingChanges && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDraft({ ...frame.params })}
                title="还原为当前小样参数"
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>

          {/* 1. Stock (6 locked stocks) */}
          <div className="control-block">
            <div className="control-label">
              <span>1. 更换胶卷（6 款物理定标）</span>
              <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                {isPositive ? "反转片 · D50" : "彩色负片"}
              </span>
            </div>
            <div className="stock-selector-grid">
              {STOCK_CATALOG.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className={`stock-chip ${draft.stock === s.id ? "selected" : ""}`}
                  onClick={() => setDraft((prev) => ({ ...prev, stock: s.id }))}
                >
                  <span className="stock-dot" style={{ background: s.badgeVar }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {s.shortName}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* 2. Exposure Compensation EV */}
          <div className="control-block">
            <div className="control-label">
              <span>2. 曝光补偿（EV）</span>
              <span className="mono" style={{ color: "var(--accent-safelight-bright)" }}>
                {draft.exposure_ev > 0 ? `+${draft.exposure_ev.toFixed(1)}` : draft.exposure_ev.toFixed(1)} EV
              </span>
            </div>
            <input
              type="range"
              className="darkroom-slider"
              aria-label="曝光补偿 EV"
              min={-2}
              max={2}
              step={0.1}
              value={draft.exposure_ev}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, exposure_ev: Number(e.target.value) }))
              }
            />
          </div>

          {/* 3. Enlarger Y/M Color Calibration */}
          <div className="control-block">
            <div className="control-label">
              <span>3. 暗房校色（冷暖 / 绿品）</span>
              <span className="mono">
                {draft.temp_shift > 0 ? `+${draft.temp_shift}` : draft.temp_shift} /{" "}
                {draft.tint_shift > 0 ? `+${draft.tint_shift}` : draft.tint_shift}
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <label style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                冷蓝 ← 冷暖（Y 滤色）→ 暖黄
                <input
                  type="range"
                  className="darkroom-slider"
                  aria-label="暗房冷暖校色"
                  min={-20}
                  max={20}
                  step={1}
                  value={draft.temp_shift}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, temp_shift: Number(e.target.value) }))
                  }
                />
              </label>
              <label style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                翠绿 ← 绿品（M 滤色）→ 品红
                <input
                  type="range"
                  className="darkroom-slider"
                  aria-label="暗房绿品校色"
                  min={-20}
                  max={20}
                  step={1}
                  value={draft.tint_shift}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, tint_shift: Number(e.target.value) }))
                  }
                />
              </label>
            </div>
          </div>

          {/* 4. Physical Flavor: Halation & Grain */}
          <div className="control-block">
            <div className="control-label">
              <span>4. 物理风味（光晕 / 银盐颗粒）</span>
              <span className="mono" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                默认 off / fine
              </span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
              <div>
                <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "4px" }}>
                  光晕（Halation）
                </div>
                <div className="segmented-row">
                  {(["off", "light", "standard"] as HalationLevel[]).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      className={`seg-btn ${draft.halation === lvl ? "active" : ""}`}
                      onClick={() => setDraft((prev) => ({ ...prev, halation: lvl }))}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div style={{ fontSize: "11px", color: "var(--text-muted)", marginBottom: "4px" }}>
                  颗粒（Grain · 36mm 等比）
                </div>
                <div className="segmented-row">
                  {(["off", "fine", "standard"] as GrainLevel[]).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      className={`seg-btn ${draft.grain === lvl ? "active" : ""}`}
                      onClick={() => setDraft((prev) => ({ ...prev, grain: lvl }))}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* 5. Print Paper (strictly hidden for reversal slide films) */}
          {!isPositive && (
            <div className="control-block" data-testid="paper-control">
              <div className="control-label">
                <span>5. 负片相纸 / 输出风格</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                {PAPER_CATALOG.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`stock-chip ${draft.paper === p.id ? "selected" : ""}`}
                    onClick={() => setDraft((prev) => ({ ...prev, paper: p.id as PaperId }))}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", width: "100%" }}>
                      <span>{p.displayName}</span>
                      <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{p.shortNote}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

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
              {frame.width}×{frame.height} · sRGB ICC · 36.0mm
            </div>
            <div className="mono">
              {frame.original_filename.replace(/\.dng$/i, "")}_{frame.params.stock}.recipe.json
            </div>
          </div>
        </div>

        {/* Drawer Footer: Explicit Reproof & 24MP Print */}
        <div className="loupe-drawer-footer">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!hasPendingChanges || isReproofing || isPrinting}
            onClick={() => void handleReproofClick()}
          >
            <Sparkles size={14} />
            {isReproofing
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
              disabled={isReproofing || isPrinting}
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
              onClick={handleDownloadDemo}
              title="保存当前样片/成片"
            >
              <Download size={14} />
              保存
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
