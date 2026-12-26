import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { filmLabApi } from "../api/client";
import { useBottomDrawerDrag } from "../hooks/useBottomDrawerDrag";
import { useZoomPanLightbox } from "../hooks/useZoomPanLightbox";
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
import {
  formatDayHeaderLabel,
  formatDayPillLabel,
  stripFileExtension,
} from "../utils/vaultGrouping";
import {
  IconBack,
  IconCheck,
  IconFolder,
  IconLock,
  IconLoupe10x,
  IconNext,
  IconRefresh,
  IconSelectBox,
  IconTimeline,
} from "./icons/EtchedIcons";
import {
  ChipStrip,
  DrawerHeader,
  SegmentedSwitch,
  StickySectionHeader,
  TactileIconButton,
} from "./ui";

interface ServerVaultDrawerProps {
  open: boolean;
  rollId: string;
  rollTitle: string;
  remainingSlots: number;
  onStartImportJob: (job: BackgroundJobRecord<VaultImportResponse>) => void;
  activeImportJob?: BackgroundJobRecord<VaultImportResponse> | null;
  onClose: () => void;
}

type ViewMode = "timeline" | "folders";
type FilterMode = "all" | "new";

function formatSizeMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

function formatUnsupportedBadge(file: VaultFileEntry): string {
  if (file.unsupported_reason === "UNSUPPORTED_CAMERA") return "CAM";
  if (file.unsupported_reason === "UNSUPPORTED_DIMENSIONS") return "DIM";
  return file.ext;
}

function formatCapturedDateTime(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const fullMatch = trimmed.match(/^(\d{4})[:.-](\d{2})[:.-](\d{2})[ T](\d{2}:\d{2})/);
  if (fullMatch) {
    return `${fullMatch[1]}.${fullMatch[2]}.${fullMatch[3]} ${fullMatch[4]}`;
  }
  const dateOnly = trimmed.match(/^(\d{4})[:.-](\d{2})[:.-](\d{2})/);
  if (dateOnly) {
    return `${dateOnly[1]}.${dateOnly[2]}.${dateOnly[3]}`;
  }
  return trimmed;
}

function formatPreviewSubline(file: VaultFileEntry): string {
  const parts: string[] = [];
  const cam = (file.camera_label || file.camera_model || "").trim();
  if (cam) parts.push(cam);
  const dt = formatCapturedDateTime(file.captured_at);
  if (dt) parts.push(dt);
  parts.push(formatSizeMb(file.size_bytes));
  return parts.join(" · ");
}

