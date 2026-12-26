import {
  BorderMode,
  FrameRecord,
  ImmichBackfillResponse,
  ImmichEditionKind,
  ImmichLinkResponse,
  ImmichStatusResponse,
} from "../../types/api";
import { InternalRoll, demoWait } from "./demoTypes";

export async function setDemoFrameImmichEdition(
  rolls: InternalRoll[],
  frameId: string,
  edition: ImmichEditionKind,
  enabled: boolean
): Promise<FrameRecord> {
  await demoWait(240);
  for (const r of rolls) {
    const f = r.frames.find((x) => x.id === frameId);
    if (f) {
      if (!f.print_url) throw new Error("24MP master print is not ready for this frame.");
      if (edition === "paper") f.immich_paper_enabled = enabled;
      if (edition === "35mm") f.immich_35mm_enabled = enabled;
      const { scene: _scene, ...rest } = f;
      return { ...rest };
    }
  }
  throw new Error("Frame not found");
}

export async function getDemoFrameImmichLink(
  rolls: InternalRoll[],
  frameId: string,
  edition: BorderMode
): Promise<ImmichLinkResponse> {
  await demoWait(40);
  for (const r of rolls) {
    const f = r.frames.find((x) => x.id === frameId);
    if (f) {
      const synced =
        edition === "none"
          ? Boolean(f.print_url)
          : edition === "paper"
            ? Boolean(f.print_url && f.immich_paper_enabled)
            : Boolean(f.print_url && f.immich_35mm_enabled);
      return {
        configured: true,
        status: synced ? "indexed" : "pending",
        album_url: "immich://album?id=demo-filmlab",
        asset_url: synced ? `immich://asset?id=demo-${frameId}-${edition}` : null,
        edition,
      };
    }
  }
  return {
    configured: true,
    status: "pending",
    album_url: "immich://album?id=demo-filmlab",
    asset_url: null,
    edition,
  };
}

export async function getDemoImmichStatus(): Promise<ImmichStatusResponse> {
  return {
    configured: true,
    reachable: true,
    server_version: "v3.3.6",
    library_id: "demo-library-id",
    album_configured: true,
    sync_ready: true,
    granted_permissions: [
      "asset.read",
      "asset.update",
      "asset.share",
      "album.read",
      "albumAsset.create",
      "albumAsset.delete",
      "library.read",
      "library.update",
      "stack.create",
      "stack.read",
      "stack.update",
      "stack.delete",
      "tag.create",
      "tag.read",
      "tag.asset",
    ],
    missing_permissions: [],
    error: null,
  };
}

export async function triggerDemoImmichBackfill(
  rolls: InternalRoll[]
): Promise<ImmichBackfillResponse> {
  await new Promise<void>((resolve) => window.setTimeout(resolve, 250));
  const total = rolls.reduce(
    (sum, r) => sum + r.frames.filter((f) => Boolean(f.print_url)).length,
    0
  );
  const stacked = rolls.reduce(
    (sum, r) =>
      sum +
      r.frames.filter(
        (f) => Boolean(f.print_url) && (f.immich_paper_enabled || f.immich_35mm_enabled)
      ).length,
    0
  );
  return {
    total_frames: total,
    synced_frames: total,
    stacked_frames: stacked,
    skipped_unindexed: 0,
    errors: 0,
  };
}
