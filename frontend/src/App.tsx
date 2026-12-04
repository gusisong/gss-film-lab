import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { CreateRollInput, filmLabApi } from "./api/client";
import { AppRoute, TopBar } from "./components/TopBar";
import { LabStatusPage } from "./pages/LabStatusPage";
import { RollWorkspacePage } from "./pages/RollWorkspacePage";
import { RollsListPage } from "./pages/RollsListPage";
import {
  BorderMode,
  DarkroomParams,
  FrameRecord,
  ModalStatusResponse,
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
  const [route, setRoute] = useState<AppRoute>("rolls");
  const [authenticated, setAuthenticated] = useState<boolean>(filmLabApi.isDemoMode);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState<string | null>(null);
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

  const refreshActiveRoll = useCallback(
    async (rollId: string) => {
      const [detail, rollsData, mStatus] = await Promise.all([
        filmLabApi.getRoll(rollId),
        filmLabApi.listRolls(),
        filmLabApi.getModalStatus(),
      ]);
      setActiveRoll(detail);
      setRolls(rollsData);
      setModalStatus(mStatus);
    },
    []
  );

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

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    const ok = await filmLabApi.login(pinInput);
    if (!ok) {
      setPinError("PIN 错误，请重试。");
      return;
    }
    setAuthenticated(true);
    setLoading(true);
    try {
      await refreshGlobals();
    } finally {
      setLoading(false);
    }
  };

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

  const handleDevelopRoll = async (stock: StockId) => {
    if (!activeRoll) return;
    const updated = await filmLabApi.developRoll(activeRoll.id, stock);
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

  const handleApplyRollStock = async (stock: StockId, scope: "all" | "unprinted") => {
    if (!activeRoll) return;
    const updated = await filmLabApi.applyRollStock(activeRoll.id, stock, scope);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handlePrintRoll = async () => {
    if (!activeRoll) return;
    const updated = await filmLabApi.printRoll(activeRoll.id);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  const handleDownloadPrintsZip = async (border: BorderMode) => {
    if (!activeRoll) return;
    const ticketResp = await filmLabApi.createPrintsZipTicket(activeRoll.id, border);
    if (!filmLabApi.isDemoMode) {
      window.location.assign(ticketResp.download_url);
    }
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

  const handleSimulateUpload = async (rejectAsJpg = false) => {
    if (!activeRoll) return;
    const updated = await filmLabApi.simulateUploadDng(activeRoll.id, rejectAsJpg);
    setActiveRoll(updated);
    await refreshGlobals();
  };

  if (!authenticated && !loading) {
    return (
      <div className="app-shell">
        <main className="main-container" style={{ maxWidth: "420px", paddingTop: "80px" }}>
          <form className="panel" onSubmit={(e) => void handleLoginSubmit(e)}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
              <img src="/icon-rangefinder.svg" alt="Film Lab" className="brand-mark" />
              <div>
                <h1 style={{ margin: 0, fontSize: "18px" }}>Film Lab · 私人暗房</h1>
                <div style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                  输入暗房 PIN 码（90 天免重登 Cookie）
                </div>
              </div>
            </div>
            {pinError && (
              <div className="alert-banner halted" style={{ marginBottom: "12px" }}>
                <span>{pinError}</span>
              </div>
            )}
            <input
              type="password"
              inputMode="numeric"
              className="text-input mono"
              placeholder="PIN"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              autoFocus
            />
            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%", marginTop: "12px" }}
            >
              进入暗房
            </button>
          </form>
        </main>
      </div>
    );
  }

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
            onDevelopRoll={handleDevelopRoll}
            onReproofFrame={handleReproofFrame}
            onPrintFrame={handlePrintFrame}
            onApplyRollStock={handleApplyRollStock}
            onPrintRoll={handlePrintRoll}
            onDownloadPrintsZip={handleDownloadPrintsZip}
            onDeleteRollRaw={handleDeleteRollRaw}
            onUploadFiles={handleUploadFiles}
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
