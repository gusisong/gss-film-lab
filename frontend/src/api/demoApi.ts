/**
 * Stateful in-memory DemoFilmLabApi mirroring all Stage 1 REST contracts
 * so the user can experience the full darkroom workflow before Stage 1 backend exists.
 */

import {
  DarkroomParams,
  FrameRecord,
  ModalStatusResponse,
  PaperId,
  RollDetail,
  RollSummary,
  StockId,
  StorageStatusResponse,
  getStockMeta,
} from "../types/api";
import { CreateRollInput, FilmLabApi } from "./client";
import { DemoSceneKey, renderDemoScene } from "./demoRenderer";

interface InternalFrame extends FrameRecord {
  scene: DemoSceneKey;
}

interface InternalRoll {
  id: string;
  slug: string;
  title: string;
  default_stock: StockId;
  default_paper: PaperId;
  created_at: string;
  frames: InternalFrame[];
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function buildContactThumb(
  scene: DemoSceneKey,
  params: DarkroomParams,
  width: number,
  height: number
): string {
  const isPortrait = height > width;
  return renderDemoScene(scene, params, isPortrait ? 420 : 630, isPortrait ? 630 : 420);
}

export class DemoFilmLabApi implements FilmLabApi {
  readonly isDemoMode = true;

  private rolls: InternalRoll[] = [];
  private modalStatus: ModalStatusResponse;
  private storageStatus: StorageStatusResponse = {
    data_root: "/data",
    total_gb: 232.8,
    free_gb: 171.4,
    min_free_gb: 20,
    low_disk_halted: false,
  };

