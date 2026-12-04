import { ChangeEvent, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Download,
  Flame,
  Layers,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  BorderMode,
  DarkroomParams,
  FrameRecord,
  RollDetail,
  STOCK_CATALOG,
  StockId,
  UploadProgress,
  getStockMeta,
} from "../types/api";
import { ChinaRedSlash } from "../components/ChinaRedSlash";
import { FilmStripModal } from "../components/FilmStripModal";
import { LoupeDarkroomModal } from "../components/LoupeDarkroomModal";

interface RollWorkspacePageProps {
  roll: RollDetail;
  isDemoMode: boolean;
  onBack: () => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onDevelopRoll: (stock: StockId) => Promise<void>;
  onReproofFrame: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onPrintFrame: (frame: FrameRecord) => Promise<void>;
  onApplyRollStock: (stock: StockId, scope: "all" | "unprinted") => Promise<void>;
  onPrintRoll: () => Promise<void>;
  onDownloadPrintsZip: (border: BorderMode) => Promise<void>;
  onDeleteRollRaw: () => Promise<void>;
  onUploadFiles: (
    files: File[],
    onProgress: (p: UploadProgress) => void
  ) => Promise<{ uploaded: number; skippedDuplicates: number }>;
  onSimulateUpload: (rejectAsJpg?: boolean) => Promise<void>;
}

