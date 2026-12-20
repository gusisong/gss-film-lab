import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AiStockRecommendationItem,
  BackgroundJobRecord,
  ExposureRating,
  FrameRecord,
  ProcessMode,
  StockId,
  TestStripItemInput,
  TestStripResponse,
  getStockMeta,
} from "../types/api";
import { IconBack, IconDevTank, IconTestStrip } from "./icons/EtchedIcons";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface TestStripModalProps {
  open: boolean;
  frames: FrameRecord[];
  recipes: AiStockRecommendationItem[];
  mode: "dev" | "reroll";
  currentStock: StockId;
  currentExposureRating: ExposureRating;
  currentProcessMode: ProcessMode;
  rawPurged?: boolean;
  busy?: boolean;
  initialFrameId?: string | null;
  onStartTestStripJob: (
    frameId: string,
    items: TestStripItemInput[]
  ) => Promise<BackgroundJobRecord<TestStripResponse>>;
  onGetLatestTestStripJob: (
    frameId: string
  ) => Promise<BackgroundJobRecord<TestStripResponse> | null>;
  onGetBackgroundJob: (
    jobId: string,
    signal?: AbortSignal
  ) => Promise<BackgroundJobRecord<TestStripResponse>>;
  onApplyRecipe: (payload: {
    stock: StockId;
    exposure_rating: ExposureRating;
    process_mode: ProcessMode;
  }) => Promise<void>;
  onClose: () => void;
}

const TIER_SHORT_LABELS: Record<string, string> = {
  character: "CHARACTER",
  primary: "★ BEST",
  alternate: "CONTRAST",
};

function formatDialShort(rating: ExposureRating, process: ProcessMode): string {
  const parts: string[] = [];
  if (rating === "over_2_3") parts.push("+⅔ EI");
  else if (rating === "over_1") parts.push("+1 EI");
  if (process === "push_1") parts.push("PUSH +1");
  else if (process === "push_2") parts.push("PUSH +2");
  return parts.join(" · ") || "BOX";
}

function pickDefaultAnchorFrame(frames: FrameRecord[]): FrameRecord | null {
  if (frames.length === 0) return null;
  const active = frames.filter((f) => f.selected_for_print);
  const pool = active.length > 0 ? active : frames;
  return pool[Math.floor(pool.length / 2)] ?? frames[0];
}

