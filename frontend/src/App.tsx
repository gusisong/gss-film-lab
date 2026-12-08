import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CreateRollInput, DevelopRollOptions, filmLabApi } from "./api/client";
import { ModalStatusDrawer } from "./components/ModalStatusDrawer";
import { PinLockScreen } from "./components/PinLockScreen";
import { ShadowboxView } from "./components/ShadowboxView";
import { HomeViewMode, TopBar } from "./components/TopBar";
import { RollWorkspacePage } from "./pages/RollWorkspacePage";
import { RollsListPage } from "./pages/RollsListPage";
import {
  ArchiveStatsResponse,
  DarkroomParams,
  ExposureRating,
  FrameRecord,
  ModalStatusResponse,
  ProcessMode,
  RollDetail,
  RollSummary,
  StockId,
  StorageStatusResponse,
  UploadProgress,
} from "./types/api";

function rollHasInFlightTasks(roll: RollDetail | null): boolean {
  if (!roll) return false;
  return roll.frames.some(
    (f) =>
      f.status === "uploading" ||
      f.status === "contact_queued" ||
      f.status === "print_queued" ||
      f.border_35mm_status === "pending"
  );
}

interface FlipRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface FlipFlightState {
  src: string;
  from: FlipRect;
  to: FlipRect;
  active: boolean;
  direction: "in" | "out";
}

