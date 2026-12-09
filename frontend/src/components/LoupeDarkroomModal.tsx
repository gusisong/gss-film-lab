import {
  CSSProperties,
  PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  IconBack,
  IconCrayonSlash,
  IconEnlarger,
  IconLightSource,
  IconMore,
  IconReset,
  IconTrash,
} from "./icons/EtchedIcons";
import {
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
  isDemoMode?: boolean;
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
  onSelectIndex,
  onClose,
  onToggleSelection,
  onDeleteFrame,
  onReproof,
  onPrintFrame,
}: LoupeDarkroomModalProps) {
  const frame = frames[activeIndex];
  const [draft, setDraft] = useState<DarkroomParams>(() => normalizeDarkroomParams(frame.params));
  const [isReproofing, setIsReproofing] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [showOverflow, setShowOverflow] = useState(false);
  const [showRemoveConfirm, setShowRemoveConfirm] = useState(false);
  const [cleanMode, setCleanMode] = useState(false);
  const [zoom, setZoom] = useState<number>(1);
  const [prevContactMap, setPrevContactMap] = useState<Record<string, string>>({});
  const [isComparingAB, setIsComparingAB] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const scaleRef = useRef<number>(1);
  const panXRef = useRef<number>(0);
  const panYRef = useRef<number>(0);
  const lastSeenContactRef = useRef<Record<string, string>>({});
  const pendingBaselineRef = useRef<Record<string, { url: string; isBlob: boolean }>>({});
  const blobUrlsRef = useRef<Set<string>>(new Set());
  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null);
  const tapTimerRef = useRef<number | null>(null);

  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const framesLengthRef = useRef(frames.length);
  framesLengthRef.current = frames.length;
  const onSelectIndexRef = useRef(onSelectIndex);
  onSelectIndexRef.current = onSelectIndex;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const prevContactUrlRef = useRef<string | null>(null);
  const busyRef = useRef(false);
  busyRef.current = isReproofing || isPrinting;

  const clampPan = (px: number, py: number, s: number): { x: number; y: number } => {
    if (s <= 1.001) return { x: 0, y: 0 };
    const img = imgRef.current;
    const baseW = img?.offsetWidth || 320;
    const baseH = img?.offsetHeight || 220;
    const maxX = Math.max(0, ((s - 1) * baseW) / 2);
    const maxY = Math.max(0, ((s - 1) * baseH) / 2);
    return {
      x: Math.max(-maxX, Math.min(maxX, px)),
      y: Math.max(-maxY, Math.min(maxY, py)),
    };
  };

  const writeImgTransform = (x: number, y: number, s: number, animate = false) => {
    const img = imgRef.current;
    if (!img) return;
    img.style.transition = animate ? "transform 220ms cubic-bezier(0.2, 0, 0, 1)" : "none";
    img.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
  };

  useEffect(() => {
    setDraft(normalizeDarkroomParams(frame.params));
    scaleRef.current = 1;
    panXRef.current = 0;
    panYRef.current = 0;
    setZoom(1);
    setIsComparingAB(false);
    setShowOverflow(false);
    setShowRemoveConfirm(false);
    writeImgTransform(0, 0, 1, false);
  }, [frame.id, frame.params]);

  useEffect(() => {
    const cur = frame.contact_url;
    if (!cur) return;
    const prevSeen = lastSeenContactRef.current[frame.id];
    const pending = pendingBaselineRef.current[frame.id];
    if (frame.status !== "contact_queued" && prevSeen && prevSeen !== cur) {
      if (pending) {
        delete pendingBaselineRef.current[frame.id];
        setPrevContactMap((m) => ({ ...m, [frame.id]: pending.url }));
      } else {
        setPrevContactMap((m) => ({ ...m, [frame.id]: prevSeen }));
      }
    }
    if (frame.status !== "contact_queued") {
      lastSeenContactRef.current[frame.id] = cur;
    }
  }, [frame.id, frame.contact_url, frame.status]);

  useEffect(() => {
    const createdBlobs = blobUrlsRef.current;
    return () => {
      if (tapTimerRef.current !== null) window.clearTimeout(tapTimerRef.current);
      for (const u of createdBlobs) {
        URL.revokeObjectURL(u);
      }
      createdBlobs.clear();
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
      const currentContact = frame.contact_url;
      if (currentContact && frame.status !== "contact_queued") {
        if (currentContact.startsWith("data:") || currentContact.startsWith("blob:")) {
          pendingBaselineRef.current[frame.id] = { url: currentContact, isBlob: false };
        } else {
          try {
            const resp = await fetch(currentContact, { credentials: "include" });
            if (resp.ok) {
              const blob = await resp.blob();
              const objUrl = URL.createObjectURL(blob);
              blobUrlsRef.current.add(objUrl);
              pendingBaselineRef.current[frame.id] = { url: objUrl, isBlob: true };
            }
          } catch {
            // Fallback to URL-based prevSeen tracking if local fetch fails
          }
        }
      }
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

  const toggleDoubleTapZoom = (clientX?: number, clientY?: number) => {
    if (scaleRef.current > 1.001) {
      scaleRef.current = 1;
      panXRef.current = 0;
      panYRef.current = 0;
      setZoom(1);
      writeImgTransform(0, 0, 1, true);
      return;
    }
    const nextScale = 2;
    let targetX = 0;
    let targetY = 0;
    const vp = viewportRef.current;
    if (vp && clientX !== undefined && clientY !== undefined) {
      const rect = vp.getBoundingClientRect();
      const dxFromCenter = clientX - (rect.left + rect.width / 2);
      const dyFromCenter = clientY - (rect.top + rect.height / 2);
      const clamped = clampPan(-dxFromCenter, -dyFromCenter, nextScale);
      targetX = clamped.x;
      targetY = clamped.y;
    }
    scaleRef.current = nextScale;
    panXRef.current = targetX;
    panYRef.current = targetY;
    setZoom(nextScale);
    writeImgTransform(targetX, targetY, nextScale, true);
  };

  const handleMouseTap = (clientX: number, clientY: number) => {
    if (tapTimerRef.current !== null) {
      window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = null;
      toggleDoubleTapZoom(clientX, clientY);
      return;
    }
    tapTimerRef.current = window.setTimeout(() => {
      tapTimerRef.current = null;
      setCleanMode((c) => !c);
    }, 240);
  };

  const prevContactUrl = prevContactMap[frame.id] ?? null;
  prevContactUrlRef.current = prevContactUrl;

  // Pure useRef + rAF touch state machine on .loupe-viewport:
  // - 28px left-edge back strictly disabled (horizontal axis 100% for frame switching)
  // - 2-finger pinch enforces 1x hard-detent two-stage stop before exiting to Level 2
  // - scale===1: swipe left/right switches frame, pull down exits to Level 2, 300ms hold shows A/B BEFORE
  // - scale>1: single-finger drag pans within clamped bounds only
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    let mode:
      | "none"
      | "swipe_frame"
      | "pull_exit"
      | "pan_zoomed"
      | "pinch"
      | "ab_hold"
      | "ignore" = "none";
    let startX = 0;
    let startY = 0;
    let startPanX = 0;
    let startPanY = 0;
    let latestDx = 0;
    let latestDy = 0;
    let samples: Array<{ x: number; y: number; t: number }> = [];
    let holdTimer: number | null = null;
    let singleTapTimer: number | null = null;
    let lastTapInfo: { x: number; y: number; t: number } | null = null;
    let rafId: number | null = null;

    // Pinch session state
    let pinchStartDist = 0;
    let pinchStartScale = 1;
    let pinchStartPanX = 0;
    let pinchStartPanY = 0;
    let lockedAtOneX = false;
    let detentFired = false;
    let exitFired = false;

    const clearHold = () => {
      if (holdTimer !== null) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const clearSingleTap = () => {
      if (singleTapTimer !== null) {
        window.clearTimeout(singleTapTimer);
        singleTapTimer = null;
      }
    };

    const getTouchDist = (e: TouchEvent) =>
      Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );

    const scheduleRender = (fn: () => void) => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        fn();
      });
    };

    const onTouchStart = (e: TouchEvent) => {
      clearHold();
      setIsComparingAB(false);

      if (e.touches.length === 2) {
        clearSingleTap();
        mode = "pinch";
        pinchStartDist = getTouchDist(e);
        pinchStartScale = scaleRef.current;
        pinchStartPanX = panXRef.current;
        pinchStartPanY = panYRef.current;
        lockedAtOneX = false;
        detentFired = false;
        exitFired = false;
        return;
      }

      if (e.touches.length !== 1) {
        mode = "ignore";
        return;
      }

      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      startPanX = panXRef.current;
      startPanY = panYRef.current;
      latestDx = 0;
      latestDy = 0;
      samples = [{ x: t.clientX, y: t.clientY, t: performance.now() }];

      if (scaleRef.current > 1.001) {
        mode = "pan_zoomed";
      } else {
        mode = "none";
        if (prevContactUrlRef.current && !busyRef.current) {
          holdTimer = window.setTimeout(() => {
            holdTimer = null;
            if (mode !== "none") return;
            mode = "ab_hold";
            clearSingleTap();
            lastTapInfo = null;
            playMechanicalSound("detent");
            setIsComparingAB(true);
          }, 300);
        }
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && mode === "pinch") {
        if (e.cancelable) e.preventDefault();
        if (pinchStartDist <= 10) return;
        const dist = getTouchDist(e);
        const ratio = dist / pinchStartDist;

        if (pinchStartScale > 1.001) {
          if (lockedAtOneX) {
            scaleRef.current = 1;
            panXRef.current = 0;
            panYRef.current = 0;
            scheduleRender(() => writeImgTransform(0, 0, 1, false));
            return;
          }
          const nextScale = Math.max(1.0, Math.min(3.5, pinchStartScale * ratio));
          if (nextScale <= 1.001) {
            scaleRef.current = 1;
            panXRef.current = 0;
            panYRef.current = 0;
            lockedAtOneX = true;
            if (!detentFired) {
              detentFired = true;
              playMechanicalSound("detent");
              if (typeof navigator !== "undefined" && navigator.vibrate) {
                navigator.vibrate(10);
              }
            }
            scheduleRender(() => writeImgTransform(0, 0, 1, false));
          } else {
            const k = (nextScale - 1) / Math.max(0.001, pinchStartScale - 1);
            const clamped = clampPan(pinchStartPanX * k, pinchStartPanY * k, nextScale);
            scaleRef.current = nextScale;
            panXRef.current = clamped.x;
            panYRef.current = clamped.y;
            scheduleRender(() => writeImgTransform(clamped.x, clamped.y, nextScale, false));
          }
          return;
        }

        // Started at scale === 1.0
        if (ratio > 1.02) {
          const nextScale = Math.max(1.0, Math.min(3.5, ratio));
          scaleRef.current = nextScale;
          const clamped = clampPan(panXRef.current, panYRef.current, nextScale);
          panXRef.current = clamped.x;
          panYRef.current = clamped.y;
          scheduleRender(() => writeImgTransform(clamped.x, clamped.y, nextScale, false));
        } else if (ratio < 0.78 && !exitFired && !lockedAtOneX) {
          exitFired = true;
          playMechanicalSound("detent");
          onCloseRef.current();
        }
        return;
      }

      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (mode === "ab_hold" || mode === "ignore") return;

      if (mode === "pan_zoomed") {
        if (e.cancelable) e.preventDefault();
        latestDx = dx;
        latestDy = dy;
        const clamped = clampPan(startPanX + dx, startPanY + dy, scaleRef.current);
        panXRef.current = clamped.x;
        panYRef.current = clamped.y;
        scheduleRender(() => writeImgTransform(clamped.x, clamped.y, scaleRef.current, false));
        return;
      }

      if (mode === "none") {
        const dist = Math.hypot(dx, dy);
        if (dist >= 8) clearHold();
        if (dist < 10) return;

        if (Math.abs(dx) > 1.4 * Math.abs(dy)) {
          mode = "swipe_frame";
        } else if (dy > 0 && Math.abs(dy) > 1.4 * Math.abs(dx)) {
          mode = "pull_exit";
        } else {
          mode = "ignore";
          return;
        }
      }

      if (e.cancelable) e.preventDefault();
      latestDx = dx;
      latestDy = dy;
      samples.push({ x: t.clientX, y: t.clientY, t: performance.now() });
      if (samples.length > 5) samples.shift();

      if (mode === "swipe_frame") {
        const idx = activeIndexRef.current;
        const total = framesLengthRef.current;
        const atEdge = (dx > 0 && idx <= 0) || (dx < 0 && idx >= total - 1);
        const visualDx = atEdge ? dx * 0.35 : dx;
        scheduleRender(() => writeImgTransform(visualDx, 0, 1, false));
      } else if (mode === "pull_exit") {
        const clampedDy = Math.max(0, dy);
        const s = Math.max(0.86, 1 - clampedDy / 900);
        scheduleRender(() => writeImgTransform(0, clampedDy, s, false));
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      clearHold();
      if (mode === "ab_hold") {
        setIsComparingAB(false);
        mode = "none";
        return;
      }

      if (mode === "pinch") {
        if (e.touches.length === 0) {
          const finalZoom = scaleRef.current > 1.001 ? scaleRef.current : 1;
          scaleRef.current = finalZoom;
          setZoom(finalZoom);
          mode = "none";
        }
        return;
      }

      if (e.touches.length > 0) return;

      const curMode = mode;
      mode = "none";

      if (curMode === "pan_zoomed") {
        if (Math.hypot(latestDx, latestDy) < 8) {
          const now = performance.now();
          if (lastTapInfo && now - lastTapInfo.t < 260) {
            lastTapInfo = null;
            clearSingleTap();
            toggleDoubleTapZoom(startX, startY);
          } else {
            lastTapInfo = { x: startX, y: startY, t: now };
            clearSingleTap();
            singleTapTimer = window.setTimeout(() => {
              singleTapTimer = null;
              lastTapInfo = null;
              setCleanMode((c) => !c);
            }, 240);
          }
        }
        return;
      }

      let vx = 0;
      let vy = 0;
      if (samples.length >= 2) {
        const recent = samples.slice(-3);
        const dt = recent[recent.length - 1].t - recent[0].t;
        const sinceLast = performance.now() - recent[recent.length - 1].t;
        if (dt > 0 && sinceLast < 90) {
          vx = (recent[recent.length - 1].x - recent[0].x) / dt;
          vy = (recent[recent.length - 1].y - recent[0].y) / dt;
        }
      }

      if (curMode === "swipe_frame") {
        const idx = activeIndexRef.current;
        const total = framesLengthRef.current;
        if ((latestDx > 48 || vx > 0.45) && idx > 0) {
          playMechanicalSound("detent");
          onSelectIndexRef.current(idx - 1);
          return;
        }
        if ((latestDx < -48 || vx < -0.45) && idx < total - 1) {
          playMechanicalSound("detent");
          onSelectIndexRef.current(idx + 1);
          return;
        }
        writeImgTransform(0, 0, 1, true);
        return;
      }

      if (curMode === "pull_exit") {
        if (latestDy > 80 || vy > 0.5) {
          playMechanicalSound("detent");
          onCloseRef.current();
        } else {
          writeImgTransform(0, 0, 1, true);
        }
        return;
      }

      if (curMode === "none") {
        const now = performance.now();
        if (
          lastTapInfo &&
          now - lastTapInfo.t < 260 &&
          Math.hypot(startX - lastTapInfo.x, startY - lastTapInfo.y) < 28
        ) {
          lastTapInfo = null;
          clearSingleTap();
          toggleDoubleTapZoom(startX, startY);
        } else {
          lastTapInfo = { x: startX, y: startY, t: now };
          clearSingleTap();
          singleTapTimer = window.setTimeout(() => {
            singleTapTimer = null;
            lastTapInfo = null;
            setCleanMode((c) => !c);
          }, 240);
        }
      }
    };

    vp.addEventListener("touchstart", onTouchStart, { passive: true });
    vp.addEventListener("touchmove", onTouchMove, { passive: false });
    vp.addEventListener("touchend", onTouchEnd, { passive: true });
    vp.addEventListener("touchcancel", onTouchEnd, { passive: true });

    return () => {
      clearHold();
      clearSingleTap();
      if (rafId !== null) cancelAnimationFrame(rafId);
      vp.removeEventListener("touchstart", onTouchStart);
      vp.removeEventListener("touchmove", onTouchMove);
      vp.removeEventListener("touchend", onTouchEnd);
      vp.removeEventListener("touchcancel", onTouchEnd);
    };
  }, []);

  const displayImgUrl =
    isComparingAB && prevContactUrl
      ? prevContactUrl
      : frame.contact_url ?? frame.latent_url ?? "";
  const hasPrint = Boolean(frame.print_url) && !frame.print_dirty && frame.status === "print_ready";
  const isCulled = !frame.selected_for_print;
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
            <button
              type="button"
              className="topbar-icon-btn"
              onClick={onClose}
              aria-label="Back to Film Strip"
            >
              <IconBack size={18} />
            </button>

            <div className="loupe-frame-meta mono">
              <span className="frame-num">{frame.frame_number}</span>
              {topExifText && (
                <>
                  <span>·</span>
                  <span>{topExifText}</span>
                </>
              )}
            </div>

            <div className="overflow-menu-wrap">
              <button
                type="button"
                className="topbar-icon-btn"
                aria-label="Frame Menu"
                aria-expanded={showOverflow}
                onClick={() => setShowOverflow((v) => !v)}
              >
                <IconMore size={18} />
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
                    <IconTrash size={14} />
                    <span>REMOVE</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        <div
          ref={viewportRef}
          className="loupe-viewport"
          onPointerDown={(e) => {
            if (e.pointerType === "touch") return;
            dragRef.current = {
              x: e.clientX,
              y: e.clientY,
              startX: panXRef.current,
              startY: panYRef.current,
              moved: false,
            };
          }}
          onPointerMove={(e) => {
            if (e.pointerType === "touch" || !dragRef.current) return;
            const dx = e.clientX - dragRef.current.x;
            const dy = e.clientY - dragRef.current.y;
            if (Math.hypot(dx, dy) > 5) dragRef.current.moved = true;
            if (scaleRef.current <= 1.001) return;
            const clamped = clampPan(
              dragRef.current.startX + dx,
              dragRef.current.startY + dy,
              scaleRef.current
            );
            panXRef.current = clamped.x;
            panYRef.current = clamped.y;
            writeImgTransform(clamped.x, clamped.y, scaleRef.current, false);
          }}
          onPointerUp={(e) => {
            if (e.pointerType === "touch") return;
            const wasMoved = dragRef.current?.moved ?? false;
            dragRef.current = null;
            if (!wasMoved) handleMouseTap(e.clientX, e.clientY);
          }}
          onPointerCancel={(e) => {
            if (e.pointerType === "touch") return;
            dragRef.current = null;
          }}
        >
          {displayImgUrl && (
            <img
              ref={imgRef}
              src={displayImgUrl}
              alt={frame.original_filename}
              className="loupe-img"
              style={{
                cursor: zoom > 1 ? "grab" : "zoom-in",
                opacity: frame.selected_for_print ? 1 : 0.35,
                filter: frame.selected_for_print ? undefined : "saturate(0.2)",
              }}
              draggable={false}
            />
          )}
          {!frame.selected_for_print && <ChinaRedSlash />}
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
                <div className="mono" style={{ fontSize: "13px", color: "var(--text-primary)" }}>
                  {rollStockMeta.shortName.toUpperCase()} · {rollStockMeta.processLabel}
                </div>
                <div className="mono" style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  EI {ratingLabel} · PUSH {processLabel} · 36.0MM
                </div>
              </div>
              <div className="roll-engraving-actions">
                <span
                  className={`ab-status-slot mono ${prevContactUrl ? "is-available" : ""} ${
                    isComparingAB && prevContactUrl ? "is-comparing" : ""
                  }`}
                  aria-label={
                    isComparingAB && prevContactUrl
                      ? "Showing previous proof"
                      : prevContactUrl
                        ? "A/B baseline ready"
                        : "A/B baseline empty"
                  }
                >
                  {isComparingAB && prevContactUrl ? "BEFORE" : "A/B"}
                </span>
                {hasPendingChanges && !rawPurged && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setDraft(normalizeDarkroomParams(frame.params))}
                    aria-label="Reset Draft"
                  >
                    <IconReset size={14} />
                  </button>
                )}
              </div>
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

            {/* EXIF Readout */}
            <div className="loupe-exif-footnote mono">
              {footExifText}
            </div>
          </div>

          {/* Drawer Footer: Single Row Dual-Key (Crayon Cull + Context-Aware PROOF / 24M) */}
          <div className="loupe-drawer-footer">
            <div className="loupe-footer-row">
              <button
                type="button"
                className={`btn loupe-crayon-btn ${isCulled ? "is-culled" : ""}`}
                aria-label={isCulled ? "Restore Frame" : "Cull Frame"}
                aria-pressed={isCulled}
                onClick={() => {
                  playMechanicalSound("switch");
                  void onToggleSelection(frame);
                }}
              >
                <IconCrayonSlash size={18} />
              </button>

              {hasPendingChanges ? (
                <button
                  type="button"
                  className="btn btn-primary loupe-primary-key mono"
                  disabled={rawPurged || isReproofing || isPrinting}
                  onClick={() => void handleReproofClick()}
                >
                  <IconLightSource size={16} />
                  <span>{isReproofing ? "PROOF..." : "PROOF"}</span>
                </button>
              ) : hasPrint ? (
                <button
                  type="button"
                  className="btn loupe-primary-key is-printed mono"
                  disabled
                  aria-disabled="true"
                >
                  <IconEnlarger size={16} />
                  <span>24M ✓</span>
                </button>
              ) : isCulled ? (
                <button
                  type="button"
                  className="btn loupe-primary-key is-culled-disabled mono"
                  disabled
                  aria-disabled="true"
                >
                  <IconEnlarger size={16} />
                  <span>24M</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary loupe-primary-key mono"
                  disabled={rawPurged || isReproofing || isPrinting}
                  onClick={() => void handlePrintClick()}
                >
                  <IconEnlarger size={16} />
                  <span>{isPrinting ? "24M..." : "24M"}</span>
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
            </div>
            <p className="mono" style={{ margin: 0, fontSize: "12px", color: "var(--text-secondary)", lineHeight: 1.6 }}>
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
                <IconTrash size={14} />
                <span>{isRemoving ? "REMOVING..." : "REMOVE"}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
