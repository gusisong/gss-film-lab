import { useState } from "react";
import {
  ArrowLeft,
  Download,
  Flame,
  Layers,
  ShieldAlert,
  Upload,
  X,
} from "lucide-react";
import {
  DarkroomParams,
  FrameRecord,
  PAPER_CATALOG,
  PaperId,
  RollDetail,
  STOCK_CATALOG,
  StockId,
  getStockMeta,
  isPositiveStock,
} from "../types/api";
import { ChinaRedSlash } from "../components/ChinaRedSlash";
import { DevelopingOverlay } from "../components/DevelopingOverlay";
import { LoupeDarkroomModal } from "../components/LoupeDarkroomModal";

interface RollWorkspacePageProps {
  roll: RollDetail;
  isDemoMode: boolean;
  onBack: () => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onReproofFrame: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onPrintFrame: (frame: FrameRecord) => Promise<void>;
  onApplyRollStock: (stock: StockId, paper: PaperId, scope: "all" | "unprinted") => Promise<void>;
  onPrintRoll: () => Promise<void>;
  onSimulateUpload: (rejectAsJpg?: boolean) => Promise<void>;
}

function statusPillLabel(f: FrameRecord): { text: string; cls: string } {
  if (f.print_dirty || f.status === "print_dirty") {
    return { text: "小样已改 · 需重冲", cls: "dirty" };
  }
  if (f.status === "print_ready") {
    return { text: "24MP 终稿就绪", cls: "ready" };
  }
  if (f.status === "contact_queued" || f.status === "print_queued") {
    return { text: "队列显影中", cls: "queued" };
  }
  return { text: "1200px 小样", cls: "" };
}

