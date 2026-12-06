import { useCallback, useEffect, useMemo, useState } from "react";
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
    const detail = await filmLabApi.getRoll(rollId);
    setActiveRoll(detail);
  };

  const handleCreateRoll = async (input: CreateRollInput) => {
    await filmLabApi.createRoll(input);
    await refreshGlobals();
    setHomeView("shelf");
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
        } ${!activeRoll && homeView === "shelf" ? "is-cabinet" : ""}`}
      >
        {loading ? (
          <div className="darkroom-boot-wait">
            <div className="safelight-orb" />
            <div className="mono" style={{ fontSize: "11px", letterSpacing: "0.22em", color: "var(--text-muted)" }}>
              FILM LAB
            </div>
          </div>
        ) : activeRoll ? (
          <RollWorkspacePage
            roll={activeRoll}
            isDemoMode={filmLabApi.isDemoMode}
            onBack={() => {
              setActiveRoll(null);
              void refreshGlobals();
            }}
            onToggleSelection={handleToggleSelection}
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
