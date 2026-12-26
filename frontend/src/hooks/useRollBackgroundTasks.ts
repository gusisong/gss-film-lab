import { useCallback, useEffect, useRef, useState } from "react";
import { filmLabApi } from "../api/client";
import {
  AiRollRecommendation,
  BackgroundJobRecord,
  RollDetail,
  VaultImportResponse,
} from "../types/api";

interface UseRollBackgroundTasksOptions {
  roll: RollDetail;
  showPrinterNote: boolean;
  onVaultImported: (result: VaultImportResponse) => Promise<void>;
  onNotice: (notice: { kind: "warn" | "info"; text: string }) => void;
}

/**
 * Coordinates async AI Printer's Note discovery/polling, RAW Library batch
 * import job polling, and freshly-developed frame reveal animations.
 */
export function useRollBackgroundTasks({
  roll,
  showPrinterNote,
  onVaultImported,
  onNotice,
}: UseRollBackgroundTasksOptions) {
  const [aiRecommendation, setAiRecommendation] = useState<AiRollRecommendation | null>(
    roll.ai_recommendation ?? null
  );
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [activeAiJobId, setActiveAiJobId] = useState<string | null>(null);
  const [activeImportJob, setActiveImportJob] =
    useState<BackgroundJobRecord<VaultImportResponse> | null>(null);
  const [activeImportJobId, setActiveImportJobId] = useState<string | null>(null);
  const [emergingIds, setEmergingIds] = useState<Record<string, boolean>>({});
  const prevStatusRef = useRef<Record<string, string>>({});

  useEffect(() => {
    setAiRecommendation(roll.ai_recommendation ?? null);
    setAiError(null);
  }, [roll.ai_recommendation, roll.id]);

  // Discover active async jobs on mount or returning from screen lock
  useEffect(() => {
    let cancelled = false;
    const discover = async () => {
      try {
        const active = await filmLabApi.listActiveJobs(roll.id);
        if (cancelled) return;
        const aiJob = active.find((j) => j.kind === "ai_recommend");
        if (aiJob) {
          setActiveAiJobId(aiJob.id);
          setAiLoading(true);
          setAiError(null);
        }
        const importJob = active.find((j) => j.kind === "vault_import") as
          | BackgroundJobRecord<VaultImportResponse>
          | undefined;
        if (importJob) {
          setActiveImportJob(importJob);
          setActiveImportJobId(importJob.id);
        }
      } catch {
        // Ignore transient discovery errors
      }
    };
    void discover();
    const onVis = () => {
      if (document.visibilityState === "visible") void discover();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [roll.id]);

  // Recover in-flight or just-completed AI note when opening Printer's Note drawer
  useEffect(() => {
    if (!showPrinterNote || activeAiJobId || aiRecommendation) return;
    let cancelled = false;
    void (async () => {
      try {
        const latest = await filmLabApi.getLatestAiRecommendJob(roll.id);
        if (cancelled || !latest) return;
        if (latest.status === "queued" || latest.status === "running") {
          setActiveAiJobId(latest.id);
          setAiLoading(true);
          setAiError(null);
        } else if (latest.status === "succeeded" && latest.result) {
          setAiRecommendation(latest.result);
        }
      } catch {
        // Ignore transient lookup errors
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeAiJobId, aiRecommendation, roll.id, showPrinterNote]);

  // Poll active AI recommendation job
  useEffect(() => {
    if (!activeAiJobId) return;
    let cancelled = false;
    let timerId: number | null = null;
    const controller = new AbortController();

    const pollOnce = async () => {
      try {
        const job = await filmLabApi.getBackgroundJob<AiRollRecommendation>(
          activeAiJobId,
          controller.signal
        );
        if (cancelled || controller.signal.aborted) return;
        if (job.status === "succeeded" && job.result) {
          setAiRecommendation(job.result);
          setAiLoading(false);
          setActiveAiJobId(null);
          return;
        }
        if (job.status === "failed") {
          setAiError(job.error_message || "AI recommendation failed.");
          setAiLoading(false);
          setActiveAiJobId(null);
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

    const onVis = () => {
      if (document.visibilityState === "visible") {
        if (timerId !== null) window.clearTimeout(timerId);
        void pollOnce();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    timerId = window.setTimeout(() => void pollOnce(), 1000);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [activeAiJobId]);

  // Poll active RAW Library import job
  useEffect(() => {
    if (!activeImportJobId) return;
    let cancelled = false;
    let timerId: number | null = null;
    const controller = new AbortController();

    const finishImport = async (job: BackgroundJobRecord<VaultImportResponse>) => {
      setActiveImportJob(null);
      setActiveImportJobId(null);
      if (job.status === "succeeded" && job.result) {
        const res = job.result;
        await onVaultImported(res);
        const parts = [`IMPORTED ${res.imported}`];
        if (res.skipped_duplicates > 0) parts.push(`${res.skipped_duplicates} DUP`);
        if (res.rejected > 0) parts.push(`${res.rejected} SKIP`);
        if (res.overflow_created) parts.push("AUTO-SPLIT");
        onNotice({
          kind: res.rejected > 0 && res.imported === 0 ? "warn" : "info",
          text: parts.join(" · "),
        });
      } else if (job.status === "failed") {
        onNotice({
          kind: "warn",
          text: job.error_message || "RAW import failed.",
        });
      }
    };

    const pollOnce = async () => {
      try {
        const job = await filmLabApi.getBackgroundJob<VaultImportResponse>(
          activeImportJobId,
          controller.signal
        );
        if (cancelled || controller.signal.aborted) return;
        if (job.status === "succeeded" || job.status === "failed") {
          await finishImport(job);
          return;
        }
        setActiveImportJob(job);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
      if (!cancelled && !controller.signal.aborted) {
        timerId = window.setTimeout(() => void pollOnce(), 1200);
      }
    };

    const onVis = () => {
      if (document.visibilityState === "visible") {
        if (timerId !== null) window.clearTimeout(timerId);
        void pollOnce();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    timerId = window.setTimeout(() => void pollOnce(), 900);
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      controller.abort();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [activeImportJobId, onNotice, onVaultImported]);

  // Highlight freshly emerged contact frames
  useEffect(() => {
    const newlyEmerged: string[] = [];
    const nextStatuses: Record<string, string> = {};
    for (const f of roll.frames) {
      nextStatuses[f.id] = f.status;
      const prev = prevStatusRef.current[f.id];
      if (
        (prev === "latent_ready" || prev === "contact_queued") &&
        f.status === "contact_ready"
      ) {
        newlyEmerged.push(f.id);
      }
    }
    prevStatusRef.current = nextStatuses;

    if (newlyEmerged.length > 0) {
      setEmergingIds((prev) => {
        const next = { ...prev };
        for (const id of newlyEmerged) next[id] = true;
        return next;
      });
      const timer = window.setTimeout(() => {
        setEmergingIds((prev) => {
          const next = { ...prev };
          for (const id of newlyEmerged) delete next[id];
          return next;
        });
      }, 720);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [roll.frames]);

  const handleRequestAiRecommendation = useCallback(
    async (forceRefresh: boolean) => {
      setAiLoading(true);
      setAiError(null);
      try {
        const job = await filmLabApi.startAiRecommendJob(roll.id, forceRefresh);
        if (job.status === "succeeded" && job.result) {
          setAiRecommendation(job.result);
          setAiLoading(false);
          setActiveAiJobId(null);
        } else if (job.status === "failed") {
          setAiError(job.error_message || "AI recommendation failed.");
          setAiLoading(false);
          setActiveAiJobId(null);
        } else {
          setActiveAiJobId(job.id);
        }
      } catch (err) {
        setAiError(err instanceof Error ? err.message : String(err));
        setAiLoading(false);
      }
    },
    [roll.id]
  );

  const startImportJobTracking = useCallback(
    (job: BackgroundJobRecord<VaultImportResponse>) => {
      setActiveImportJob(job);
      setActiveImportJobId(job.id);
      onNotice({
        kind: "info",
        text: `IMPORTING ${job.progress_done}/${job.progress_total}`,
      });
    },
    [onNotice]
  );

  return {
    aiRecommendation,
    aiLoading,
    aiError,
    activeImportJob,
    emergingIds,
    handleRequestAiRecommendation,
    startImportJobTracking,
  };
}
