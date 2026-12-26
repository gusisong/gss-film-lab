import { DarkroomParams, FrameRecord } from "../../types/api";
import { LoupeOpticalState } from "../WestGermanLoupe4xOverlay";

export interface StripSlot {
  slotNumber: number;
  frame: FrameRecord | null;
  isCutout: boolean;
}

export const ISO_SLOT_WIDTH_MM = 38;
export const ISO_STRIP_HEIGHT_MM = 35;
export const ISO_PERFS_PER_SLOT = 8;
export const ISO_PERF_PITCH_MM = ISO_SLOT_WIDTH_MM / ISO_PERFS_PER_SLOT; // 4.75mm
export const ISO_PERF_WIDTH_MM = 1.98;
export const ISO_PERF_HEIGHT_MM = 2.8;
export const ISO_PERF_TOP_Y_MM = 2.05;
export const ISO_PERF_BOTTOM_Y_MM = 30.15;
export const ISO_PERF_RADIUS_MM = 0.5;

export const FALLBACK_DRAFT_PARAMS: DarkroomParams = {
  stock: "kodak_portra_160",
  exposure_rating: "box",
  process_mode: "normal",
  exposure_ev: 0,
  lens_filter: { diffusion: "none", color_temp: "none" },
};

export function computeAnchorDelta(
  slotRect: DOMRect | null,
  vpRect: DOMRect | null
): { dx: number; dy: number } {
  if (!slotRect || !vpRect || slotRect.width <= 0 || slotRect.height <= 0) {
    return { dx: 0, dy: 0 };
  }
  const slotCx = slotRect.left + slotRect.width / 2;
  const slotCy = slotRect.top + slotRect.height / 2;
  const vpCx = vpRect.left + vpRect.width / 2;
  const vpCy = vpRect.top + vpRect.height / 2;
  const dx = Math.max(-90, Math.min(90, (slotCx - vpCx) * 0.42));
  const dy = Math.max(-90, Math.min(90, (slotCy - vpCy) * 0.42));
  return { dx, dy };
}

export function resolveOpticalState(frame: FrameRecord | null): LoupeOpticalState {
  if (!frame) return "empty";
  if (frame.status === "failed" || frame.status === "halted") return "failed";
  if (
    frame.status === "uploading" ||
    frame.status === "contact_queued" ||
    frame.status === "print_queued"
  ) {
    return "active";
  }
  if (frame.status === "latent_ready") return "latent";
  if (frame.print_dirty || frame.status === "print_dirty") return "dirty";
  if (frame.status === "print_ready") return "printed";
  return "proofed";
}

export function formatSlotNumber(slotNumber: number): string {
  return `${String(slotNumber).padStart(2, "0")}A`;
}
