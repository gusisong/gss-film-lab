import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useZoomPanLightbox } from "../hooks/useZoomPanLightbox";
import { DarkroomToast, DarkroomToastMessage } from "./DarkroomToast";
import { IconBack, IconContactSheet, IconExportTray } from "./icons/EtchedIcons";
import { playMechanicalSound } from "../utils/mechanicalAudio";

interface ContactSheetExportModalProps {
  open: boolean;
  rollId: string;
  rollSlug: string;
  rollTitle: string;
  fetchSheetFile: (rollId: string, rollSlug: string, marks: boolean) => Promise<File>;
  onSyncImmich?: (rollId: string, marks: boolean) => Promise<void>;
  onClose: () => void;
}

type ShareOutcome = "shared" | "cancelled" | "needs_gesture" | "fallback_download" | "failed";

function triggerDownload(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

async function shareSheetFile(file: File, title: string): Promise<{ status: ShareOutcome; message?: string }> {
  const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
  const canShare = typeof navigator.share === "function" && (!nav.canShare || nav.canShare({ files: [file] }));
  if (!canShare) {
    triggerDownload(file);
    return { status: "fallback_download" };
  }
  try {
    await navigator.share({ files: [file], title });
    return { status: "shared" };
  } catch (err) {
    if (err instanceof Error) {
      if (err.name === "AbortError") return { status: "cancelled" };
      if (err.name === "NotAllowedError") return { status: "needs_gesture" };
      return { status: "failed", message: err.message };
    }
    return { status: "failed", message: String(err) };
  }
}

export function ContactSheetExportModal({
  open,
  rollId,
  rollSlug,
  rollTitle,
  fetchSheetFile,
  onSyncImmich,
  onClose,
}: ContactSheetExportModalProps) {
  const [marks, setMarks] = useState(true);
  const [loading, setLoading] = useState(false);
  const [syncingImmich, setSyncingImmich] = useState(false);
  const [toast, setToast] = useState<DarkroomToastMessage | null>(null);
  const [readyFile, setReadyFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [needsGesture, setNeedsGesture] = useState(false);

  const previewFrameRef = useRef<HTMLDivElement | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);

  useZoomPanLightbox({
    enabled: open && Boolean(previewUrl),
    viewportRef: previewFrameRef,
    targetRef: previewImgRef,
    minScale: 1,
    maxScale: 5,
    zoomSteps: [2.5],
    resetKey: `${rollId}:${marks}:${Boolean(previewUrl)}`,
  });

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let createdUrl: string | null = null;

    setLoading(true);
    setToast(null);
    setNeedsGesture(false);
    setReadyFile(null);
    setPreviewUrl(null);

    void fetchSheetFile(rollId, rollSlug, marks)
      .then((file) => {
        if (cancelled) return;
        createdUrl = URL.createObjectURL(file);
        setReadyFile(file);
        setPreviewUrl(createdUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        setToast({
          kind: "warn",
          text: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [fetchSheetFile, marks, open, rollId, rollSlug]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) return null;

  const handleSave = async () => {
    if (!readyFile || loading) return;
    playMechanicalSound("switch");
    setToast(null);
    const res = await shareSheetFile(readyFile, `${rollTitle} · PrintFile 35-6B`);
    if (res.status === "needs_gesture") {
      setNeedsGesture(true);
      setToast({ kind: "info", text: "READY · TAP TO SAVE" });
    } else if (res.status === "shared" || res.status === "fallback_download") {
      setNeedsGesture(false);
      setToast({ kind: "info", text: "SAVED CONTACT SHEET" });
    } else if (res.status === "failed") {
      setToast({ kind: "warn", text: res.message ?? "Export failed" });
    }
  };

  const handleSyncImmich = async () => {
    if (!onSyncImmich || loading || syncingImmich) return;
    playMechanicalSound("latch");
    setSyncingImmich(true);
    setToast(null);
    try {
      await onSyncImmich(rollId, marks);
      setToast({ kind: "info", text: "SYNCED COVER TO IMMICH" });
    } catch (err) {
      setToast({
        kind: "warn",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSyncingImmich(false);
    }
  };

  const modalNode = (
    <div
      className="contact-sheet-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="PrintFile 35-6B Contact Sheet Export"
    >
      <header className="contact-sheet-modal-topbar">
        <button
          type="button"
          className="topbar-icon-btn"
          aria-label="Close Contact Sheet Export"
          onClick={() => {
            playMechanicalSound("detent");
            onClose();
          }}
        >
          <IconBack size={20} />
        </button>

        <span className="contact-sheet-modal-title mono">35-6B CONTACT SHEET</span>

        <div
          className="test-strip-view-switch mono"
          role="tablist"
          aria-label="Grease Pencil Marks"
          style={{ "--seg-index": marks ? 0 : 1 } as React.CSSProperties}
        >
          <span className="test-strip-view-thumb" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={marks}
            className={`test-strip-view-btn ${marks ? "is-active" : ""}`}
            onClick={() => {
              if (!marks) {
                playMechanicalSound("detent");
                setMarks(true);
              }
            }}
          >
            CRAYON
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!marks}
            className={`test-strip-view-btn ${!marks ? "is-active" : ""}`}
            onClick={() => {
              if (marks) {
                playMechanicalSound("detent");
                setMarks(false);
              }
            }}
          >
            CLEAN
          </button>
        </div>
      </header>

      <div className="contact-sheet-modal-stage">
        <div ref={previewFrameRef} className="contact-sheet-preview-frame" style={{ touchAction: "none" }}>
          {loading ? (
            <div className="contact-sheet-loading mono">COMPOSING 3200×4000 SHEET...</div>
          ) : previewUrl ? (
            <img
              ref={previewImgRef}
              src={previewUrl}
              alt={`${rollTitle} PrintFile 35-6B Contact Sheet`}
              className="contact-sheet-preview-img"
              draggable={false}
            />
          ) : null}
        </div>
      </div>

      <DarkroomToast
        message={toast}
        bottomOffset="calc(78px + var(--safe-bottom))"
        onDismiss={() => setToast(null)}
      />

      <footer className={`contact-sheet-modal-footer ${onSyncImmich ? "has-immich" : ""}`}>
        {onSyncImmich && (
          <button
            type="button"
            className="btn mono contact-sheet-immich-btn"
            disabled={loading || syncingImmich || !readyFile}
            onClick={() => void handleSyncImmich()}
          >
            <IconContactSheet size={15} />
            <span>{syncingImmich ? "SYNCING..." : "IMMICH"}</span>
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary mono contact-sheet-save-btn"
          disabled={loading || syncingImmich || !readyFile}
          onClick={() => void handleSave()}
        >
          <IconExportTray size={16} />
          <span>{needsGesture ? "TAP TO SAVE" : "SAVE SHEET"}</span>
        </button>
      </footer>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
