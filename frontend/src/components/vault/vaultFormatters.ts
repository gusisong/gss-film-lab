import { VaultFileEntry } from "../../types/api";

export type VaultViewMode = "timeline" | "folders";
export type VaultFilterMode = "all" | "new";

export function formatSizeMb(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}K`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}M`;
}

export function formatUnsupportedBadge(file: VaultFileEntry): string {
  if (file.unsupported_reason === "UNSUPPORTED_CAMERA") return "CAM";
  if (file.unsupported_reason === "UNSUPPORTED_DIMENSIONS") return "DIM";
  return file.ext;
}

export function formatCapturedDateTime(raw: string): string {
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

export function formatPreviewSubline(file: VaultFileEntry): string {
  const parts: string[] = [];
  const cam = (file.camera_label || file.camera_model || "").trim();
  if (cam) parts.push(cam);
  const dt = formatCapturedDateTime(file.captured_at);
  if (dt) parts.push(dt);
  parts.push(formatSizeMb(file.size_bytes));
  return parts.join(" · ");
}