  constructor() {
    this.modalStatus = {
      health_state: "ready",
      active_containers: 0,
      max_containers: 4,
      billing_month: "2026-12",
      monthly_budget_usd: 30.0,
      estimated_used_usd: 0.42,
      calibrated_used_usd: 0.42,
      remaining_usd: 29.58,
      warn_80_triggered: false,
      halted_90_triggered: false,
      circuit_breaker_unlocked: false,
      contact_count_month: 26,
      print_count_month: 8,
      avg_cost_per_print_usd: 0.0085,
      last_probe_at: "2026-12-01T00:05:00Z",
      last_probe_latency_ms: 142,
      last_telemetry: {
        job_id: "job-m10-9a81f2",
        hardware_profile: "gpu_t4_cuda",
        compute_seconds: 3.84,
        cold_start_seconds: 0.0,
        output_mode: "print",
      },
    };

    const seedKyotoFrames: Array<{
      id: string;
      num: string;
      file: string;
      scene: DemoSceneKey;
      shutter: string;
      aperture: string;
      iso: number;
      w: number;
      h: number;
      selected: boolean;
      status: FrameRecord["status"];
      params: DarkroomParams;
    }> = [
      {
        id: "fr-kyoto-01",
        num: "01A",
        file: "L1001021.DNG",
        scene: "kyoto_torii",
        shutter: "1/250s",
        aperture: "f/2.8",
        iso: 200,
        w: 5976,
        h: 3992,
        selected: true,
        status: "print_ready",
        params: {
          stock: "kodak_portra_160",
          exposure_ev: 0.0,
          temp_shift: 2,
          tint_shift: 0,
          halation: "off",
          grain: "fine",
          paper: "kodak_endura",
        },
      },
      {
        id: "fr-kyoto-02",
        num: "02A",
        file: "L1001022.DNG",
        scene: "crimson_maple",
        shutter: "1/500s",
        aperture: "f/4.0",
        iso: 100,
        w: 5976,
        h: 3992,
        selected: true,
        status: "contact_ready",
        params: {
          stock: "fuji_velvia_50",
          exposure_ev: -0.2,
          temp_shift: 0,
          tint_shift: 0,
          halation: "off",
          grain: "fine",
          paper: "kodak_endura",
        },
      },
      {
        id: "fr-kyoto-03",
        num: "03A",
        file: "L1001023.DNG",
        scene: "rain_alley",
        shutter: "1/125s",
        aperture: "f/2.0",
        iso: 400,
        w: 3992,
        h: 5976,
        selected: false,
        status: "contact_ready",
        params: {
          stock: "kodak_portra_400",
          exposure_ev: 0.3,
          temp_shift: -2,
          tint_shift: 0,
          halation: "off",
          grain: "fine",
          paper: "kodak_endura",
        },
      },
      {
        id: "fr-kyoto-04",
        num: "04A",
        file: "L1001024.DNG",
        scene: "concrete_shadow",
        shutter: "1/1000s",
        aperture: "f/5.6",
        iso: 100,
        w: 5976,
        h: 3992,
        selected: true,
        status: "print_ready",
        params: {
          stock: "fuji_provia_100f",
          exposure_ev: 0.0,
          temp_shift: 0,
          tint_shift: 0,
          halation: "off",
          grain: "fine",
          paper: "kodak_endura",
        },
      },
      {
        id: "fr-kyoto-05",
        num: "05A",
        file: "L1001025.DNG",
        scene: "cafe_silhouette",
        shutter: "1/60s",
        aperture: "f/2.0",
        iso: 400,
        w: 5976,
        h: 3992,
        selected: true,
        status: "contact_ready",
        params: {
          stock: "kodak_portra_160",
          exposure_ev: 0.1,
          temp_shift: 4,
          tint_shift: 1,
          halation: "light",
          grain: "fine",
          paper: "kodak_endura",
        },
      },
      {
        id: "fr-kyoto-06",
        num: "06A",
        file: "L1001026.DNG",
        scene: "snow_shrine",
        shutter: "1/1000s",
        aperture: "f/8.0",
        iso: 100,
        w: 3992,
        h: 5976,
        selected: true,
        status: "contact_ready",
        params: {
          stock: "kodak_ektachrome_e100",
          exposure_ev: 0.2,
          temp_shift: 0,
          tint_shift: 0,
          halation: "off",
          grain: "fine",
          paper: "kodak_endura",
        },
      },
    ];

    this.rolls = [
      {
        id: "roll-kyoto-1",
        slug: "2026-12-01_Kyoto-Day1",
        title: "Kyoto Day 1 · 伏见与岚山",
        default_stock: "kodak_portra_160",
        default_paper: "kodak_endura",
        created_at: "2026-12-01T09:20:00+08:00",
        frames: seedKyotoFrames.map((f, idx) => ({
          id: f.id,
          roll_id: "roll-kyoto-1",
          frame_number: f.num,
          original_filename: f.file,
          camera_model: "Leica M10",
          lens_model: "Summicron-M 35mm f/2 ASPH",
          lens_code_6bit: "11879",
          shutter_speed: f.shutter,
          aperture: f.aperture,
          iso: f.iso,
          captured_at: `2026-12-01T09:${10 + idx * 4}:18+08:00`,
          width: f.w,
          height: f.h,
          selected_for_print: f.selected,
          params: f.params,
          scene: f.scene,
          contact_url: buildContactThumb(f.scene, f.params, f.w, f.h),
          print_url:
            f.status === "print_ready"
              ? buildContactThumb(f.scene, f.params, f.w, f.h)
              : null,
          print_dirty: false,
          status: f.status,
          last_compute_seconds: f.status === "print_ready" ? 3.84 : 0.72,
        })),
      },
      {
        id: "roll-tokyo-1",
        slug: "2026-11-28_Tokyo-Evening",
        title: "Tokyo Evening · 新宿夜雨",
        default_stock: "fuji_provia_100f",
        default_paper: "kodak_endura",
        created_at: "2026-11-28T20:15:00+08:00",
        frames: (
          [
            {
              id: "fr-tyo-01",
              num: "01A",
              file: "L1000988.DNG",
              scene: "shinjuku_rain" as DemoSceneKey,
              shutter: "1/125s",
              aperture: "f/2.0",
              iso: 800,
            },
            {
              id: "fr-tyo-02",
              num: "02A",
              file: "L1000989.DNG",
              scene: "pacific_horizon" as DemoSceneKey,
              shutter: "1/500s",
              aperture: "f/5.6",
              iso: 100,
            },
            {
              id: "fr-tyo-03",
              num: "03A",
              file: "L1000990.DNG",
              scene: "rain_alley" as DemoSceneKey,
              shutter: "1/60s",
              aperture: "f/2.0",
              iso: 400,
            },
          ] as const
        ).map((f, idx) => {
          const p: DarkroomParams = {
            stock: "fuji_provia_100f",
            exposure_ev: 0,
            temp_shift: 0,
            tint_shift: 0,
            halation: "off",
            grain: "fine",
            paper: "kodak_endura",
          };
          return {
            id: f.id,
            roll_id: "roll-tokyo-1",
            frame_number: f.num,
            original_filename: f.file,
            camera_model: "Leica M10",
            lens_model: "Summicron-M 35mm f/2 ASPH",
            lens_code_6bit: "11879",
            shutter_speed: f.shutter,
            aperture: f.aperture,
            iso: f.iso,
            captured_at: `2026-11-28T19:${20 + idx * 7}:02+08:00`,
            width: 5976,
            height: 3992,
            selected_for_print: true,
            params: p,
            scene: f.scene,
            contact_url: buildContactThumb(f.scene, p, 5976, 3992),
            print_url: null,
            print_dirty: false,
            status: "contact_ready",
            last_compute_seconds: 0.74,
          };
        }),
      },
    ];
  }

