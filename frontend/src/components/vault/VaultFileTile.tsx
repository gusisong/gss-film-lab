import { VaultFileEntry } from "../../types/api";
import { stripFileExtension } from "../../utils/vaultGrouping";
import { IconCheck, IconLoupe10x } from "../icons/EtchedIcons";
import { formatSizeMb, formatUnsupportedBadge } from "./vaultFormatters";

interface VaultFileTileProps {
  file: VaultFileEntry;
  selectedOrderIdx: number;
  thumbBroken: boolean;
  onToggleSelect: (relpath: string) => void;
  onOpenPreview: (file: VaultFileEntry) => void;
  onThumbError: (relpath: string) => void;
}

export function VaultFileTile({
  file,
  selectedOrderIdx,
  thumbBroken,
  onToggleSelect,
  onOpenPreview,
  onThumbError,
}: VaultFileTileProps) {
  const isSelected = selectedOrderIdx >= 0;
  const isInRoll = file.imported_in_roll;
  const isLoaded = !isInRoll && file.imported_in_other_roll;
  const isUnsupported = !file.importable;
  const isDisabled = isUnsupported || isInRoll;

  return (
    <div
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
        onToggleSelect(file.relpath);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          if (!isDisabled) onToggleSelect(file.relpath);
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
            onError={() => onThumbError(file.relpath)}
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
              onOpenPreview(file);
            }}
          >
            <IconLoupe10x size={12} />
          </button>
        )}

        {isSelected ? (
          <span className="vault-select-badge is-checked mono">{selectedOrderIdx + 1}</span>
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
          <span className="vault-status-pill is-warn mono">{formatUnsupportedBadge(file)}</span>
        ) : null}
      </div>

      <div className="vault-tile-caption mono">
        <span className="vault-tile-name">{stripFileExtension(file.name)}</span>
        <span className="vault-tile-size">{formatSizeMb(file.size_bytes)}</span>
      </div>
    </div>
  );
}
