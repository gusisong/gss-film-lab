import { ChangeEvent, CSSProperties, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  Flame,
  Layers,
  MoreHorizontal,
  Share,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { DevelopRollOptions } from "../api/client";
import {
  BorderMode,
  DarkroomParams,
  EXPOSURE_RATING_OPTIONS,
  ExposureRating,
  FrameRecord,
  PROCESS_MODE_OPTIONS,
  ProcessMode,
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
  onDevelopRoll: (opts: DevelopRollOptions) => Promise<void>;
  onReproofFrame: (frame: FrameRecord, params: DarkroomParams) => Promise<void>;
  onPrintFrame: (frame: FrameRecord) => Promise<void>;
  onApplyRollStock: (
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode }
  ) => Promise<void>;
  onPrintRoll: () => Promise<void>;
  onDeleteRollRaw: () => Promise<void>;
  onUploadFiles: (
    files: File[],
    onProgress: (p: UploadProgress) => void
  ) => Promise<{ uploaded: number; skippedDuplicates: number }>;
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
  onDeleteRollRaw,
  onUploadFiles,
}: RollWorkspacePageProps) {
  const [stripIndex, setStripIndex] = useState<number | null>(null);
  const [loupeIndex, setLoupeIndex] = useState<number | null>(null);
  const [showOverflow, setShowOverflow] = useState(false);
  const [showBatchStock, setShowBatchStock] = useState(false);
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [showExportSheet, setShowExportSheet] = useState(false);

  const [developStock, setDevelopStock] = useState<StockId>(roll.default_stock);
  const [developRating, setDevelopRating] = useState<ExposureRating>("box");
  const [developProcess, setDevelopProcess] = useState<ProcessMode>("normal");

  const [batchStock, setBatchStock] = useState<StockId>(roll.default_stock);
  const [batchRating, setBatchRating] = useState<ExposureRating>("box");
  const [batchProcess, setBatchProcess] = useState<ProcessMode>("normal");
  const [batchScope, setBatchScope] = useState<"all" | "unprinted">("all");

  const [exportBorder, setExportBorder] = useState<BorderMode>("35mm");
  const [exporting, setExporting] = useState(false);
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
  const exportableFrames = roll.frames.filter(
    (f) => f.selected_for_print && (f.status === "print_ready" || Boolean(f.print_url))
  );
  const hasLatentPending = roll.latent_count > 0;
  const isUndevelopedRoll = roll.total_frames > 0 && roll.contact_ready_count === 0 && hasLatentPending;

  const strips: FrameRecord[][] = [];
  for (let i = 0; i < roll.frames.length; i += 6) {
    strips.push(roll.frames.slice(i, i + 6));
  }

  const defaultMeta = getStockMeta(roll.default_stock);
  const developMeta = getStockMeta(developStock);
  const batchMeta = getStockMeta(batchStock);

  const firstDevelopedFrame = roll.frames.find((f) => f.status !== "latent_ready");
  const rollProcessLabel = firstDevelopedFrame
    ? `${defaultMeta.processLabel}${
        firstDevelopedFrame.params.process_mode === "push_1"
          ? " +1"
          : firstDevelopedFrame.params.process_mode === "push_2"
            ? " +2"
            : ""
      }`
    : defaultMeta.processLabel;

  const processBathLabel =
    defaultMeta.processLabel === "E-6"
      ? "E-6 · 38.0°C"
      : defaultMeta.processLabel === "B&W"
        ? "B&W · 20.0°C"
        : "C-41 · 38.0°C";
  const hasQueuedFrames = roll.frames.some(
    (f) => f.status === "contact_queued" || f.status === "print_queued"
  );

  const handleDevelopConfirm = async () => {
    setBusyLabel(`入罐显影 · ${developMeta.shortName}...`);
    setNotice(null);
    try {
      await onDevelopRoll({
        stock: developStock,
        exposure_rating: developMeta.supportsOverexposureRating ? developRating : "box",
        process_mode: developMeta.supportsPushProcess ? developProcess : "normal",
      });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleBatchApply = async () => {
    setBusyLabel(`整卷重出样 · ${batchMeta.shortName}...`);
    setShowBatchStock(false);
    setNotice(null);
    try {
      await onApplyRollStock(batchStock, batchScope, {
        exposure_rating: batchMeta.supportsOverexposureRating ? batchRating : "box",
        process_mode: batchMeta.supportsPushProcess ? batchProcess : "normal",
      });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handlePrintRoll = async () => {
    setBusyLabel(`精冲 ${selectedPendingPrintCount} 张 24MP 母版...`);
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
    setBusyLabel(`串行上传 ${files.length} 张 DNG...`);
    try {
      const res = await onUploadFiles(files, (p) => {
        setBusyLabel(`${p.statusLabel} (${p.fileIndex + 1}/${p.totalFiles})`);
      });
      setNotice({
        kind: "info",
        text: `已导入 ${res.uploaded} 张潜影${res.skippedDuplicates > 0 ? `，跳过重复 ${res.skippedDuplicates} 张` : ""}。`,
      });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const handleSaveFrameToPhotos = async (frame: FrameRecord, border: BorderMode) => {
    const baseUrl = frame.print_url ?? frame.contact_url ?? "";
    if (!baseUrl) return;
    const targetUrl =
      !isDemoMode && frame.print_url
        ? `/api/v1/frames/${encodeURIComponent(frame.id)}/print?border=${border}&v=${frame.render_generation}`
        : baseUrl;
    const stem = frame.original_filename.replace(/\.dng$/i, "");
    const filename = `${stem}_${frame.params.stock}${border === "35mm" ? "_35mm" : ""}.jpg`;

    if (typeof navigator.share === "function") {
      const resp = await fetch(targetUrl, { credentials: "include" });
      if (resp.ok) {
        const blob = await resp.blob();
        const file = new File([blob], filename, { type: "image/jpeg" });
        const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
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
  };

  const handleSaveSelectedPrintsToPhotos = async () => {
    if (exportableFrames.length === 0) return;
    setExporting(true);
    setNotice(null);
    try {
      const files: File[] = [];
      for (const f of exportableFrames) {
        const targetUrl =
          !isDemoMode && f.print_url
            ? `/api/v1/frames/${encodeURIComponent(f.id)}/print?border=${exportBorder}&v=${f.render_generation}`
            : (f.print_url ?? f.contact_url ?? "");
        if (!targetUrl) continue;
        const resp = await fetch(targetUrl, { credentials: "include" });
        if (!resp.ok) continue;
        const blob = await resp.blob();
        const stem = f.original_filename.replace(/\.dng$/i, "");
        const filename = `${f.frame_number}_${stem}_${f.params.stock}${exportBorder === "35mm" ? "_35mm" : ""}.jpg`;
        files.push(new File([blob], filename, { type: "image/jpeg" }));
      }

      if (files.length === 0) return;

      const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (typeof navigator.share === "function" && (!nav.canShare || nav.canShare({ files }))) {
        await navigator.share({ files, title: roll.title });
        setShowExportSheet(false);
        return;
      }

      for (const file of files) {
        const objUrl = URL.createObjectURL(file);
        const link = document.createElement("a");
        link.href = objUrl;
        link.download = file.name;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(objUrl), 2500);
      }
      setShowExportSheet(false);
      setNotice({
        kind: "info",
        text: `已保存 ${files.length} 张 24MP 成片。`,
      });
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") {
        return;
      }
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setExporting(false);
    }
  };

  const handleConfirmPurgeRaw = async () => {
    setShowPurgeConfirm(false);
    setBusyLabel("清理原始 DNG...");
    try {
      await onDeleteRollRaw();
      setNotice({
        kind: "info",
        text: "原片已清理 · 本卷已锁定为只读画廊。",
      });
    } catch (err) {
      setNotice({ kind: "warn", text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyLabel(null);
    }
  };

  const renderPrimaryAction = () => {
    if (roll.total_frames === 0 && !roll.raw_purged) {
      return (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!!busyLabel}
          onClick={() => fileInputRef.current?.click()}
        >
          <Upload size={14} />
          <span>导入 DNG</span>
        </button>
      );
    }

    if (selectedPendingPrintCount > 0 && !roll.raw_purged) {
      return (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!!busyLabel}
          onClick={() => void handlePrintRoll()}
        >
          <Flame size={14} />
          <span>正式冲洗 ({selectedPendingPrintCount})</span>
        </button>
      );
    }

    if (exportableFrames.length > 0) {
      return (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!!busyLabel}
          onClick={() => setShowExportSheet(true)}
        >
          <Share size={14} />
          <span>存至相册 ({exportableFrames.length})</span>
        </button>
      );
    }

    return null;
  };

  return (
    <section className="roll-workspace">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".dng,.DNG"
        style={{ display: "none" }}
        onChange={(e) => void handleFileChange(e)}
      />

      {/* Quiet Stage-Driven Header */}
      <div className="workspace-quiet-bar">
        <button type="button" className="btn btn-sm" onClick={onBack}>
          <ArrowLeft size={14} />
          <span>片库</span>
        </button>

        <div className="workspace-title-block">
          <h1 className="workspace-title">{roll.title}</h1>
          <div className="workspace-meta mono">
            <span>
              {roll.total_frames}/{roll.max_frames}
            </span>
            <span>·</span>
            <span>{isUndevelopedRoll ? "UNEXPOSED" : defaultMeta.shortName.toUpperCase()}</span>
            {!isUndevelopedRoll && (
              <>
                <span>·</span>
                <span>{rollProcessLabel}</span>
              </>
            )}
          </div>
        </div>

        <div className="workspace-right-actions">
          {renderPrimaryAction()}

          <div className="overflow-menu-wrap">
            <button
              type="button"
              className="btn btn-sm"
              aria-label="更多暗房操作"
              aria-expanded={showOverflow}
              onClick={() => setShowOverflow((v) => !v)}
            >
              <MoreHorizontal size={15} />
            </button>

            {showOverflow && (
              <div className="overflow-menu mono" role="menu">
                {!roll.raw_purged && !roll.is_full && (
                  <button
                    type="button"
                    className="overflow-item"
                    onClick={() => {
                      setShowOverflow(false);
                      fileInputRef.current?.click();
                    }}
                  >
                    <Upload size={13} />
                    <span>追加导入 DNG</span>
                  </button>
                )}
                {!roll.raw_purged && roll.total_frames > 0 && (
                  <button
                    type="button"
                    className="overflow-item"
                    onClick={() => {
                      setShowOverflow(false);
                      setShowBatchStock(true);
                    }}
                  >
                    <Layers size={13} />
                    <span>整卷换卷 / 工艺</span>
                  </button>
                )}
                {exportableFrames.length > 0 && (
                  <button
                    type="button"
                    className="overflow-item"
                    onClick={() => {
                      setShowOverflow(false);
                      setShowExportSheet(true);
                    }}
                  >
                    <Share size={13} />
                    <span>存至相册 ({exportableFrames.length})</span>
                  </button>
                )}
                {!roll.raw_purged && roll.total_frames > 0 && (
                  <button
                    type="button"
                    className="overflow-item danger"
                    onClick={() => {
                      setShowOverflow(false);
                      setShowPurgeConfirm(true);
                    }}
                  >
                    <Trash2 size={13} />
                    <span>清理原片 DNG</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {roll.raw_purged && (
        <div className="alert-banner warn" role="status">
          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
            <ShieldAlert size={15} />
            <span>原片已清理 · 仅保留画廊浏览与相册导出</span>
          </div>
        </div>
      )}

      {notice && (
        <div className={`alert-banner ${notice.kind === "warn" ? "halted" : "warn"}`}>
          <span>{notice.text}</span>
          <button type="button" className="btn btn-sm" onClick={() => setNotice(null)}>
            <X size={13} />
          </button>
        </div>
      )}

      {/* Roll-Level Develop Console (shown only when latent frames await development) */}
      {hasLatentPending && !roll.raw_purged && (
        <div className="develop-console">
          <div className="develop-console-head">
            <span className="mono" style={{ color: "var(--accent-safelight-bright)", fontSize: "12px" }}>
              潜影就绪 · {roll.latent_count} 张
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!!busyLabel}
              onClick={() => void handleDevelopConfirm()}
            >
              <Sparkles size={14} />
              <span>入罐显影</span>
            </button>
          </div>

          <div className="develop-console-controls">
            <select
              aria-label="胶卷型号"
              className="text-input mono"
              value={developStock}
              onChange={(e) => {
                const next = e.target.value as StockId;
                setDevelopStock(next);
                const m = getStockMeta(next);
                if (!m.supportsOverexposureRating) setDevelopRating("box");
                if (!m.supportsPushProcess) setDevelopProcess("normal");
              }}
            >
              {STOCK_CATALOG.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.displayName} ({s.processLabel})
                </option>
              ))}
            </select>

            {developMeta.supportsOverexposureRating && (
              <select
                aria-label="整卷曝光定调"
                className="text-input mono"
                value={developRating}
                onChange={(e) => setDevelopRating(e.target.value as ExposureRating)}
              >
                {EXPOSURE_RATING_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}

            {developMeta.supportsPushProcess && (
              <select
                aria-label="整卷冲洗工艺"
                className="text-input mono"
                value={developProcess}
                onChange={(e) => setDevelopProcess(e.target.value as ProcessMode)}
              >
                {PROCESS_MODE_OPTIONS.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>
      )}

      {(busyLabel || hasQueuedFrames) && (
        <div className="develop-status-strip">
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div className="safelight-orb" style={{ width: "18px", height: "18px", flexShrink: 0 }} />
            <span style={{ color: "#f4d6ad", fontSize: "12px" }}>
              {busyLabel ?? `显影槽处理中 · ${defaultMeta.shortName}`}
            </span>
          </div>
          <span className="mono process-temp-badge">{processBathLabel}</span>
        </div>
      )}

      {/* Level 1: D50 Lightbox + PrintFile 35-6B Acid-Free Sleeve */}
      {roll.frames.length === 0 ? (
        <div className="lightbox-empty mono">
          <p style={{ margin: "0 0 14px" }}>暗盒尚未装入底片 · 按文件名自然排序 4MB 串行导入</p>
          {!roll.raw_purged && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              <span>选择 M10 DNG 文件</span>
            </button>
          )}
        </div>
      ) : (
        <div
          className={`lightbox-plate ${
            !isUndevelopedRoll && defaultMeta.category === "positive" ? "is-reversal" : "is-negative"
          }`}
        >
          <div className="sleeve-strips-list">
            {strips.map((stripFrames, sIdx) => (
              <button
                key={`strip-${sIdx}`}
                type="button"
                className="lightbox-pocket-row"
                onClick={() => setStripIndex(sIdx)}
                aria-label={`展开第 ${sIdx + 1} 条胶片（${stripFrames[0]?.frame_number}–${stripFrames[stripFrames.length - 1]?.frame_number}）`}
              >
                <div className="mini-film-strip">
                  {/* Top miniature ISO 1007 sprocket row */}
                  <div className="mini-sprocket-row" aria-hidden="true">
                    {Array.from({ length: 6 }).map((_, slotIdx) => {
                      const hasFrame = Boolean(stripFrames[slotIdx]);
                      return (
                        <div
                          key={`mt-${sIdx}-${slotIdx}`}
                          className={`mini-sprocket-slot ${hasFrame ? "" : "is-empty"}`}
                        >
                          {hasFrame &&
                            Array.from({ length: 8 }).map((__, hIdx) => (
                              <span key={hIdx} className="mini-perf" />
                            ))}
                        </div>
                      );
                    })}
                  </div>

                  {/* 6-Frame Pure Celluloid Window */}
                  <div className="mini-six-cells">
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

                  {/* Bottom miniature ISO 1007 sprocket row */}
                  <div className="mini-sprocket-row" aria-hidden="true">
                    {Array.from({ length: 6 }).map((_, slotIdx) => {
                      const hasFrame = Boolean(stripFrames[slotIdx]);
                      return (
                        <div
                          key={`mb-${sIdx}-${slotIdx}`}
                          className={`mini-sprocket-slot ${hasFrame ? "" : "is-empty"}`}
                        >
                          {hasFrame &&
                            Array.from({ length: 8 }).map((__, hIdx) => (
                              <span key={hIdx} className="mini-perf" />
                            ))}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Level 2: Authentic Pure 35mm Film Strip */}
      {stripIndex !== null && strips[stripIndex] && (
        <FilmStripModal
          frames={roll.frames}
          stripIndex={stripIndex}
          totalStrips={strips.length}
          onSelectStrip={setStripIndex}
          onOpenLoupe={(globalIdx) => setLoupeIndex(globalIdx)}
          onToggleSelection={onToggleSelection}
          onSaveFrame={(frame, border) => void handleSaveFrameToPhotos(frame, border)}
          onClose={() => setStripIndex(null)}
        />
      )}

      {/* Level 3: 10x Loupe + Physical Frame Controls (EV + Lens Filters only) */}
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

      {/* Direct-to-iOS-Photos Batch Save Sheet */}
      {showExportSheet && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="存至相册">
          <div className="modal-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0, fontSize: "17px" }}>存至相册（{exportableFrames.length} 张）</h2>
              <button type="button" className="btn btn-sm" onClick={() => setShowExportSheet(false)}>
                <X size={14} />
              </button>
            </div>

            <div className="control-block">
              <div className="control-label">
                <span>导出版式（已内嵌 sRGB ICC 与原始 EXIF）</span>
              </div>
              <div className="segmented-row" style={{ "--seg-count": 2, "--seg-index": exportBorder === "35mm" ? 0 : 1 } as CSSProperties}>
                <span className="seg-thumb" aria-hidden="true" />
                <button
                  type="button"
                  className={`seg-btn ${exportBorder === "35mm" ? "active" : ""}`}
                  onClick={() => setExportBorder("35mm")}
                >
                  35mm 齿孔版
                </button>
                <button
                  type="button"
                  className={`seg-btn ${exportBorder === "none" ? "active" : ""}`}
                  onClick={() => setExportBorder("none")}
                >
                  纯净全画幅
                </button>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" className="btn" onClick={() => setShowExportSheet(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={exporting}
                onClick={() => void handleSaveSelectedPrintsToPhotos()}
              >
                <Check size={14} />
                <span>{exporting ? "准备成片中..." : "调起系统保存"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Roll Stock & Process Switch Modal */}
      {showBatchStock && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="整卷换卷与工艺">
          <div className="modal-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ margin: 0, fontSize: "17px" }}>整卷重出接触印相</h2>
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
                    onClick={() => {
                      setBatchStock(s.id);
                      const m = getStockMeta(s.id);
                      if (!m.supportsOverexposureRating) setBatchRating("box");
                      if (!m.supportsPushProcess) setBatchProcess("normal");
                    }}
                  >
                    <span className="stock-dot" style={{ background: s.badgeVar }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {s.shortName}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {batchMeta.supportsOverexposureRating && (
              <div className="control-block">
                <div className="control-label">
                  <span>整卷曝光定调</span>
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  {EXPOSURE_RATING_OPTIONS.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className={`btn btn-sm ${batchRating === o.id ? "btn-primary" : ""}`}
                      style={{ flex: 1 }}
                      onClick={() => setBatchRating(o.id)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {batchMeta.supportsPushProcess && (
              <div className="control-block">
                <div className="control-label">
                  <span>整卷冲洗工艺</span>
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  {PROCESS_MODE_OPTIONS.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className={`btn btn-sm ${batchProcess === o.id ? "btn-primary" : ""}`}
                      style={{ flex: 1 }}
                      onClick={() => setBatchProcess(o.id)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="control-block">
              <div className="control-label">
                <span>作用范围</span>
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  type="button"
                  className={`btn btn-sm ${batchScope === "all" ? "btn-primary" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => setBatchScope("all")}
                >
                  整卷全部
                </button>
                <button
                  type="button"
                  className={`btn btn-sm ${batchScope === "unprinted" ? "btn-primary" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => setBatchScope("unprinted")}
                >
                  仅未出终稿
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
              将删除 <code className="mono">raw/</code> 目录下全部原始 DNG 并保留接触印相、24MP 终稿与配方。清理后本卷锁定为只读画廊。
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
                确认清理
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