export function RollWorkspacePage({
  roll,
  isDemoMode,
  onBack,
  onToggleSelection,
  onDevelopRoll,
  onReproofFrame,
  onPrintFrame,
  onApplyRollStock,
  onPrintRoll,
  onDownloadPrintsZip,
  onDeleteRollRaw,
  onUploadFiles,
  onSimulateUpload,
}: RollWorkspacePageProps) {
  const [stripIndex, setStripIndex] = useState<number | null>(null);
  const [loupeIndex, setLoupeIndex] = useState<number | null>(null);
  const [showBatchStock, setShowBatchStock] = useState(false);
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [developStock, setDevelopStock] = useState<StockId>(roll.default_stock);
  const [batchStock, setBatchStock] = useState<StockId>(roll.default_stock);
  const [batchScope, setBatchScope] = useState<"all" | "unprinted">("all");
  const [zipBorder, setZipBorder] = useState<BorderMode>("35mm");
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "warn" | "info"; text: string } | null>(null);
  const [emergingIds, setEmergingIds] = useState<Record<string, boolean>>({});
  const prevStatusRef = useRef<Record<string, string>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const newlyEmerged: string[] = [];
    const nextStatuses: Record<string, string> = {};
    for (const f of roll.frames) {
      nextStatuses[f.id] = f.status;
      const prev = prevStatusRef.current[f.id];
      if (
        (prev === "latent_ready" || prev === "contact_queued") &&
        f.status === "contact_ready"
      ) {
        newlyEmerged.push(f.id);
      }
    }
    prevStatusRef.current = nextStatuses;

    if (newlyEmerged.length > 0) {
      setEmergingIds((prev) => {
        const next = { ...prev };
        for (const id of newlyEmerged) next[id] = true;
        return next;
      });
      const timer = window.setTimeout(() => {
        setEmergingIds((prev) => {
          const next = { ...prev };
          for (const id of newlyEmerged) delete next[id];
          return next;
        });
      }, 720);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [roll.frames]);

  const selectedPendingPrintCount = roll.frames.filter(
    (f) => f.selected_for_print && (f.status !== "print_ready" || f.print_dirty)
  ).length;
  const hasLatentPending = roll.latent_count > 0;
  const isUndevelopedRoll = roll.total_frames > 0 && roll.contact_ready_count === 0 && hasLatentPending;

  // Group frames into up to 6 PrintFile 35-6B strips of 6 frames each
  const strips: FrameRecord[][] = [];
  for (let i = 0; i < roll.frames.length; i += 6) {
    strips.push(roll.frames.slice(i, i + 6));
  }

  const handleDevelopConfirm = async () => {
    setBusyLabel(`正在入罐显影 · ${getStockMeta(developStock).displayName}...`);
    setNotice(null);
    try {
      await onDevelopRoll(developStock);
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleBatchApply = async () => {
    setBusyLabel(`正在整卷重出接触印相 · ${getStockMeta(batchStock).displayName}...`);
    setShowBatchStock(false);
    setNotice(null);
    try {
      await onApplyRollStock(batchStock, batchScope);
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handlePrintRoll = async () => {
    setBusyLabel(`正在正式冲洗 ${selectedPendingPrintCount} 张 24MP 成片 + 后台预合成齿孔...`);
    setNotice(null);
    try {
      await onPrintRoll();
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    e.target.value = "";
    setNotice(null);
    setBusyLabel(`准备按文件名顺序串行上传 ${files.length} 张 DNG...`);
    try {
      const res = await onUploadFiles(files, (p) => {
        setBusyLabel(`${p.statusLabel} (${p.fileIndex + 1}/${p.totalFiles})`);
      });
      setNotice({
        kind: "info",
        text: `串行上传完成：新增 ${res.uploaded} 张潜影${res.skippedDuplicates > 0 ? `，跳过重复 ${res.skippedDuplicates} 张` : ""}。`,
      });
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
      setNotice({ kind: "info", text: "已通过 M10 真 DNG 验真（5976×3992）并生成安全灯潜影。" });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleDownloadZip = async () => {
    setNotice(null);
    try {
      await onDownloadPrintsZip(zipBorder);
      if (isDemoMode) {
        setNotice({
          kind: "info",
          text: `Demo 模式提示：生产环境将通过 60s 一次性 Ticket 流式下载 prints.zip?border=${zipBorder}（含 ${roll.print_ready_count} 张 24MP 静态成片）。`,
        });
      }
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleConfirmPurgeRaw = async () => {
    setShowPurgeConfirm(false);
    setBusyLabel("正在清理原始 DNG 释放宿主机空间...");
    try {
      await onDeleteRollRaw();
      setNotice({
        kind: "info",
        text: "原片已清理 · 本卷已锁定为只读画廊模式，仅可浏览与导出终稿。",
      });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const defaultMeta = getStockMeta(roll.default_stock);
  const processBathLabel =
    defaultMeta.processLabel === "E-6"
      ? "E-6 · 38.0°C"
      : defaultMeta.processLabel === "B&W"
        ? "B&W · 20.0°C"
        : "C-41 · 38.0°C";
  const hasQueuedFrames = roll.frames.some(
    (f) => f.status === "contact_queued" || f.status === "print_queued"
  );

  return (
    <section>
      <div className="page-header" style={{ marginBottom: "var(--space-4)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <button type="button" className="btn btn-sm" onClick={onBack}>
            <ArrowLeft size={14} />
            返回片库
          </button>
          <div>
            <h1 className="page-title" style={{ fontSize: "20px" }}>
              {roll.title}
            </h1>
            <div
              className="mono"
              style={{ fontSize: "12px", color: "var(--text-secondary)", display: "flex", gap: "10px", flexWrap: "wrap" }}
            >
              <span>{roll.slug}</span>
              <span>·</span>
              <span style={{ color: "var(--accent-safelight-bright)" }}>
                {isUndevelopedRoll ? "未定卷 · 安全灯潜影" : defaultMeta.displayName}
              </span>
            </div>
          </div>
        </div>
      </div>

      {roll.raw_purged && (
        <div className="alert-banner warn" role="status">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <ShieldAlert size={16} />
            <span>原片已清理 · 仅可浏览与导出终稿（改参、重出样与精冲入口已锁定）</span>
          </div>
        </div>
      )}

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
          {roll.total_frames}/{roll.max_frames} 张 · 红蜡笔已选{" "}
          <strong style={{ color: "var(--text-primary)" }}>{roll.selected_count}</strong> · 已精冲{" "}
          <strong style={{ color: "var(--state-ready)" }}>{roll.print_ready_count}</strong>
        </div>

        <div className="workspace-actions">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".dng,.DNG"
            style={{ display: "none" }}
            onChange={(e) => void handleFileChange(e)}
          />

          <button
            type="button"
            className="btn btn-sm"
            disabled={roll.raw_purged || !!busyLabel || roll.total_frames === 0}
            onClick={() => setShowBatchStock(true)}
          >
            <Layers size={14} />
            整卷换卷
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={roll.raw_purged || !!busyLabel}
            onClick={() => fileInputRef.current?.click()}
          >
            <Upload size={14} />
            多选导入 DNG
          </button>

          {isDemoMode && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                disabled={roll.raw_purged || !!busyLabel}
                onClick={() => void handleUploadDemo(false)}
              >
                +1 模拟 DNG
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={roll.raw_purged || !!busyLabel}
                onClick={() => void handleUploadDemo(true)}
              >
                拦截误传 JPG
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={roll.raw_purged || !!busyLabel || selectedPendingPrintCount === 0}
            onClick={() => void handlePrintRoll()}
          >
            <Flame size={14} />
            正式冲洗（{selectedPendingPrintCount} 张）
          </button>

          <div className="zip-download-group">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setZipBorder((b) => (b === "35mm" ? "none" : "35mm"))}
              title="切换整卷 ZIP 齿孔边条模式"
            >
              <span className="mono">{zipBorder === "35mm" ? "35mm齿孔" : "无齿孔"}</span>
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={roll.print_ready_count === 0}
              onClick={() => void handleDownloadZip()}
            >
              <Download size={14} />
              终稿 ZIP
            </button>
          </div>

          {!roll.raw_purged && roll.total_frames > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={!!busyLabel}
              onClick={() => setShowPurgeConfirm(true)}
              title="删除本卷 raw/ 原始 DNG 释放空间（不可逆）"
            >
              <Trash2 size={14} />
              清理原片
            </button>
          )}
        </div>
      </div>

      {/* Undeveloped Latent Stage: Confirm Stock & Develop */}
      {hasLatentPending && !roll.raw_purged && (
        <div className="panel develop-stage-banner">
          <div style={{ display: "flex", flexDirection: "column", gap: "6px", flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: "14px", color: "var(--accent-safelight-bright)" }}>
              安全灯单色潜影就绪（{roll.latent_count} 张未显影）· 零云端算力消耗
            </div>
            <div style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
              先在下方定卷挑选胶卷型号，再点击「入罐显影」送入 Modal 批量生成 1200px 接触印相。
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <select
              aria-label="选择本卷胶卷型号"
              className="text-input mono"
              style={{ width: "auto", minWidth: "190px" }}
              value={developStock}
              onChange={(e) => setDevelopStock(e.target.value as StockId)}
            >
              {STOCK_CATALOG.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.displayName} ({s.processLabel})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!!busyLabel}
              onClick={() => void handleDevelopConfirm()}
            >
              <Sparkles size={14} />
              入罐显影（{roll.latent_count} 张）
            </button>
          </div>
        </div>
      )}

      {(busyLabel || hasQueuedFrames) && (
        <div
          className="panel"
          style={{
            marginBottom: "var(--space-5)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "14px",
            flexWrap: "wrap",
            borderColor: "rgba(217, 138, 43, 0.45)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <div className="safelight-orb" style={{ width: "24px", height: "24px", flexShrink: 0 }} />
            <span style={{ color: "#f4d6ad", fontSize: "13px" }}>
              {busyLabel ?? `暗房显影槽处理中 · ${defaultMeta.displayName}`}
            </span>
          </div>
          <span className="mono process-temp-badge">{processBathLabel}</span>
        </div>
      )}

      {/* Level 1: PrintFile 35-6B 6×6 Acid-Free Sleeve Overview (320px thumbs, zero text overlays) */}
      {roll.frames.length === 0 ? (
        <div className="panel" style={{ textAlign: "center", padding: "var(--space-10)" }}>
          <p style={{ color: "var(--text-secondary)", marginTop: 0 }}>
            当前暗盒暂无底片。点击上方「多选导入 DNG」按文件名顺序 4MB 串行上传，满 36 张自动拆卷。
          </p>
        </div>
      ) : (
        <div
          className={`printfile-sleeve-sheet ${
            !isUndevelopedRoll && defaultMeta.category === "positive" ? "is-reversal" : "is-negative"
          }`}
        >
          <div className="printfile-vertical-watermark mono" aria-hidden="true">
            PRINT FILE 35-6B · ARCHIVAL
          </div>

          <div className="printfile-sleeve-header mono">
            <span>PRINT FILE 35-6B · ACID-FREE ARCHIVAL SLEEVE</span>
            <span>
              {!isUndevelopedRoll && defaultMeta.category === "positive"
                ? "D50 观片灯箱 · E-6 反转片"
                : "点击任意一条胶片带进入 1200px 放大审片"}
            </span>
          </div>

          <div className="sleeve-strips-list">
            {strips.map((stripFrames, sIdx) => (
              <button
                key={`strip-${sIdx}`}
                type="button"
                className="sleeve-strip-row"
                onClick={() => setStripIndex(sIdx)}
                aria-label={`展开第 ${sIdx + 1} 条胶片带（${stripFrames[0]?.frame_number}–${stripFrames[stripFrames.length - 1]?.frame_number}）`}
              >
                <div className="sleeve-strip-index mono">
                  <span>{sIdx + 1}</span>
                </div>

                <div className="sleeve-six-cells">
                  {Array.from({ length: 6 }).map((_, slotIdx) => {
                    const frame = stripFrames[slotIdx];
                    if (!frame) {
                      return <div key={`empty-${sIdx}-${slotIdx}`} className="sleeve-cell empty" />;
                    }
                    const contactSrc = frame.contact_thumb_url ?? frame.contact_url ?? "";
                    const latentSrc = frame.latent_thumb_url ?? frame.latent_url ?? "";
                    const thumbSrc = contactSrc || latentSrc;
                    const isCulled = !frame.selected_for_print;
                    const isQueued =
                      frame.status === "uploading" ||
                      frame.status === "contact_queued" ||
                      frame.status === "print_queued";
                    const isPrintReady = frame.status === "print_ready" && !frame.print_dirty;
                    const isDirty = frame.print_dirty || frame.status === "print_dirty";
                    const isEmerging = !!emergingIds[frame.id];

                    return (
                      <div
                        key={frame.id}
                        className={`sleeve-cell ${isCulled ? "culled" : ""} ${isQueued ? "is-developing" : ""}`}
                        data-testid={`sleeve-frame-${frame.frame_number}`}
                      >
                        {latentSrc && contactSrc && (
                          <img
                            src={latentSrc}
                            alt=""
                            className="sleeve-thumb-img sleeve-latent-underlay"
                            loading="lazy"
                            draggable={false}
                          />
                        )}
                        {thumbSrc && (
                          <img
                            src={thumbSrc}
                            alt=""
                            className={`sleeve-thumb-img ${isEmerging ? "is-emerging" : ""}`}
                            loading="lazy"
                            draggable={false}
                          />
                        )}
                        {isCulled && <ChinaRedSlash />}
                        {isPrintReady && (
                          <span className="sleeve-dot sleeve-dot-ready" aria-label="24MP 已精冲" />
                        )}
                        {isDirty && (
                          <span className="sleeve-dot sleeve-dot-dirty" aria-label="需重冲" />
                        )}
                        {isQueued && (
                          <span className="sleeve-dot sleeve-dot-queued" aria-label="显影中" />
                        )}
                      </div>
                    );
                  })}
                </div>
              </button>
            ))}
          </div>

          <div className="sleeve-legend mono">
            <span>
              <i className="sleeve-dot-sample ready" /> 24MP 已精冲
            </span>
            <span>
              <i className="sleeve-dot-sample dirty" /> 需重冲
            </span>
            <span>
              <i className="sleeve-dot-sample queued" /> 显影中
            </span>
            <span>／ 红蜡笔已划除</span>
          </div>
        </div>
      )}

      {/* Level 2: Single Strip 6-Frame Zoom & Snap View */}
      {stripIndex !== null && strips[stripIndex] && (
        <FilmStripModal
          frames={roll.frames}
          stripIndex={stripIndex}
          totalStrips={strips.length}
          onSelectStrip={setStripIndex}
          onOpenLoupe={(globalIdx) => setLoupeIndex(globalIdx)}
          onToggleSelection={onToggleSelection}
          onClose={() => setStripIndex(null)}
        />
      )}

      {/* Level 3: 10x Loupe + 5-Param Darkroom Bench */}
      {loupeIndex !== null && roll.frames[loupeIndex] && (
        <LoupeDarkroomModal
          frames={roll.frames}
          activeIndex={loupeIndex}
          rawPurged={roll.raw_purged}
          isDemoMode={isDemoMode}
          onSelectIndex={setLoupeIndex}
          onClose={() => setLoupeIndex(null)}
          onToggleSelection={onToggleSelection}
          onReproof={onReproofFrame}
          onPrintFrame={onPrintFrame}
        />
      )}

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
                <span>目标胶卷（12 款锁定）</span>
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
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {s.shortName}
                    </span>
                  </button>
                ))}
              </div>
            </div>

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

      {/* Purge Raw Confirmation Modal */}
      {showPurgeConfirm && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="确认清理原片">
          <div className="modal-card">
            <h2 style={{ margin: 0, fontSize: "17px", color: "var(--accent-china-red)" }}>
              确认永久清理本卷原始 DNG？
            </h2>
            <p style={{ margin: 0, fontSize: "13px", color: "var(--text-secondary)", lineHeight: 1.6 }}>
              此操作将删除宿主机 <code className="mono">raw/</code> 目录下全部原始 DNG
              文件并保留接触印相、24MP 终稿与配方记录。清理后本卷将锁定为只读模式，无法再改参或重冲。
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" className="btn" onClick={() => setShowPurgeConfirm(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => void handleConfirmPurgeRaw()}
              >
                确认删除原片
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
