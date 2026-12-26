import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BackgroundJobRecord,
  DEFAULT_EV_BRACKET_STOPS,
  DiffusionFilterId,
  EvBracketApplyInput,
  EvBracketResponse,
  EvBracketVariantResult,
  FrameRecord,
  getStockMeta,
} from "../types/api";
import { IconBack, IconBracket, IconCheck } from "./icons/EtchedIcons";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { computeReleaseVelocity, rubberBand } from "../utils/motionPhysics";

interface EvBracketModalProps {
  open: boolean;
  frame: FrameRecord;
  diffusion: DiffusionFilterId;
  rawPurged?: boolean;
  onStartJob: (
    frameId: string,
    opts?: { ev_stops?: number[]; diffusion?: DiffusionFilterId }
  ) => Promise<BackgroundJobRecord<EvBracketResponse>>;
  onGetLatestJob: (
    frameId: string
  ) => Promise<BackgroundJobRecord<EvBracketResponse> | null>;
  onGetBackgroundJob: (
    jobId: string,
    signal?: AbortSignal
  ) => Promise<BackgroundJobRecord<EvBracketResponse>>;
  onApplyVariant: (frame: FrameRecord, payload: EvBracketApplyInput) => Promise<void>;
  onLocalEvBracket?: (
    frame: FrameRecord,
    evStops: number[],
    diffusion: DiffusionFilterId,
    onProgress: (done: number, total: number) => void
  ) => Promise<EvBracketResponse | null>;
  onClose: () => void;
}

function formatEvShort(ev: number): string {
  if (Math.abs(ev) < 0.05) return "0.0";
  return ev > 0 ? `+${ev.toFixed(1)}` : ev.toFixed(1);
}

function pickBaselineEv(list: EvBracketVariantResult[]): number {
  const baseStop =
    list.find((v) => v.is_baseline) ??
    list.find((v) => Math.abs(v.exposure_ev) < 0.05) ??
    list[Math.floor(list.length / 2)];
  return baseStop?.exposure_ev ?? 0.0;
}

