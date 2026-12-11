import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CreateRollInput, DevelopRollOptions, filmLabApi } from "./api/client";
import { DryCabinetDoorOverlay } from "./components/DryCabinetDoorOverlay";
import { ModalStatusDrawer } from "./components/ModalStatusDrawer";
import { ShadowboxView } from "./components/ShadowboxView";
import { HomeViewMode, TopBar } from "./components/TopBar";
import { RollWorkspacePage } from "./pages/RollWorkspacePage";
import { RollsListPage } from "./pages/RollsListPage";
import { blurActiveElement } from "./utils/dom";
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

function toFlipRect(r: DOMRect): FlipRect {
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

/**
 * Compute FLIP rect using visual center from getBoundingClientRect() paired with
 * layout-space offsetWidth/offsetHeight so 3D rotateX perspective foreshortening
 * does not distort the canister aspect ratio on frame 1 of FLIP flight.
 */
function getUndistortedFlipRect(el: HTMLElement): FlipRect {
  const rect = el.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  if (w > 0 && h > 0) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return { left: cx - w / 2, top: cy - h / 2, width: w, height: h };
  }
  return toFlipRect(rect);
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
  const [doorOpen, setDoorOpen] = useState<boolean>(false);
  const [rolls, setRolls] = useState<RollSummary[]>([]);
  const [archiveStats, setArchiveStats] = useState<ArchiveStatsResponse | null>(null);
  const [activeRoll, setActiveRoll] = useState<RollDetail | null>(null);
  const [modalStatus, setModalStatus] = useState<ModalStatusResponse | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const dockCanisterRef = useRef<HTMLImageElement | null>(null);
  const pendingFlipInRef = useRef<{ rollId: string; src: string; from: FlipRect } | null>(null);
  const pendingFlipOutRef = useRef<{ rollId: string; src: string; from: FlipRect } | null>(null);
  const activeFlipCleanupRef = useRef<(() => void) | null>(null);

  const clearActiveFlip = useCallback(() => {
    if (activeFlipCleanupRef.current) {
      activeFlipCleanupRef.current();
      activeFlipCleanupRef.current = null;
    }
  }, []);

  useEffect(() => () => clearActiveFlip(), [clearActiveFlip]);

  const runCanisterFlip = useCallback(
    (src: string, from: FlipRect, to: FlipRect, targetToHide: HTMLElement) => {
      clearActiveFlip();

      targetToHide.style.visibility = "hidden";

      const ghost = document.createElement("img");
      ghost.src = src;
      ghost.alt = "";
      ghost.setAttribute("aria-hidden", "true");
      ghost.className = "flip-canister-ghost";
      ghost.style.left = `${from.left}px`;
      ghost.style.top = `${from.top}px`;
      ghost.style.width = `${from.width}px`;
      ghost.style.height = `${from.height}px`;
      ghost.style.transform = "translate3d(0, 0, 0) scale(1, 1)";
      ghost.style.opacity = "1";
      document.body.appendChild(ghost);

      const dx = to.left - from.left;
      const dy = to.top - from.top;
      const sx = to.width / from.width;
      const sy = to.height / from.height;

      let cleaned = false;
      let anim: Animation | null = null;
      let fallbackTimer: number | null = null;

      const finish = () => {
        if (cleaned) return;
        cleaned = true;
        if (fallbackTimer !== null) {
          window.clearTimeout(fallbackTimer);
          fallbackTimer = null;
        }
        targetToHide.style.visibility = "";
        ghost.remove();
        if (activeFlipCleanupRef.current === cleanup) {
          activeFlipCleanupRef.current = null;
        }
      };

      const cleanup = () => {
        if (anim) {
          anim.onfinish = null;
          anim.oncancel = null;
          anim.cancel();
        }
        finish();
      };

      activeFlipCleanupRef.current = cleanup;

      if (typeof ghost.animate === "function") {
        anim = ghost.animate(
          [
            { transform: "translate3d(0, 0, 0) scale(1, 1)", opacity: 1 },
            {
              transform: `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
              opacity: 1,
            },
          ],
          {
            duration: 360,
            easing: "cubic-bezier(0.22, 1.03, 0.36, 1)",
            fill: "forwards",
          }
        );
        anim.onfinish = finish;
        anim.oncancel = finish;
        fallbackTimer = window.setTimeout(finish, 420);
      } else {
        finish();
      }
    },
    [clearActiveFlip]
  );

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
  const anyShelfRollBusy = useMemo(
    () => rolls.some((r) => r.developing_count > 0 || r.printing_count > 0),
    [rolls]
  );

  // Conditional 1.2s polling ONLY when current roll or shelf has in-flight tasks (zero idle traffic)
  useEffect(() => {
    if (!authenticated) return;
    if (activeRollId) {
      if (!activeRollBusy) return;
      const timer = window.setInterval(() => {
        void refreshActiveRoll(activeRollId);
      }, 1200);
      return () => window.clearInterval(timer);
    }
    if (!anyShelfRollBusy) return;
    const timer = window.setInterval(() => {
      void refreshGlobals();
    }, 1200);
    return () => window.clearInterval(timer);
  }, [
    authenticated,
    activeRollId,
    activeRollBusy,
    anyShelfRollBusy,
    refreshActiveRoll,
    refreshGlobals,
  ]);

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

    const targetToHide = target.closest<HTMLElement>(".docked-canister-pic") ?? target;
    runCanisterFlip(pending.src, pending.from, to, targetToHide);
  }, [activeRoll, runCanisterFlip]);

  // Trigger outbound FLIP flight back to Dry Cabinet shelf (atomic onfinish, other canisters stay visible)
  useLayoutEffect(() => {
    const pending = pendingFlipOutRef.current;
    if (!pending || activeRoll !== null) return;
    pendingFlipOutRef.current = null;
    if (prefersReducedMotion()) return;
    const target = document.querySelector<HTMLImageElement>(
      `[data-roll-canister="${CSS.escape(pending.rollId)}"]`
    );
    if (!target) return;
    const to = getUndistortedFlipRect(target);
    if (to.width <= 0 || to.height <= 0) return;

    const targetToHide = target.closest<HTMLElement>(".canister-picture") ?? target;
    runCanisterFlip(pending.src, pending.from, to, targetToHide);
  }, [activeRoll, rolls, runCanisterFlip]);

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
        const rect = getUndistortedFlipRect(img);
        if (rect.width > 0 && rect.height > 0) {
          pendingFlipInRef.current = {
            rollId,
            src: img.currentSrc || img.src,
            from: rect,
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

  const handleRenameRollById = async (rollId: string, title: string) => {
    const updated = await filmLabApi.renameRoll(rollId, title);
    if (activeRoll?.id === rollId) setActiveRoll(updated);
    await refreshGlobals();
  };

  const handleDeleteRoll = async (confirmTitle?: string) => {
    if (!activeRoll) return;
    await filmLabApi.deleteRoll(activeRoll.id, confirmTitle);
    setActiveRoll(null);
    await refreshGlobals();
  };

  const handleDeleteRollById = async (rollId: string) => {
    await filmLabApi.deleteRoll(rollId);
    if (activeRoll?.id === rollId) setActiveRoll(null);
    await refreshGlobals();
  };

  const handleDevelopRollById = async (rollId: string, opts: DevelopRollOptions) => {
    const updated = await filmLabApi.developRoll(rollId, opts);
    if (activeRoll?.id === rollId) setActiveRoll(updated);
    await refreshGlobals();
  };

  const handleApplyRollStockById = async (
    rollId: string,
    stock: StockId,
    scope: "all" | "unprinted",
    opts?: { exposure_rating?: ExposureRating; process_mode?: ProcessMode }
  ) => {
    const updated = await filmLabApi.applyRollStock(rollId, stock, scope, opts);
    if (activeRoll?.id === rollId) setActiveRoll(updated);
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

  const showClosedCabinet = !doorOpen && !activeRoll;

  return (
    <div
      className={`app-shell ${!activeRoll ? "is-viewport-locked" : ""} ${
        showClosedCabinet ? "is-cabinet-dimmed" : "is-cabinet-lit"
      }`}
    >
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
          onOpenStatusDrawer={() => {
            blurActiveElement();
            setStatusDrawerOpen(true);
          }}
        />
      )}

      <main
        className={`main-container ${
          !activeRoll && homeView === "shadowbox" ? "is-shadowbox" : ""
        } ${!activeRoll && homeView === "shelf" ? "is-cabinet" : ""} ${
          activeRoll ? "is-workspace" : ""
        }`}
      >
        {!authenticated || (loading && !doorOpen) ? (
          <div className="dry-cabinet-root" aria-hidden="true">
            <div className="dry-cabinet-wall dry-cabinet-wall-left" />
            <div className="dry-cabinet-wall dry-cabinet-wall-right" />
            <div className="dry-cabinet-locked-silhouettes">
              {[0, 1].map((row) => (
                <div key={row} className="locked-silhouette-tier">
                  <div className="locked-silhouette-canister" />
                  <div className="locked-silhouette-canister" />
                  <div className="locked-silhouette-canister" />
                  <div className="dry-cabinet-plank" />
                </div>
              ))}
            </div>
            <div className="dry-cabinet-plinth">
              <span className="dry-cabinet-plinth-grille" />
              <span className="dry-cabinet-plinth-label mono">DRY CABINET · 45% RH</span>
              <span className="dry-cabinet-plinth-grille" />
            </div>
          </div>
        ) : loading ? (
          <div className="darkroom-boot-wait">
            <div className="safelight-orb" />
            <div
              className="mono"
              style={{ fontSize: "12px", letterSpacing: "0.22em", color: "var(--text-muted)" }}
            >
              FILM LAB
            </div>
          </div>
        ) : activeRoll ? (
          <RollWorkspacePage
            roll={activeRoll}
            isDemoMode={filmLabApi.isDemoMode}
            dockCanisterRef={dockCanisterRef}
            onBack={handleBackFromRoll}
            onRenameRoll={handleRenameRoll}
            onToggleSelection={handleToggleSelection}
            onDeleteFrame={handleDeleteFrame}
            onDeleteRoll={handleDeleteRoll}
            onDevelopRoll={handleDevelopRoll}
            onReproofFrame={handleReproofFrame}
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
            onSwitchToCabinet={() => setHomeView("shelf")}
          />
        ) : (
          <RollsListPage
            rolls={rolls}
            onOpenRoll={(id) => void handleOpenRoll(id)}
            onCreateRoll={handleCreateRoll}
            onSwitchToShadowbox={() => setHomeView("shadowbox")}
            onRenameRollById={handleRenameRollById}
            onDeleteRollById={handleDeleteRollById}
            onDevelopRollById={handleDevelopRollById}
            onApplyRollStockById={handleApplyRollStockById}
          />
        )}
      </main>

      {showClosedCabinet && (
        <DryCabinetDoorOverlay
          authenticated={authenticated}
          loading={loading}
          onVerifyPin={handleVerifyPin}
          onDoorOpened={() => setDoorOpen(true)}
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