  private toSummary(r: InternalRoll): RollSummary {
    return {
      id: r.id,
      slug: r.slug,
      title: r.title,
      default_stock: r.default_stock,
      default_paper: r.default_paper,
      created_at: r.created_at,
      total_frames: r.frames.length,
      selected_count: r.frames.filter((f) => f.selected_for_print).length,
      contact_ready_count: r.frames.filter((f) => f.status !== "uploading").length,
      print_ready_count: r.frames.filter((f) => f.status === "print_ready").length,
      preview_urls: r.frames.slice(0, 3).map((f) => f.contact_url),
    };
  }

  private toDetail(r: InternalRoll): RollDetail {
    return {
      ...this.toSummary(r),
      frames: r.frames.map((f) => ({ ...f, params: { ...f.params } })),
    };
  }

  private assertNotHalted(): void {
    if (this.modalStatus.halted_90_triggered && !this.modalStatus.circuit_breaker_unlocked) {
      throw new Error("本月算力已触及 90% 软件熔断线，请前往「通道与账本」知情解锁后再试。");
    }
  }

  private recordSpend(mode: "contact" | "print", computeSec: number): void {
    const cost = mode === "contact" ? 0.0018 : 0.0086;
    const used = +(this.modalStatus.calibrated_used_usd + cost).toFixed(4);
    const ratio = used / this.modalStatus.monthly_budget_usd;
    this.modalStatus.estimated_used_usd = +(this.modalStatus.estimated_used_usd + cost).toFixed(4);
    this.modalStatus.calibrated_used_usd = used;
    this.modalStatus.remaining_usd = +Math.max(0, this.modalStatus.monthly_budget_usd - used).toFixed(4);
    this.modalStatus.warn_80_triggered = ratio >= 0.8;
    this.modalStatus.halted_90_triggered = ratio >= 0.9;
    if (mode === "contact") {
      this.modalStatus.contact_count_month += 1;
    } else {
      this.modalStatus.print_count_month += 1;
    }
    this.modalStatus.last_telemetry = {
      job_id: `demo-${Math.random().toString(16).slice(2, 8)}`,
      hardware_profile: "gpu_t4_cuda",
      compute_seconds: computeSec,
      cold_start_seconds: 0,
      output_mode: mode,
    };
  }

  async listRolls(): Promise<RollSummary[]> {
    await wait(90);
    return this.rolls.map((r) => this.toSummary(r));
  }

  async createRoll(input: CreateRollInput): Promise<RollDetail> {
    await wait(140);
    const dateStr = new Date().toISOString().slice(0, 10);
    const slugSafe = input.title.trim().replace(/\s+/g, "-") || "New-Roll";
    const newRoll: InternalRoll = {
      id: `roll-${Date.now()}`,
      slug: `${dateStr}_${slugSafe}`,
      title: input.title.trim() || "未命名胶卷",
      default_stock: input.default_stock,
      default_paper: input.default_paper,
      created_at: new Date().toISOString(),
      frames: [],
    };
    this.rolls.unshift(newRoll);
    return this.toDetail(newRoll);
  }

  async getRoll(rollId: string): Promise<RollDetail> {
    await wait(70);
    const r = this.rolls.find((item) => item.id === rollId);
    if (!r) throw new Error("Roll not found");
    return this.toDetail(r);
  }

