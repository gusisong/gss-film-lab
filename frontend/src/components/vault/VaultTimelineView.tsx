import { MutableRefObject } from "react";
import { VaultFileEntry, VaultTimelineDayGroup } from "../../types/api";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { formatDayHeaderLabel } from "../../utils/vaultGrouping";
import { StickySectionHeader } from "../ui";
import { VaultFilterMode } from "./vaultFormatters";
import { VaultFileTile } from "./VaultFileTile";

interface VaultTimelineViewProps {
  days: VaultTimelineDayGroup[];
  filterMode: VaultFilterMode;
  collapsedDays: Record<string, boolean>;
  selectedPaths: string[];
  selectedSet: Set<string>;
  failedThumbPaths: Record<string, boolean>;
  daySectionRefs: MutableRefObject<Record<string, HTMLElement | null>>;
  onToggleCollapseDay: (dateKey: string) => void;
  onToggleDayAll: (files: VaultFileEntry[]) => void;
  onToggleSelect: (relpath: string) => void;
  onOpenPreview: (file: VaultFileEntry) => void;
  onThumbError: (relpath: string) => void;
}

export function VaultTimelineView({
  days,
  filterMode,
  collapsedDays,
  selectedPaths,
  selectedSet,
  failedThumbPaths,
  daySectionRefs,
  onToggleCollapseDay,
  onToggleDayAll,
  onToggleSelect,
  onOpenPreview,
  onThumbError,
}: VaultTimelineViewProps) {
  if (days.length === 0) {
    return (
      <div className="vault-empty-state mono">
        <span>{filterMode === "new" ? "ALL FRAMES IMPORTED" : "NO MATCHING FRAMES"}</span>
        <span className="vault-empty-sub">SFTP · /home/gusisong/RawFiles/_Inbox</span>
      </div>
    );
  }

  return (
    <div className="vault-timeline-list">
      {days.map((day) => {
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
                onToggleCollapseDay(day.date_key);
              }}
              action={
                selectable.length > 0 ? (
                  <button
                    type="button"
                    className="vault-day-action"
                    onClick={() => onToggleDayAll(day.files)}
                  >
                    {allSelected ? "CLEAR" : "DAY ALL"}
                  </button>
                ) : allDoneInRoll ? (
                  <span className="vault-day-done">DONE</span>
                ) : null
              }
            />

            {!isCollapsed && (
              <div className="vault-grid">
                {day.files.map((file) => (
                  <VaultFileTile
                    key={file.relpath}
                    file={file}
                    selectedOrderIdx={selectedPaths.indexOf(file.relpath)}
                    thumbBroken={Boolean(failedThumbPaths[file.relpath])}
                    onToggleSelect={onToggleSelect}
                    onOpenPreview={onOpenPreview}
                    onThumbError={onThumbError}
                  />
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
