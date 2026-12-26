import {
  VaultBrowseResponse,
  VaultImportResponse,
  VaultRootRecord,
  VaultTimelineResponse,
} from "../../types/api";
import { demoWait } from "./demoTypes";

export async function getDemoVaultRoots(): Promise<VaultRootRecord[]> {
  return [
    { id: "raw_library", label: "RAW LIBRARY", writable: false, free_gb: 371.0, total_gb: 883.0 },
  ];
}

export async function getDemoVaultTimeline(
  filter: "all" | "new" = "all",
  camera?: string
): Promise<VaultTimelineResponse> {
  await demoWait(120);
  const sample = (
    dateKey: string,
    name: string,
    capturedAt: string,
    cameraModel = "Leica Camera AG LEICA M10",
    importable = true,
    loaded = false
  ) => ({
    name,
    relpath: `Image/${dateKey.slice(0, 4)}/${dateKey}/${name}`,
    ext: importable ? "DNG" : "ARW",
    size_bytes: importable ? 31_000_000 : 48_000_000,
    mtime_ns: 1797129915000000000,
    importable,
    unsupported_reason: importable ? null : "UNSUPPORTED_FORMAT",
    camera_model: cameraModel,
    captured_at: capturedAt,
    capture_date: dateKey,
    sha256: null,
    has_preview: false,
    thumb_url: null,
    preview_url: null,
    imported_in_roll: false,
    imported_in_other_roll: loaded,
  });
  const allItems = [
    sample("2026-07-26", "L1000072.DNG", "2026:07:26 10:40:00", "Leica Camera AG LEICA M10", true, false),
    sample("2026-07-26", "L1000089.DNG", "2026:07:26 11:06:00", "Leica Camera AG LEICA M10", true, true),
    sample("2026-07-25", "L1000051.DNG", "2026:07:25 16:20:00", "Leica Camera AG LEICA M10", true, false),
    sample("2024-09-08", "DSC04110.ARW", "2024:09:08 15:10:00", "SONY ILCE-7RM3A", false, false),
  ];
  const filteredTab =
    filter === "new"
      ? allItems.filter((f) => !f.imported_in_roll && !f.imported_in_other_roll)
      : allItems;
  const cameras = [
    {
      id: "Leica Camera AG LEICA M10",
      label: "LEICA M10",
      count: filteredTab.filter((f) => f.camera_model === "Leica Camera AG LEICA M10").length,
      importable: true,
    },
    {
      id: "SONY ILCE-7RM3A",
      label: "SONY A7R3A",
      count: filteredTab.filter((f) => f.camera_model === "SONY ILCE-7RM3A").length,
      importable: false,
    },
  ];
  const scoped = camera ? filteredTab.filter((f) => f.camera_model === camera) : filteredTab;
  const byDay = new Map<string, typeof scoped>();
  for (const f of scoped) {
    const arr = byDay.get(f.capture_date) ?? [];
    arr.push(f);
    byDay.set(f.capture_date, arr);
  }
  const days = [...byDay.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date_key, files]) => ({
      date_key,
      files,
      importable_count: files.filter((f) => f.importable).length,
      new_importable_count: files.filter(
        (f) => f.importable && !f.imported_in_roll && !f.imported_in_other_roll
      ).length,
    }));
  const total = days.reduce((acc, d) => acc + d.files.length, 0);
  return {
    root_label: "RAW LIBRARY",
    inbox_pending_count: 0,
    archived_on_sync: 0,
    duplicates_dropped_on_sync: 0,
    total_files: total,
    total_importable: days.reduce((acc, d) => acc + d.importable_count, 0),
    total_unsupported: total - days.reduce((acc, d) => acc + d.importable_count, 0),
    cameras,
    days,
  };
}

export async function browseDemoVault(rootId: string, path: string): Promise<VaultBrowseResponse> {
  await demoWait(120);
  return {
    root_id: rootId,
    root_label: "RAW LIBRARY",
    writable: false,
    current_path: path,
    parent_path: path ? path.split("/").slice(0, -1).join("/") : null,
    breadcrumbs: path
      ? path.split("/").map((seg, i, arr) => ({
          label: seg,
          relpath: arr.slice(0, i + 1).join("/"),
        }))
      : [],
    dirs: path
      ? []
      : [{ name: "Image", relpath: "Image", item_count: 6, is_empty: false }],
    files: [],
    total_importable: 0,
    total_unsupported: 0,
  };
}

export async function importFromDemoVault(
  rollId: string,
  paths: string[]
): Promise<VaultImportResponse> {
  await demoWait(120);
  return {
    imported: 0,
    skipped_duplicates: 0,
    rejected: paths.length,
    hardlinked_count: 0,
    target_roll_ids: [rollId],
    overflow_created: false,
    items: paths.map((p) => ({
      relpath: p,
      name: p.split("/").pop() || p,
      status: "rejected",
      frame_id: null,
      frame_number: null,
      target_roll_id: null,
      target_roll_title: null,
      hardlinked: false,
      reason: "DEMO_MODE",
    })),
  };
}
