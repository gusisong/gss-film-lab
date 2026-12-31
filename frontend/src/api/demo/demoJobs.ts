import {
  AiRollRecommendation,
  PushEventPreferences,
  TestStripItemInput,
  TestStripResponse,
  normalizeDarkroomParams,
} from "../../types/api";
import { renderDemoScene } from "../demoRenderer";
import { InternalRoll, demoWait } from "./demoTypes";

const DEMO_PUSH_STORAGE_KEY = "filmlab_demo_push_prefs_v1";

export function readDemoPushState(): { enabled: boolean; preferences: PushEventPreferences } {
  const defaults: PushEventPreferences = {
    roll_develop: true,
    roll_print: true,
    frame_print: true,
    ai_note: true,
    test_strip: true,
    system_alert: true,
  };
  try {
    const raw = window.localStorage.getItem(DEMO_PUSH_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as {
        enabled?: boolean;
        preferences?: Partial<PushEventPreferences>;
      };
      return {
        enabled: parsed.enabled ?? true,
        preferences: { ...defaults, ...(parsed.preferences ?? {}) },
      };
    }
  } catch {
    // Ignore storage errors in sandboxed contexts
  }
  return { enabled: true, preferences: defaults };
}

export function writeDemoPushState(state: {
  enabled: boolean;
  preferences: PushEventPreferences;
}): void {
  try {
    window.localStorage.setItem(DEMO_PUSH_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

export async function generateDemoRollRecommendation(
  roll: InternalRoll,
  forceRefresh = false
): Promise<AiRollRecommendation> {
  if (roll.frames.length === 0) {
    throw new Error("Upload at least one DNG frame before requesting a Printer's Note.");
  }
  if (roll.ai_recommendation && !forceRefresh) {
    return roll.ai_recommendation;
  }
  await demoWait(650);
  const refs = roll.frames.slice(0, 3).map((f) => f.frame_number);
  const refA = refs[0] ?? "01A";
  const refB = refs[1] ?? refA;
  const refC = refs[2] ?? refB;
  const rec: AiRollRecommendation = {
    generated_at: new Date().toISOString(),
    provider_used: "gemini",
    model_used: "gemini-4-hydrogen",
    fallback_used: false,
    sheet_count: Math.max(1, Math.ceil(roll.frames.length / 9)),
    frame_count: roll.frames.length,
    recommendations: [],
    letter: {
      greeting: "晚上好，刚把你寄来的这卷成片摊在灯箱上看完：",
      paragraphs: [
        `从 ${refA} 开始翻下去，光线比我想的更舒展一些。午后的白墙和路面没有刺眼的过曝，阴影里还留着挺舒服的透气感，看着就像真在街边慢慢走了一下午。`,
        `翻到 ${refB} 我多停了好一会儿，画面松松地留了白，情绪特别干净；接着看 ${refC}，光影一下收紧了，前后两格放在一起节奏刚好。`,
        "整卷最打动我的就是这种不急不躁的日常感。等你挑出要放大精冲的几张，记得也发我一张瞧瞧。",
      ],
      closing: "下卷拍完再寄过来一起看。—— 老友",
      mentioned_frames: Array.from(new Set([refA, refB, refC])),
    },
    suggested_title: "午后微光与慢步行纪",
    frame_captions: roll.frames.slice(0, 36).map((f) => ({
      frame_number: f.frame_number,
      caption_zh: "光线斜落下来，街头刚好安静",
    })),
    stock_used: roll.default_stock,
    output_medium_used: roll.output_medium ?? null,
  };
  roll.ai_recommendation = rec;
  return rec;
}

export async function runDemoFrameTestStrip(
  rolls: InternalRoll[],
  frameId: string,
  items: TestStripItemInput[],
  chargeMock: (costUsd: number, mode: "contact" | "print", computeSeconds: number) => void
): Promise<TestStripResponse> {
  for (const r of rolls) {
    const frame = r.frames.find((f) => f.id === frameId);
    if (!frame) continue;
    if (r.raw_purged) {
      throw new Error("Raw DNGs have been purged for this roll.");
    }
    await demoWait(420);
    const portrait = frame.height > frame.width;
    const cw = portrait ? 600 : 900;
    const ch = portrait ? 900 : 600;
    const variants = items.slice(0, 3).map((item) => {
      const norm = normalizeDarkroomParams({
        ...frame.params,
        stock: item.stock,
        exposure_rating: item.exposure_rating,
        process_mode: item.process_mode,
      });
      const vkey = `${norm.stock}__${norm.exposure_rating}__${norm.process_mode}`;
      const url = renderDemoScene(frame.scene, norm, cw, ch);
      chargeMock(0.0008, "contact", 0.9);
      return {
        tier: item.tier ?? "",
        stock: norm.stock,
        exposure_rating: norm.exposure_rating,
        process_mode: norm.process_mode,
        variant_key: vkey,
        image_url: url,
        cached: false,
        compute_seconds: 0.9,
      };
    });
    return {
      frame_id: frame.id,
      frame_number: frame.frame_number,
      width: cw,
      height: ch,
      variants,
    };
  }
  throw new Error("Frame not found.");
}
