import {
  AiRollRecommendation,
  ExposureRating,
  FrameRecord,
  OutputMediumId,
  ProcessMode,
  StockId,
} from "../../types/api";
import { DemoSceneKey } from "../demoRenderer";

export interface InternalFrame extends FrameRecord {
  scene: DemoSceneKey;
}

export interface InternalRoll {
  id: string;
  slug: string;
  title: string;
  default_stock: StockId;
  output_medium?: OutputMediumId | null;
  stock_locked: boolean;
  exposure_rating: ExposureRating;
  process_mode: ProcessMode;
  auto_exposure: boolean;
  auto_created: boolean;
  raw_purged: boolean;
  created_at: string;
  frames: InternalFrame[];
  ai_recommendation?: AiRollRecommendation | null;
  donor_shell_id?: string | null;
  donor_shell_stock?: StockId | null;
  donor_shell_dx_mismatch?: boolean;
  donor_shell_peeled_at?: string | null;
}

export interface DemoShellRecord {
  shell_id: string;
  roll_id: string;
  roll_title: string;
  source_stock: StockId;
  dx_mismatch: boolean;
  peeled_at: string;
}

export const demoWait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
