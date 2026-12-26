import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { filmLabApi } from "../api/client";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import {
  BackgroundJobRecord,
  VaultBrowseResponse,
  VaultCameraOption,
  VaultFileEntry,
  VaultImportResponse,
  VaultTimelineResponse,
} from "../types/api";
import { blurActiveElement } from "../utils/dom";
import { playMechanicalSound } from "../utils/mechanicalAudio";
import { formatDayPillLabel } from "../utils/vaultGrouping";
import { IconBack, IconFolder, IconRefresh, IconTimeline } from "./icons/EtchedIcons";
import { ChipStrip, DrawerHeader, SegmentedSwitch, TactileIconButton } from "./ui";
import { VaultFocusLightbox } from "./vault/VaultFocusLightbox";
import { VaultFolderView } from "./vault/VaultFolderView";
import { VaultFilterMode, VaultViewMode } from "./vault/vaultFormatters";
import { VaultTimelineView } from "./vault/VaultTimelineView";

interface ServerVaultDrawerProps {
  open: boolean;
  rollId: string;
  rollTitle: string;
  remainingSlots: number;
  onStartImportJob: (job: BackgroundJobRecord<VaultImportResponse>) => void;
  activeImportJob?: BackgroundJobRecord<VaultImportResponse> | null;
  onClose: () => void;
}

/**
 * 88dvh strictly read-only RAW LIBRARY drawer orchestrating header controls,
 * camera/day chips, timeline/folder views, sticky import footer, and 1200px focus lightbox.
 */
