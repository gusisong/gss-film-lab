/**
 * FilmLabApi abstraction: HttpFilmLabApi (Stage 1 backend) & DemoFilmLabApi (interactive demo).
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
} from "../types/api";
import { DemoFilmLabApi } from "./demoApi";

export interface CreateRollInput {
  title: string;
  default_stock: StockId;
  default_paper: PaperId;
}

export interface FilmLabApi {
  readonly isDemoMode: boolean;
  listRolls(): Promise<RollSummary[]>;
  createRoll(input: CreateRollInput): Promise<RollDetail>;
  getRoll(rollId: string): Promise<RollDetail>;
  applyRollStock(
    rollId: string,
    stock: StockId,
    paper: PaperId,
    scope: "all" | "unprinted"
  ): Promise<RollDetail>;
  printRoll(rollId: string): Promise<RollDetail>;
  toggleSelection(frameId: string, selectedForPrint: boolean): Promise<FrameRecord>;
  reproofFrame(frameId: string, params: DarkroomParams): Promise<FrameRecord>;
  printFrame(frameId: string): Promise<FrameRecord>;
  simulateUploadDng(rollId: string, rejectAsJpg?: boolean): Promise<RollDetail>;
  getModalStatus(): Promise<ModalStatusResponse>;
  probeModal(): Promise<ModalStatusResponse>;
  calibrateLedger(officialUsedUsd: number): Promise<ModalStatusResponse>;
  unlockCircuitBreaker(): Promise<ModalStatusResponse>;
  simulateBudgetThreshold(ratio: 0.82 | 0.92): Promise<ModalStatusResponse>;
  getStorageStatus(): Promise<StorageStatusResponse>;
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(text || `HTTP ${resp.status}`);
  }
  return (await resp.json()) as T;
}

export class HttpFilmLabApi implements FilmLabApi {
  readonly isDemoMode = false;

  listRolls(): Promise<RollSummary[]> {
    return jsonFetch<RollSummary[]>("/api/v1/rolls");
  }

  createRoll(input: CreateRollInput): Promise<RollDetail> {
    return jsonFetch<RollDetail>("/api/v1/rolls", {
      method: "POST",
      body: JSON.stringify(input),
    });
  }

  getRoll(rollId: string): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}`);
  }

  applyRollStock(
    rollId: string,
    stock: StockId,
    paper: PaperId,
    scope: "all" | "unprinted"
  ): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}/apply-stock`, {
      method: "POST",
      body: JSON.stringify({ stock, paper, scope }),
    });
  }

  printRoll(rollId: string): Promise<RollDetail> {
    return jsonFetch<RollDetail>(`/api/v1/rolls/${encodeURIComponent(rollId)}/print`, {
      method: "POST",
    });
  }

  toggleSelection(frameId: string, selectedForPrint: boolean): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(`/api/v1/frames/${encodeURIComponent(frameId)}/selection`, {
      method: "PATCH",
      body: JSON.stringify({ selected_for_print: selectedForPrint }),
    });
  }

  reproofFrame(frameId: string, params: DarkroomParams): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(`/api/v1/frames/${encodeURIComponent(frameId)}/preview`, {
      method: "POST",
      body: JSON.stringify(params),
    });
  }

  printFrame(frameId: string): Promise<FrameRecord> {
    return jsonFetch<FrameRecord>(`/api/v1/frames/${encodeURIComponent(frameId)}/print`, {
      method: "POST",
    });
  }

  async simulateUploadDng(): Promise<RollDetail> {
    throw new Error("Live chunked uploader uses /api/v1/uploads/* endpoints.");
  }

  getModalStatus(): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/status");
  }

  probeModal(): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/probe", { method: "POST" });
  }

  calibrateLedger(officialUsedUsd: number): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/ledger/calibrate", {
      method: "POST",
      body: JSON.stringify({ official_used_usd: officialUsedUsd }),
    });
  }

  unlockCircuitBreaker(): Promise<ModalStatusResponse> {
    return jsonFetch<ModalStatusResponse>("/api/v1/modal/circuit-breaker/unlock", {
      method: "POST",
    });
  }

  async simulateBudgetThreshold(): Promise<ModalStatusResponse> {
    return this.getModalStatus();
  }

  getStorageStatus(): Promise<StorageStatusResponse> {
    return jsonFetch<StorageStatusResponse>("/api/v1/system/storage");
  }
}

const USE_DEMO = import.meta.env.VITE_DEMO_MODE !== "false";

export const filmLabApi: FilmLabApi = USE_DEMO
  ? new DemoFilmLabApi()
  : new HttpFilmLabApi();
