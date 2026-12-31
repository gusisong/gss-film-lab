import { PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { decodeGainMapJpeg } from "../engine/gainmapClientDecoder";
import { localDarkroomEngine } from "../engine/localDarkroomEngine";
import { fetchFrameLinearProxy } from "../engine/proxyMemoryCache";
import {
  SlideBacklightMode,
  SlideMountRenderer,
  SlideSourceKind,
  createSlideMount3DRenderer,
} from "../engine/slideMount3dRenderer";
import { FrameRecord, getStockMeta, normalizeDarkroomParams } from "../types/api";
import {
  GyroPermissionState,
  getGyroPermissionState,
  isGyroPerspectiveEnabled,
  isGyroSupported,
  requestGyroPermissionFromGesture,
  subscribeGyroPrefChange,
  subscribeGyroTilt,
} from "../utils/gyroscope";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { prefersReducedMotion, rubberBand } from "../utils/motionPhysics";
import { IconBack } from "./icons/EtchedIcons";
import { SegmentedSwitch } from "./ui";

interface SlideMount3DModalProps {
  frame: FrameRecord;
  isDemoMode: boolean;
  isOnline?: boolean;
  onClose: () => void;
}

const BACKLIGHT_OPTIONS = [
  { id: "d50", label: "D50 LIGHTBOX" },
  { id: "sunlight", label: "SUNLIGHT CONE" },
] as const;

const MAX_DRAG_DEG = 28;
const GYRO_TILT_DEG = 8;

export function SlideMount3DModal({
  frame,
  isDemoMode,
  isOnline = true,
  onClose,
}: SlideMount3DModalProps) {
  const [backlightMode, setBacklightMode] = useState<SlideBacklightMode>("d50");
  const [sourceBadge, setSourceBadge] = useState<string>("LOADING");
  const [isEdr, setIsEdr] = useState(false);
  const [fallbackCss, setFallbackCss] = useState(false);
  const [gyroPerm, setGyroPerm] = useState<GyroPermissionState>(() => getGyroPermissionState());

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cssMountRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<SlideMountRenderer | null>(null);
  const backlightRef = useRef<SlideBacklightMode>(backlightMode);
  backlightRef.current = backlightMode;

  const isPortrait = frame.height > frame.width;
  const stockMeta = getStockMeta(frame.params.stock);
  const fallbackImgUrl = frame.print_url || frame.contact_url || frame.contact_thumb_url || "";

  // Drag / spring / gyro state kept in refs for zero-GC 60/120Hz rAF loop
  const motionRef = useRef({
    dragYaw: 0,
    dragPitch: 0,
    dragging: false,
    startX: 0,
    startY: 0,
    baseYaw: 0,
    basePitch: 0,
    pointerId: -1,
    gyroX: 0,
    gyroY: 0,
    curYaw: 0,
    curPitch: 0,
    velYaw: 0,
    velPitch: 0,
    lastTime: 0,
  });
  const gyroHandleRef = useRef<{ recenter: () => void; unsubscribe: () => void } | null>(null);

  useEffect(() => subscribeGyroPrefChange(() => setGyroPerm(getGyroPermissionState())), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Initialize WebGPU 3D Slide Mount renderer + load highest-fidelity image source
  useEffect(() => {
    let cancelled = false;
    let renderer: SlideMountRenderer | null = null;
    const canvas = canvasRef.current;

    const loadBestSource = async (r: SlideMountRenderer) => {
      const updateBadge = (kind: SlideSourceKind, edr: boolean) => {
        if (cancelled) return;
        setIsEdr(edr);
        if (kind === "linear_p3") setSourceBadge(edr ? "ZERO-COPY · EDR" : "ZERO-COPY · SDR");
        else if (kind === "gainmap") setSourceBadge(edr ? "GAINMAP · EDR" : "GAINMAP · SDR");
        else setSourceBadge("SDR");
      };

      // Priority 1: Local Vogel zero-CPU-readback Linear P3 rgba16float texture
      if (!isDemoMode && frame.linear_proxy_url && typeof navigator !== "undefined" && "gpu" in navigator) {
        try {
          const proxyBuf = await fetchFrameLinearProxy(frame.id, frame.linear_proxy_url);
          if (cancelled) return;
          if (proxyBuf) {
            const norm = normalizeDarkroomParams(frame.params);
            const texOut = await localDarkroomEngine.renderLinearP3TextureForSlide(
              frame.id,
              proxyBuf,
              norm
            );
            if (cancelled) {
              texOut.texture.destroy();
              return;
            }
            r.setLinearP3Texture(texOut.texture, true);
            updateBadge("linear_p3", r.isExtendedEdr && texOut.wantsExtended);
            return;
          }
        } catch {
          // Fall through cleanly to 24MP Gain Map / SDR JPEG.
        }
      }

      // Priority 2: 24MP Gain Map JPEG reconstructed in WGSL
      if (frame.print_url && frame.hdr_gainmap_enabled && isOnline && !isDemoMode) {
        try {
          const resp = await fetch(frame.print_url, { credentials: "same-origin" });
          if (resp.ok) {
            const buf = await resp.arrayBuffer();
            if (cancelled) return;
            const decoded = await decodeGainMapJpeg(buf);
            if (cancelled) {
              decoded?.primaryBitmap.close();
              decoded?.gainmapBitmap.close();
              return;
            }
            if (decoded) {
              r.setGainMapPayload(decoded);
              decoded.primaryBitmap.close();
              decoded.gainmapBitmap.close();
              updateBadge("gainmap", r.isExtendedEdr);
              return;
            }
          }
        } catch {
          // Fall through cleanly to SDR bitmap.
        }
      }

      // Priority 3: Standard SDR texture upload
      const sdrUrl = frame.print_url || frame.contact_url || frame.contact_thumb_url;
      if (!sdrUrl) {
        if (!cancelled) setSourceBadge("NO SOURCE");
        return;
      }
      try {
        const resp = await fetch(sdrUrl, { credentials: "same-origin" });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const blob = await resp.blob();
        if (cancelled) return;
        const bitmap = await createImageBitmap(blob);
        if (cancelled) {
          bitmap.close();
          return;
        }
        r.setSdrBitmap(bitmap);
        bitmap.close();
        updateBadge("sdr", false);
      } catch {
        if (!cancelled) setFallbackCss(true);
      }
    };

    const boot = async () => {
      if (!canvas || typeof navigator === "undefined" || !("gpu" in navigator)) {
        setFallbackCss(true);
        setSourceBadge("CSS 3D");
        return;
      }
      try {
        // Pre-warm shared Vogel GPUDevice when proxy is available so zero-copy works seamlessly
        let sharedDevice = localDarkroomEngine.getGpuDevice();
        if (!sharedDevice && !isDemoMode && frame.linear_proxy_url) {
          try {
            await localDarkroomEngine.init(true);
            sharedDevice = localDarkroomEngine.getGpuDevice();
          } catch {
            sharedDevice = null;
          }
        }
        if (cancelled) return;
        renderer = await createSlideMount3DRenderer(canvas, {
          device: sharedDevice,
          stockId: frame.params.stock,
          frameNumber: frame.frame_number,
          isPortrait,
        });
        if (cancelled) {
          renderer.destroy();
          return;
        }
        rendererRef.current = renderer;
        await loadBestSource(renderer);
      } catch {
        if (!cancelled) {
          setFallbackCss(true);
          setSourceBadge("CSS 3D");
        }
      }
    };

    void boot();

    return () => {
      cancelled = true;
      rendererRef.current = null;
      renderer?.destroy();
    };
  }, [frame, isDemoMode, isOnline, isPortrait]);

  // Subscribe to subtle ±8° gyroscope tilt when enabled
  useEffect(() => {
    if (!isGyroSupported() || !isGyroPerspectiveEnabled() || prefersReducedMotion()) {
      return;
    }
    const handle = subscribeGyroTilt({ clampDeg: GYRO_TILT_DEG }, (sample) => {
      motionRef.current.gyroX = sample.active ? sample.x : 0;
      motionRef.current.gyroY = sample.active ? sample.y : 0;
    });
    gyroHandleRef.current = handle;
    return () => {
      gyroHandleRef.current = null;
      handle.unsubscribe();
    };
  }, [gyroPerm]);

  // Frame-rate-independent dt-normalized 60/120Hz rAF loop
  useEffect(() => {
    let rafId = 0;
    const m = motionRef.current;
    m.lastTime = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.min(0.05, Math.max(0.001, (now - m.lastTime) / 1000));
      m.lastTime = now;

      const targetYaw = m.dragYaw + m.gyroX * GYRO_TILT_DEG;
      const targetPitch = m.dragPitch + -m.gyroY * GYRO_TILT_DEG;

      if (m.dragging || prefersReducedMotion()) {
        const follow = m.dragging ? 1 - Math.exp(-dtSec * 22) : 1;
        m.curYaw += (targetYaw - m.curYaw) * follow;
        m.curPitch += (targetPitch - m.curPitch) * follow;
        m.velYaw = 0;
        m.velPitch = 0;
      } else {
        // Spring return drag angle toward zero while staying responsive to gyro
        const springK = 140;
        const dampingC = 20;
        m.dragYaw *= Math.exp(-dtSec * 6.5);
        m.dragPitch *= Math.exp(-dtSec * 6.5);
        if (Math.abs(m.dragYaw) < 0.02) m.dragYaw = 0;
        if (Math.abs(m.dragPitch) < 0.02) m.dragPitch = 0;

        const goalYaw = m.dragYaw + m.gyroX * GYRO_TILT_DEG;
        const goalPitch = m.dragPitch + -m.gyroY * GYRO_TILT_DEG;
        m.velYaw += (-springK * (m.curYaw - goalYaw) - dampingC * m.velYaw) * dtSec;
        m.velPitch += (-springK * (m.curPitch - goalPitch) - dampingC * m.velPitch) * dtSec;
        m.curYaw += m.velYaw * dtSec;
        m.curPitch += m.velPitch * dtSec;
      }

      const renderer = rendererRef.current;
      if (renderer) {
        renderer.resize();
        renderer.render({
          yawRad: (m.curYaw * Math.PI) / 180,
          pitchRad: (m.curPitch * Math.PI) / 180,
          backlightMode: backlightRef.current,
          hdrWeight: 1.0,
        });
      } else if (cssMountRef.current) {
        cssMountRef.current.style.transform = `perspective(1000px) rotateY(${m.curYaw.toFixed(2)}deg) rotateX(${m.curPitch.toFixed(2)}deg)`;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    const m = motionRef.current;
    m.dragging = true;
    m.pointerId = e.pointerId;
    m.startX = e.clientX;
    m.startY = e.clientY;
    m.baseYaw = m.dragYaw;
    m.basePitch = m.dragPitch;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const m = motionRef.current;
    if (!m.dragging || m.pointerId !== e.pointerId) return;
    const dx = e.clientX - m.startX;
    const dy = e.clientY - m.startY;
    m.dragYaw = rubberBand(m.baseYaw + dx * 0.16, MAX_DRAG_DEG, 32);
    m.dragPitch = rubberBand(m.basePitch - dy * 0.16, MAX_DRAG_DEG, 32);
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const m = motionRef.current;
    if (m.pointerId !== e.pointerId) return;
    m.dragging = false;
    m.pointerId = -1;
  };

  const handleDoubleClick = () => {
    playMechanicalSound("detent");
    motionRef.current.dragYaw = 0;
    motionRef.current.dragPitch = 0;
    gyroHandleRef.current?.recenter();
  };

  const handleGyroBtn = () => {
    playMechanicalSound("detent");
    void requestGyroPermissionFromGesture().then(() => {
      setGyroPerm(getGyroPermissionState());
      gyroHandleRef.current?.recenter();
    });
  };

  const modalNode = (
    <div
      className={`slide3d-backdrop ${backlightMode === "sunlight" ? "is-sunlight" : "is-d50"}`}
      role="dialog"
      aria-modal="true"
      aria-label={`3D Slide Mount ${frame.frame_number}`}
      data-testid="slide-mount-3d-modal"
    >
      <header className="slide3d-topbar">
        <button type="button" className="topbar-icon-btn" onClick={onClose} aria-label="Close 3D Slide">
          <IconBack size={18} />
        </button>

        <div className="slide3d-meta mono">
          <span>{stockMeta.shortName.toUpperCase()}</span>
          <span>·</span>
          <span>{frame.frame_number}</span>
          <span>·</span>
          <span>50×50 MM</span>
        </div>

        <div className="slide3d-topbar-right">
          <span className={`slide3d-badge mono ${isEdr ? "is-edr" : ""}`}>{sourceBadge}</span>
          {isGyroSupported() && gyroPerm !== "granted" && (
            <button type="button" className="slide3d-gyro-btn mono" onClick={handleGyroBtn}>
              GYRO
            </button>
          )}
        </div>
      </header>

      <div
        className="slide3d-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDoubleClick={handleDoubleClick}
      >
        <div className="slide3d-ambient-glow" aria-hidden="true" />
        {!fallbackCss ? (
          <canvas ref={canvasRef} className="slide3d-canvas" aria-label="3D Reversal Slide" />
        ) : (
          <div className="slide3d-css-wrap">
            <div ref={cssMountRef} className={`slide3d-css-mount ${isPortrait ? "is-portrait" : ""}`}>
              <div className="slide3d-css-brand mono">
                <span>{stockMeta.shortName.toUpperCase()}</span>
                <span>{frame.frame_number}</span>
              </div>
              <div className="slide3d-css-aperture">
                {fallbackImgUrl && <img src={fallbackImgUrl} alt={frame.frame_number} draggable={false} />}
              </div>
              <div className="slide3d-css-foot mono">50×50 MM · {stockMeta.processLabel}</div>
            </div>
          </div>
        )}
        <div className="slide3d-hint mono" aria-hidden="true">
          DRAG ±28° · DOUBLE TAP RECENTER
        </div>
      </div>

      <footer className="slide3d-dock">
        <SegmentedSwitch<"d50" | "sunlight">
          ariaLabel="Backlight Illumination Mode"
          size="md"
          brassActive
          fullWidth
          value={backlightMode}
          onChange={(mode) => {
            playMechanicalSound("detent");
            setBacklightMode(mode);
          }}
          options={[...BACKLIGHT_OPTIONS]}
        />
      </footer>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
