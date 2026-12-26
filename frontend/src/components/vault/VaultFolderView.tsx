import { VaultDirEntry, VaultFileEntry } from "../../types/api";
import { playMechanicalSound } from "../../utils/mechanicalAudio";
import { IconFolder } from "../icons/EtchedIcons";
import { VaultFileTile } from "./VaultFileTile";

interface VaultFolderViewProps {
  dirs: VaultDirEntry[];
  files: VaultFileEntry[];
  selectedPaths: string[];
  failedThumbPaths: Record<string, boolean>;
  onOpenDir: (relpath: string) => void;
  onToggleSelect: (relpath: string) => void;
  onOpenPreview: (file: VaultFileEntry) => void;
  onThumbError: (relpath: string) => void;
}

export function VaultFolderView({
  dirs,
  files,
  selectedPaths,
  failedThumbPaths,
  onOpenDir,
  onToggleSelect,
  onOpenPreview,
  onThumbError,
}: VaultFolderViewProps) {
  if (dirs.length === 0 && files.length === 0) {
    return <div className="vault-empty-state mono">EMPTY DIRECTORY</div>;
  }

  return (
    <>
      {dirs.length > 0 && (
        <div className="vault-dirs-list">
          {dirs.map((dir) => (
            <button
              key={dir.relpath}
              type="button"
              className="vault-dir-row"
              onClick={() => {
                playMechanicalSound("detent");
                onOpenDir(dir.relpath);
              }}
            >
              <IconFolder size={16} className="vault-dir-icon" />
              <span className="vault-dir-name mono">{dir.name}</span>
              <span className="vault-dir-meta mono">{dir.item_count}</span>
            </button>
          ))}
        </div>
      )}

      {files.length > 0 && (
        <div className="vault-grid">
          {files.map((file) => (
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
    </>
  );
}
