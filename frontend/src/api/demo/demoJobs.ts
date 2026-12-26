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
  const rec: AiRollRecommendation = {
    generated_at: new Date().toISOString(),
    provider_used: "gemini",
    model_used: "gemini-4-hydrogen",
    fallback_used: false,
    sheet_count: Math.max(1, Math.ceil(roll.frames.length / 9)),
    frame_count: roll.frames.length,
    master_journal: {
      itinerary_and_light:
        "全卷记录于两个对比鲜明的拍摄日：前段在正午直射烈日下推进，白墙与水面反射强烈，骑楼与桥洞阴影（如 03A）反差陡峭；后段转入傍晚斜射黄金光线，高光趋柔、暗部色温渐暖。",
      exposure_assessment:
        "整卷以 ISO 100–200 与 1/250s–1/1000s 快门为主，强光下测光保守稳健，高光余量充足、暗部信噪比充沛。全卷建议定调 **+⅔ EI**，让阴影越过趾部并换取更柔润的亮部肩区滚落，无需迫冲。",
      visual_notes:
        "Summicron 35mm f/2 ASPH 带来利落干脆的边缘微反差与立体剥离感。镜头在街头漫步与家庭同行间自然切换，朱红、晴空蓝与柔和肤色交织出克制而温润的夏日旅行叙事。",
      selection_logic:
        "主推 **Kodak Vision3 50D** 过曝 +2/3 档常冲，在进入特性曲线前先抬高暗部信噪比并舒缓高光肩部；破圈推荐 **Kodak Aerocolor 100** 原速常冲，激活干净白平衡与明快原色；反差备选 **Fujifilm Acros 100 II** 提纯银盐几何。",
      frame_notes: [],
    },
    recommendations: [
      {
        tier: "primary",
        stock_id: "kodak_vision3_50d",
        exposure_rating: "over_2_3",
        process_mode: "normal",
        note_en:
          "Rated two-thirds over, **Kodak Vision3 50D** eases harsh daylight skies while keeping shaded arcades open with fine grain and warm skin tones. Its smooth cinema shoulder preserves crisp limestone highlights effortlessly across Summicron frames without flattening midday contrast, delivering balanced midtones and delicate color separation throughout the entire travel roll.",
        note_zh:
          "整卷日照通透、墙面高光与骑楼阴影反差较大，推荐以 **Kodak Vision3 50D** 过曝两档分之二常冲定调。先在线性阶段把暗部细节稳稳抬离乳剂趾部，再借由柔和舒展的电影肩部滚落护住晴空与白墙高光，细腻如丝的银盐颗粒配合温润自然的肤色过渡，恰好承接 Summicron 35mm 镜头的通透立体质感与丰富层次。",
      },
      {
        tier: "character",
        stock_id: "kodak_aerocolor_iv_2460",
        exposure_rating: "box",
        process_mode: "normal",
        note_en:
          "Mask-free **Kodak Aerocolor 2460** at box speed delivers crisp neutral whites, clean aerial blues, and lively primary accents across sunlit streets. Keeping native contrast lets signage, foliage, and warm brickwork stand out with an unmistakably modern cinematic clarity, bringing fresh vibrancy and decisive micro-contrast outside familiar everyday portrait stocks.",
        note_zh:
          "如果想跳出常规人像负片去尝试更明快的色彩语言，无橙色色罩的 **Kodak Aerocolor 2460** 原速常冲自带清澈纯净的白平衡与锐利色彩分离。它能稳稳守住晴日蓝天与街道招牌轮廓，让画面里的朱红暖砖与翠绿树影显得格外干净立体，为日常行旅街拍注入罕见的冷静、通透且极具现代感的电影气息。",
      },
      {
        tier: "alternate",
        stock_id: "fuji_acros_100_ii",
        exposure_rating: "box",
        process_mode: "normal",
        note_en:
          "Stripping color away highlights the strong geometric light across this roll; **Fujifilm Acros 100 II** at box speed yields velvety deep blacks, sculpted midtones, and nearly grainless silver separation that turns busy noon streets into calm, timeless monochrome prints, revealing crisp shadow cadence across weathered stone, bridges, and sunlit asphalt alike.",
        note_zh:
          "抽离色彩后，这卷画面里的桥洞斜影、斑马线与街头几何线条其实格外耐看。选用 **Fujifilm Acros 100 II** 原速常冲并配 2 号 RC 相纸显影，能完整保留如丝绒般深邃稳重的黑位与近乎无颗粒的细腻银盐阶调，将复杂的午后强光与阴影反差，稳稳收拢为安静、克制且极富雕塑感的黑白纪实作品。",
      },
    ],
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
