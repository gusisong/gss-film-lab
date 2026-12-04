import { FormEvent, useState } from "react";
import { Plus, X } from "lucide-react";
import { CreateRollInput } from "../api/client";
import { RollSummary, STOCK_CATALOG, StockId } from "../types/api";
import { CanisterCard } from "../components/CanisterCard";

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
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await onCreateRoll({
        title: title.trim() || "Kyoto Roll",
        default_stock: stock,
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
          <h1 className="page-title">暗房片库（Roll Shelf）</h1>
          <p className="page-subtitle">
            35mm 商业暗盒片库 · 单卷 36 格物理封顶 · 纯黑暗盒为未显影潜影卷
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

      <div className="canister-shelf-grid">
        {rolls.map((roll) => (
          <CanisterCard key={roll.id} roll={roll} onOpenRoll={onOpenRoll} />
        ))}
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
                <span>默认胶卷（12 款锁定物理档案）</span>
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
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {s.shortName}
                    </span>
                  </button>
                ))}
              </div>
            </div>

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