  async applyRollStock(
    rollId: string,
    stock: StockId,
    paper: PaperId,
    scope: "all" | "unprinted"
  ): Promise<RollDetail> {
    this.assertNotHalted();
    const r = this.rolls.find((item) => item.id === rollId);
    if (!r) throw new Error("Roll not found");
    r.default_stock = stock;
    r.default_paper = paper;
    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = Math.min(4, r.frames.length || 1);

    await wait(850);
    for (const f of r.frames) {
      if (scope === "unprinted" && f.status === "print_ready") continue;
      f.params = { ...f.params, stock, paper };
      f.contact_url = buildContactThumb(f.scene, f.params, f.width, f.height);
      if (f.print_url) {
        f.print_dirty = true;
        f.status = "print_dirty";
      } else {
        f.status = "contact_ready";
      }
      this.recordSpend("contact", 0.68);
    }
    this.modalStatus.health_state = this.modalStatus.halted_90_triggered ? "halted" : "ready";
    this.modalStatus.active_containers = 0;
    return this.toDetail(r);
  }

  async printRoll(rollId: string): Promise<RollDetail> {
    this.assertNotHalted();
    const r = this.rolls.find((item) => item.id === rollId);
    if (!r) throw new Error("Roll not found");
    const targets = r.frames.filter(
      (f) => f.selected_for_print && (f.status !== "print_ready" || f.print_dirty)
    );
    if (targets.length === 0) return this.toDetail(r);

    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = Math.min(4, targets.length);
    await wait(950);

    for (const f of targets) {
      f.print_url = buildContactThumb(f.scene, f.params, f.width, f.height);
      f.print_dirty = false;
      f.status = "print_ready";
      f.last_compute_seconds = 3.76;
      this.recordSpend("print", 3.76);
    }
    this.modalStatus.health_state = this.modalStatus.halted_90_triggered ? "halted" : "ready";
    this.modalStatus.active_containers = 0;
    return this.toDetail(r);
  }

  async toggleSelection(frameId: string, selectedForPrint: boolean): Promise<FrameRecord> {
    await wait(40);
    for (const r of this.rolls) {
      const f = r.frames.find((item) => item.id === frameId);
      if (f) {
        f.selected_for_print = selectedForPrint;
        return { ...f, params: { ...f.params } };
      }
    }
    throw new Error("Frame not found");
  }

  async reproofFrame(frameId: string, params: DarkroomParams): Promise<FrameRecord> {
    this.assertNotHalted();
    for (const r of this.rolls) {
      const f = r.frames.find((item) => item.id === frameId);
      if (f) {
        this.modalStatus.health_state = "active";
        this.modalStatus.active_containers = 1;
        await wait(950);
        f.params = { ...params };
        f.contact_url = buildContactThumb(f.scene, f.params, f.width, f.height);
        f.last_compute_seconds = 0.71;
        if (f.print_url) {
          f.print_dirty = true;
          f.status = "print_dirty";
        } else {
          f.status = "contact_ready";
        }
        this.recordSpend("contact", 0.71);
        this.modalStatus.health_state = this.modalStatus.halted_90_triggered ? "halted" : "ready";
        this.modalStatus.active_containers = 0;
        return { ...f, params: { ...f.params } };
      }
    }
    throw new Error("Frame not found");
  }

  async printFrame(frameId: string): Promise<FrameRecord> {
    this.assertNotHalted();
    for (const r of this.rolls) {
      const f = r.frames.find((item) => item.id === frameId);
      if (f) {
        this.modalStatus.health_state = "active";
        this.modalStatus.active_containers = 1;
        await wait(950);
        f.print_url = buildContactThumb(f.scene, f.params, f.width, f.height);
        f.print_dirty = false;
        f.status = "print_ready";
        f.last_compute_seconds = 3.82;
        this.recordSpend("print", 3.82);
        this.modalStatus.health_state = this.modalStatus.halted_90_triggered ? "halted" : "ready";
        this.modalStatus.active_containers = 0;
        return { ...f, params: { ...f.params } };
      }
    }
    throw new Error("Frame not found");
  }

