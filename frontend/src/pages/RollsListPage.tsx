import { FormEvent, useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { CreateRollInput } from "../api/client";
import { RollSummary, STOCK_CATALOG, StockId } from "../types/api";
import { CanisterCard } from "../components/CanisterCard";

interface RollsListPageProps {
  rolls: RollSummary[];
  onOpenRoll: (rollId: string) => void;
  onCreateRoll: (input: CreateRollInput) => Promise<void>;
}

function getShelfColumns(): number {
  if (typeof window === "undefined") return 5;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const isPortrait = h >= w;
  if (isPortrait) {
    if (w <= 599) return 2;
    if (w <= 1024) return 3;
    return 5;
  }
  if (w <= 932 && h <= 500) return 3;
  if (w <= 1180) return 4;
  return 5;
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
  const [cols, setCols] = useState<number>(() => getShelfColumns());

  useEffect(() => {
    const onResize = () => setCols(getShelfColumns());
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const tiers: RollSummary[][] = [];
  for (let i = 0; i < rolls.length; i += cols) {
    tiers.push(rolls.slice(i, i + cols));
  }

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
        <h1 className="page-title">干燥箱片库</h1>

        <button
          type="button"
          className="btn btn-primary btn-sm"
          onClick={() => setShowCreate(true)}
        >
          <Plus size={14} />
          <span>装入新卷</span>
        </button>
      </div>

      <div className="dry-cabinet-body">
        {tiers.map((tierRolls, idx) => (
          <div key={`tier-${idx}`} className="dry-cabinet-tier">
            <div
              className="dry-cabinet-tier-grid"
              style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {tierRolls.map((roll) => (
                <CanisterCard key={roll.id} roll={roll} onOpenRoll={onOpenRoll} />
              ))}
            </div>
            <div className="dry-cabinet-plank" aria-hidden="true" />
          </div>
        ))}

        {rolls.length === 0 && (
          <div className="dry-cabinet-empty mono">
            干燥箱暂无胶卷 · 点击右上角「装入新卷」导入 M10 DNG
          </div>
        )}
      </div>

      {showCreate && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="装入新卷">
          <form className="modal-card" onSubmit={(e) => void handleSubmit(e)}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <h2 style={{ margin: 0, fontSize: "17px" }}>装入新卷</h2>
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
                <span>胶卷型号（12 款锁定）</span>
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
                {submitting ? "创建中..." : "装卷入库"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