export function EvBracketModal({
  open,
  frame,
  diffusion,
  rawPurged = false,
  onStartJob,
  onGetLatestJob,
  onGetBackgroundJob,
  onApplyVariant,
  onLocalEvBracket,
  onClose,
}: EvBracketModalProps) {
  const meta = getStockMeta(frame.params.stock);
  const [viewMode, setViewMode] = useState<"strip" | "single">("strip");
  const [result, setResult] = useState<EvBracketResponse | null>(null);
  const [selectedEv, setSelectedEv] = useState<number>(0.0);
  const [running, setRunning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 6 });
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const singleWrapRef = useRef<HTMLDivElement | null>(null);
  const singleImgRef = useRef<HTMLDivElement | null>(null);
  const stripViewportRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const cardCentersRef = useRef<number[]>([]);
  const strideRef = useRef<number>(220);
  const scrollRafRef = useRef<number | null>(null);
  const lastDetentIdxRef = useRef<number>(-1);
  const suppressScrollSyncUntilRef = useRef<number>(0);
  const [singleSlideDir, setSingleSlideDir] = useState<"prev" | "next" | null>(null);

  const isPortrait = frame.height > frame.width;

  const variants = result?.variants ?? [];
  const stripVariants = useMemo(
    () => [...variants].sort((a, b) => b.exposure_ev - a.exposure_ev),
    [variants]
  );

  const matchesFrameRecipe = useMemo(() => {
    return (res: EvBracketResponse | null) =>
      Boolean(
        res &&
          res.frame_id === frame.id &&
          res.stock === frame.params.stock &&
          res.diffusion === diffusion &&
          res.variants.length > 0
      );
  }, [diffusion, frame.id, frame.params.stock]);

  const cacheCardGeometry = useCallback(() => {
    const centers: number[] = [];
    for (let i = 0; i < stripVariants.length; i++) {
      const card = cardRefs.current[i];
      centers.push(card ? card.offsetTop + card.offsetHeight / 2 : 0);
    }
    cardCentersRef.current = centers;
    const firstCard = cardRefs.current[0];
    const secondCard = cardRefs.current[1];
    strideRef.current =
      firstCard && secondCard
        ? Math.max(1, secondCard.offsetTop - firstCard.offsetTop)
        : firstCard
          ? Math.max(1, firstCard.offsetHeight + 14)
          : 220;
  }, [stripVariants.length]);

  const syncStripVisuals = useCallback(
    (allowSelectionUpdate: boolean) => {
      const vp = stripViewportRef.current;
      if (!vp || stripVariants.length === 0) return;

      if (cardCentersRef.current.length !== stripVariants.length) {
        cacheCardGeometry();
      }
      const centers = cardCentersRef.current;
      const stride = Math.max(1, strideRef.current);
      const vpCenter = vp.scrollTop + vp.clientHeight / 2;

      let nearestIdx = 0;
      let nearestDist = Number.POSITIVE_INFINITY;

      for (let i = 0; i < stripVariants.length; i++) {
        const card = cardRefs.current[i];
        if (!card) continue;
        const rawDelta = Math.abs(centers[i] - vpCenter);
        if (rawDelta < nearestDist) {
          nearestDist = rawDelta;
          nearestIdx = i;
        }
        const norm = Math.min(1, rawDelta / stride);
        const scale = 1 - 0.065 * norm;
        const opacity = 1 - 0.32 * norm;
        card.style.transform = `translate3d(0, 0, 0) scale(${scale.toFixed(4)})`;
        card.style.opacity = opacity.toFixed(3);
      }

      if (
        allowSelectionUpdate &&
        performance.now() >= suppressScrollSyncUntilRef.current &&
        nearestIdx !== lastDetentIdxRef.current
      ) {
        lastDetentIdxRef.current = nearestIdx;
        const target = stripVariants[nearestIdx];
        playMechanicalSound(target.is_baseline ? "latch" : "detent");
        setSelectedEv(target.exposure_ev);
      }
    },
    [cacheCardGeometry, stripVariants]
  );

  const scrollToStripIndex = useCallback(
    (index: number, behavior: ScrollBehavior, updateSelection = true) => {
      const vp = stripViewportRef.current;
      const card = cardRefs.current[index];
      if (!vp || !card || !stripVariants[index]) return;
      const targetTop = Math.max(0, card.offsetTop - (vp.clientHeight - card.offsetHeight) / 2);
      suppressScrollSyncUntilRef.current = performance.now() + (behavior === "instant" ? 180 : 420);
      lastDetentIdxRef.current = index;
      if (updateSelection) {
        setSelectedEv(stripVariants[index].exposure_ev);
      }
      vp.scrollTo({ top: targetTop, behavior });
      requestAnimationFrame(() => syncStripVisuals(false));
    },
    [stripVariants, syncStripVisuals]
  );

  // Recover cached or in-flight EV bracket job when opening modal. Always default to BASE (0.0 EV).
  useEffect(() => {
    if (!open) return;
    setError(null);
    setViewMode("strip");
    setSelectedEv(0.0);
    lastDetentIdxRef.current = -1;
    let cancelled = false;
    void (async () => {
      try {
        const latest = await onGetLatestJob(frame.id);
        if (cancelled || !latest) return;
        if (latest.status === "queued" || latest.status === "running") {
          setActiveJobId(latest.id);
          setRunning(true);
          setProgress({
            done: latest.progress_done || 0,
            total: Math.max(1, latest.progress_total || DEFAULT_EV_BRACKET_STOPS.length),
          });
        } else if (latest.status === "succeeded" && latest.result && matchesFrameRecipe(latest.result)) {
          setResult(latest.result);
          setSelectedEv(pickBaselineEv(latest.result.variants));
        } else {
          setResult(null);
        }
      } catch {
        // Ignore transient lookup error on open.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [diffusion, frame.id, matchesFrameRecipe, onGetLatestJob, open]);

  // Poll active background bracket job + instant visibility resume.
  useEffect(() => {
    if (!open || !activeJobId) return;
    let cancelled = false;
    let timerId: number | null = null;
    const controller = new AbortController();

    const pollOnce = async () => {
      try {
        const job = await onGetBackgroundJob(activeJobId, controller.signal);
        if (cancelled || controller.signal.aborted) return;
        setProgress({
          done: job.progress_done || 0,
          total: Math.max(1, job.progress_total || DEFAULT_EV_BRACKET_STOPS.length),
        });
        if (job.status === "succeeded" && job.result) {
          setResult(job.result);
          setSelectedEv(pickBaselineEv(job.result.variants));
          setActiveJobId(null);
          setRunning(false);
          playMechanicalSound("detent");
          return;
        }
        if (job.status === "failed") {
          setError(job.error_message || "EV bracket render failed.");
          setActiveJobId(null);
          setRunning(false);
          return;
        }
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
      if (!cancelled && !controller.signal.aborted) {
        timerId = window.setTimeout(() => void pollOnce(), 1200);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (timerId !== null) window.clearTimeout(timerId);
        void pollOnce();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    timerId = window.setTimeout(() => void pollOnce(), 800);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [activeJobId, onGetBackgroundJob, open]);

  // Keep symmetric end-padding and center selected stop (BASE 0.0 on open) synchronously without flicker.
  useLayoutEffect(() => {
    cardRefs.current.length = stripVariants.length;
    if (!open || viewMode !== "strip" || stripVariants.length === 0) return;

    const layoutAndCenter = () => {
      const vp = stripViewportRef.current;
      const firstCard = cardRefs.current[0];
      if (!vp || !firstCard) return;
      const padY = Math.max(24, Math.round((vp.clientHeight - firstCard.offsetHeight) / 2));
      vp.style.setProperty("--strip-pad-y", `${padY}px`);
      cacheCardGeometry();

      const matchIdx = stripVariants.findIndex((v) => Math.abs(v.exposure_ev - selectedEv) < 0.05);
      const baseIdx = stripVariants.findIndex((v) => v.is_baseline);
      const targetIdx =
        matchIdx >= 0 ? matchIdx : baseIdx >= 0 ? baseIdx : Math.floor(stripVariants.length / 2);

      scrollToStripIndex(targetIdx, "instant", false);
      syncStripVisuals(false);
    };

    layoutAndCenter();

    const onResize = () => {
      const vp = stripViewportRef.current;
      const firstCard = cardRefs.current[0];
      if (!vp || !firstCard) return;
      const padY = Math.max(24, Math.round((vp.clientHeight - firstCard.offsetHeight) / 2));
      vp.style.setProperty("--strip-pad-y", `${padY}px`);
      cacheCardGeometry();
      const activeIdx =
        lastDetentIdxRef.current >= 0 && lastDetentIdxRef.current < stripVariants.length
          ? lastDetentIdxRef.current
          : stripVariants.findIndex((v) => v.is_baseline);
      if (activeIdx >= 0) {
        scrollToStripIndex(activeIdx, "instant", false);
        syncStripVisuals(false);
      }
    };

    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
    };
    // Intentionally omit `selectedEv` so user scrolling doesn't snap back via layout effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheCardGeometry, open, viewMode, stripVariants, scrollToStripIndex, syncStripVisuals]);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !applying) {
        e.stopPropagation();
        onClose();
      }
      if (!result || result.variants.length === 0) return;

      if (viewMode === "strip") {
        const curStripIdx = stripVariants.findIndex(
          (v) => Math.abs(v.exposure_ev - selectedEv) < 0.05
        );
        if (e.key === "ArrowUp" && curStripIdx > 0) {
          e.preventDefault();
          e.stopPropagation();
          const next = stripVariants[curStripIdx - 1];
          playMechanicalSound(next.is_baseline ? "latch" : "detent");
          scrollToStripIndex(curStripIdx - 1, "smooth", true);
        } else if (e.key === "ArrowDown" && curStripIdx >= 0 && curStripIdx < stripVariants.length - 1) {
          e.preventDefault();
          e.stopPropagation();
          const next = stripVariants[curStripIdx + 1];
          playMechanicalSound(next.is_baseline ? "latch" : "detent");
          scrollToStripIndex(curStripIdx + 1, "smooth", true);
        }
        return;
      }

      const curIdx = result.variants.findIndex((v) => Math.abs(v.exposure_ev - selectedEv) < 0.05);
      if (e.key === "ArrowLeft" && curIdx > 0) {
        e.stopPropagation();
        setSelectedEv(result.variants[curIdx - 1].exposure_ev);
      } else if (e.key === "ArrowRight" && curIdx >= 0 && curIdx < result.variants.length - 1) {
        e.stopPropagation();
        setSelectedEv(result.variants[curIdx + 1].exposure_ev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applying, onClose, open, result, scrollToStripIndex, selectedEv, stripVariants, viewMode]);

  // Live 1:1 horizontal drag tracking for 1x single-stop comparison
  const variantsRef = useRef(variants);
  variantsRef.current = variants;
  const selectedEvRef = useRef(selectedEv);
  selectedEvRef.current = selectedEv;

  useEffect(() => {
    if (!open || viewMode !== "single" || variants.length === 0) return;
    const el = singleWrapRef.current;
    if (!el) return;

    let startX = 0;
    let startY = 0;
    let latestDx = 0;
    let lock: "none" | "h" | "ignore" = "none";
    let rafId: number | null = null;
    let samples: Array<{ v: number; t: number }> = [];

    const applyDrag = () => {
      rafId = null;
      const imgWrap = singleImgRef.current;
      if (!imgWrap) return;
      const list = variantsRef.current;
      const curIdx = Math.max(
        0,
        list.findIndex((v) => Math.abs(v.exposure_ev - selectedEvRef.current) < 0.05)
      );
      const atEdge = (latestDx > 0 && curIdx <= 0) || (latestDx < 0 && curIdx >= list.length - 1);
      const visualDx = atEdge ? rubberBand(latestDx, 60, 140) : latestDx;
      imgWrap.style.transition = "none";
      imgWrap.style.transform = `translate3d(${visualDx.toFixed(1)}px, 0, 0)`;
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      latestDx = 0;
      lock = "none";
      samples = [{ v: startX, t: performance.now() }];
    };

    const onTouchMove = (e: TouchEvent) => {
      if (lock === "ignore" || e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (lock === "none") {
        if (Math.hypot(dx, dy) < 8) return;
        lock = Math.abs(dx) > Math.abs(dy) * 1.15 ? "h" : "ignore";
        if (lock === "ignore") return;
      }
      if (e.cancelable) e.preventDefault();
      latestDx = dx;
      samples.push({ v: e.touches[0].clientX, t: performance.now() });
      if (samples.length > 5) samples.shift();
      if (rafId === null) rafId = requestAnimationFrame(applyDrag);
    };

    const onTouchEnd = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (lock !== "h") return;
      lock = "none";
      const vx = computeReleaseVelocity(samples);
      const list = variantsRef.current;
      const curIdx = Math.max(
        0,
        list.findIndex((v) => Math.abs(v.exposure_ev - selectedEvRef.current) < 0.05)
      );
      const imgWrap = singleImgRef.current;
      if ((latestDx < -42 || vx < -0.35) && curIdx < list.length - 1) {
        if (imgWrap) {
          imgWrap.style.transition = "";
          imgWrap.style.transform = "";
        }
        playMechanicalSound("detent");
        setSingleSlideDir("next");
        setSelectedEv(list[curIdx + 1].exposure_ev);
        return;
      }
      if ((latestDx > 42 || vx > 0.35) && curIdx > 0) {
        if (imgWrap) {
          imgWrap.style.transition = "";
          imgWrap.style.transform = "";
        }
        playMechanicalSound("detent");
        setSingleSlideDir("prev");
        setSelectedEv(list[curIdx - 1].exposure_ev);
        return;
      }
      if (imgWrap) {
        imgWrap.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
        imgWrap.style.transform = "translate3d(0, 0, 0)";
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [open, variants.length, viewMode]);

  if (!open) return null;

  const selectedIdx = Math.max(
    0,
    variants.findIndex((v) => Math.abs(v.exposure_ev - selectedEv) < 0.05)
  );
  const selectedVariant = variants[selectedIdx] ?? null;

  const isAlreadyApplied =
    selectedVariant !== null &&
    Math.abs(selectedVariant.exposure_ev - frame.params.exposure_ev) < 0.05 &&
    selectedVariant.diffusion === frame.params.lens_filter.diffusion;

  const handleRunBracket = async () => {
    if (rawPurged || running) return;
    playMechanicalSound("switch");
    setRunning(true);
    setError(null);
    setProgress({ done: 0, total: DEFAULT_EV_BRACKET_STOPS.length });
    try {
      if (onLocalEvBracket) {
        const localResult = await onLocalEvBracket(
          frame,
          [...DEFAULT_EV_BRACKET_STOPS],
          diffusion,
          (done, total) => setProgress({ done, total })
        );
        if (localResult) {
          setResult(localResult);
          setSelectedEv(pickBaselineEv(localResult.variants));
          setRunning(false);
          playMechanicalSound("detent");
          return;
        }
      }
      const job = await onStartJob(frame.id, {
        ev_stops: [...DEFAULT_EV_BRACKET_STOPS],
        diffusion,
      });
      if (job.status === "succeeded" && job.result) {
        setResult(job.result);
        setSelectedEv(pickBaselineEv(job.result.variants));
        setRunning(false);
        playMechanicalSound("detent");
      } else if (job.status === "failed") {
        setError(job.error_message || "EV bracket render failed.");
        setRunning(false);
      } else {
        setActiveJobId(job.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRunning(false);
    }
  };

  const handleApply = async () => {
    if (!selectedVariant || isAlreadyApplied || applying || rawPurged) return;
    playMechanicalSound("switch");
    setApplying(true);
    setError(null);
    try {
      await onApplyVariant(frame, {
        exposure_ev: selectedVariant.exposure_ev,
        diffusion: selectedVariant.diffusion,
        variant_key: selectedVariant.variant_key,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setApplying(false);
    }
  };

  const modalNode = (
    <div
      className="test-strip-backdrop ev-bracket-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="EV Exposure Bracket"
    >
      <header className="test-strip-topbar">
        <button
          type="button"
          className="topbar-icon-btn"
          aria-label="Close EV Bracket"
          disabled={applying}
          onClick={() => {
            playMechanicalSound("detent");
            onClose();
          }}
        >
          <IconBack size={20} />
        </button>

        <div className="test-strip-title-wrap mono">
          <span className="test-strip-title">EV BRACKET</span>
          <span className="test-strip-frame-pill">{frame.frame_number}</span>
        </div>

        <div
          className="test-strip-view-switch mono"
          role="tablist"
          aria-label="Bracket View"
          style={{ "--seg-index": viewMode === "strip" ? 0 : 1 } as React.CSSProperties}
        >
          <span className="test-strip-view-thumb" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === "strip"}
            className={`test-strip-view-btn ${viewMode === "strip" ? "is-active" : ""}`}
            onClick={() => {
              playMechanicalSound("detent");
              setViewMode("strip");
            }}
          >
            STRIP
          </button>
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
        </div>
      </header>

      <div className="ev-bracket-meta-bar mono">
        <span>{meta.shortName.toUpperCase()} · +1.0 .. -1.0 EV</span>
      </div>

      <div
        className={`test-strip-stage ev-bracket-stage ${
          variants.length > 0 && viewMode === "single"
            ? "is-single-mode"
            : variants.length > 0 && viewMode === "strip"
              ? "is-strip-mode"
              : ""
        }`}
      >
        {error && (
          <div className="alert-banner halted mono" style={{ margin: "10px 12px 0" }}>
            <span>{error}</span>
          </div>
        )}

        {variants.length > 0 ? (
          viewMode === "strip" ? (
            <div className={`ev-bracket-strip-shell ${isPortrait ? "is-portrait" : ""}`}>
              <div className="ev-bracket-carrier-frame">
                <div className="ev-bracket-gate-notch is-left" aria-hidden="true" />
                <div className="ev-bracket-gate-notch is-right" aria-hidden="true" />
                <div
                  ref={stripViewportRef}
                  className="ev-bracket-vertical-track"
                  data-testid="ev-bracket-vertical-track"
                  onScroll={() => {
                    if (scrollRafRef.current !== null) return;
                    scrollRafRef.current = requestAnimationFrame(() => {
                      scrollRafRef.current = null;
                      syncStripVisuals(true);
                    });
                  }}
                >
                  {stripVariants.map((v, idx) => {
                    const isSelected = Math.abs(v.exposure_ev - selectedEv) < 0.05;
                    const isCurrentApplied =
                      Math.abs(v.exposure_ev - frame.params.exposure_ev) < 0.05 &&
                      v.diffusion === frame.params.lens_filter.diffusion;
                    return (
                      <button
                        key={v.variant_key}
                        ref={(el) => {
                          cardRefs.current[idx] = el;
                        }}
                        type="button"
                        data-testid={`bracket-stop-${formatEvShort(v.exposure_ev)}`}
                        className={`ev-bracket-card ev-bracket-strip-card ${
                          isSelected ? "is-selected" : ""
                        } ${v.is_baseline ? "is-baseline" : ""}`}
                        onClick={() => {
                          if (isSelected) {
                            playMechanicalSound("detent");
                            setViewMode("single");
                          } else {
                            playMechanicalSound(v.is_baseline ? "latch" : "detent");
                            scrollToStripIndex(idx, "smooth", true);
                          }
                        }}
                      >
                        <div className="ev-bracket-card-img-wrap">
                          <img
                            src={v.image_url}
                            alt={`${formatEvShort(v.exposure_ev)} EV`}
                            draggable={false}
                          />
                          {v.is_baseline && (
                            <span className="ev-bracket-tag is-base mono">BASE</span>
                          )}
                          {isCurrentApplied && (
                            <span
                              className="ev-bracket-tag is-live mono"
                              aria-label="Currently Applied"
                            >
                              <IconCheck size={9} />
                            </span>
                          )}
                        </div>
                        <div className="ev-bracket-card-foot mono">
                          <span className={v.is_baseline ? "is-base" : ""}>
                            {formatEvShort(v.exposure_ev)} EV
                            {v.is_baseline ? " · BASE" : ""}
                          </span>
                          {isCurrentApplied && (
                            <span className="ev-bracket-live-dot" aria-hidden="true" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                className="ev-bracket-vernier-rail mono"
                data-testid="ev-bracket-vernier-rail"
                role="tablist"
                aria-orientation="vertical"
                aria-label="EV Stops"
              >
                {stripVariants.map((v, idx) => {
                  const isSelected = Math.abs(v.exposure_ev - selectedEv) < 0.05;
                  const isCurrentApplied =
                    Math.abs(v.exposure_ev - frame.params.exposure_ev) < 0.05 &&
                    v.diffusion === frame.params.lens_filter.diffusion;
                  return (
                    <button
                      key={v.variant_key}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      data-testid={`vernier-stop-${formatEvShort(v.exposure_ev)}`}
                      className={`ev-bracket-vernier-btn ${isSelected ? "is-active" : ""} ${
                        v.is_baseline ? "is-baseline" : ""
                      }`}
                      onClick={() => {
                        playMechanicalSound(v.is_baseline ? "latch" : "detent");
                        scrollToStripIndex(idx, "smooth", true);
                      }}
                    >
                      <span className="ev-bracket-vernier-tick" aria-hidden="true" />
                      <span className="ev-bracket-vernier-label">
                        {formatEvShort(v.exposure_ev)}
                      </span>
                      {isCurrentApplied && (
                        <span className="ev-bracket-vernier-live" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div ref={singleWrapRef} className="test-strip-single-wrap" style={{ touchAction: "pan-y" }}>
              <div ref={singleImgRef} className="test-strip-single-frame">
                {selectedVariant && (
                  <img
                    key={selectedVariant.variant_key}
                    src={selectedVariant.image_url}
                    alt={`${frame.frame_number} ${formatEvShort(selectedVariant.exposure_ev)} EV`}
                    className={`test-strip-single-img ${
                      singleSlideDir === "next"
                        ? "is-slide-next"
                        : singleSlideDir === "prev"
                          ? "is-slide-prev"
                          : ""
                    }`}
                    draggable={false}
                  />
                )}
              </div>

              <div className="ev-bracket-stop-strip mono" role="tablist" aria-label="EV Stops">
                {variants.map((v) => {
                  const active = Math.abs(v.exposure_ev - selectedEv) < 0.05;
                  return (
                    <button
                      key={v.variant_key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`ev-bracket-stop-pill ${active ? "is-active" : ""} ${
                        v.is_baseline ? "is-baseline" : ""
                      }`}
                      onClick={() => {
                        if (!active) {
                          playMechanicalSound("detent");
                          setSelectedEv(v.exposure_ev);
                        }
                      }}
                    >
                      <span>{formatEvShort(v.exposure_ev)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )
        ) : (
          <div className="test-strip-empty-stage">
            <div className={`test-strip-preview-card ${isPortrait ? "is-portrait" : ""}`}>
              <img
                src={frame.contact_url ?? frame.latent_url ?? frame.contact_thumb_url ?? ""}
                alt={frame.frame_number}
                draggable={false}
              />
            </div>

            <div className="ev-bracket-stops-preview mono">
              {[-1.0, -0.7, -0.3, 0.0, 0.3, 0.7, 1.0].map((s) => (
                <span key={s} className={`ev-bracket-preview-chip ${s === 0 ? "is-base" : ""}`}>
                  {formatEvShort(s)}
                </span>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-primary mono test-strip-run-btn"
              disabled={rawPurged || running}
              onClick={() => void handleRunBracket()}
            >
              <IconBracket size={16} />
              <span>
                {running
                  ? `EXPOSING ${progress.done}/${progress.total}...`
                  : "RUN 6-STOP BRACKET"}
              </span>
            </button>
          </div>
        )}
      </div>

      {variants.length > 0 && (
        <footer className="test-strip-footer">
          <button
            type="button"
            className="btn mono test-strip-rerun-btn"
            disabled={running || applying || rawPurged}
            onClick={() => void handleRunBracket()}
          >
            <IconBracket size={15} />
            <span>{running ? `${progress.done}/${progress.total}` : "RE-RUN"}</span>
          </button>

          <button
            type="button"
            className={`btn btn-primary mono test-strip-apply-btn ${
              isAlreadyApplied ? "is-applied" : ""
            }`}
            disabled={!selectedVariant || isAlreadyApplied || applying || running || rawPurged}
            onClick={() => void handleApply()}
          >
            <IconCheck size={15} />
            <span>
              {applying
                ? "APPLYING..."
                : isAlreadyApplied
                  ? `APPLIED · ${formatEvShort(selectedVariant.exposure_ev)} EV`
                  : `APPLY ${formatEvShort(selectedVariant?.exposure_ev ?? 0)} EV`}
            </span>
          </button>
        </footer>
      )}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
