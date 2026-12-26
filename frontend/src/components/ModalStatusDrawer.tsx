import { ComponentProps, useEffect, useRef } from "react";
import { ExternalLink } from "lucide-react";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import { LabStatusPage } from "../pages/LabStatusPage";
import { ModalStatusResponse, StorageStatusResponse } from "../types/api";
import { blurActiveElement } from "../utils/dom";
import { OfflineLabHydrator } from "./offline/OfflineLabHydrator";
import { DrawerHeader } from "./ui";

interface ModalStatusDrawerProps {
  open: boolean;
  modalStatus: ModalStatusResponse | null;
  storageStatus: StorageStatusResponse | null;
  isDemoMode: boolean;
  onClose: () => void;
  onProbe: () => Promise<void>;
  onCalibrate: (officialUsedUsd: number) => Promise<void>;
  onUnlock: () => Promise<void>;
  onSimulateBudget?: (ratio: 0.82 | 0.92) => Promise<void>;
  offlineHydratorProps?: ComponentProps<typeof OfflineLabHydrator>;
}

export function ModalStatusDrawer({
  open,
  modalStatus,
  storageStatus,
  isDemoMode,
  onClose,
  onProbe,
  onCalibrate,
  onUnlock,
  onSimulateBudget,
  offlineHydratorProps,
}: ModalStatusDrawerProps) {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef,
    backdropRef,
    scrollRef: bodyRef,
    onClose,
  });

  useEffect(() => {
    if (!open) return;
    blurActiveElement();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dismissAnimated, open]);

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
      className="status-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Modal Channel and Ledger"
      onClick={(e) => {
        if (e.target === e.currentTarget) dismissAnimated();
      }}
    >
      <aside ref={sheetRef} className="status-drawer-panel">
        <DrawerHeader
          title="MODAL CHANNEL & LEDGER"
          actions={
            <a
              href={modalStatus?.billing_dashboard_url || "https://modal.com/settings/usage"}
              target="_blank"
              rel="noreferrer"
              className="btn btn-sm"
              style={{ height: "28px", padding: "0 10px", fontSize: "12px" }}
            >
              <span>Modal 账单</span>
              <ExternalLink size={12} />
            </a>
          }
        />
        <div ref={bodyRef} className="status-drawer-body">
          {modalStatus && storageStatus ? (
            <LabStatusPage
              modalStatus={modalStatus}
              storageStatus={storageStatus}
              isDemoMode={isDemoMode}
              onProbe={onProbe}
              onCalibrate={onCalibrate}
              onUnlock={onUnlock}
              onSimulateBudget={onSimulateBudget}
              offlineHydratorProps={offlineHydratorProps}
            />
          ) : (
            <div className="panel mono" style={{ color: "var(--text-secondary)" }}>
              LOADING TELEMETRY...
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
