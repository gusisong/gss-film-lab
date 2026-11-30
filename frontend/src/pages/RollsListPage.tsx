import { FormEvent, useState } from "react";
import { Film, Plus, X } from "lucide-react";
import {
  PAPER_CATALOG,
  PaperId,
  RollSummary,
  STOCK_CATALOG,
  StockId,
  getStockMeta,
  isPositiveStock,
} from "../types/api";
import { CreateRollInput } from "../api/client";

interface RollsListPageProps {
  rolls: RollSummary[];
  onOpenRoll: (rollId: string) => void;
  onCreateRoll: (input: CreateRollInput) => Promise<void>;
}

export function RollsListPage({
  rolls,
  onOpenRoll,
  onCreateRoll,
}: RollsListPageProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [stock, setStock] = useState<StockId>("kodak_portra_160");
  const [paper, setPaper] = useState<PaperId>("kodak_endura");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onCreateRoll({
        title: title.trim() || "Kyoto Roll",
        default_stock: stock,
        default_paper: paper,
      });
      setTitle("");
      setShowCreate(false);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section>
      <div className="page-header">
        <div>
          <h1 className="page-title">胶卷架（Film Rolls）</h1>
          <p className="page-subtitle">
            装卷上传 → 1200px 接触印相审片（红蜡笔挑片）→ 唯一 24MP sRGB 成片交付
          </p>
        </div>

        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setShowCreate(true)}
        >
          <Plus size={15} />
          装入新卷
        </button>
      </div>

      <div className="rolls-grid">
        {rolls.map((roll) => {
          const stockMeta = getStockMeta(roll.default_stock);
          return (
            <button
              key={roll.id}
              type="button"
              className="roll-card"
              onClick={() => onOpenRoll(roll.id)}
            >
              <div className="roll-strip-preview">
                {roll.preview_urls.length > 0 ? (
                  roll.preview_urls.map((url, idx) => (
                    <img
                      key={`${roll.id}-prev-${idx}`}
                      src={url}
                      alt=""
                      className="roll-strip-thumb"
                    />
                  ))
                ) : (
                  <div
                    style={{
                      gridColumn: "1 / -1",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: "var(--text-muted)",
                      fontSize: "12px",
                      gap: "6px",
                    }}
                  >
                    <Film size={15} />
                    空暗盒 · 等待上传 Leica M10 DNG
                  </div>
                )}
              </div>

              <div className="roll-card-body">
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "8px",
                  }}
                >
                  <span style={{ fontSize: "15px", fontWeight: 600 }}>{roll.title}</span>
                  <span className="stock-badge">
                    <span className="stock-dot" style={{ background: stockMeta.badgeVar }} />
                    {stockMeta.shortName}
                  </span>
                </div>

                <div
                  className="mono"
                  style={{ fontSize: "11px", color: "var(--text-muted)" }}
                >
                  {roll.slug}
                </div>

                <div
                  className="mono"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: "12px",
                    color: "var(--text-secondary)",
                    borderTop: "1px solid var(--border-subtle)",
                    paddingTop: "10px",
                  }}
                >
                  <span>底片 {roll.total_frames} 张</span>
                  <span>已选 {roll.selected_count}</span>
                  <span style={{ color: "var(--state-ready)" }}>
                    终稿 {roll.print_ready_count}
                  </span>
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {showCreate && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="装入新卷">
          <form className="modal-card" onSubmit={(e) => void handleSubmit(e)}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <h2 style={{ margin: 0, fontSize: "17px" }}>装入新卷（Create Roll）</h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setShowCreate(false)}
              >
                <X size={14} />
              </button>
            </div>

            <div className="control-block">
              <label className="control-label" htmlFor="roll-title-input">
                <span>卷名 / 拍摄日主题</span>
              </label>
              <input
                id="roll-title-input"
                type="text"
                className="text-input"
                placeholder="例如：Kyoto Day 2 · 哲学之道"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                autoFocus
              />
            </div>

            <div className="control-block">
              <div className="control-label">
                <span>默认胶卷（6 款锁定）</span>
              </div>
              <div className="stock-selector-grid">
                {STOCK_CATALOG.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`stock-chip ${stock === s.id ? "selected" : ""}`}
                    onClick={() => setStock(s.id)}
                  >
                    <span className="stock-dot" style={{ background: s.badgeVar }} />
                    <span>{s.shortName}</span>
                  </button>
                ))}
              </div>
            </div>

            {!isPositiveStock(stock) && (
              <div className="control-block">
                <div className="control-label">
                  <span>默认负片相纸</span>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  {PAPER_CATALOG.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`stock-chip ${paper === p.id ? "selected" : ""}`}
                      onClick={() => setPaper(p.id)}
                    >
                      <span>{p.displayName}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button
                type="button"
                className="btn"
                onClick={() => setShowCreate(false)}
              >
                取消
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? "创建中..." : "装卷并打开暗房"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
