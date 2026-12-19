import { ChangeEvent, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { filmLabApi } from "../api/client";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import {
  VaultBrowseResponse,
  VaultFileEntry,
  VaultImportResponse,
  VaultRootRecord,
} from "../types/api";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import {
  IconBack,
  IconCheck,
  IconFolder,
  IconFolderPlus,
  IconLoupe10x,
  IconRefresh,
  IconTrash,
  IconUpload,
} from "./icons/EtchedIcons";

interface ServerVaultDrawerProps {
  open: boolean;
  rollId: string;
  rollTitle: string;
  remainingSlots: number;
  onImported: (result: VaultImportResponse) => Promise<void>;
  onClose: () => void;
}

function formatSizeMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

function formatUnsupportedBadge(file: VaultFileEntry): string {
  if (file.unsupported_reason === "UNSUPPORTED_FORMAT") return `${file.ext} · N/A`;
  if (file.unsupported_reason === "UNSUPPORTED_CAMERA") return `${file.ext} · CAM`;
  if (file.unsupported_reason === "UNSUPPORTED_DIMENSIONS") return `${file.ext} · DIM`;
  return `${file.ext} · N/A`;
}

function formatExifShort(file: VaultFileEntry): string {
  const parts: string[] = [];
  if (file.camera_model) parts.push(file.camera_model);
  if (file.captured_at) parts.push(file.captured_at.slice(0, 16).replace(/:/g, "."));
  parts.push(formatSizeMb(file.size_bytes));
  return parts.join(" · ");
}

/**
 * 88dvh darkroom Server Vault drawer:
 * - Multi-root switcher (VAULT writable / RAW ARCHIVE read-only)
 * - Breadcrumb directory browsing, NEW DIR, chunked UPLOAD, confirmed DELETE (empty dirs / files)
 * - Lazy 320px embedded color preview grid + 1200px full-screen focus-check lightbox
 * - Batch zero-traffic server-local import (hardlink on same mount)
 */
export function ServerVaultDrawer({
  open,
  rollId,
  rollTitle,
  remainingSlots,
  onImported,
  onClose,
}: ServerVaultDrawerProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const [roots, setRoots] = useState<VaultRootRecord[]>([]);
  const [activeRootId, setActiveRootId] = useState<string>("vault");
  const [currentPath, setCurrentPath] = useState<string>("");
  const [browseData, setBrowseData] = useState<VaultBrowseResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusLabel, setStatusLabel] = useState<string | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [manageMode, setManageMode] = useState(false);
  const [deleteTargets, setDeleteTargets] = useState<string[]>([]);

  const [showMkdir, setShowMkdir] = useState(false);
  const [mkdirName, setMkdirName] = useState("");
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [previewZoom, setPreviewZoom] = useState(false);
  const [failedThumbPaths, setFailedThumbPaths] = useState<Record<string, boolean>>({});

  const innerOverlayOpen = showMkdir || showDeleteConfirm || previewIdx !== null;
  useBottomDrawerDrag({
    open,
    sheetRef,
    scrollRef,
    disabled: innerOverlayOpen || !!statusLabel,
    onClose,
  });

  const loadBrowse = useCallback(
    async (rootId: string, path: string) => {
      setLoading(true);
      setError(null);
      try {
        const data = await filmLabApi.browseVault(rootId, path, rollId);
        setBrowseData(data);
        setActiveRootId(data.root_id);
        setCurrentPath(data.current_path);
        setSelectedPaths([]);
        setDeleteTargets([]);
        setFailedThumbPaths({});
        if (scrollRef.current) scrollRef.current.scrollTop = 0;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [rollId]
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setManageMode(false);
    setShowMkdir(false);
    setShowDeleteConfirm(false);
    setPreviewIdx(null);
    setPreviewZoom(false);
    setStatusLabel(null);
    setError(null);

    void (async () => {
      try {
        const loadedRoots = await filmLabApi.getVaultRoots();
        if (cancelled) return;
        setRoots(loadedRoots);
        const preferred = loadedRoots.find((r) => r.id === activeRootId) ?? loadedRoots[0];
        if (preferred) {
          await loadBrowse(preferred.id, preferred.id === activeRootId ? currentPath : "");
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rollId]);

  const files = useMemo(() => browseData?.files ?? [], [browseData]);
  const dirs = useMemo(() => browseData?.dirs ?? [], [browseData]);
  const isWritable = Boolean(browseData?.writable);

  const importableFiles = useMemo(
    () => files.filter((f) => f.importable && !f.imported_in_roll),
    [files]
  );
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const deleteSet = useMemo(() => new Set(deleteTargets), [deleteTargets]);

  const previewableFiles = useMemo(() => files.filter((f) => f.has_preview && f.preview_url), [files]);
  const activePreviewFile =
    previewIdx !== null && previewableFiles[previewIdx] ? previewableFiles[previewIdx] : null;

  const autoSplitOverflow = Math.max(0, selectedPaths.length - remainingSlots);

  const toggleSelectImport = (relpath: string) => {
    playMechanicalSound("detent");
    setSelectedPaths((prev) =>
      prev.includes(relpath) ? prev.filter((p) => p !== relpath) : [...prev, relpath]
    );
  };

  const toggleSelectDelete = (relpath: string) => {
    playMechanicalSound("detent");
    setDeleteTargets((prev) =>
      prev.includes(relpath) ? prev.filter((p) => p !== relpath) : [...prev, relpath]
    );
  };

  const handleSelectAllImportable = () => {
    playMechanicalSound("detent");
    if (selectedPaths.length === importableFiles.length && importableFiles.length > 0) {
      setSelectedPaths([]);
    } else {
      setSelectedPaths(importableFiles.map((f) => f.relpath));
    }
  };

  const handleSwitchRoot = (rootId: string) => {
    if (rootId === activeRootId || statusLabel) return;
    playMechanicalSound("detent");
    setManageMode(false);
    setDeleteTargets([]);
    setSelectedPaths([]);
    void loadBrowse(rootId, "");
  };

  const handleOpenMkdir = () => {
    blurActiveElement();
    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    setMkdirName(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`);
    setShowMkdir(true);
  };

  const handleSubmitMkdir = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = mkdirName.trim();
    if (!trimmed || !isWritable) return;
    setShowMkdir(false);
    setStatusLabel("MKDIR");
    setError(null);
    try {
      await filmLabApi.mkdirVault(activeRootId, currentPath, trimmed);
      playMechanicalSound("latch");
      await loadBrowse(activeRootId, currentPath);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStatusLabel(null);
    }
  };

  const handleUploadChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (picked.length === 0 || !isWritable) return;

    setError(null);
    setStatusLabel(`UPLOAD 0/${picked.length}`);
    try {
      const res = await filmLabApi.uploadVaultFilesSerial(
        activeRootId,
        currentPath,
        picked,
        (prog) => setStatusLabel(prog.statusLabel)
      );
      playMechanicalSound("latch");
      await loadBrowse(activeRootId, currentPath);
      if (res.skippedExisting > 0) {
        setError(`UPLOADED ${res.uploaded} · SKIPPED ${res.skippedExisting} EXISTING`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStatusLabel(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (deleteTargets.length === 0 || !isWritable) return;
    setShowDeleteConfirm(false);
    setStatusLabel(`DELETE ${deleteTargets.length}`);
    setError(null);
    try {
      const res = await filmLabApi.deleteVaultItems(activeRootId, deleteTargets);
      playMechanicalSound("switch");
      await loadBrowse(activeRootId, currentPath);
      if (res.errors.length > 0) {
        setError(`DELETED ${res.deleted.length} · ${res.errors.length} SKIPPED (${res.errors[0].reason})`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStatusLabel(null);
    }
  };

  const handleImport = async () => {
    if (selectedPaths.length === 0 || statusLabel) return;
    blurActiveElement();
    playMechanicalSound("switch");
    setStatusLabel(`IMPORT 0/${selectedPaths.length}`);
    setError(null);
    try {
      const res = await filmLabApi.importFromVault(rollId, activeRootId, selectedPaths);
      await onImported(res);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setStatusLabel(null);
    }
  };

  const openPreviewForFile = (file: VaultFileEntry) => {
    const idx = previewableFiles.findIndex((f) => f.relpath === file.relpath);
    if (idx < 0) return;
    blurActiveElement();
    playMechanicalSound("detent");
    setPreviewZoom(false);
    setPreviewIdx(idx);
  };

  if (!open) return null;

  return (
    <div
      className="film-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Server Vault Browser"
      onClick={() => {
        if (!innerOverlayOpen && !statusLabel) onClose();
      }}
    >
      <div
        ref={sheetRef}
        className="film-drawer-sheet vault-drawer-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={uploadInputRef}
          type="file"
          multiple
          accept=".dng,.DNG,.arw,.ARW,.raf,.RAF,.cr2,.CR2,.nef,.NEF"
          style={{ display: "none" }}
          onChange={(e) => void handleUploadChange(e)}
        />

        <div className="drawer-handle-bar" aria-hidden="true">
          <span className="drawer-handle-pill" />
        </div>

        {/* Sticky Header: Title + Root Tabs + Actions */}
        <header className="vault-header">
          <div className="vault-header-top">
            <div className="vault-title-group mono">
              <span className="vault-title">SERVER VAULT</span>
              <span className="vault-target-roll">{rollTitle}</span>
            </div>

            <div className="vault-header-actions">
              <button
                type="button"
                className="vault-icon-btn"
                aria-label="Refresh"
                disabled={loading || !!statusLabel}
                onClick={() => {
                  playMechanicalSound("detent");
                  void loadBrowse(activeRootId, currentPath);
                }}
              >
                <IconRefresh size={15} />
              </button>
              {isWritable && (
                <>
                  <button
                    type="button"
                    className="vault-icon-btn"
                    aria-label="New Folder"
                    disabled={loading || !!statusLabel}
                    onClick={handleOpenMkdir}
                  >
                    <IconFolderPlus size={16} />
                  </button>
                  <button
                    type="button"
                    className="vault-icon-btn"
                    aria-label="Upload to Vault"
                    disabled={loading || !!statusLabel}
                    onClick={() => {
                      blurActiveElement();
                      playMechanicalSound("detent");
                      uploadInputRef.current?.click();
                    }}
                  >
                    <IconUpload size={16} />
                  </button>
                  <button
                    type="button"
                    className={`vault-text-chip mono ${manageMode ? "is-danger-active" : ""}`}
                    disabled={loading || !!statusLabel}
                    onClick={() => {
                      playMechanicalSound("detent");
                      setManageMode((v) => !v);
                      setDeleteTargets([]);
                    }}
                  >
                    {manageMode ? "DONE" : "MANAGE"}
                  </button>
                </>
              )}
            </div>
          </div>

          {roots.length > 1 && (
            <div className="vault-roots-bar" role="tablist" aria-label="Storage Roots">
              {roots.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="tab"
                  aria-selected={r.id === activeRootId}
                  className={`vault-root-tab mono ${r.id === activeRootId ? "is-active" : ""}`}
                  onClick={() => handleSwitchRoot(r.id)}
                >
                  <span>{r.label}</span>
                  <span className="vault-root-mode">{r.writable ? "RW" : "RO"}</span>
                </button>
              ))}
            </div>
          )}

          <div className="vault-breadcrumb-bar mono" data-no-drawer-drag>
            {currentPath && (
              <button
                type="button"
                className="vault-crumb-back"
                aria-label="Parent Directory"
                onClick={() => {
                  playMechanicalSound("detent");
                  void loadBrowse(activeRootId, browseData?.parent_path ?? "");
                }}
              >
                <IconBack size={14} />
              </button>
            )}
            <button
              type="button"
              className={`vault-crumb-btn ${!currentPath ? "is-current" : ""}`}
              onClick={() => void loadBrowse(activeRootId, "")}
            >
              {browseData?.root_label ?? "VAULT"}
            </button>
            {browseData?.breadcrumbs.map((bc, idx) => (
              <span key={bc.relpath} className="vault-crumb-seg">
                <span className="vault-crumb-sep">/</span>
                <button
                  type="button"
                  className={`vault-crumb-btn ${
                    idx === browseData.breadcrumbs.length - 1 ? "is-current" : ""
                  }`}
                  onClick={() => void loadBrowse(activeRootId, bc.relpath)}
                >
                  {bc.label}
                </button>
              </span>
            ))}
          </div>
        </header>

        {/* Scrollable Directory & Thumbnail Body */}
        <div ref={scrollRef} className="vault-body">
          {error && (
            <div className="vault-inline-banner mono" role="status">
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="vault-empty-state mono">SCANNING DIRECTORY...</div>
          ) : dirs.length === 0 && files.length === 0 ? (
            <div className="vault-empty-state mono">
              <span>EMPTY DIRECTORY</span>
              {isWritable && (
                <span className="vault-empty-sub">SFTP · SMB [FilmLab_Vault] · OR UPLOAD</span>
              )}
            </div>
          ) : (
            <>
              {dirs.length > 0 && (
                <div className="vault-dirs-list">
                  {dirs.map((dir) => {
                    const markedDel = deleteSet.has(dir.relpath);
                    const canDelDir = manageMode && isWritable && dir.is_empty;
                    return (
                      <button
                        key={dir.relpath}
                        type="button"
                        className={`vault-dir-row ${markedDel ? "is-delete-selected" : ""}`}
                        onClick={() => {
                          if (manageMode && isWritable) {
                            if (dir.is_empty) {
                              toggleSelectDelete(dir.relpath);
                            } else {
                              setError("ONLY EMPTY DIRECTORIES CAN BE DELETED");
                            }
                            return;
                          }
                          playMechanicalSound("detent");
                          void loadBrowse(activeRootId, dir.relpath);
                        }}
                      >
                        <IconFolder size={16} className="vault-dir-icon" />
                        <span className="vault-dir-name mono">{dir.name}</span>
                        <span className="vault-dir-meta mono">
                          {canDelDir
                            ? markedDel
                              ? "DELETE"
                              : "EMPTY"
                            : `${dir.item_count}`}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {files.length > 0 && (
                <div className="vault-grid">
                  {files.map((file) => {
                    const orderIdx = selectedPaths.indexOf(file.relpath);
                    const isSelected = orderIdx >= 0;
                    const isDelSelected = deleteSet.has(file.relpath);
                    const isDisabled = !manageMode && (!file.importable || file.imported_in_roll);
                    const thumbBroken = Boolean(failedThumbPaths[file.relpath]);

                    return (
                      <div
                        key={file.relpath}
                        className={`vault-tile ${isSelected ? "is-selected" : ""} ${
                          isDelSelected ? "is-delete-selected" : ""
                        } ${isDisabled ? "is-disabled" : ""}`}
                        role="button"
                        tabIndex={0}
                        aria-label={file.name}
                        onClick={() => {
                          if (manageMode && isWritable) {
                            toggleSelectDelete(file.relpath);
                            return;
                          }
                          if (!file.importable || file.imported_in_roll) return;
                          toggleSelectImport(file.relpath);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            if (manageMode && isWritable) toggleSelectDelete(file.relpath);
                            else if (file.importable && !file.imported_in_roll) {
                              toggleSelectImport(file.relpath);
                            }
                          }
                        }}
                      >
                        <div className="vault-tile-media">
                          {file.has_preview && file.thumb_url && !thumbBroken ? (
                            <img
                              src={file.thumb_url}
                              alt={file.name}
                              loading="lazy"
                              decoding="async"
                              className="vault-tile-img"
                              onError={() =>
                                setFailedThumbPaths((prev) => ({
                                  ...prev,
                                  [file.relpath]: true,
                                }))
                              }
                            />
                          ) : (
                            <div className="vault-tile-fallback mono">
                              <span>{file.ext}</span>
                              <span className="vault-tile-no-prev">NO PREVIEW</span>
                            </div>
                          )}

                          {file.has_preview && file.preview_url && !thumbBroken && (
                            <button
                              type="button"
                              className="vault-loupe-btn"
                              aria-label={`Inspect ${file.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                openPreviewForFile(file);
                              }}
                            >
                              <IconLoupe10x size={13} />
                            </button>
                          )}

                          {manageMode && isWritable ? (
                            <span
                              className={`vault-select-badge is-danger ${
                                isDelSelected ? "is-checked" : ""
                              }`}
                            >
                              {isDelSelected ? <IconTrash size={11} /> : null}
                            </span>
                          ) : isSelected ? (
                            <span className="vault-select-badge is-checked mono">
                              {orderIdx + 1}
                            </span>
                          ) : file.imported_in_roll ? (
                            <span className="vault-status-pill mono">IN ROLL</span>
                          ) : file.imported_in_other_roll ? (
                            <span className="vault-status-pill is-soft mono">LOADED</span>
                          ) : !file.importable ? (
                            <span className="vault-status-pill is-warn mono">
                              {formatUnsupportedBadge(file)}
                            </span>
                          ) : null}
                        </div>

                        <div className="vault-tile-caption mono">
                          <span className="vault-tile-name">{file.name}</span>
                          <span className="vault-tile-size">{formatSizeMb(file.size_bytes)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {/* Sticky Bottom Action Bar */}
        <footer className="vault-footer">
          {manageMode && isWritable ? (
            <>
              <div className="vault-footer-meta mono">
                <span>{deleteTargets.length} SELECTED</span>
              </div>
              <button
                type="button"
                className="vault-action-btn is-danger mono"
                disabled={deleteTargets.length === 0 || !!statusLabel}
                onClick={() => {
                  blurActiveElement();
                  setShowDeleteConfirm(true);
                }}
              >
                <IconTrash size={14} />
                <span>{statusLabel ?? `DELETE ${deleteTargets.length}`}</span>
              </button>
            </>
          ) : (
            <>
              <div className="vault-footer-left">
                <button
                  type="button"
                  className="vault-text-chip mono"
                  disabled={importableFiles.length === 0 || !!statusLabel}
                  onClick={handleSelectAllImportable}
                >
                  {selectedPaths.length === importableFiles.length && importableFiles.length > 0
                    ? "CLEAR"
                    : `ALL (${importableFiles.length})`}
                </button>
                <span className="vault-footer-count mono">
                  {selectedPaths.length} SEL
                  {autoSplitOverflow > 0 && (
                    <em className="vault-split-note"> · +{autoSplitOverflow} SPLIT</em>
                  )}
                </span>
              </div>

              <button
                type="button"
                className="vault-action-btn mono"
                disabled={selectedPaths.length === 0 || !!statusLabel}
                onClick={() => void handleImport()}
              >
                <span className="load-source-dot" aria-hidden="true" />
                <span>{statusLabel ?? `IMPORT ${selectedPaths.length}`}</span>
              </button>
            </>
          )}
        </footer>

        {/* Inline New Directory Mini-Modal */}
        {showMkdir && (
          <div className="vault-submodal-backdrop" onClick={() => setShowMkdir(false)}>
            <form
              className="vault-submodal"
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => void handleSubmitMkdir(e)}
            >
              <div className="vault-submodal-title mono">NEW FOLDER</div>
              <input
                type="text"
                className="text-input mono"
                value={mkdirName}
                autoFocus
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                onChange={(e) => setMkdirName(e.target.value)}
                placeholder="2026-12-19"
              />
              <div className="vault-submodal-actions">
                <button
                  type="button"
                  className="vault-text-chip mono"
                  onClick={() => setShowMkdir(false)}
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  className="vault-action-btn mono"
                  disabled={!mkdirName.trim()}
                >
                  <span>CREATE</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Two-step Confirmed Delete Modal */}
        {showDeleteConfirm && (
          <div className="vault-submodal-backdrop" onClick={() => setShowDeleteConfirm(false)}>
            <div className="vault-submodal" onClick={(e) => e.stopPropagation()}>
              <div className="vault-submodal-title mono is-danger">
                DELETE {deleteTargets.length} ITEM{deleteTargets.length === 1 ? "" : "S"}?
              </div>
              <div className="vault-submodal-desc mono">
                PERMANENTLY REMOVE FROM MAC-SERVER VAULT
              </div>
              <div className="vault-submodal-actions">
                <button
                  type="button"
                  className="vault-text-chip mono"
                  onClick={() => setShowDeleteConfirm(false)}
                >
                  CANCEL
                </button>
                <button
                  type="button"
                  className="vault-action-btn is-danger mono"
                  onClick={() => void handleConfirmDelete()}
                >
                  <IconTrash size={14} />
                  <span>CONFIRM DELETE</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 1200px Full-Screen Focus-Check Preview Lightbox (Portal avoids transform containment) */}
        {activePreviewFile &&
          previewIdx !== null &&
          createPortal(
            <div
              className="vault-preview-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={activePreviewFile.name}
              onClick={() => setPreviewIdx(null)}
            >
              <div className="vault-preview-topbar mono" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="vault-icon-btn"
                  aria-label="Close Preview"
                  onClick={() => setPreviewIdx(null)}
                >
                  <IconBack size={18} />
                </button>
                <div className="vault-preview-meta">
                  <span className="vault-preview-name">{activePreviewFile.name}</span>
                  <span className="vault-preview-exif">{formatExifShort(activePreviewFile)}</span>
                </div>
                <span className="vault-preview-counter">
                  {previewIdx + 1}/{previewableFiles.length}
                </span>
              </div>

              <div
                className="vault-preview-stage"
                onClick={(e) => {
                  e.stopPropagation();
                  setPreviewZoom((z) => !z);
                }}
              >
                <img
                  src={activePreviewFile.preview_url!}
                  alt={activePreviewFile.name}
                  className={`vault-preview-img ${previewZoom ? "is-zoomed" : ""}`}
                />
              </div>

              <div className="vault-preview-bottombar mono" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="vault-text-chip mono"
                  disabled={previewIdx <= 0}
                  onClick={() => {
                    setPreviewZoom(false);
                    setPreviewIdx((i) => (i !== null && i > 0 ? i - 1 : i));
                  }}
                >
                  PREV
                </button>

                {activePreviewFile.importable && !activePreviewFile.imported_in_roll ? (
                  <button
                    type="button"
                    className={`vault-action-btn mono ${
                      selectedSet.has(activePreviewFile.relpath) ? "is-selected-toggle" : ""
                    }`}
                    onClick={() => toggleSelectImport(activePreviewFile.relpath)}
                  >
                    <IconCheck size={14} />
                    <span>
                      {selectedSet.has(activePreviewFile.relpath) ? "SELECTED" : "SELECT"}
                    </span>
                  </button>
                ) : (
                  <span className="vault-status-pill is-warn mono">
                    {activePreviewFile.imported_in_roll
                      ? "IN ROLL"
                      : formatUnsupportedBadge(activePreviewFile)}
                  </span>
                )}

                <button
                  type="button"
                  className="vault-text-chip mono"
                  disabled={previewIdx >= previewableFiles.length - 1}
                  onClick={() => {
                    setPreviewZoom(false);
                    setPreviewIdx((i) =>
                      i !== null && i < previewableFiles.length - 1 ? i + 1 : i
                    );
                  }}
                >
                  NEXT
                </button>
              </div>
            </div>,
            document.body
          )}
      </div>
    </div>
  );
}