export function RollWorkspacePage({
  roll,
  isDemoMode,
  onBack,
  onToggleSelection,
  onReproofFrame,
  onPrintFrame,
  onApplyRollStock,
  onPrintRoll,
  onSimulateUpload,
}: RollWorkspacePageProps) {
  const [loupeIndex, setLoupeIndex] = useState<number | null>(null);
  const [showBatchStock, setShowBatchStock] = useState(false);
  const [batchStock, setBatchStock] = useState<StockId>(roll.default_stock);
  const [batchPaper, setBatchPaper] = useState<PaperId>(roll.default_paper);
  const [batchScope, setBatchScope] = useState<"all" | "unprinted">("all");
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "warn" | "info"; text: string } | null>(null);

  const selectedPendingPrintCount = roll.frames.filter(
    (f) => f.selected_for_print && (f.status !== "print_ready" || f.print_dirty)
  ).length;

  const handleBatchApply = async () => {
    setBusyLabel(`正在整卷重出接触印相 · ${getStockMeta(batchStock).displayName}...`);
    setShowBatchStock(false);
    setNotice(null);
    try {
      await onApplyRollStock(batchStock, batchPaper, batchScope);
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handlePrintRoll = async () => {
    setBusyLabel(`正在正式冲洗 ${selectedPendingPrintCount} 张 24MP 成片 + ExifTool 回写...`);
    setNotice(null);
    try {
      await onPrintRoll();
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleUploadDemo = async (rejectAsJpg: boolean) => {
    setBusyLabel(
      rejectAsJpg
        ? "校验 4MB 分片文件头与 DNGVersion 标签..."
        : "4MB 串行分片上传中（Screen Wake Lock 已启用）..."
    );
    setNotice(null);
    try {
      await onSimulateUpload(rejectAsJpg);
      setNotice({ kind: "info", text: "已通过 M10 真 DNG 验真（5976×3992）并完成 1200px 接触印相。" });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const defaultMeta = getStockMeta(roll.default_stock);

  return (
    <section>
      <div className="page-header" style={{ marginBottom: "var(--space-4)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-sm" onClick={onBack}>
            <ArrowLeft size={14} />
            返回胶卷架
          </button>
          <div>
            <h1 className="page-title" style={{ fontSize: "20px" }}>
              {roll.title}
            </h1>
            <div
              className="mono"
              style={{ fontSize: "12px", color: "var(--text-secondary)", display: "flex", gap: "12px" }}
            >
              <span>{roll.slug}</span>
              <span>·</span>
              <span style={{ color: "var(--accent-safelight-bright)" }}>{defaultMeta.displayName}</span>
            </div>
          </div>
        </div>
      </div>

      {notice && (
        <div className={`alert-banner ${notice.kind === "warn" ? "halted" : "warn"}`}>
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <ShieldAlert size={16} />
            <span>{notice.text}</span>
          </div>
          <button type="button" className="btn btn-sm" onClick={() => setNotice(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* Workspace Action Bar */}
      <div className="workspace-toolbar">
        <div className="mono" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
          共 {roll.total_frames} 张 · 红蜡笔已选{" "}
          <strong style={{ color: "var(--text-primary)" }}>{roll.selected_count}</strong> 张 ·
          已出终稿{" "}
          <strong style={{ color: "var(--state-ready)" }}>{roll.print_ready_count}</strong> 张
        </div>

        <div className="workspace-actions">
          <button
            type="button"
            className="btn btn-sm"
            disabled={!!busyLabel}
            onClick={() => setShowBatchStock(true)}
          >
            <Layers size={14} />
            整卷换卷
          </button>

          {isDemoMode ? (
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={!!busyLabel}
                onClick={() => void handleUploadDemo(false)}
              >
                <Upload size={14} />
                模拟传 M10 DNG
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={!!busyLabel}
                onClick={() => void handleUploadDemo(true)}
                title="演示后端 422 拦截误传的 5952×3968 机内 JPG"
              >
                拦截误传 JPG
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-sm" disabled={!!busyLabel}>
              <Upload size={14} />
              串行上传 DNG
            </button>
          )}

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!!busyLabel || selectedPendingPrintCount === 0}
            onClick={() => void handlePrintRoll()}
          >
            <Flame size={14} />
            正式冲洗（{selectedPendingPrintCount} 张）
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={roll.print_ready_count === 0}
            onClick={() => {
              if (isDemoMode) {
                setNotice({
                  kind: "info",
                  text: `Demo 模式提示：生产环境将流式下载 /api/v1/rolls/${roll.id}/prints.zip（含全部 ${roll.print_ready_count} 张 24MP sRGB 成片）。`,
                });
              } else {
                window.location.href = `/api/v1/rolls/${encodeURIComponent(roll.id)}/prints.zip`;
              }
            }}
          >
            <Download size={14} />
            终稿 ZIP
          </button>
        </div>
      </div>

      {/* Contact Sheet Grid */}
      {busyLabel && (
        <div
          className="panel"
          style={{
            marginBottom: "var(--space-5)",
            display: "flex",
            alignItems: "center",
            gap: "14px",
            borderColor: "rgba(217, 138, 43, 0.45)",
          }}
        >
          <div className="safelight-orb" style={{ width: "26px", height: "26px", flexShrink: 0 }} />
          <span style={{ color: "#f4d6ad" }}>{busyLabel}</span>
        </div>
      )}

      {roll.frames.length === 0 ? (
        <div className="panel" style={{ textAlign: "center", padding: "var(--space-10)" }}>
          <p style={{ color: "var(--text-secondary)", marginTop: 0 }}>
            当前暗盒暂无底片。点击上方「模拟传 M10 DNG」体验 4MB 串行分片校验与接触印相入队。
          </p>
        </div>
      ) : (
        <div className="contact-grid">
          {roll.frames.map((frame, index) => {
            const stockMeta = getStockMeta(frame.params.stock);
            const pill = statusPillLabel(frame);
            const isCulled = !frame.selected_for_print;

            return (
              <article
                key={frame.id}
                className={`contact-frame ${isCulled ? "culled" : ""}`}
                data-testid={`contact-frame-${frame.frame_number}`}
              >
                <div className="contact-frame-top">
                  <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <span className="mono frame-num">{frame.frame_number}</span>
                    <span className="mono">{frame.original_filename}</span>
                  </div>

                  <button
                    type="button"
                    className={`cull-toggle-btn ${isCulled ? "culled" : ""}`}
                    onClick={() => void onToggleSelection(frame)}
                    aria-label={`红蜡笔挑片 ${frame.frame_number}`}
                  >
                    {isCulled ? "跳过" : "保留"}
                  </button>
                </div>

                <div
                  className="contact-image-wrap"
                  onClick={() => setLoupeIndex(index)}
                  title="点击进入 10x 观片放大镜与 5 项暗房微调"
                >
                  <img
                    src={frame.contact_url}
                    alt={frame.original_filename}
                    className="contact-image"
                    loading="lazy"
                  />
                  {isCulled && <ChinaRedSlash />}
                  {(frame.status === "contact_queued" || frame.status === "print_queued") && (
                    <DevelopingOverlay
                      message={
                        frame.developing_message ??
                        `正在送入显影罐 · 模拟 ${stockMeta.displayName}...`
                      }
                    />
                  )}
                </div>

                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "6px",
                    fontSize: "11px",
                  }}
                >
                  <span className="stock-badge">
                    <span className="stock-dot" style={{ background: stockMeta.badgeVar }} />
                    {stockMeta.shortName}
                  </span>
                  <span className={`status-pill ${pill.cls}`}>{pill.text}</span>
                </div>

                <div
                  className="mono"
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: "11px",
                    color: "var(--text-muted)",
                  }}
                >
                  <span>
                    35mm {frame.aperture} · {frame.shutter_speed}
                  </span>
                  <span>
                    {frame.params.exposure_ev >= 0
                      ? `+${frame.params.exposure_ev.toFixed(1)}`
                      : frame.params.exposure_ev.toFixed(1)}{" "}
                    EV
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* iPhone Portrait Thumb Dock (< 960px) */}
      <div className="mobile-thumb-dock">
        <button
          type="button"
          className="btn btn-sm"
          style={{ flex: 1 }}
          onClick={() => setShowBatchStock(true)}
        >
          <Layers size={14} />
          换卷
        </button>
        <button
          type="button"
          className="btn btn-sm"
          style={{ flex: 1 }}
          disabled={roll.frames.length === 0}
          onClick={() => setLoupeIndex(0)}
        >
          10x 放大镜
        </button>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          style={{ flex: 1.3 }}
          disabled={!!busyLabel || selectedPendingPrintCount === 0}
          onClick={() => void handlePrintRoll()}
        >
          冲洗 ({selectedPendingPrintCount})
        </button>
      </div>

      {/* Batch Roll Stock Switch Modal */}
      {showBatchStock && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="整卷一键换卷">
          <div className="modal-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0, fontSize: "17px" }}>整卷批量重出接触印相</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowBatchStock(false)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="control-block">
              <div className="control-label">
                <span>目标胶卷</span>
              </div>
              <div className="stock-selector-grid">
                {STOCK_CATALOG.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`stock-chip ${batchStock === s.id ? "selected" : ""}`}
                    onClick={() => setBatchStock(s.id)}
                  >
                    <span className="stock-dot" style={{ background: s.badgeVar }} />
                    <span>{s.shortName}</span>
                  </button>
                ))}
              </div>
            </div>

            {!isPositiveStock(batchStock) && (
              <div className="control-block">
                <div className="control-label">
                  <span>相纸风格</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  {PAPER_CATALOG.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`stock-chip ${batchPaper === p.id ? "selected" : ""}`}
                      onClick={() => setBatchPaper(p.id)}
                    >
                      <span>{p.displayName}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="control-block">
              <div className="control-label">
                <span>作用范围</span>
              </div>
              <div className="segmented-row" style={{ gridTemplateColumns: "1fr 1fr" }}>
                <button
                  type="button"
                  className={`seg-btn ${batchScope === "all" ? "active" : ""}`}
                  onClick={() => setBatchScope("all")}
                >
                  整卷全部底片
                </button>
                <button
                  type="button"
                  className={`seg-btn ${batchScope === "unprinted" ? "active" : ""}`}
                  onClick={() => setBatchScope("unprinted")}
                >
                  仅未出终稿底片
                </button>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button
                type="button"
                className="btn"
                onClick={() => setShowBatchStock(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleBatchApply()}
              >
                重新出样整卷
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 10x Loupe + 5-Param Drawer */}
      {loupeIndex !== null && roll.frames[loupeIndex] && (
        <LoupeDarkroomModal
          frames={roll.frames}
          activeIndex={loupeIndex}
          onSelectIndex={setLoupeIndex}
          onClose={() => setLoupeIndex(null)}
          onToggleSelection={onToggleSelection}
          onReproof={onReproofFrame}
          onPrintFrame={onPrintFrame}
        />
      )}
    </section>
  );
}