/**
 * 88dvh strictly read-only RAW LIBRARY drawer:
 * - Prominent RAW LIBRARY title, discreet dark-chrome tactile device upload key + refresh
 * - ALL / NEW filter, horizontal multi-camera chip strip (defaults to ALL on open), TIMELINE / FOLDERS toggle
 * - Day-jump pills with year (`YY.MM.DD`), sticky collapsible day headers with DAY ALL / CLEAR / DONE
 * - Distinct visual states for IN ROLL (darkened + inset frame + check + micro-pill) and LOADED (brass top edge + micro-pill)
 * - Compact 10px captions without extension + Portal 1200px focus-check lightbox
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

  const [viewMode, setViewMode] = useState<ViewMode>("timeline");
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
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

  const previewBackdropRef = useRef<HTMLDivElement | null>(null);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const stageImgWrapRef = useRef<HTMLDivElement | null>(null);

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
    async (filter: FilterMode, sync: boolean, camera: string) => {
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
    if (viewMode === "timeline") {
      return displayedDays.flatMap((d) => d.files);
    }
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
  const activePreviewFile =
    previewIdx !== null && previewableFiles[previewIdx] ? previewableFiles[previewIdx] : null;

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

  const handleSwitchView = (next: ViewMode) => {
    if (next === viewMode || busyLabel) return;
    playMechanicalSound("detent");
    setViewMode(next);
    setSelectedPaths([]);
    setPreviewIdx(null);
    if (next === "timeline") {
      void loadTimeline(filterMode, false, selectedCamera);
    } else {
      void loadBrowse(currentPath, selectedCamera);
    }
  };

  const handleSwitchFilter = (next: FilterMode) => {
    if (next === filterMode || busyLabel) return;
    playMechanicalSound("detent");
    setFilterMode(next);
    setSelectedPaths([]);
    setPreviewIdx(null);
    if (viewMode === "timeline") {
      void loadTimeline(next, false, selectedCamera);
    }
  };

  const handleSwitchCamera = (cameraId: string) => {
    if (cameraId === selectedCamera || busyLabel) return;
    playMechanicalSound("detent");
    setSelectedCamera(cameraId);
    setSelectedPaths([]);
    setPreviewIdx(null);
    setCollapsedDays({});
    if (viewMode === "timeline") {
      void loadTimeline(filterMode, false, cameraId);
    } else {
      void loadBrowse(currentPath, cameraId);
    }
  };

  const handleRefresh = () => {
    if (loading || busyLabel) return;
    playMechanicalSound("detent");
    if (viewMode === "timeline") {
      void loadTimeline(filterMode, true, selectedCamera);
    } else {
      void loadBrowse(currentPath, selectedCamera);
    }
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

  useZoomPanLightbox({
    enabled: activePreviewFile !== null && previewIdx !== null,
    viewportRef: previewStageRef,
    targetRef: stageImgWrapRef,
    backdropRef: previewBackdropRef,
    minScale: 1,
    maxScale: 4.5,
    zoomSteps: [2.4],
    canSwipePrev: (previewIdx ?? 0) > 0,
    canSwipeNext: (previewIdx ?? 0) < previewableFiles.length - 1,
    enablePullDismiss: true,
    resetKey: activePreviewFile?.relpath ?? "",
    onScaleChange: setPreviewZoomScale,
    onSwipePrev: () => stepPreview("prev"),
    onSwipeNext: () => stepPreview("next"),
    onPullDismiss: () => {
      playMechanicalSound("detent");
      setPreviewIdx(null);
    },
  });

  // Preload adjacent 1200px previews for instant swipe/button navigation
  useEffect(() => {
    if (previewIdx === null) return;
    const urls = [
      previewableFiles[previewIdx - 1]?.preview_url,
      previewableFiles[previewIdx + 1]?.preview_url,
    ];
    for (const url of urls) {
      if (url) {
        const img = new Image();
        img.src = url;
      }
    }
  }, [previewIdx, previewableFiles]);

  // Desktop keyboard navigation inside preview lightbox
  useEffect(() => {
    if (previewIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepPreview("prev");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepPreview("next");
      } else if (e.key === "Escape") {
        e.preventDefault();
        setPreviewIdx(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewIdx, stepPreview]);

  const renderFileTile = (file: VaultFileEntry) => {
    const orderIdx = selectedPaths.indexOf(file.relpath);
    const isSelected = orderIdx >= 0;
    const isInRoll = file.imported_in_roll;
    const isLoaded = !isInRoll && file.imported_in_other_roll;
    const isUnsupported = !file.importable;
    const isDisabled = isUnsupported || isInRoll;
    const thumbBroken = Boolean(failedThumbPaths[file.relpath]);

    return (
      <div
        key={file.relpath}
        className={`vault-tile ${isSelected ? "is-selected" : ""} ${
          isInRoll ? "is-in-roll" : ""
        } ${isLoaded ? "is-loaded" : ""} ${isUnsupported ? "is-unsupported" : ""} ${
          isDisabled ? "is-disabled" : ""
        }`}
        role="button"
        tabIndex={0}
        aria-label={file.name}
        onClick={() => {
          if (isDisabled) return;
          toggleSelectImport(file.relpath);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            if (!isDisabled) toggleSelectImport(file.relpath);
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
              <span className="vault-tile-no-prev">NO PREV</span>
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
              <IconLoupe10x size={12} />
            </button>
          )}

          {isSelected ? (
            <span className="vault-select-badge is-checked mono">{orderIdx + 1}</span>
          ) : isInRoll ? (
            <span className="vault-select-badge is-in-roll-check" aria-hidden="true">
              <IconCheck size={11} />
            </span>
          ) : null}

          {isInRoll ? (
            <span className="vault-status-pill is-in-roll-pill mono">IN ROLL</span>
          ) : isLoaded ? (
            <span className="vault-status-pill is-loaded-pill mono">LOADED</span>
          ) : isUnsupported ? (
            <span className="vault-status-pill is-warn mono">
              {formatUnsupportedBadge(file)}
            </span>
          ) : null}
        </div>

        <div className="vault-tile-caption mono">
          <span className="vault-tile-name">{stripFileExtension(file.name)}</span>
          <span className="vault-tile-size">{formatSizeMb(file.size_bytes)}</span>
        </div>
      </div>
    );
  };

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
          {/* Filter & View Mode Control Strip */}
          <div className="vault-controls-strip">
            <SegmentedSwitch<FilterMode>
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

            <SegmentedSwitch<ViewMode>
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

          {/* Horizontal Scrollable Camera Filter Strip (Multi-Camera Ready, Defaults to ALL) */}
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

          {/* Timeline Day-Jump Pill Strip (>= 3 days, YY.MM.DD avoids cross-year ambiguity) */}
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

          {/* Folder Breadcrumbs */}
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

        {/* Scrollable Timeline or Folder Body */}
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
            displayedDays.length === 0 ? (
              <div className="vault-empty-state mono">
                <span>{filterMode === "new" ? "ALL FRAMES IMPORTED" : "NO MATCHING FRAMES"}</span>
                <span className="vault-empty-sub">SFTP · /home/gusisong/RawFiles/_Inbox</span>
              </div>
            ) : (
              <div className="vault-timeline-list">
                {displayedDays.map((day) => {
                  const isCollapsed = Boolean(collapsedDays[day.date_key]);
                  const selectable = day.files.filter((f) => f.importable && !f.imported_in_roll);
                  const allSelected =
                    selectable.length > 0 && selectable.every((f) => selectedSet.has(f.relpath));
                  const allDoneInRoll = day.importable_count > 0 && selectable.length === 0;

                  return (
                    <section
                      key={day.date_key}
                      ref={(el) => {
                        daySectionRefs.current[day.date_key] = el;
                      }}
                      className="vault-day-section"
                    >
                      <StickySectionHeader
                        variant="frosted"
                        className="vault-day-header-offset"
                        label={formatDayHeaderLabel(day.date_key)}
                        count={day.files.length}
                        collapsible
                        collapsed={isCollapsed}
                        onClick={() => {
                          playMechanicalSound("detent");
                          setCollapsedDays((prev) => ({
                            ...prev,
                            [day.date_key]: !prev[day.date_key],
                          }));
                        }}
                        action={
                          selectable.length > 0 ? (
                            <button
                              type="button"
                              className="vault-day-action"
                              onClick={() => toggleDayAll(day.files)}
                            >
                              {allSelected ? "CLEAR" : "DAY ALL"}
                            </button>
                          ) : allDoneInRoll ? (
                            <span className="vault-day-done">DONE</span>
                          ) : null
                        }
                      />

                      {!isCollapsed && (
                        <div className="vault-grid">{day.files.map(renderFileTile)}</div>
                      )}
                    </section>
                  );
                })}
              </div>
            )
          ) : folderDirs.length === 0 && folderFiles.length === 0 ? (
            <div className="vault-empty-state mono">EMPTY DIRECTORY</div>
          ) : (
            <>
              {folderDirs.length > 0 && (
                <div className="vault-dirs-list">
                  {folderDirs.map((dir) => (
                    <button
                      key={dir.relpath}
                      type="button"
                      className="vault-dir-row"
                      onClick={() => {
                        playMechanicalSound("detent");
                        void loadBrowse(dir.relpath, selectedCamera);
                      }}
                    >
                      <IconFolder size={16} className="vault-dir-icon" />
                      <span className="vault-dir-name mono">{dir.name}</span>
                      <span className="vault-dir-meta mono">{dir.item_count}</span>
                    </button>
                  ))}
                </div>
              )}

              {folderFiles.length > 0 && (
                <div className="vault-grid">{folderFiles.map(renderFileTile)}</div>
              )}
            </>
          )}
        </div>

        {/* Sticky Bottom Action Bar */}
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

        {/* 1200px Full-Screen Focus-Check Preview Lightbox (Portal avoids transform containment) */}
        {activePreviewFile &&
          previewIdx !== null &&
          createPortal(
            <div
              ref={previewBackdropRef}
              className="vault-preview-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={activePreviewFile.name}
            >
              <div className="vault-preview-topbar mono" onClick={(e) => e.stopPropagation()}>
                <button
                  type="button"
                  className="vault-preview-back-btn"
                  aria-label="Close Preview"
                  onClick={() => setPreviewIdx(null)}
                >
                  <IconBack size={18} />
                </button>
                <div className="vault-preview-meta">
                  <div className="vault-preview-title-row">
                    <span className="vault-preview-name">
                      {stripFileExtension(activePreviewFile.name)}
                    </span>
                    <span className="vault-preview-ext-badge">{activePreviewFile.ext}</span>
                  </div>
                  <span className="vault-preview-exif">
                    {formatPreviewSubline(activePreviewFile)}
                    {previewZoomScale > 1.05 ? ` · ${previewZoomScale.toFixed(1)}×` : ""}
                  </span>
                </div>
                <span className="vault-preview-counter">
                  {previewIdx + 1}/{previewableFiles.length}
                </span>
              </div>

              <div ref={previewStageRef} className="vault-preview-stage">
                <div
                  key={activePreviewFile.relpath}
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
                    src={activePreviewFile.preview_url!}
                    alt={activePreviewFile.name}
                    draggable={false}
                    className="vault-preview-img"
                  />
                </div>
              </div>

              <div className="vault-preview-bottombar mono" onClick={(e) => e.stopPropagation()}>
                <div
                  className={`vault-preview-selection-brow ${
                    selectedPaths.length > 0 ? "is-active" : "is-empty"
                  }`}
                  aria-live="polite"
                >
                  <span>
                    {selectedPaths.length} SEL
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
                    onClick={() => stepPreview("prev")}
                  >
                    <IconBack size={18} />
                  </button>

                  {activePreviewFile.importable && !activePreviewFile.imported_in_roll ? (
                    <button
                      type="button"
                      className={`vault-preview-select-btn ${
                        selectedSet.has(activePreviewFile.relpath) ? "is-selected" : ""
                      }`}
                      aria-label={
                        selectedSet.has(activePreviewFile.relpath)
                          ? "Deselect Photo"
                          : "Select Photo"
                      }
                      aria-pressed={selectedSet.has(activePreviewFile.relpath)}
                      onClick={() => toggleSelectImport(activePreviewFile.relpath)}
                    >
                      <IconSelectBox
                        size={19}
                        checked={selectedSet.has(activePreviewFile.relpath)}
                      />
                      {activePreviewFile.imported_in_other_roll &&
                        !selectedSet.has(activePreviewFile.relpath) && (
                          <span className="vault-preview-loaded-dot" aria-hidden="true" />
                        )}
                    </button>
                  ) : activePreviewFile.imported_in_roll ? (
                    <span
                      className="vault-preview-status-plate is-in-roll"
                      aria-label="Already in Roll"
                    >
                      <IconSelectBox size={19} checked />
                    </span>
                  ) : (
                    <span
                      className="vault-preview-status-plate is-locked"
                      aria-label={`Unsupported ${activePreviewFile.ext}`}
                    >
                      <IconLock size={17} />
                    </span>
                  )}

                  <button
                    type="button"
                    className="vault-preview-nav-btn"
                    aria-label="Next Photo"
                    disabled={previewIdx >= previewableFiles.length - 1}
                    onClick={() => stepPreview("next")}
                  >
                    <IconNext size={18} />
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    </div>
  );
}
