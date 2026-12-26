import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useZoomPanLightbox } from "../../hooks/useZoomPanLightbox";
import { VaultFileEntry } from "../../types/api";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { stripFileExtension } from "../../utils/vaultGrouping";
import { IconBack, IconLock, IconNext, IconSelectBox } from "../icons/EtchedIcons";
import { formatPreviewSubline } from "./vaultFormatters";

interface VaultFocusLightboxProps {
  previewIdx: number;
  files: VaultFileEntry[];
  previewZoomScale: number;
  slideDir: "prev" | "next" | null;
  selectedCount: number;
  selectedSet: Set<string>;
  overflowRolls: number;
  onScaleChange: (scale: number) => void;
  onStep: (dir: "prev" | "next") => void;
  onToggleSelect: (relpath: string) => void;
  onClose: () => void;
}

export function VaultFocusLightbox({
  previewIdx,
  files,
  previewZoomScale,
  slideDir,
  selectedCount,
  selectedSet,
  overflowRolls,
  onScaleChange,
  onStep,
  onToggleSelect,
  onClose,
}: VaultFocusLightboxProps) {
  const previewBackdropRef = useRef<HTMLDivElement | null>(null);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const stageImgWrapRef = useRef<HTMLDivElement | null>(null);

  const activeFile = files[previewIdx];

  useZoomPanLightbox({
    enabled: Boolean(activeFile),
    viewportRef: previewStageRef,
    targetRef: stageImgWrapRef,
    backdropRef: previewBackdropRef,
    minScale: 1,
    maxScale: 4.5,
    zoomSteps: [2.4],
    canSwipePrev: previewIdx > 0,
    canSwipeNext: previewIdx < files.length - 1,
    enablePullDismiss: true,
    resetKey: activeFile?.relpath ?? "",
    onScaleChange,
    onSwipePrev: () => onStep("prev"),
    onSwipeNext: () => onStep("next"),
    onPullDismiss: () => {
      playMechanicalSound("detent");
      onClose();
    },
  });

  useEffect(() => {
    const urls = [files[previewIdx - 1]?.preview_url, files[previewIdx + 1]?.preview_url];
    for (const url of urls) {
      if (url) {
        const img = new Image();
        img.src = url;
      }
    }
  }, [previewIdx, files]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        onStep("prev");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        onStep("next");
      } else if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, onStep]);

  if (!activeFile) return null;

  return createPortal(
    <div
      ref={previewBackdropRef}
      className="vault-preview-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={activeFile.name}
    >
      <div className="vault-preview-topbar mono" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="vault-preview-back-btn"
          aria-label="Close Preview"
          onClick={onClose}
        >
          <IconBack size={18} />
        </button>
        <div className="vault-preview-meta">
          <div className="vault-preview-title-row">
            <span className="vault-preview-name">{stripFileExtension(activeFile.name)}</span>
            <span className="vault-preview-ext-badge">{activeFile.ext}</span>
          </div>
          <span className="vault-preview-exif">
            {formatPreviewSubline(activeFile)}
            {previewZoomScale > 1.05 ? ` · ${previewZoomScale.toFixed(1)}×` : ""}
          </span>
        </div>
        <span className="vault-preview-counter">
          {previewIdx + 1}/{files.length}
        </span>
      </div>

      <div ref={previewStageRef} className="vault-preview-stage">
        <div
          key={activeFile.relpath}
          ref={stageImgWrapRef}
          className={`vault-preview-slide-wrap ${
            slideDir === "next"
              ? "is-enter-next"
              : slideDir === "prev"
                ? "is-enter-prev"
                : ""
          }`}
        >
          <img
            src={activeFile.preview_url!}
            alt={activeFile.name}
            draggable={false}
            className="vault-preview-img"
          />
        </div>
      </div>

      <div className="vault-preview-bottombar mono" onClick={(e) => e.stopPropagation()}>
        <div
          className={`vault-preview-selection-brow ${selectedCount > 0 ? "is-active" : "is-empty"}`}
          aria-live="polite"
        >
          <span>
            {selectedCount} SEL
            {overflowRolls > 0 && (
              <em className="vault-split-note">
                {" "}
                · +{overflowRolls} {overflowRolls === 1 ? "ROLL" : "ROLLS"}
              </em>
            )}
          </span>
        </div>

        <div className="vault-preview-controls-row">
          <button
            type="button"
            className="vault-preview-nav-btn"
            aria-label="Previous Photo"
            disabled={previewIdx <= 0}
            onClick={() => onStep("prev")}
          >
            <IconBack size={18} />
          </button>

          {activeFile.importable && !activeFile.imported_in_roll ? (
            <button
              type="button"
              className={`vault-preview-select-btn ${
                selectedSet.has(activeFile.relpath) ? "is-selected" : ""
              }`}
              aria-label={
                selectedSet.has(activeFile.relpath) ? "Deselect Photo" : "Select Photo"
              }
              aria-pressed={selectedSet.has(activeFile.relpath)}
              onClick={() => onToggleSelect(activeFile.relpath)}
            >
              <IconSelectBox size={19} checked={selectedSet.has(activeFile.relpath)} />
              {activeFile.imported_in_other_roll && !selectedSet.has(activeFile.relpath) && (
                <span className="vault-preview-loaded-dot" aria-hidden="true" />
              )}
            </button>
          ) : activeFile.imported_in_roll ? (
            <span className="vault-preview-status-plate is-in-roll" aria-label="Already in Roll">
              <IconSelectBox size={19} checked />
            </span>
          ) : (
            <span
              className="vault-preview-status-plate is-locked"
              aria-label={`Unsupported ${activeFile.ext}`}
            >
              <IconLock size={17} />
            </span>
          )}

          <button
            type="button"
            className="vault-preview-nav-btn"
            aria-label="Next Photo"
            disabled={previewIdx >= files.length - 1}
            onClick={() => onStep("next")}
          >
            <IconNext size={18} />
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