  async simulateUploadDng(rollId: string, rejectAsJpg = false): Promise<RollDetail> {
    if (rejectAsJpg) {
      await wait(160);
      throw new Error(
        "422 Unprocessable Entity：检测到误传机内 JPG（5952×3968，缺少 DNGVersion 标签），已拦截入库。"
      );
    }
    this.assertNotHalted();
    const r = this.rolls.find((item) => item.id === rollId);
    if (!r) throw new Error("Roll not found");

    const scenes: DemoSceneKey[] = [
      "pacific_horizon",
      "kyoto_torii",
      "shinjuku_rain",
      "snow_shrine",
      "concrete_shadow",
    ];
    const scene = scenes[r.frames.length % scenes.length];
    const nextIdx = r.frames.length + 1;
    const frameNum = `${String(nextIdx).padStart(2, "0")}A`;
    const fileNum = 1026 + nextIdx;
    const params: DarkroomParams = {
      stock: r.default_stock,
      exposure_ev: 0.0,
      temp_shift: 0,
      tint_shift: 0,
      halation: "off",
      grain: "fine",
      paper: r.default_paper,
    };

    this.modalStatus.health_state = "active";
    this.modalStatus.active_containers = 1;
    await wait(900);

    r.frames.push({
      id: `fr-${Date.now()}`,
      roll_id: r.id,
      frame_number: frameNum,
      original_filename: `L100${fileNum}.DNG`,
      camera_model: "Leica M10",
      lens_model: "Summicron-M 35mm f/2 ASPH",
      lens_code_6bit: "11879",
      shutter_speed: "1/500s",
      aperture: "f/2.8",
      iso: 200,
      captured_at: new Date().toISOString(),
      width: 5976,
      height: 3992,
      selected_for_print: true,
      params,
      scene,
      contact_url: buildContactThumb(scene, params, 5976, 3992),
      print_url: null,
      print_dirty: false,
      status: "contact_ready",
      developing_message: `正在模拟 ${getStockMeta(r.default_stock).displayName} 染料层...`,
      last_compute_seconds: 0.74,
    });
    this.recordSpend("contact", 0.74);
    this.modalStatus.health_state = this.modalStatus.halted_90_triggered ? "halted" : "ready";
    this.modalStatus.active_containers = 0;
    return this.toDetail(r);
  }

  async getModalStatus(): Promise<ModalStatusResponse> {
    await wait(40);
    return { ...this.modalStatus };
  }

  async probeModal(): Promise<ModalStatusResponse> {
    const t0 = performance.now();
    await wait(150);
    this.modalStatus.last_probe_at = new Date().toISOString();
    this.modalStatus.last_probe_latency_ms = Math.round(performance.now() - t0);
    if (!this.modalStatus.halted_90_triggered || this.modalStatus.circuit_breaker_unlocked) {
      this.modalStatus.health_state = "ready";
    }
    return { ...this.modalStatus };
  }

  async calibrateLedger(officialUsedUsd: number): Promise<ModalStatusResponse> {
    await wait(80);
    const val = Math.max(0, +officialUsedUsd.toFixed(2));
    const ratio = val / this.modalStatus.monthly_budget_usd;
    this.modalStatus.calibrated_used_usd = val;
    this.modalStatus.remaining_usd = +Math.max(0, this.modalStatus.monthly_budget_usd - val).toFixed(2);
    this.modalStatus.warn_80_triggered = ratio >= 0.8;
    this.modalStatus.halted_90_triggered = ratio >= 0.9;
    if (this.modalStatus.halted_90_triggered && !this.modalStatus.circuit_breaker_unlocked) {
      this.modalStatus.health_state = "halted";
    } else {
      this.modalStatus.health_state = "ready";
    }
    return { ...this.modalStatus };
  }

  async unlockCircuitBreaker(): Promise<ModalStatusResponse> {
    await wait(80);
    this.modalStatus.circuit_breaker_unlocked = true;
    this.modalStatus.health_state = "ready";
    return { ...this.modalStatus };
  }

  async simulateBudgetThreshold(ratio: 0.82 | 0.92): Promise<ModalStatusResponse> {
    this.modalStatus.circuit_breaker_unlocked = false;
    return this.calibrateLedger(+(this.modalStatus.monthly_budget_usd * ratio).toFixed(2));
  }

  async getStorageStatus(): Promise<StorageStatusResponse> {
    await wait(40);
    return { ...this.storageStatus };
  }
}
