import {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronLeft,
  ChevronRight,
  Flame,
  MoreHorizontal,
  RotateCcw,
  Share,
  Sparkles,
  Trash2,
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
  FrameRecord,
  PROCESS_MODE_OPTIONS,
  getStockMeta,
  normalizeDarkroomParams,
} from "../types/api";
import { ChinaRedSlash } from "./ChinaRedSlash";
import { DevelopingOverlay } from "./DevelopingOverlay";
import { formatExifSummary } from "../utils/dateFormat";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface LoupeDarkroomModalProps {
  frames: FrameRecord[];
  activeIndex: number;
  rawPurged: boolean;
  isDemoMode: boolean;
  onSelectIndex: (idx: number) => void;
  onClose: () => void;
  onToggleSelection: (frame: FrameRecord) => Promise<void>;
  onDeleteFrame: (frame: FrameRecord) => Promise<void>;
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
          className={`seg-btn mono ${value === opt.id ? "active" : ""}`}
          onClick={() => {
            if (opt.id !== value) playMechanicalSound("detent");
            onChange(opt.id);
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

const EV_TICKS = Array.from({ length: 41 }, (_, idx) => Number((-2.0 + idx * 0.1).toFixed(1)));

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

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
  const needleRef = useRef<HTMLDivElement | null>(null);
  const lastTapRef = useRef<number>(0);
  const animRafRef = useRef<number | null>(null);
  const lastEvRef = useRef<number>(value);
  lastEvRef.current = value;

  const dragSamplesRef = useRef<Array<{ x: number; t: number }>>([]);
  const pointerActiveRef = useRef<boolean>(false);

  const clampStep = (raw: number) => {
    const clamped = Math.max(-2.0, Math.min(2.0, raw));
    return Number((Math.round(clamped * 10) / 10).toFixed(1));
  };

  const evToPct = (ev: number) => ((ev + 2.0) / 4.0) * 100;

  const cancelAnim = () => {
    if (animRafRef.current !== null) {
      cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
  };

  useEffect(() => () => cancelAnim(), []);

  useEffect(() => {
    if (!pointerActiveRef.current && animRafRef.current === null && needleRef.current) {
      needleRef.current.style.left = `${evToPct(value)}%`;
    }
  }, [value]);

  const emitEv = (next: number) => {
    if (Math.abs(next - lastEvRef.current) >= 0.05) {
      lastEvRef.current = next;
      playMechanicalSound("detent");
      onChange(next);
    }
  };

  const runNeedleSnap = (targetEv: number, dirSign: number) => {
    cancelAnim();
    const snapped = clampStep(targetEv);
    emitEv(snapped);
    const el = needleRef.current;
    const track = trackRef.current;
    const targetPct = evToPct(snapped);
    if (!el || !track || prefersReducedMotion() || dirSign === 0) {
      if (el) el.style.left = `${targetPct}%`;
      return;
    }
    const width = Math.max(1, track.getBoundingClientRect().width);
    const overshootPct = (1.5 / width) * 100 * Math.sign(dirSign);
    const startPct = parseFloat(el.style.left || String(targetPct));
    const peakPct = Math.max(0, Math.min(100, targetPct + overshootPct));
    const t0 = performance.now();
    const duration = 140;

    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      let nextPct: number;
      if (p < 0.45) {
        const k = p / 0.45;
        nextPct = startPct + (peakPct - startPct) * (1 - Math.pow(1 - k, 2));
      } else {
        const k = (p - 0.45) / 0.55;
        nextPct = peakPct + (targetPct - peakPct) * (1 - Math.pow(1 - k, 3));
      }
      if (needleRef.current) {
        needleRef.current.style.left = `${nextPct.toFixed(3)}%`;
      }
      if (p < 1) {
        animRafRef.current = requestAnimationFrame(tick);
      } else {
        animRafRef.current = null;
        if (needleRef.current) needleRef.current.style.left = `${targetPct}%`;
      }
    };
    animRafRef.current = requestAnimationFrame(tick);
  };

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const rawEv = -2.0 + ratio * 4.0;
    if (needleRef.current) {
      needleRef.current.style.left = `${(ratio * 100).toFixed(3)}%`;
    }
    emitEv(clampStep(rawEv));
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    cancelAnim();
    const now = performance.now();
    if (now - lastTapRef.current < 280) {
      lastTapRef.current = 0;
      runNeedleSnap(0, Math.sign(0 - lastEvRef.current));
      return;
    }
    lastTapRef.current = now;
    pointerActiveRef.current = true;
    dragSamplesRef.current = [{ x: e.clientX, t: now }];
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const now = performance.now();
    dragSamplesRef.current.push({ x: e.clientX, t: now });
    if (dragSamplesRef.current.length > 4) dragSamplesRef.current.shift();
    updateFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    if (!pointerActiveRef.current) return;
    pointerActiveRef.current = false;
    const samples = dragSamplesRef.current;
    const track = trackRef.current;
    let vPerFrame = 0;
    if (samples.length >= 2 && track) {
      const recent = samples.slice(-3);
      const dt = recent[recent.length - 1].t - recent[0].t;
      const sinceLast = performance.now() - recent[recent.length - 1].t;
      if (dt > 0 && sinceLast < 90) {
        vPerFrame = ((recent[recent.length - 1].x - recent[0].x) / dt) * 16.67;
      }
    }

    if (Math.abs(vPerFrame) > 0.6 && track && !prefersReducedMotion()) {
      const width = Math.max(1, track.getBoundingClientRect().width);
      let curEv = lastEvRef.current;
      let vPx = Math.max(-18, Math.min(18, vPerFrame));

      const glide = () => {
        vPx *= 0.9;
        const dEv = (vPx / width) * 4.0;
        curEv = Math.max(-2.0, Math.min(2.0, curEv + dEv));
        if (needleRef.current) {
          needleRef.current.style.left = `${evToPct(curEv).toFixed(3)}%`;
        }
        emitEv(clampStep(curEv));
        if (Math.abs(vPx) > 0.4 && curEv > -2.0 && curEv < 2.0) {
          animRafRef.current = requestAnimationFrame(glide);
        } else {
          animRafRef.current = null;
          runNeedleSnap(curEv, Math.sign(vPx));
        }
      };
      animRafRef.current = requestAnimationFrame(glide);
    } else {
      runNeedleSnap(lastEvRef.current, Math.sign(vPerFrame));
    }
  };

  const pct = evToPct(value);

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label="EV"
      aria-valuemin={-2}
      aria-valuemax={2}
      aria-valuenow={value}
      className={`ev-vernier-dial ${disabled ? "is-disabled" : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={() => {
        if (!disabled) runNeedleSnap(0, 0);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          emitEv(clampStep(value - 0.1));
        } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          emitEv(clampStep(value + 0.1));
        } else if (e.key === "0" || e.key === "Home") {
          e.preventDefault();
          emitEv(0);
        }
      }}
    >
      <div className="ev-vernier-zero-notch" aria-hidden="true" />
      <div className="ev-vernier-ticks" aria-hidden="true">
        {EV_TICKS.map((t) => {
          const isInt = Math.abs(t - Math.round(t)) < 0.01;
          const isHalf = !isInt && Math.abs(t * 2 - Math.round(t * 2)) < 0.01;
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
      <div ref={needleRef} className="ev-vernier-needle" style={{ left: `${pct}%` }} aria-hidden="true" />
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
  onDeleteFrame,
  onReproof,
  onPrintFrame,
}: LoupeDarkroomModalProps) {
  const frame = frames[activeIndex];
  const [draft, setDraft] = useState<DarkroomParams>(() => normalizeDarkroomParams(frame.params));
  const [borderMode, setBorderMode] = useState<BorderMode>("none");
  const [isReproofing, setIsReproofing] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [showOverflow, setShowOverflow] = useState(false);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [cleanMode, setCleanMode] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [comparingOriginal, setComparingOriginal] = useState(false);
  const [prevContactMap, setPrevContactMap] = useState<Record<string, string>>({});

  const lastSeenContactRef = useRef<Record<string, string>>({});
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null);
  const tapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setDraft(normalizeDarkroomParams(frame.params));
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setComparingOriginal(false);
    setShowOverflow(false);
    setShowRemoveConfirm(false);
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
    return () => {
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showRemoveConfirm) setShowRemoveConfirm(false);
        else onClose();
      }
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
  }, [activeIndex, frame, frames.length, onClose, onSelectIndex, onToggleSelection, showRemoveConfirm]);

  const hasPendingChanges = useMemo(
    () => !paramsEqual(draft, frame.params),
    [draft, frame.params]
  );

  const rollStockMeta = getStockMeta(frame.params.stock);
  const ratingLabel =
    EXPOSURE_RATING_OPTIONS.find((o) => o.id === frame.params.exposure_rating)?.label ?? "0";
  const processLabel =
    PROCESS_MODE_OPTIONS.find((o) => o.id === frame.params.process_mode)?.label ?? "N";

  const handleReproofClick = async () => {
    if (rawPurged || !hasPendingChanges) return;
    playMechanicalSound("switch");
    setIsReproofing(true);
    try {
      await onReproof(frame, normalizeDarkroomParams(draft));
    } finally {
      setIsReproofing(false);
    }
  };

  const handlePrintClick = async () => {
    if (rawPurged) return;
    playMechanicalSound("switch");
    setIsPrinting(true);
    try {
      await onPrintFrame(frame);
    } finally {
      setIsPrinting(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (isRemoving) return;
    setIsRemoving(true);
    try {
      await onDeleteFrame(frame);
      setShowRemoveConfirm(false);
    } finally {
      setIsRemoving(false);
    }
  };

  const handleSaveToPhotos = async () => {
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

      if (typeof navigator.share === "function") {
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

  const handleViewportTap = () => {
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      setZoom((z) => (z > 1 ? 1 : 2));
      setPan({ x: 0, y: 0 });
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      setCleanMode((c) => !c);
    }, 220);
  };

  const prevContactUrl = prevContactMap[frame.id] ?? null;
  const activeUrl = frame.contact_url ?? frame.latent_url ?? "";
  const displayImgUrl = comparingOriginal && prevContactUrl ? prevContactUrl : activeUrl;
  const topExifText = formatExifSummary([
    frame.aperture,
    frame.shutter_speed,
    frame.iso ? `ISO ${frame.iso}` : null,
  ]);
  const footExifText = formatExifSummary([
    frame.camera_model,
    frame.lens_model,
    frame.width && frame.height ? `${frame.width}×${frame.height}` : null,
    "sRGB",
  ]);

  return (
    <div
      className={`loupe-backdrop ${cleanMode ? "is-clean" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={`LOUPE ${frame.frame_number}`}
    >
      {/* Left: 10x Loupe Stage (#1C1A17 neutral anti-OLED warm matte surround) */}
      <div className="loupe-stage">
        {!cleanMode && (
          <div className="loupe-topbar">
            <div className="loupe-frame-meta mono">
              <span className="frame-num">{frame.frame_number}</span>
              {topExifText && (
                <>
                  <span>·</span>
                  <span>{topExifText}</span>
                </>
              )}
            </div>

            <div className="loupe-top-actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={activeIndex <= 0}
                onClick={() => onSelectIndex(activeIndex - 1)}
                aria-label="Previous Frame"
              >
                <ChevronLeft size={14} strokeWidth={1.5} />
              </button>
              <span className="mono" style={{ fontSize: "11px", color: "var(--text-secondary)" }}>
                {activeIndex + 1}/{frames.length}
              </span>
              <button
                type="button"
                className="btn btn-sm"
                disabled={activeIndex >= frames.length - 1}
                onClick={() => onSelectIndex(activeIndex + 1)}
                aria-label="Next Frame"
              >
                <ChevronRight size={14} strokeWidth={1.5} />
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setZoom((z) => (z > 1 ? 1 : 2));
                  setPan({ x: 0, y: 0 });
                }}
                aria-label="Toggle 2x Zoom"
              >
                {zoom > 1 ? <ZoomOut size={14} strokeWidth={1.5} /> : <ZoomIn size={14} strokeWidth={1.5} />}
              </button>
              <button
                type="button"
                className={`cull-toggle-btn mono ${!frame.selected_for_print ? "culled" : ""}`}
                onClick={() => {
                  playMechanicalSound("switch");
                  void onToggleSelection(frame);
                }}
              >
                {frame.selected_for_print ? "CULL" : "RESTORE"}
              </button>

              <div className="overflow-menu-wrap">
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Frame Menu"
                  aria-expanded={showOverflow}
                  onClick={() => setShowOverflow((v) => !v)}
                >
                  <MoreHorizontal size={14} strokeWidth={1.5} />
                </button>
                {showOverflow && (
                  <div className="overflow-menu mono" role="menu">
                    <button
                      type="button"
                      className="overflow-item danger"
                      onClick={() => {
                        setShowOverflow(false);
                        setShowRemoveConfirm(true);
                      }}
                    >
                      <Trash2 size={13} strokeWidth={1.5} />
                      <span>REMOVE</span>
                    </button>
                  </div>
                )}
              </div>

              <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close">
                <X size={14} strokeWidth={1.5} />
              </button>
            </div>
          </div>
        )}

        <div
          className="loupe-viewport"
          onPointerDown={(e) => {
            dragRef.current = {
              x: e.clientX,
              y: e.clientY,
              startX: pan.x,
              startY: pan.y,
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            if (Math.hypot(dx, dy) > 5) dragRef.current.moved = true;
            if (zoom <= 1) return;
            setPan({
              x: dragRef.current.startX + dx,
              y: dragRef.current.startY + dy,
            });
          }}
          onPointerUp={() => {
            const wasMoved = dragRef.current?.moved ?? false;
            dragRef.current = null;
            if (!wasMoved) handleViewportTap();
          }}
          onPointerCancel={() => {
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
              onPointerUp={(e) => {
                e.stopPropagation();
                setComparingOriginal(false);
              }}
              onPointerLeave={() => setComparingOriginal(false)}
              onPointerCancel={() => setComparingOriginal(false)}
            >
              HOLD A/B
            </button>
          )}
          {(isReproofing || isPrinting) && (
            <DevelopingOverlay
              message={isPrinting ? `PRINT · 24M` : `PROOF · ${rollStockMeta.shortName.toUpperCase()}`}
            />
          )}
        </div>
      </div>

      {/* Right / Bottom: Physical-Roll Enlarger Bench */}
      {!cleanMode && (
        <aside className="loupe-drawer">
          <div className="loupe-drawer-scroll">
            {/* Read-only Roll Engraving */}
            <div className="roll-engraving-bar">
              <div>
                <div className="mono" style={{ fontSize: "12px", color: "var(--text-primary)" }}>
                  {rollStockMeta.shortName.toUpperCase()} · {rollStockMeta.processLabel}
                </div>
                <div className="mono" style={{ fontSize: "10.5px", color: "var(--text-muted)" }}>
                  EI {ratingLabel} · PUSH {processLabel} · 36.0MM
                </div>
              </div>
              {hasPendingChanges && !rawPurged && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setDraft(normalizeDarkroomParams(frame.params))}
                  aria-label="Reset Draft"
                >
                  <RotateCcw size={12} strokeWidth={1.5} />
                </button>
              )}
            </div>

            {/* 1. Enlarger EV Vernier Ruler */}
            <div className="control-block">
              <div className="control-label mono">
                <span>EV</span>
                <span style={{ color: "var(--accent-safelight-bright)" }}>
                  {draft.exposure_ev > 0
                    ? `+${draft.exposure_ev.toFixed(1)}`
                    : draft.exposure_ev.toFixed(1)}
                </span>
              </div>
              <VernierEvDial
                value={draft.exposure_ev}
                disabled={rawPurged}
                onChange={(ev) => setDraft((prev) => ({ ...prev, exposure_ev: ev }))}
              />
            </div>

            {/* 2. Lens Front Filters: BPM & WB */}
            <div className="control-block">
              <div className="control-label mono">
                <span>BPM</span>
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
            </div>

            {rollStockMeta.supportsColorTempFilter && (
              <div className="control-block" data-testid="color-temp-control">
                <div className="control-label mono">
                  <span>WB</span>
                </div>
                <SegmentedDetentControl<ColorTempFilterId>
                  options={COLOR_TEMP_FILTER_OPTIONS}
                  value={draft.lens_filter.color_temp}
                  disabled={rawPurged}
                  onChange={(next) =>
                    setDraft((prev) => ({
                      ...prev,
                      lens_filter: { ...prev.lens_filter, color_temp: next },
                    }))
                  }
                />
              </div>
            )}

            {/* Print Save Border Format (Defaults to FULL / none) */}
            {frame.print_url && (
              <div className="control-block">
                <div className="control-label mono">
                  <span>EXPORT</span>
                </div>
                <SegmentedDetentControl<BorderMode>
                  options={[
                    { id: "none", label: "FULL" },
                    { id: "35mm", label: "35MM" },
                  ]}
                  value={borderMode}
                  onChange={setBorderMode}
                />
              </div>
            )}

            {/* EXIF Readout */}
            <div className="loupe-exif-footnote mono">
              {footExifText}
            </div>
          </div>

          {/* Drawer Footer */}
          <div className="loupe-drawer-footer">
            {!rawPurged && (
              <button
                type="button"
                className={`btn mono ${hasPendingChanges ? "btn-primary" : ""}`}
                disabled={!hasPendingChanges || isReproofing || isPrinting}
                onClick={() => void handleReproofClick()}
              >
                <Sparkles size={14} strokeWidth={1.5} />
                <span>{isReproofing ? "PROOF..." : "PROOF"}</span>
              </button>
            )}

            <div style={{ display: "flex", gap: "8px" }}>
              {!rawPurged && (
                <button
                  type="button"
                  className={`btn mono ${!hasPendingChanges && !frame.print_url ? "btn-primary" : ""}`}
                  style={{ flex: 1 }}
                  disabled={isReproofing || isPrinting}
                  onClick={() => void handlePrintClick()}
                >
                  <Flame size={14} strokeWidth={1.5} />
                  <span>{frame.print_dirty || frame.status === "print_ready" ? "RE-DEV 24M" : "PRINT 24M"}</span>
                </button>
              )}

              {frame.print_url && (
                <button
                  type="button"
                  className="btn btn-primary mono"
                  style={{ flex: 1 }}
                  disabled={isSaving || !displayImgUrl}
                  onClick={() => void handleSaveToPhotos()}
                >
                  <Share size={14} strokeWidth={1.5} />
                  <span>{isSaving ? "SAVE..." : "SAVE"}</span>
                </button>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Hard-Delete Single Frame Confirmation (REMOVE) */}
      {showRemoveConfirm && (
        <div
          className="modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="REMOVE FRAME"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isRemoving) setShowRemoveConfirm(false);
          }}
        >
          <div className="modal-card modal-card-compact">
            <div className="modal-head-row">
              <span className="modal-code-title mono" style={{ color: "var(--accent-china-red)" }}>
                REMOVE {frame.frame_number}
              </span>
              <button
                type="button"
                className="topbar-icon-btn"
                disabled={isRemoving}
                onClick={() => setShowRemoveConfirm(false)}
                aria-label="Close"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>
            <p className="mono" style={{ margin: 0, fontSize: "11px", color: "var(--text-secondary)", lineHeight: 1.6 }}>
              PERMANENTLY DELETE {frame.original_filename} · SURVIVING FRAME NUMBERS STAY FROZEN
            </p>
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn mono"
                disabled={isRemoving}
                onClick={() => setShowRemoveConfirm(false)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="btn btn-danger mono"
                disabled={isRemoving}
                onClick={() => void handleConfirmRemove()}
              >
                {isRemoving ? "REMOVING..." : "REMOVE"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