function toFlipRect(r: DOMRect): FlipRect {
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function App() {
  const [homeView, setHomeView] = useState<HomeViewMode>("shelf");
  const [statusDrawerOpen, setStatusDrawerOpen] = useState(false);
  const [authenticated, setAuthenticated] = useState<boolean>(filmLabApi.isDemoMode);
  const [rolls, setRolls] = useState<RollSummary[]>([]);
  const [archiveStats, setArchiveStats] = useState<ArchiveStatsResponse | null>(null);
  const [activeRoll, setActiveRoll] = useState<RollDetail | null>(null);
  const [modalStatus, setModalStatus] = useState<ModalStatusResponse | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const [flipFlight, setFlipFlight] = useState<FlipFlightState | null>(null);
  const dockCanisterRef = useRef<HTMLImageElement | null>(null);
  const pendingFlipInRef = useRef<{ rollId: string; src: string; from: FlipRect } | null>(null);
  const pendingFlipOutRef = useRef<{ rollId: string; src: string; from: FlipRect } | null>(null);
  const flipCleanupTimerRef = useRef<number | null>(null);

  const clearFlipTimers = useCallback(() => {
    if (flipCleanupTimerRef.current !== null) {
      window.clearTimeout(flipCleanupTimerRef.current);
      flipCleanupTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearFlipTimers(), [clearFlipTimers]);

  const refreshGlobals = useCallback(async () => {
    const [rollsData, statsData, mStatus, sStatus] = await Promise.all([
      filmLabApi.listRolls(),
      filmLabApi.getArchiveStats(),
      filmLabApi.getModalStatus(),
      filmLabApi.getStorageStatus(),
    ]);
    setRolls(rollsData);
    setArchiveStats(statsData);
    setModalStatus(mStatus);
    setStorageStatus(sStatus);
  }, []);

  const refreshActiveRoll = useCallback(async (rollId: string) => {
    const [detail, rollsData, statsData, mStatus] = await Promise.all([
      filmLabApi.getRoll(rollId),
      filmLabApi.listRolls(),
      filmLabApi.getArchiveStats(),
      filmLabApi.getModalStatus(),
    ]);
    setActiveRoll(detail);
    setRolls(rollsData);
    setArchiveStats(statsData);
    setModalStatus(mStatus);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const ok = await filmLabApi.getSession();
        setAuthenticated(ok);
        if (ok) {
          await refreshGlobals();
        }
      } catch {
        setAuthenticated(false);
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshGlobals]);

  const activeRollBusy = useMemo(() => rollHasInFlightTasks(activeRoll), [activeRoll]);
  const activeRollId = activeRoll?.id ?? null;

  // Conditional 2.5s polling ONLY when current roll has in-flight tasks (zero idle traffic)
  useEffect(() => {
    if (!authenticated || !activeRollId || !activeRollBusy) return;
    const timer = window.setInterval(() => {
      void refreshActiveRoll(activeRollId);
    }, 2500);
    return () => window.clearInterval(timer);
  }, [authenticated, activeRollId, activeRollBusy, refreshActiveRoll]);

  // Immediate refresh when returning from iOS screen lock / background
  useEffect(() => {
    if (!authenticated) return;
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (activeRollId) {
          void refreshActiveRoll(activeRollId);
        } else {
          void refreshGlobals();
        }
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [authenticated, activeRollId, refreshActiveRoll, refreshGlobals]);

  // Trigger inbound FLIP flight into 46px docked canister
  useLayoutEffect(() => {
    const pending = pendingFlipInRef.current;
    if (!pending || !activeRoll || activeRoll.id !== pending.rollId) return;
    pendingFlipInRef.current = null;
    const target = dockCanisterRef.current;
    if (!target || prefersReducedMotion()) return;
    const to = toFlipRect(target.getBoundingClientRect());
    if (to.width <= 0 || to.height <= 0) return;

    clearFlipTimers();
    setFlipFlight({
      src: pending.src,
      from: pending.from,
      to,
      active: false,
      direction: "in",
    });
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setFlipFlight((prev) => (prev ? { ...prev, active: true } : null));
      });
    });
    flipCleanupTimerRef.current = window.setTimeout(() => {
      setFlipFlight(null);
    }, 380);
    return () => cancelAnimationFrame(raf);
  }, [activeRoll, clearFlipTimers]);

  // Trigger outbound FLIP flight back to Dry Cabinet shelf
  useLayoutEffect(() => {
    const pending = pendingFlipOutRef.current;
    if (!pending || activeRoll !== null) return;
    pendingFlipOutRef.current = null;
    if (prefersReducedMotion()) return;
    const target = document.querySelector<HTMLImageElement>(
      `[data-roll-canister="${CSS.escape(pending.rollId)}"]`
    );
    if (!target) return;
    const to = toFlipRect(target.getBoundingClientRect());
    if (to.width <= 0 || to.height <= 0) return;

    clearFlipTimers();
    setFlipFlight({
      src: pending.src,
      from: pending.from,
      to,
      active: false,
      direction: "out",
    });
    const raf = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setFlipFlight((prev) => (prev ? { ...prev, active: true } : null));
      });
    });
    flipCleanupTimerRef.current = window.setTimeout(() => {
      setFlipFlight(null);
    }, 380);
    return () => cancelAnimationFrame(raf);
  }, [activeRoll, clearFlipTimers, rolls]);

  const handleVerifyPin = useCallback(
    async (pin: string): Promise<boolean> => {
      const ok = await filmLabApi.login(pin);
      if (!ok) return false;
      setAuthenticated(true);
      setLoading(true);
      try {
        await refreshGlobals();
      } finally {
        setLoading(false);
      }
      return true;
    },
    [refreshGlobals]
  );

  const handleOpenRoll = async (rollId: string) => {
    if (!prefersReducedMotion()) {
      const img = document.querySelector<HTMLImageElement>(
        `[data-roll-canister="${CSS.escape(rollId)}"]`
      );
      if (img) {
        const rect = img.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          pendingFlipInRef.current = {
            rollId,
            src: img.currentSrc || img.src,
            from: toFlipRect(rect),
          };
        }
      }
    }
    const detail = await filmLabApi.getRoll(rollId);
    setActiveRoll(detail);
  };

  const handleBackFromRoll = () => {
    if (activeRoll && !prefersReducedMotion() && dockCanisterRef.current) {
      const rect = dockCanisterRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        pendingFlipOutRef.current = {
          rollId: activeRoll.id,
          src: dockCanisterRef.current.currentSrc || dockCanisterRef.current.src,
          from: toFlipRect(rect),
        };
      }
    }
    setActiveRoll(null);
    void refreshGlobals();
  };

  const handleCreateRoll = async (input: CreateRollInput) => {
    await filmLabApi.createRoll(input);
    await refreshGlobals();
    setHomeView("shelf");
  };

  const handleRenameRoll = async (title: string) => {
    if (!activeRoll) return;
    const updated = await filmLabApi.renameRoll(activeRoll.id, title);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handleDeleteRoll = async () => {
    if (!activeRoll) return;
    await filmLabApi.deleteRoll(activeRoll.id);
    setActiveRoll(null);
    await refreshGlobals();
  };

  const handleToggleSelection = async (frame: FrameRecord) => {
    const updated = await filmLabApi.toggleSelection(frame.id, !frame.selected_for_print);
    setActiveRoll((prev) => {
      if (!prev) return prev;
      const frames = prev.frames.map((f) => (f.id === updated.id ? updated : f));
      return {
        ...prev,
        frames,
        selected_count: frames.filter((f) => f.selected_for_print).length,
      };
    });
    await refreshGlobals();
  };

  const handleDeleteFrame = async (frame: FrameRecord) => {
    if (!activeRoll) return;
    await filmLabApi.deleteFrame(frame.id);
    await refreshActiveRoll(activeRoll.id);
  };

  const handleDevelopRoll = async (opts: DevelopRollOptions) => {
    if (!activeRoll) return;
    const updated = await filmLabApi.developRoll(activeRoll.id, opts);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handleReproofFrame = async (frame: FrameRecord, params: DarkroomParams) => {
    const updated = await filmLabApi.reproofFrame(frame.id, params);
    setActiveRoll((prev) => {
      if (!prev) return prev;
      const frames = prev.frames.map((f) => (f.id === updated.id ? updated : f));
      return { ...prev, frames };
    });
    await refreshGlobals();
  };

  const handlePrintFrame = async (frame: FrameRecord) => {
    const updated = await filmLabApi.printFrame(frame.id);
    setActiveRoll((prev) => {
      if (!prev) return prev;
      const frames = prev.frames.map((f) => (f.id === updated.id ? updated : f));
      return {
        ...prev,
        frames,
        print_ready_count: frames.filter((f) => f.status === "print_ready").length,
      };
    });
    await refreshGlobals();
  };

  const handleApplyRollStock = async (
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode }
  ) => {
    if (!activeRoll) return;
    const updated = await filmLabApi.applyRollStock(activeRoll.id, stock, scope, opts);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handlePrintRoll = async () => {
    if (!activeRoll) return;
    const updated = await filmLabApi.printRoll(activeRoll.id);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handleDeleteRollRaw = async () => {
    if (!activeRoll) return;
    await filmLabApi.deleteRollRaw(activeRoll.id);
    await refreshActiveRoll(activeRoll.id);
  };

  const handleUploadFiles = async (
    files: File[],
    onProgress: (p: UploadProgress) => void
  ): Promise<{ uploaded: number; skippedDuplicates: number }> => {
    if (!activeRoll) return { uploaded: 0, skippedDuplicates: 0 };
    const res = await filmLabApi.uploadFilesSerial(activeRoll.id, files, onProgress);
    await refreshActiveRoll(activeRoll.id);
    return { uploaded: res.uploaded, skippedDuplicates: res.skippedDuplicates };
  };

  if (!authenticated && !loading) {
    return <PinLockScreen onVerifyPin={handleVerifyPin} />;
  }

  return (
    <div className="app-shell">
      <div className="app-grain-overlay" aria-hidden="true" />
      {!activeRoll && (
        <TopBar
          homeView={homeView}
          isDemoMode={filmLabApi.isDemoMode}
          modalStatus={modalStatus}
          storageStatus={storageStatus}
          onToggleHomeView={() =>
            setHomeView((prev) => (prev === "shelf" ? "shadowbox" : "shelf"))
          }
          onOpenStatusDrawer={() => setStatusDrawerOpen(true)}
        />
      )}

      <main
        className={`main-container ${
          !activeRoll && homeView === "shadowbox" ? "is-shadowbox" : ""
        } ${!activeRoll && homeView === "shelf" ? "is-cabinet" : ""} ${
          activeRoll ? "is-workspace" : ""
        }`}
      >
        {loading ? (
          <div className="darkroom-boot-wait">
            <div className="safelight-orb" />
            <div
              className="mono"
              style={{ fontSize: "11px", letterSpacing: "0.22em", color: "var(--text-muted)" }}
            >
              FILM LAB
            </div>
          </div>
        ) : activeRoll ? (
          <RollWorkspacePage
            roll={activeRoll}
            isDemoMode={filmLabApi.isDemoMode}
            dockCanisterRef={dockCanisterRef}
            hideDockCanister={flipFlight?.direction === "in"}
            onBack={handleBackFromRoll}
            onRenameRoll={handleRenameRoll}
            onToggleSelection={handleToggleSelection}
            onDeleteFrame={handleDeleteFrame}
            onDeleteRoll={handleDeleteRoll}
            onDevelopRoll={handleDevelopRoll}
            onReproofFrame={handleReproofFrame}
            onPrintFrame={handlePrintFrame}
            onApplyRollStock={handleApplyRollStock}
            onPrintRoll={handlePrintRoll}
            onDeleteRollRaw={handleDeleteRollRaw}
            onUploadFiles={handleUploadFiles}
          />
        ) : homeView === "shadowbox" ? (
          <ShadowboxView
            rolls={rolls}
            archiveStats={archiveStats}
            onOpenRoll={(id) => void handleOpenRoll(id)}
          />
        ) : (
          <RollsListPage
            rolls={rolls}
            onOpenRoll={(id) => void handleOpenRoll(id)}
            onCreateRoll={handleCreateRoll}
          />
        )}
      </main>

      {/* GPU-Composited FLIP Canister Ghost */}
      {flipFlight && (
        <img
          src={flipFlight.src}
          alt=""
          aria-hidden="true"
          className="flip-canister-ghost"
          style={{
            left: `${flipFlight.from.left}px`,
            top: `${flipFlight.from.top}px`,
            width: `${flipFlight.from.width}px`,
            height: `${flipFlight.from.height}px`,
            transform: flipFlight.active
              ? `translate3d(${flipFlight.to.left - flipFlight.from.left}px, ${
                  flipFlight.to.top - flipFlight.from.top
                }px, 0) scale(${flipFlight.to.width / flipFlight.from.width}, ${
                  flipFlight.to.height / flipFlight.from.height
                })`
              : "translate3d(0, 0, 0) scale(1, 1)",
            opacity: flipFlight.active && flipFlight.direction === "out" ? 0.92 : 1,
          }}
          onTransitionEnd={() => setFlipFlight(null)}
        />
      )}

      <ModalStatusDrawer
        open={statusDrawerOpen}
        modalStatus={modalStatus}
        storageStatus={storageStatus}
        isDemoMode={filmLabApi.isDemoMode}
        onClose={() => setStatusDrawerOpen(false)}
        onProbe={async () => {
          const s = await filmLabApi.probeModal();
          setModalStatus(s);
        }}
        onCalibrate={async (val) => {
          const s = await filmLabApi.calibrateLedger(val);
          setModalStatus(s);
        }}
        onUnlock={async () => {
          const s = await filmLabApi.unlockCircuitBreaker();
          setModalStatus(s);
        }}
        onSimulateBudget={async (ratio) => {
          const s = await filmLabApi.simulateBudgetThreshold(ratio);
          setModalStatus(s);
        }}
      />
    </div>
  );
}
export default App;
