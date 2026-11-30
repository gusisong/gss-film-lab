import { useCallback, useEffect, useState } from "react";
import { CreateRollInput, filmLabApi } from "./api/client";
import { AppRoute, TopBar } from "./components/TopBar";
import { LabStatusPage } from "./pages/LabStatusPage";
import { RollWorkspacePage } from "./pages/RollWorkspacePage";
import { RollsListPage } from "./pages/RollsListPage";
import {
  DarkroomParams,
  FrameRecord,
  ModalStatusResponse,
  PaperId,
  RollDetail,
  RollSummary,
  StockId,
  StorageStatusResponse,
} from "./types/api";

export function App() {
  const [route, setRoute] = useState<AppRoute>("rolls");
  const [rolls, setRolls] = useState<RollSummary[]>([]);
  const [activeRoll, setActiveRoll] = useState<RollDetail | null>(null);
  const [modalStatus, setModalStatus] = useState<ModalStatusResponse | null>(null);
  const [storageStatus, setStorageStatus] = useState<StorageStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshGlobals = useCallback(async () => {
    const [rollsData, mStatus, sStatus] = await Promise.all([
      filmLabApi.listRolls(),
      filmLabApi.getModalStatus(),
      filmLabApi.getStorageStatus(),
    ]);
    setRolls(rollsData);
    setModalStatus(mStatus);
    setStorageStatus(sStatus);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        await refreshGlobals();
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshGlobals]);

  const handleOpenRoll = async (rollId: string) => {
    const detail = await filmLabApi.getRoll(rollId);
    setActiveRoll(detail);
    setRoute("rolls");
  };

  const handleCreateRoll = async (input: CreateRollInput) => {
    const created = await filmLabApi.createRoll(input);
    await refreshGlobals();
    setActiveRoll(created);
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
    paper: PaperId,
    scope: "all" | "unprinted"
  ) => {
    if (!activeRoll) return;
    const updated = await filmLabApi.applyRollStock(activeRoll.id, stock, paper, scope);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handlePrintRoll = async () => {
    if (!activeRoll) return;
    const updated = await filmLabApi.printRoll(activeRoll.id);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handleSimulateUpload = async (rejectAsJpg = false) => {
    if (!activeRoll) return;
    const updated = await filmLabApi.simulateUploadDng(activeRoll.id, rejectAsJpg);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  return (
    <div className="app-shell">
      <TopBar
        activeRoute={route}
        isDemoMode={filmLabApi.isDemoMode}
        modalStatus={modalStatus}
        storageStatus={storageStatus}
        onNavigate={(nextRoute) => {
          setRoute(nextRoute);
          if (nextRoute === "rolls") {
            setActiveRoll(null);
          }
        }}
      />

      <main className="main-container">
        {loading ? (
          <div className="panel" style={{ textAlign: "center", padding: "var(--space-10)" }}>
            <div className="safelight-orb" style={{ margin: "0 auto 12px" }} />
            <div style={{ color: "var(--text-secondary)" }}>正在点亮暗房安全灯...</div>
          </div>
        ) : route === "status" && modalStatus && storageStatus ? (
          <LabStatusPage
            modalStatus={modalStatus}
            storageStatus={storageStatus}
            isDemoMode={filmLabApi.isDemoMode}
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
        ) : activeRoll ? (
          <RollWorkspacePage
            roll={activeRoll}
            isDemoMode={filmLabApi.isDemoMode}
            onBack={() => {
              setActiveRoll(null);
              void refreshGlobals();
            }}
            onToggleSelection={handleToggleSelection}
            onReproofFrame={handleReproofFrame}
            onPrintFrame={handlePrintFrame}
            onApplyRollStock={handleApplyRollStock}
            onPrintRoll={handlePrintRoll}
            onSimulateUpload={handleSimulateUpload}
          />
        ) : (
          <RollsListPage
            rolls={rolls}
            onOpenRoll={(id) => void handleOpenRoll(id)}
            onCreateRoll={handleCreateRoll}
          />
        )}
      </main>
    </div>
  );
}
export default App;