export function TestStripModal({
  open,
  frames,
  recipes,
  mode,
  currentStock,
  currentExposureRating,
  currentProcessMode,
  rawPurged = false,
  busy = false,
  initialFrameId = null,
  onStartTestStripJob,
  onGetLatestTestStripJob,
  onGetBackgroundJob,
  onApplyRecipe,
  onClose,
}: TestStripModalProps) {
  const orderedFrames = useMemo(
    () => [...frames].sort((a, b) => a.frame_index - b.frame_index),
    [frames]
  );

  const normalizedRecipes = useMemo(() => {
    const order = ["character", "primary", "alternate"];
    return [...recipes]
      .sort((a, b) => order.indexOf(a.tier) - order.indexOf(b.tier))
      .slice(0, 3);
  }, [recipes]);

  const recipeSignature = useMemo(
    () =>
      normalizedRecipes
        .map((r) => `${r.tier}:${r.stock_id}:${r.exposure_rating}:${r.process_mode}`)
        .join("|"),
    [normalizedRecipes]
  );

  const [anchorFrameId, setAnchorFrameId] = useState<string | null>(null);
  const [activeIdx, setActiveIdx] = useState(1);
  const [viewMode, setViewMode] = useState<"single" | "three_up">("single");
  const [running, setRunning] = useState(false);
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stripCache, setStripCache] = useState<Record<string, TestStripResponse>>({});
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    setStripCache({});
    setActiveJobId(null);
    setRunning(false);
    setError(null);
  }, [recipeSignature]);

  useEffect(() => {
    if (!open) return;
    const defaultFrame = pickDefaultAnchorFrame(orderedFrames);
    const preferredFrame =
      initialFrameId && orderedFrames.some((f) => f.id === initialFrameId)
        ? initialFrameId
        : null;
    setAnchorFrameId((prev) =>
      preferredFrame ??
      (prev && orderedFrames.some((f) => f.id === prev) ? prev : defaultFrame?.id ?? null)
    );
    const primaryIdx = normalizedRecipes.findIndex((r) => r.tier === "primary");
    setActiveIdx(primaryIdx >= 0 ? primaryIdx : 0);
    setError(null);
  }, [initialFrameId, normalizedRecipes, open, orderedFrames]);

  // Recover in-flight or recently completed async test-strip job when opening or switching frame.
  useEffect(() => {
    if (!open || !anchorFrameId || stripCache[anchorFrameId]) return;
    let cancelled = false;
    void (async () => {
      try {
        const latest = await onGetLatestTestStripJob(anchorFrameId);
        if (cancelled || !latest) return;
        if (latest.status === "queued" || latest.status === "running") {
          setActiveJobId(latest.id);
          setRunning(true);
        } else if (latest.status === "succeeded" && latest.result) {
          const res = latest.result;
          setStripCache((prev) => ({ ...prev, [anchorFrameId]: res }));
          const pIdx = res.variants.findIndex((v) => v.tier === "primary");
          setActiveIdx(pIdx >= 0 ? pIdx : 0);
        }
      } catch {
        // Ignore transient lookup errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [anchorFrameId, onGetLatestTestStripJob, open, stripCache]);

  // Poll active async test-strip job + immediate refresh on returning from screen lock.
  useEffect(() => {
    if (!open || !activeJobId) return;
    let cancelled = false;
    let timerId: number | null = null;
    const controller = new AbortController();

    const pollOnce = async () => {
      try {
        const job = await onGetBackgroundJob(activeJobId, controller.signal);
        if (cancelled || controller.signal.aborted) return;
        if (job.status === "succeeded" && job.result) {
          const targetFrameId = job.frame_id ?? anchorFrameId;
          if (targetFrameId) {
            setStripCache((prev) => ({ ...prev, [targetFrameId]: job.result! }));
          }
          const pIdx = job.result.variants.findIndex((v) => v.tier === "primary");
          setActiveIdx(pIdx >= 0 ? pIdx : 0);
          setActiveJobId(null);
          setRunning(false);
          return;
        }
        if (job.status === "failed") {
          setError(job.error_message || "Test strip render failed.");
          setActiveJobId(null);
          setRunning(false);
          return;
        }
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
      if (!cancelled && !controller.signal.aborted) {
        timerId = window.setTimeout(() => void pollOnce(), 1500);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (timerId !== null) window.clearTimeout(timerId);
        void pollOnce();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    timerId = window.setTimeout(() => void pollOnce(), 1000);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeJobId, anchorFrameId, onGetBackgroundJob, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !running && !busy) {
        onClose();
      } else if (e.key === "ArrowLeft") {
        setActiveIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "ArrowRight") {
        setActiveIdx((i) => Math.min(Math.max(0, normalizedRecipes.length - 1), i + 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, normalizedRecipes.length, onClose, open, running]);

  if (!open) return null;

  const anchorFrame =
    orderedFrames.find((f) => f.id === anchorFrameId) ?? orderedFrames[0] ?? null;
  const activeResult = anchorFrame ? stripCache[anchorFrame.id] ?? null : null;
  const variants = activeResult?.variants ?? [];
  const isPortraitAnchor = activeResult
    ? activeResult.height > activeResult.width
    : !!anchorFrame && anchorFrame.height > anchorFrame.width;
  const clampedIdx = Math.min(
    activeIdx,
    Math.max(0, (variants.length > 0 ? variants.length : normalizedRecipes.length) - 1)
  );
  const selectedVariant = variants[clampedIdx] ?? null;
  const selectedRecipe = normalizedRecipes[clampedIdx] ?? normalizedRecipes[0] ?? null;

  const targetStock = selectedVariant?.stock ?? selectedRecipe?.stock_id ?? currentStock;
  const targetMeta = getStockMeta(targetStock);
  const targetRating: ExposureRating = targetMeta.supportsOverexposureRating
    ? selectedVariant?.exposure_rating ?? selectedRecipe?.exposure_rating ?? "box"
    : "box";
  const targetProcess: ProcessMode = targetMeta.supportsPushProcess
    ? selectedVariant?.process_mode ?? selectedRecipe?.process_mode ?? "normal"
    : "normal";

  const isApplied =
    mode === "reroll" &&
    targetStock === currentStock &&
    targetRating === currentExposureRating &&
    targetProcess === currentProcessMode;

  const handleRunStrip = async () => {
    if (!anchorFrame || normalizedRecipes.length < 2 || rawPurged || running) return;
    playMechanicalSound("switch");
    setRunning(true);
    setError(null);
    try {
      const items: TestStripItemInput[] = normalizedRecipes.map((r) => {
        const meta = getStockMeta(r.stock_id);
        return {
          tier: r.tier,
          stock: r.stock_id,
          exposure_rating: meta.supportsOverexposureRating ? r.exposure_rating : "box",
          process_mode: meta.supportsPushProcess ? r.process_mode : "normal",
        };
      });
      const job = await onStartTestStripJob(anchorFrame.id, items);
      if (job.status === "succeeded" && job.result) {
        setStripCache((prev) => ({ ...prev, [anchorFrame.id]: job.result! }));
        const pIdx = job.result.variants.findIndex((v) => v.tier === "primary");
        setActiveIdx(pIdx >= 0 ? pIdx : 0);
        setRunning(false);
      } else if (job.status === "failed") {
        setError(job.error_message || "Test strip render failed.");
        setRunning(false);
      } else {
        setActiveJobId(job.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRunning(false);
    }
  };

  const modalNode = (
    <div
      className="test-strip-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="3-Stock Darkroom Test Strip"
    >
      <header className="test-strip-topbar">
        <button
          type="button"
          className="topbar-icon-btn"
          aria-label="Close Test Strip"
          disabled={busy}
          onClick={() => {
            playMechanicalSound("detent");
            onClose();
          }}
        >
          <IconBack size={20} />
        </button>

        <div className="test-strip-title-wrap mono">
          <span className="test-strip-title">TEST STRIP</span>
          {anchorFrame && (
            <span className="test-strip-frame-pill">{anchorFrame.frame_number}</span>
          )}
        </div>

        <div className="test-strip-view-switch mono" role="tablist" aria-label="Compare Mode">
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "single"}
            className={`test-strip-view-btn ${viewMode === "single" ? "is-active" : ""}`}
            onClick={() => {
              playMechanicalSound("detent");
              setViewMode("single");
            }}
          >
            1×
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "three_up"}
            className={`test-strip-view-btn ${viewMode === "three_up" ? "is-active" : ""}`}
            onClick={() => {
              playMechanicalSound("detent");
              setViewMode("three_up");
            }}
          >
            3-UP
          </button>
        </div>
      </header>

      {/* Anchor Frame Selector Strip */}
      <div className="test-strip-anchor-bar" role="listbox" aria-label="Anchor Frame">
        {orderedFrames.map((f) => {
          const isSelected = anchorFrame?.id === f.id;
          const hasResult = Boolean(stripCache[f.id]);
          const thumb =
            f.contact_thumb_url ?? f.latent_thumb_url ?? f.contact_url ?? f.latent_url ?? "";
          return (
            <button
              key={f.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              disabled={running}
              className={`test-strip-anchor-item ${isSelected ? "is-active" : ""} ${
                hasResult ? "has-result" : ""
              }`}
              onClick={() => {
                playMechanicalSound("detent");
                setAnchorFrameId(f.id);
                setError(null);
              }}
            >
              <div className="test-strip-anchor-thumb">
                {thumb && (
                  <img
                    src={thumb}
                    alt=""
                    loading="lazy"
                    draggable={false}
                  />
                )}
              </div>
              <span className="test-strip-anchor-num mono">{f.frame_number}</span>
            </button>
          );
        })}
      </div>

      {/* Main Lightbox Comparison Stage */}
      <div
        className={`test-strip-stage ${
          activeResult && variants.length > 0 && viewMode === "single" ? "is-single-mode" : ""
        }`}
      >
        {error && (
          <div className="alert-banner halted mono" style={{ margin: "0 0 10px" }}>
            <span>{error}</span>
          </div>
        )}

        {activeResult && variants.length > 0 ? (
          viewMode === "single" ? (
            <div
              className="test-strip-single-wrap"
              onTouchStart={(e) => {
                if (e.touches.length === 1) touchStartXRef.current = e.touches[0].clientX;
              }}
              onTouchEnd={(e) => {
                if (touchStartXRef.current === null || e.changedTouches.length !== 1) return;
                const dx = e.changedTouches[0].clientX - touchStartXRef.current;
                touchStartXRef.current = null;
                if (Math.abs(dx) < 36) return;
                if (dx < 0 && clampedIdx < variants.length - 1) {
                  playMechanicalSound("detent");
                  setActiveIdx(clampedIdx + 1);
                } else if (dx > 0 && clampedIdx > 0) {
                  playMechanicalSound("detent");
                  setActiveIdx(clampedIdx - 1);
                }
              }}
            >
              <div className="test-strip-single-frame">
                {selectedVariant && (
                  <img
                    key={selectedVariant.variant_key}
                    src={selectedVariant.image_url}
                    alt={`${anchorFrame?.frame_number ?? ""} ${targetMeta.displayName}`}
                    className="test-strip-single-img"
                    draggable={false}
                  />
                )}
              </div>

              <div className="test-strip-tabs" role="tablist" aria-label="Test Strip Emulsions">
                {variants.map((v, idx) => {
                  const meta = getStockMeta(v.stock);
                  const active = idx === clampedIdx;
                  return (
                    <button
                      key={v.variant_key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`test-strip-tab ${active ? "is-active" : ""}`}
                      onClick={() => {
                        if (idx !== clampedIdx) {
                          playMechanicalSound("detent");
                          setActiveIdx(idx);
                        }
                      }}
                    >
                      <span className="test-strip-tab-tier mono">
                        {TIER_SHORT_LABELS[v.tier] ?? `STRIP ${idx + 1}`}
                      </span>
                      <span className="test-strip-tab-stock mono">
                        <span
                          className="printer-note-dot"
                          style={{ backgroundColor: meta.badgeVar }}
                          aria-hidden="true"
                        />
                        <span>{meta.shortName.toUpperCase()}</span>
                      </span>
                      <span className="test-strip-tab-dial mono">
                        {formatDialShort(v.exposure_rating, v.process_mode)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className={`test-strip-three-up ${isPortraitAnchor ? "is-portrait" : ""}`}>
              {variants.map((v, idx) => {
                const meta = getStockMeta(v.stock);
                const active = idx === clampedIdx;
                return (
                  <button
                    key={v.variant_key}
                    type="button"
                    className={`test-strip-up-card ${active ? "is-active" : ""}`}
                    onClick={() => {
                      playMechanicalSound("detent");
                      setActiveIdx(idx);
                      setViewMode("single");
                    }}
                  >
                    <div className="test-strip-up-head mono">
                      <span className="test-strip-up-tier">
                        {TIER_SHORT_LABELS[v.tier] ?? `STRIP ${idx + 1}`}
                      </span>
                      <span className="test-strip-up-stock">
                        <span
                          className="printer-note-dot"
                          style={{ backgroundColor: meta.badgeVar }}
                          aria-hidden="true"
                        />
                        <span>
                          {isPortraitAnchor
                            ? meta.shortName.toUpperCase()
                            : meta.displayName.toUpperCase()}
                        </span>
                      </span>
                      {!isPortraitAnchor && (
                        <span className="test-strip-up-dial">
                          {formatDialShort(v.exposure_rating, v.process_mode)}
                        </span>
                      )}
                    </div>
                    <div className="test-strip-up-img-wrap">
                      <img src={v.image_url} alt={meta.displayName} draggable={false} />
                    </div>
                  </button>
                );
              })}
            </div>
          )
        ) : (
          <div className="test-strip-empty-stage">
            {anchorFrame && (
              <div
                className={`test-strip-preview-card ${isPortraitAnchor ? "is-portrait" : ""}`}
              >
                <img
                  src={
                    anchorFrame.contact_url ??
                    anchorFrame.latent_url ??
                    anchorFrame.contact_thumb_url ??
                    anchorFrame.latent_thumb_url ??
                    ""
                  }
                  alt={anchorFrame.frame_number}
                  draggable={false}
                />
              </div>
            )}
            <div className="test-strip-recipe-summary mono">
              {normalizedRecipes.map((r) => {
                const meta = getStockMeta(r.stock_id);
                return (
                  <span key={`${r.tier}-${r.stock_id}`} className="test-strip-chip">
                    <span
                      className="printer-note-dot"
                      style={{ backgroundColor: meta.badgeVar }}
                      aria-hidden="true"
                    />
                    <span>{meta.shortName.toUpperCase()}</span>
                  </span>
                );
              })}
            </div>
            <button
              type="button"
              className="btn btn-primary mono test-strip-run-btn"
              disabled={!anchorFrame || rawPurged || running || normalizedRecipes.length < 2}
              onClick={() => void handleRunStrip()}
            >
              <IconTestStrip size={16} />
              <span>
                {running
                  ? `EXPOSING ${normalizedRecipes.length} STRIPS...`
                  : `RUN ${normalizedRecipes.length}-STOCK STRIP · ${anchorFrame?.frame_number ?? ""}`}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Footer Action Bar */}
      <footer className="test-strip-footer">
        {activeResult && anchorFrame && (
          <button
            type="button"
            className="btn mono test-strip-rerun-btn"
            disabled={running || rawPurged}
            onClick={() => void handleRunStrip()}
          >
            <IconTestStrip size={15} />
            <span>{running ? "..." : "RE-STRIP"}</span>
          </button>
        )}
        <button
          type="button"
          className={`btn btn-primary mono test-strip-apply-btn ${isApplied ? "is-applied" : ""}`}
          disabled={busy || running || rawPurged || isApplied || !selectedRecipe}
          onClick={() => {
            if (isApplied || !selectedRecipe) return;
            playMechanicalSound("switch");
            void onApplyRecipe({
              stock: targetStock,
              exposure_rating: targetRating,
              process_mode: targetProcess,
            });
          }}
        >
          <IconDevTank size={16} />
          <span>
            {busy
              ? mode === "reroll"
                ? "RE-ROLLING..."
                : "DEVELOPING..."
              : isApplied
                ? `APPLIED · ${targetMeta.shortName.toUpperCase()}`
                : mode === "reroll"
                  ? `RE-ROLL · ${targetMeta.shortName.toUpperCase()}`
                  : `DEV RECIPE · ${targetMeta.shortName.toUpperCase()}`}
          </span>
        </button>
      </footer>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