export function ServerVaultDrawer({
  open,
  rollId,
  rollTitle: _rollTitle,
  remainingSlots,
  onStartImportJob,
  activeImportJob = null,
  onClose,
}: ServerVaultDrawerProps) {
  void _rollTitle;
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const daySectionRefs = useRef<Record<string, HTMLElement | null>>({});

  const [viewMode, setViewMode] = useState<VaultViewMode>("timeline");
  const [filterMode, setFilterMode] = useState<VaultFilterMode>("all");
  const [selectedCamera, setSelectedCamera] = useState<string>("");
  const [collapsedDays, setCollapsedDays] = useState<Record<string, boolean>>({});

  const [timelineData, setTimelineData] = useState<VaultTimelineResponse | null>(null);
  const [browseData, setBrowseData] = useState<VaultBrowseResponse | null>(null);
  const [currentPath, setCurrentPath] = useState<string>("");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyLabel, setBusyLabel] = useState<string | null>(null);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [previewIdx, setPreviewIdx] = useState<number | null>(null);
  const [previewZoomScale, setPreviewZoomScale] = useState(1);
  const [slideDir, setSlideDir] = useState<"prev" | "next" | null>(null);
  const [failedThumbPaths, setFailedThumbPaths] = useState<Record<string, boolean>>({});

  const innerOverlayOpen = previewIdx !== null;
  const { dismissAnimated } = useBottomDrawerDrag({
    open,
    sheetRef,
    backdropRef,
    scrollRef,
    disabled: innerOverlayOpen || !!busyLabel,
    onClose,
  });

  const loadTimeline = useCallback(
    async (filter: VaultFilterMode, sync: boolean, camera: string) => {
      setLoading(true);
      setError(null);
      try {
        const data = await filmLabApi.getVaultTimeline(rollId, filter, sync, camera || undefined);
        setTimelineData(data);
        setFailedThumbPaths({});
        if (sync && data.archived_on_sync > 0) {
          playMechanicalSound("latch");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setLoading(false);
      }
    },
    [rollId]
  );

  const loadBrowse = useCallback(
    async (path: string, camera: string) => {
      setLoading(true);
      setError(null);
      try {
        const data = await filmLabApi.browseVault("raw_library", path, rollId, camera || undefined);
        setBrowseData(data);
        setCurrentPath(data.current_path);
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
    setSelectedCamera("");
    setSelectedPaths([]);
    setPreviewIdx(null);
    setPreviewZoomScale(1);
    setBusyLabel(null);
    setError(null);
    setCollapsedDays({});
    if (viewMode === "timeline") {
      void loadTimeline(filterMode, true, "");
    } else {
      void loadBrowse(currentPath, "");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, rollId]);

  useEffect(() => {
    if (!open || innerOverlayOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busyLabel) dismissAnimated();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busyLabel, dismissAnimated, innerOverlayOpen, open]);

  const cameras: VaultCameraOption[] = useMemo(() => {
    if (viewMode === "timeline") return timelineData?.cameras ?? [];
    return browseData?.cameras ?? [];
  }, [viewMode, timelineData, browseData]);

  const displayedDays = useMemo(() => timelineData?.days ?? [], [timelineData]);
  const folderDirs = useMemo(() => browseData?.dirs ?? [], [browseData]);
  const folderFiles = useMemo(() => {
    const raw = browseData?.files ?? [];
    if (filterMode === "new") {
      return raw.filter((f) => !f.imported_in_roll && !f.imported_in_other_roll);
    }
    return raw;
  }, [browseData, filterMode]);

  const flatDisplayedFiles = useMemo(() => {
    if (viewMode === "timeline") return displayedDays.flatMap((d) => d.files);
    return folderFiles;
  }, [viewMode, displayedDays, folderFiles]);

  const importableFiles = useMemo(
    () => flatDisplayedFiles.filter((f) => f.importable && !f.imported_in_roll),
    [flatDisplayedFiles]
  );
  const selectedSet = useMemo(() => new Set(selectedPaths), [selectedPaths]);
  const previewableFiles = useMemo(
    () => flatDisplayedFiles.filter((f) => f.has_preview && f.preview_url),
    [flatDisplayedFiles]
  );

  const autoSplitOverflow = Math.max(0, selectedPaths.length - remainingSlots);
  const overflowRolls = autoSplitOverflow > 0 ? Math.ceil(autoSplitOverflow / 36) : 0;

  const toggleSelectImport = (relpath: string) => {
    playMechanicalSound("detent");
    setSelectedPaths((prev) =>
      prev.includes(relpath) ? prev.filter((p) => p !== relpath) : [...prev, relpath]
    );
  };

  const toggleDayAll = (dayFiles: VaultFileEntry[]) => {
    playMechanicalSound("detent");
    const selectable = dayFiles
      .filter((f) => f.importable && !f.imported_in_roll)
      .map((f) => f.relpath);
    if (selectable.length === 0) return;
    const allSelected = selectable.every((p) => selectedSet.has(p));
    if (allSelected) {
      const drop = new Set(selectable);
      setSelectedPaths((prev) => prev.filter((p) => !drop.has(p)));
    } else {
      setSelectedPaths((prev) => {
        const next = [...prev];
        const existing = new Set(prev);
        for (const p of selectable) {
          if (!existing.has(p)) next.push(p);
        }
        return next;
      });
    }
  };

  const handleSelectAllImportable = () => {
    playMechanicalSound("detent");
    if (selectedPaths.length === importableFiles.length && importableFiles.length > 0) {
      setSelectedPaths([]);
    } else {
      setSelectedPaths(importableFiles.map((f) => f.relpath));
    }
  };

  const handleSwitchView = (next: VaultViewMode) => {
    if (next === viewMode || busyLabel) return;
    playMechanicalSound("detent");
    setViewMode(next);
    setSelectedPaths([]);
    setPreviewIdx(null);
    if (next === "timeline") void loadTimeline(filterMode, false, selectedCamera);
    else void loadBrowse(currentPath, selectedCamera);
  };

  const handleSwitchFilter = (next: VaultFilterMode) => {
    if (next === filterMode || busyLabel) return;
    playMechanicalSound("detent");
    setFilterMode(next);
    setSelectedPaths([]);
    setPreviewIdx(null);
    if (viewMode === "timeline") void loadTimeline(next, false, selectedCamera);
  };

  const handleSwitchCamera = (cameraId: string) => {
    if (cameraId === selectedCamera || busyLabel) return;
    playMechanicalSound("detent");
    setSelectedCamera(cameraId);
    setSelectedPaths([]);
    setPreviewIdx(null);
    setCollapsedDays({});
    if (viewMode === "timeline") void loadTimeline(filterMode, false, cameraId);
    else void loadBrowse(currentPath, cameraId);
  };

  const handleRefresh = () => {
    if (loading || busyLabel) return;
    playMechanicalSound("detent");
    if (viewMode === "timeline") void loadTimeline(filterMode, true, selectedCamera);
    else void loadBrowse(currentPath, selectedCamera);
  };

  const handleJumpToDay = (dateKey: string) => {
    playMechanicalSound("detent");
    setCollapsedDays((prev) => ({ ...prev, [dateKey]: false }));
    requestAnimationFrame(() => {
      const scrollEl = scrollRef.current;
      const el = daySectionRefs.current[dateKey];
      if (scrollEl && el) {
        const targetTop =
          scrollEl.scrollTop + (el.getBoundingClientRect().top - scrollEl.getBoundingClientRect().top);
        scrollEl.scrollTo({ top: Math.max(0, Math.round(targetTop)), behavior: "smooth" });
      }
    });
  };

  const handleImport = async () => {
    if (selectedPaths.length === 0 || busyLabel) return;
    blurActiveElement();
    playMechanicalSound("switch");
    setBusyLabel(`QUEUE ${selectedPaths.length}`);
    setError(null);
    try {
      const job = await filmLabApi.startVaultImportJob(rollId, "raw_library", selectedPaths);
      onStartImportJob(job);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyLabel(null);
    }
  };

  const openPreviewForFile = (file: VaultFileEntry) => {
    const idx = previewableFiles.findIndex((f) => f.relpath === file.relpath);
    if (idx < 0) return;
    blurActiveElement();
    playMechanicalSound("detent");
    setPreviewZoomScale(1);
    setSlideDir(null);
    setPreviewIdx(idx);
  };

  const stepPreview = useCallback(
    (dir: "prev" | "next") => {
      setPreviewIdx((cur) => {
        if (cur === null) return null;
        const next = dir === "next" ? cur + 1 : cur - 1;
        if (next < 0 || next >= previewableFiles.length) return cur;
        playMechanicalSound("detent");
        setPreviewZoomScale(1);
        setSlideDir(dir);
        return next;
      });
    },
    [previewableFiles.length]
  );

  const handleThumbError = useCallback((relpath: string) => {
    setFailedThumbPaths((prev) => ({ ...prev, [relpath]: true }));
  }, []);

  if (!open) return null;

  return (
    <div
      ref={backdropRef}
      className="film-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="RAW Library"
      onClick={() => {
        if (!innerOverlayOpen && !busyLabel) dismissAnimated();
      }}
    >
      <div
        ref={sheetRef}
        className="film-drawer-sheet vault-drawer-sheet"
        onClick={(e) => e.stopPropagation()}
      >
        <DrawerHeader
          title="RAW LIBRARY"
          className="vault-header-top"
          titleClassName="vault-title"
          actions={
            <TactileIconButton
              variant="surface"
              aria-label="Refresh Library"
              disabled={loading || !!busyLabel}
              onClick={handleRefresh}
            >
              <IconRefresh size={15} />
            </TactileIconButton>
          }
        >
          <div className="vault-controls-strip">
            <SegmentedSwitch<VaultFilterMode>
              role="tablist"
              ariaLabel="Filter"
              sound={false}
              value={filterMode}
              onChange={handleSwitchFilter}
              options={[
                { id: "all", label: "ALL" },
                { id: "new", label: "NEW" },
              ]}
            />

            <SegmentedSwitch<VaultViewMode>
              role="tablist"
              ariaLabel="View Mode"
              variant="icon"
              mono={false}
              sound={false}
              value={viewMode}
              onChange={handleSwitchView}
              options={[
                {
                  id: "timeline",
                  icon: <IconTimeline size={15} />,
                  ariaLabel: "Timeline View",
                  title: "TIMELINE",
                },
                {
                  id: "folders",
                  icon: <IconFolder size={15} />,
                  ariaLabel: "Folder View",
                  title: "FOLDERS",
                },
              ]}
            />
          </div>

          {cameras.length > 0 && (
            <ChipStrip<string>
              variant="rect"
              role="tablist"
              ariaLabel="Camera Filter"
              className="vault-camera-strip"
              items={[
                { id: "", label: "ALL CAMS", active: selectedCamera === "" },
                ...cameras.map((cam) => ({
                  id: cam.id,
                  label: cam.label,
                  count: cam.count,
                  active: selectedCamera === cam.id,
                  highlight: cam.importable,
                })),
              ]}
              onSelect={handleSwitchCamera}
            />
          )}

          {viewMode === "timeline" && displayedDays.length >= 3 && (
            <ChipStrip<string>
              variant="pill"
              role="group"
              ariaLabel="Jump to Date"
              className="vault-day-pills"
              items={displayedDays.map((day) => ({
                id: day.date_key,
                label: formatDayPillLabel(day.date_key),
                count: day.files.length,
              }))}
              onSelect={handleJumpToDay}
            />
          )}

          {viewMode === "folders" && (
            <div className="vault-breadcrumb-bar mono" data-no-drawer-drag>
              {currentPath && (
                <button
                  type="button"
                  className="vault-crumb-back"
                  aria-label="Parent Directory"
                  onClick={() => {
                    playMechanicalSound("detent");
                    void loadBrowse(browseData?.parent_path ?? "", selectedCamera);
                  }}
                >
                  <IconBack size={14} />
                </button>
              )}
              <button
                type="button"
                className={`vault-crumb-btn ${!currentPath ? "is-current" : ""}`}
                onClick={() => void loadBrowse("", selectedCamera)}
              >
                RAW LIBRARY
              </button>
              {browseData?.breadcrumbs.map((bc, idx) => (
                <span key={bc.relpath} className="vault-crumb-seg">
                  <span className="vault-crumb-sep">/</span>
                  <button
                    type="button"
                    className={`vault-crumb-btn ${
                      idx === browseData.breadcrumbs.length - 1 ? "is-current" : ""
                    }`}
                    onClick={() => void loadBrowse(bc.relpath, selectedCamera)}
                  >
                    {bc.label}
                  </button>
                </span>
              ))}
            </div>
          )}
        </DrawerHeader>

        <div ref={scrollRef} className="vault-body">
          {error && (
            <div className="vault-inline-banner mono" role="status">
              <span>{error}</span>
            </div>
          )}

          {viewMode === "timeline" && timelineData && timelineData.inbox_pending_count > 0 && (
            <div className="vault-inbox-pill mono" role="status">
              <span>INBOX · {timelineData.inbox_pending_count} SETTLING</span>
            </div>
          )}

          {loading ? (
            <div className="vault-empty-state mono">SYNCING RAW LIBRARY...</div>
          ) : viewMode === "timeline" ? (
            <VaultTimelineView
              days={displayedDays}
              filterMode={filterMode}
              collapsedDays={collapsedDays}
              selectedPaths={selectedPaths}
              selectedSet={selectedSet}
              failedThumbPaths={failedThumbPaths}
              daySectionRefs={daySectionRefs}
              onToggleCollapseDay={(dateKey) =>
                setCollapsedDays((prev) => ({ ...prev, [dateKey]: !prev[dateKey] }))
              }
              onToggleDayAll={toggleDayAll}
              onToggleSelect={toggleSelectImport}
              onOpenPreview={openPreviewForFile}
              onThumbError={handleThumbError}
            />
          ) : (
            <VaultFolderView
              dirs={folderDirs}
              files={folderFiles}
              selectedPaths={selectedPaths}
              failedThumbPaths={failedThumbPaths}
              onOpenDir={(relpath) => void loadBrowse(relpath, selectedCamera)}
              onToggleSelect={toggleSelectImport}
              onOpenPreview={openPreviewForFile}
              onThumbError={handleThumbError}
            />
          )}
        </div>

        <footer className="vault-footer">
          <div className="vault-footer-left">
            <button
              type="button"
              className="vault-text-chip mono"
              disabled={importableFiles.length === 0 || !!busyLabel}
              onClick={handleSelectAllImportable}
            >
              {selectedPaths.length === importableFiles.length && importableFiles.length > 0
                ? "CLEAR"
                : `ALL (${importableFiles.length})`}
            </button>
            <span className="vault-footer-count mono">
              {selectedPaths.length} SEL
              {overflowRolls > 0 && (
                <em className="vault-split-note">
                  {" "}
                  · +{overflowRolls} {overflowRolls === 1 ? "ROLL" : "ROLLS"}
                </em>
              )}
            </span>
          </div>

          <button
            type="button"
            className="vault-action-btn mono"
            disabled={selectedPaths.length === 0 || !!busyLabel || !!activeImportJob}
            onClick={() => void handleImport()}
          >
            <span className="load-source-dot" aria-hidden="true" />
            <span>
              {activeImportJob
                ? `IMPORTING ${activeImportJob.progress_done}/${activeImportJob.progress_total}`
                : busyLabel ?? `IMPORT ${selectedPaths.length}`}
            </span>
          </button>
        </footer>

        {previewIdx !== null && previewableFiles[previewIdx] && (
          <VaultFocusLightbox
            previewIdx={previewIdx}
            files={previewableFiles}
            previewZoomScale={previewZoomScale}
            slideDir={slideDir}
            selectedCount={selectedPaths.length}
            selectedSet={selectedSet}
            overflowRolls={overflowRolls}
            onScaleChange={setPreviewZoomScale}
            onStep={stepPreview}
            onToggleSelect={toggleSelectImport}
            onClose={() => setPreviewIdx(null)}
          />
        )}
      </div>
    </div>
  );
}
