/**
 * Donor shell archive catalog (40 shells: 19 active reused + 21 bonus pending art)
 * and exact ISO 1007 DX (Camera Auto Sensing) 6x2 contact matrix generator (ADR-039).
 */

import { DonorShellMeta, ShellTier, StockId } from "../types/api";

export const RESPOOLED_STOCK_SET: ReadonlySet<StockId> = new Set<StockId>([
  "kodak_vision3_50d",
  "kodak_vision3_200t",
  "kodak_vision3_250d",
  "kodak_vision3_500t",
  "kodak_double_x_5222",
  "kodak_aerocolor_iv_2460",
]);

export interface DonorShellStaticDef {
  shellId: string;
  displayName: string;
  shortName: string;
  brand: string;
  isoDx: number;
  processLabel: "C-41" | "E-6" | "B&W" | "K-14";
  tier: ShellTier;
  isBonusAsset: boolean;
  introducedYear: string;
  discontinuedYear: string | null;
  statusBadge: string;
  historyZh: string;
  wikipediaTitle: string;
  badgeColor: string;
}

export const DONOR_SHELL_CATALOG_LIST: readonly DonorShellStaticDef[] = [
  // 19 Active reused commercial canisters
  {
    shellId: "kodak_gold_200",
    displayName: "Kodak Gold 200",
    shortName: "Gold 200",
    brand: "KODAK",
    isoDx: 200,
    processLabel: "C-41",
    tier: "standard",
    isBonusAsset: false,
    introducedYear: "1986",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "柯达最具代表性的消费级日光彩色负片（ISO 200），以偏暖的影调、宽广的曝光宽容度与亲民价格闻名，是日常抓拍与电影卷分装最常见的回收原暗盒之一。",
    wikipediaTitle: "Kodak Gold",
    badgeColor: "#DDA026",
  },
  {
    shellId: "kodak_ultramax_400",
    displayName: "Kodak UltraMax 400",
    shortName: "UltraMax 400",
    brand: "KODAK",
    isoDx: 400,
    processLabel: "C-41",
    tier: "standard",
    isBonusAsset: false,
    introducedYear: "1986",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "柯达高感消费级彩色负片（ISO 400），兼具明亮饱和度与弱光适应力。由于流通量巨大，现实中分装 500T（5219）电影卷时常复用 UltraMax 400 的回收暗盒。",
    wikipediaTitle: "Kodak Gold",
    badgeColor: "#C95F28",
  },
  {
    shellId: "kodak_portra_160",
    displayName: "Kodak Portra 160",
    shortName: "Portra 160",
    brand: "KODAK",
    isoDx: 160,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: false,
    introducedYear: "1998",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "柯达 Portra 专业人像系列诞生于 1998 年，主打细腻颗粒、柔和肤色与卓越的扫描宽容度。Portra 160 以极细的乳剂结构适合明亮日光与棚拍环境。",
    wikipediaTitle: "Kodak Portra",
    badgeColor: "#E5A93C",
  },
  {
    shellId: "kodak_portra_400",
    displayName: "Kodak Portra 400",
    shortName: "Portra 400",
    brand: "KODAK",
    isoDx: 400,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: false,
    introducedYear: "1998",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "源于 1998 年问世的 Kodak Portra 家族，现代版融合了 Vision 电影乳剂相关的细颗粒技术，被誉为全球最具通用性的专业中速彩色负片之一。",
    wikipediaTitle: "Kodak Portra",
    badgeColor: "#D98A2B",
  },
  {
    shellId: "kodak_portra_800",
    displayName: "Kodak Portra 800",
    shortName: "Portra 800",
    brand: "KODAK",
    isoDx: 800,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: false,
    introducedYear: "1998",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "Portra 系列中的高速专业彩色负片（ISO 800），在弱光下仍能维持纯净的暗部层次与自然肤色，亦可迫冲至 EI 1600 使用。",
    wikipediaTitle: "Kodak Portra",
    badgeColor: "#C47628",
  },
  {
    shellId: "kodak_ektar_100",
    displayName: "Kodak Ektar 100",
    shortName: "Ektar 100",
    brand: "KODAK",
    isoDx: 100,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: false,
    introducedYear: "2008",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "Ektar 品牌最早于 1989 年推出，现行 Ektar 100 于 2008 年重新发布，以超高色彩饱和度、高反差以及柯达自称极细腻的彩色负片颗粒著称。",
    wikipediaTitle: "Kodak Ektar",
    badgeColor: "#C83E2B",
  },
  {
    shellId: "kodak_ektachrome_e100",
    displayName: "Kodak Ektachrome E100",
    shortName: "E100",
    brand: "KODAK",
    isoDx: 100,
    processLabel: "E-6",
    tier: "chrome",
    isBonusAsset: false,
    introducedYear: "2018",
    discontinuedYear: null,
    statusBadge: "E-6 CHROME",
    historyZh:
      "Ektachrome 品牌创立于 1946 年，曾在 2012 年停产；现行重制版 Ektachrome E100 于 2018 年回归，采用 E-6 反转冲洗工艺，中性灰与冷调高光极为清澈。",
    wikipediaTitle: "Ektachrome",
    badgeColor: "#0055A4",
  },
  {
    shellId: "kodak_tmax_100",
    displayName: "Kodak T-MAX 100",
    shortName: "T-MAX 100",
    brand: "KODAK",
    isoDx: 100,
    processLabel: "B&W",
    tier: "standard",
    isBonusAsset: false,
    introducedYear: "1986",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "1986 年推出的 T-Max 系列采用柯达 T-Grain 平板状卤化银颗粒技术。T-Max 100 具备极高解像力与细腻银盐质感，深受建筑与风光摄影师青睐。",
    wikipediaTitle: "Kodak T-Max",
    badgeColor: "#A89F88",
  },
  {
    shellId: "kodak_trix_400",
    displayName: "Kodak Tri-X 400",
    shortName: "Tri-X 400",
    brand: "KODAK",
    isoDx: 400,
    processLabel: "B&W",
    tier: "standard",
    isBonusAsset: false,
    introducedYear: "1954",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "Tri-X 最初于 1940 年以页片形式问世，1954 年发布 35mm 与 120 卷片。凭借经典立方体颗粒、耐用的反差表现与强大迫冲能力，成为新闻与街头摄影传奇。",
    wikipediaTitle: "Kodak Tri-X",
    badgeColor: "#C9A43B",
  },
  {
    shellId: "fuji_c200",
    displayName: "Fujifilm C200",
    shortName: "Fuji C200",
    brand: "FUJIFILM",
    isoDx: 200,
    processLabel: "C-41",
    tier: "standard",
    isBonusAsset: false,
    introducedYear: "2000s",
    discontinuedYear: "2021",
    statusBadge: "DISCONTINUED · 2021",
    historyZh:
      "Fujicolor C200 曾是富士极具代表性的高性价比消费级彩色负片（ISO 200），以清新自然的中性绿色调与柔和肤色闻名；近年逐步退市，分装 5207 时经常能撕出它的旧暗盒。",
    wikipediaTitle: "List of photographic films",
    badgeColor: "#4FA348",
  },
  {
    shellId: "fuji_superia_xtra_400",
    displayName: "Fujifilm Superia X-TRA 400",
    shortName: "Superia 400",
    brand: "FUJIFILM",
    isoDx: 400,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: false,
    introducedYear: "1998",
    discontinuedYear: "2024",
    statusBadge: "DISCONTINUED",
    historyZh:
      "富士 Superia 系列搭载标志性的第四感色层技术，有效改善荧光灯等混合光源下的偏色。其经典的翠绿配红条纹暗盒已成为无数胶片玩家的时代记忆。",
    wikipediaTitle: "Fujifilm Superia",
    badgeColor: "#2D8A56",
  },
  {
    shellId: "fuji_pro_400h",
    displayName: "Fujifilm Pro 400H",
    shortName: "Pro 400H",
    brand: "FUJIFILM",
    isoDx: 400,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: false,
    introducedYear: "2004",
    discontinuedYear: "2021",
    statusBadge: "DISCONTINUED · 2021",
    historyZh:
      "富士顶级专业彩色负片，以清透的蓝绿青调、柔和过曝过渡与细腻第四感色层著称。2021 年 1 月富士宣布因原材料采购困难全面停产，如今撕出原壳格外令人惊喜。",
    wikipediaTitle: "Fujicolor Pro 400H",
    badgeColor: "#489680",
  },
  {
    shellId: "fuji_provia_100f",
    displayName: "Fujichrome Provia 100F",
    shortName: "Provia 100F",
    brand: "FUJIFILM",
    isoDx: 100,
    processLabel: "E-6",
    tier: "chrome",
    isBonusAsset: false,
    introducedYear: "2000",
    discontinuedYear: null,
    statusBadge: "E-6 CHROME",
    historyZh:
      "富士旗舰专业日光彩色反转片（代号 RDP III），以忠实的色彩还原、极低 RMS 颗粒度与优异的长时间曝光互易律失效控制成为灯箱检视标杆。",
    wikipediaTitle: "Provia",
    badgeColor: "#008B8B",
  },
  {
    shellId: "fuji_velvia_50",
    displayName: "Fujichrome Velvia 50",
    shortName: "Velvia 50",
    brand: "FUJIFILM",
    isoDx: 50,
    processLabel: "E-6",
    tier: "chrome",
    isBonusAsset: false,
    introducedYear: "1990",
    discontinuedYear: null,
    statusBadge: "E-6 CHROME",
    historyZh:
      "传奇高饱和风光反转片（代号 RVP 50）。初代产品曾于 2005 年因环保法规原料问题停产，后由富士重新配方作为 Velvia 50（II）复活至今。",
    wikipediaTitle: "Velvia",
    badgeColor: "#B22266",
  },
  {
    shellId: "fuji_acros_100_ii",
    displayName: "Fujifilm Acros 100 II",
    shortName: "Acros 100 II",
    brand: "FUJIFILM",
    isoDx: 100,
    processLabel: "B&W",
    tier: "uncommon",
    isBonusAsset: false,
    introducedYear: "2019",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "初代 Neopan 100 Acros 于 2018 年停产，随后富士于 2019–2020 年间推出改良配方 Acros 100 II，保留了几乎无敌的长曝光互易律特性与细腻灰阶。",
    wikipediaTitle: "Fujifilm Neopan",
    badgeColor: "#6B8C7E",
  },
  {
    shellId: "ilford_fp4_plus",
    displayName: "Ilford FP4 Plus",
    shortName: "FP4 Plus",
    brand: "ILFORD",
    isoDx: 125,
    processLabel: "B&W",
    tier: "standard",
    isBonusAsset: false,
    introducedYear: "1990",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "伊尔福 FP（Fine Grain Panchromatic）家族始于 1935 年。FP4 问世于 1968 年，现行升级版 FP4 Plus 于 1990 年推出，拥有细腻颗粒与扎实中间调。",
    wikipediaTitle: "Ilford FP4",
    badgeColor: "#8E959E",
  },
  {
    shellId: "ilford_hp5_plus",
    displayName: "Ilford HP5 Plus",
    shortName: "HP5 Plus",
    brand: "ILFORD",
    isoDx: 400,
    processLabel: "B&W",
    tier: "standard",
    isBonusAsset: false,
    introducedYear: "1989",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "HP5 最初于 1976 年取代 HP4，升级版 HP5 Plus 于 1989 年发布。宽广的曝光宽容度与温和的阴影反差，使其成为人文纪实与暗房迫冲最稳健的黑白底片之一。",
    wikipediaTitle: "Ilford HP5",
    badgeColor: "#7E848C",
  },
  {
    shellId: "ilford_delta_3200",
    displayName: "Ilford Delta 3200",
    shortName: "Delta 3200",
    brand: "ILFORD",
    isoDx: 3200,
    processLabel: "B&W",
    tier: "uncommon",
    isBonusAsset: false,
    introducedYear: "1998",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "1998 年推出的核壳结构超高感黑白负片，标称 EI 3200 专为无闪灯夜拍与演出纪实而生，拥有极富表现力的粗犷银盐颗粒。",
    wikipediaTitle: "Ilford Delta",
    badgeColor: "#5C6168",
  },
  {
    shellId: "harman_phoenix_200",
    displayName: "Harman Phoenix 200",
    shortName: "Phoenix 200",
    brand: "HARMAN",
    isoDx: 200,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: false,
    introducedYear: "2023",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "2023 年 12 月由英国 Harman Technology（Ilford Photo 母公司）自主研发发布的实验性 35mm 彩色负片，以高反差、强烈颗粒与显著高光光晕展现独特个性。",
    wikipediaTitle: "Harman Phoenix",
    badgeColor: "#B84735",
  },
  // 21 Bonus blind-box-exclusive shells (images placed in /canisters/shells/ later)
  {
    shellId: "kodak_colorplus_200",
    displayName: "Kodak ColorPlus 200",
    shortName: "ColorPlus 200",
    brand: "KODAK",
    isoDx: 200,
    processLabel: "C-41",
    tier: "standard",
    isBonusAsset: true,
    introducedYear: "2000s",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "柯达经典的入门级 C-41 彩色负片（ISO 200），影调偏温暖复古。由于全球产量与流通量巨大，在手工分装 5207 市场里是最常开出的原暗盒之一。",
    wikipediaTitle: "List of photographic films",
    badgeColor: "#DC9E22",
  },
  {
    shellId: "kodak_proimage_100",
    displayName: "Kodak Pro Image 100",
    shortName: "Pro Image 100",
    brand: "KODAK",
    isoDx: 100,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: true,
    introducedYear: "1997",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "柯达专为温暖潮湿气候设计的高性价比专业彩色负片，可在常温下长期保存而无需冷藏，最初主要面向亚洲与拉美市场供应。",
    wikipediaTitle: "List of photographic films",
    badgeColor: "#CFA02E",
  },
  {
    shellId: "kodak_kodachrome_64",
    displayName: "Kodak Kodachrome 64",
    shortName: "Kodachrome 64",
    brand: "KODAK",
    isoDx: 64,
    processLabel: "K-14",
    tier: "grail",
    isBonusAsset: true,
    introducedYear: "1974",
    discontinuedYear: "2009",
    statusBadge: "DISCONTINUED · 2009",
    historyZh:
      "胶片史上的传奇正片，依赖极其复杂的 K-14 工艺冲洗。2009 年 6 月 22 日柯达宣布停产 135 规格 Kodachrome 64，2010 年底全球最后一家冲洗实验室关闭。",
    wikipediaTitle: "Kodachrome",
    badgeColor: "#9E2626",
  },
  {
    shellId: "kodak_ektachrome_e100vs",
    displayName: "Kodak Ektachrome E100VS",
    shortName: "E100VS",
    brand: "KODAK",
    isoDx: 100,
    processLabel: "E-6",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "1999",
    discontinuedYear: "2012",
    statusBadge: "DISCONTINUED · 2012",
    historyZh:
      "E100VS 意为 Vivid Saturated（鲜明高饱和），曾是柯达与 Velvia 分庭抗礼的风光反转片。2012 年随 E100G 等旧版 Ektachrome 家族一同宣布停产。",
    wikipediaTitle: "Ektachrome",
    badgeColor: "#1B4684",
  },
  {
    shellId: "kodak_plus_x_125",
    displayName: "Kodak Plus-X 125",
    shortName: "Plus-X 125",
    brand: "KODAK",
    isoDx: 125,
    processLabel: "B&W",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "1954",
    discontinuedYear: "2011",
    statusBadge: "DISCONTINUED · 2011",
    historyZh:
      "柯达经典的低中速全色黑白负片（PXP），全色版本自 1954 年沿用数十年，以超细颗粒与极佳锐度闻名，最终于 2011 年正式停产。",
    wikipediaTitle: "Kodak Plus-X",
    badgeColor: "#D49A28",
  },
  {
    shellId: "kodak_bw400cn",
    displayName: "Kodak BW400CN",
    shortName: "BW400CN",
    brand: "KODAK",
    isoDx: 400,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "2004",
    discontinuedYear: "2014",
    statusBadge: "DISCONTINUED · 2014",
    historyZh:
      "柯达推出的染料型黑白负片，最大特点是可直接送入普通彩冲店用 C-41 药水冲洗，拥有如丝般平滑的灰阶与宽广宽容度，2014 年停产。",
    wikipediaTitle: "List of discontinued photographic films",
    badgeColor: "#92979E",
  },
  {
    shellId: "fuji_industrial_100",
    displayName: "Fujifilm Industrial 100",
    shortName: "Industrial 100",
    brand: "FUJIFILM",
    isoDx: 100,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "1990s",
    discontinuedYear: "2019",
    statusBadge: "DISCONTINUED",
    historyZh:
      "俗称「富士业务卷 100（業務用 100）」，原本以简装大盒面向日本企业与机构供应，拥有清澈准确的日光色彩与亲民身价，停产后成为胶片圈怀旧收藏。",
    wikipediaTitle: "List of photographic films",
    badgeColor: "#277446",
  },
  {
    shellId: "fuji_superia_200",
    displayName: "Fujifilm Superia 200",
    shortName: "Superia 200",
    brand: "FUJIFILM",
    isoDx: 200,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "1998",
    discontinuedYear: "2018",
    statusBadge: "DISCONTINUED",
    historyZh:
      "经典 Superia 消费级彩色负片家族的中速成员，同样采用富士第四感色层技术；随着胶片市场收缩已逐步退出全球货架。",
    wikipediaTitle: "Fujifilm Superia",
    badgeColor: "#338E52",
  },
  {
    shellId: "fuji_superia_premium_400",
    displayName: "Fujifilm Superia Premium 400",
    shortName: "Premium 400",
    brand: "FUJIFILM",
    isoDx: 400,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: true,
    introducedYear: "2009",
    discontinuedYear: null,
    statusBadge: "JAPAN MARKET",
    historyZh:
      "面向日本及亚洲市场发售的 Superia 衍生型号，针对日本人像肤色进行了专属优化并具备宽广的曝光宽容度，在海外常被视为日系街拍代表。",
    wikipediaTitle: "Fujifilm Superia",
    badgeColor: "#247C4B",
  },
  {
    shellId: "fuji_superia_venus_800",
    displayName: "Fujifilm Superia Venus 800",
    shortName: "Venus 800",
    brand: "FUJIFILM",
    isoDx: 800,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "2000s",
    discontinuedYear: "2019",
    statusBadge: "DISCONTINUED · 2019",
    historyZh:
      "日本本土市场的高感 Superia 800 衍生款，依靠第四感色层精准平衡弱光与室内混合光。富士于 2019 年 5 月宣布停产，年末正式结束供货。",
    wikipediaTitle: "Fujifilm Superia",
    badgeColor: "#2A3B6E",
  },
  {
    shellId: "fuji_natura_1600",
    displayName: "Fujifilm Natura 1600",
    shortName: "Natura 1600",
    brand: "FUJIFILM",
    isoDx: 1600,
    processLabel: "C-41",
    tier: "grail",
    isBonusAsset: true,
    introducedYear: "2004",
    discontinuedYear: "2017",
    statusBadge: "DISCONTINUED · 2017",
    historyZh:
      "传奇的 ISO 1600 超高感日光彩色负片，专为搭配富士 Natura 系列大光圈傻瓜机无闪灯夜拍而生。2016 年全球退市，2017 年在日本彻底停产。",
    wikipediaTitle: "Fujifilm Superia",
    badgeColor: "#1F5B42",
  },
  {
    shellId: "fuji_velvia_100",
    displayName: "Fujichrome Velvia 100",
    shortName: "Velvia 100",
    brand: "FUJIFILM",
    isoDx: 100,
    processLabel: "E-6",
    tier: "chrome",
    isBonusAsset: false,
    introducedYear: "2005",
    discontinuedYear: null,
    statusBadge: "E-6 CHROME",
    historyZh:
      "代号 RVP 100，在保持经典 Velvia 家族浓烈高饱和与深邃暗部的基础上，将感光度提升至 ISO 100 并进一步细腻化了 RMS 颗粒。",
    wikipediaTitle: "Velvia",
    badgeColor: "#822A4C",
  },
  {
    shellId: "fuji_provia_400x",
    displayName: "Fujichrome Provia 400X",
    shortName: "Provia 400X",
    brand: "FUJIFILM",
    isoDx: 400,
    processLabel: "E-6",
    tier: "grail",
    isBonusAsset: true,
    introducedYear: "2006",
    discontinuedYear: "2013",
    statusBadge: "DISCONTINUED · 2013",
    historyZh:
      "代号 RXP，胶片时代罕见的 ISO 400 高速专业反转片，色彩通透且迫冲潜力出众，2013 年宣布停产后再无同级替代品。",
    wikipediaTitle: "Provia",
    badgeColor: "#23346E",
  },
  {
    shellId: "fuji_astia_100f",
    displayName: "Fujichrome Astia 100F",
    shortName: "Astia 100F",
    brand: "FUJIFILM",
    isoDx: 100,
    processLabel: "E-6",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "2003",
    discontinuedYear: "2012",
    statusBadge: "DISCONTINUED · 2012",
    historyZh:
      "代号 RAP 100F，专为时尚与人像摄影调校的柔和低反差反转片，肤色温润自然。2011 年 9 月宣布停产，2012 年 3 月完全退市。",
    wikipediaTitle: "Fujichrome Astia",
    badgeColor: "#6E4A68",
  },
  {
    shellId: "fuji_neopan_400_presto",
    displayName: "Fujifilm Neopan 400 Presto",
    shortName: "Neopan 400",
    brand: "FUJIFILM",
    isoDx: 400,
    processLabel: "B&W",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "1989",
    discontinuedYear: "2013",
    statusBadge: "DISCONTINUED · 2013",
    historyZh:
      "富士极具口碑的经典中高速黑白全色负片，常年与 Tri-X 及 HP5 并称街头三杰，最终于 2013 年停产，如今仅余 Acros II 延续 Neopan 血脉。",
    wikipediaTitle: "Fujifilm Neopan",
    badgeColor: "#8D929A",
  },
  {
    shellId: "agfa_vista_plus_200",
    displayName: "AgfaPhoto Vista Plus 200",
    shortName: "Vista 200",
    brand: "AGFAPHOTO",
    isoDx: 200,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "2000s",
    discontinuedYear: "2018",
    statusBadge: "DISCONTINUED · 2018",
    historyZh:
      "身披经典爱克发红白壳的消费级负片，实际在 2000 年代中期至 2018 年间由富士授权代工，因浓郁饱满的红色与亲民售价深受年轻玩家喜爱。",
    wikipediaTitle: "AgfaPhoto",
    badgeColor: "#B82E26",
  },
  {
    shellId: "agfa_vista_plus_400",
    displayName: "AgfaPhoto Vista Plus 400",
    shortName: "Vista 400",
    brand: "AGFAPHOTO",
    isoDx: 400,
    processLabel: "C-41",
    tier: "discontinued",
    isBonusAsset: true,
    introducedYear: "2000s",
    discontinuedYear: "2018",
    statusBadge: "DISCONTINUED · 2018",
    historyZh:
      "AgfaPhoto Vista 家族的高速版本（ISO 400），延续富士代工体系的轻快反差与鲜艳红色，于 2018 年与 Vista 200 一同停产。",
    wikipediaTitle: "AgfaPhoto",
    badgeColor: "#B02822",
  },
  {
    shellId: "ilford_xp2_super_400",
    displayName: "Ilford XP2 Super 400",
    shortName: "XP2 Super",
    brand: "ILFORD",
    isoDx: 400,
    processLabel: "C-41",
    tier: "uncommon",
    isBonusAsset: true,
    introducedYear: "1998",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "英国伊尔福出品的染料型黑白胶卷，采用标准 C-41 彩负药水冲洗，在同一卷内可兼顾宽泛曝光指数，暗部细腻且扫描极少产生划痕。",
    wikipediaTitle: "Ilford XP2",
    badgeColor: "#4A3C6E",
  },
  {
    shellId: "ilford_pan_f_plus_50",
    displayName: "Ilford Pan F Plus 50",
    shortName: "Pan F Plus",
    brand: "ILFORD",
    isoDx: 50,
    processLabel: "B&W",
    tier: "uncommon",
    isBonusAsset: true,
    introducedYear: "1992",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "伊尔福低速超高解像力传统银盐黑白卷（ISO 50），极细的颗粒结构与锐利边缘让它成为强日光、建筑与静物摄影的理想搭档。",
    wikipediaTitle: "Ilford Pan F Plus",
    badgeColor: "#9E3430",
  },
  {
    shellId: "konica_centuria_200",
    displayName: "Konica Centuria 200",
    shortName: "Centuria 200",
    brand: "KONICA",
    isoDx: 200,
    processLabel: "C-41",
    tier: "grail",
    isBonusAsset: true,
    introducedYear: "1999",
    discontinuedYear: "2006",
    statusBadge: "DISCONTINUED · 2006",
    historyZh:
      "柯尼卡 Centuria 消费彩色负片曾风靡亚洲街头。随着 2003 年柯尼卡与美能达合并，柯尼卡美能达于 2006 年 3 月彻底退出胶片与影像耗材业务。",
    wikipediaTitle: "Konica Minolta",
    badgeColor: "#285896",
  },
  {
    shellId: "fomapan_400_action",
    displayName: "Fomapan 400 Action",
    shortName: "Fomapan 400",
    brand: "FOMA",
    isoDx: 400,
    processLabel: "B&W",
    tier: "standard",
    isBonusAsset: true,
    introducedYear: "1990s",
    discontinuedYear: null,
    statusBadge: "IN PRODUCTION",
    historyZh:
      "由捷克百年胶片厂 Foma Bohemia（前身为创立于 1921 年的 Fotochema）生产，以经典的欧式颗粒质感与高性价比成为全球黑白入门与散装卷常客。",
    wikipediaTitle: "Foma Bohemia",
    badgeColor: "#C86428",
  },
];

export const DONOR_SHELL_MAP: Readonly<Record<string, DonorShellStaticDef>> = Object.fromEntries(
  DONOR_SHELL_CATALOG_LIST.map((item) => [item.shellId, item])
);

export function getDonorShellImageUrl(shellId: string, isBonusAsset?: boolean): string {
  const def = DONOR_SHELL_MAP[shellId];
  const bonus = isBonusAsset ?? def?.isBonusAsset ?? false;
  return bonus ? `/canisters/shells/${shellId}.webp` : `/canisters/${shellId}.webp`;
}

export function getDonorShellThumbUrl(shellId: string, isBonusAsset?: boolean): string {
  const def = DONOR_SHELL_MAP[shellId];
  const bonus = isBonusAsset ?? def?.isBonusAsset ?? false;
  return bonus
    ? `/canisters/shells/thumbs/${shellId}.webp`
    : `/canisters/thumbs/${shellId}.webp`;
}

export function getDonorShellVisual(shellId: string): {
  imageUrl: string;
  thumbUrl: string;
  shortName: string;
  displayName: string;
  isoDx: number | null;
  badgeColor: string;
} {
  const def = DONOR_SHELL_MAP[shellId];
  if (!def) {
    return {
      imageUrl: `/canisters/${shellId}.webp`,
      thumbUrl: `/canisters/thumbs/${shellId}.webp`,
      shortName: shellId.replace(/_/g, " ").toUpperCase(),
      displayName: shellId.replace(/_/g, " "),
      isoDx: null,
      badgeColor: "#8E959E",
    };
  }
  return {
    imageUrl: getDonorShellImageUrl(def.shellId, def.isBonusAsset),
    thumbUrl: getDonorShellThumbUrl(def.shellId, def.isBonusAsset),
    shortName: def.shortName,
    displayName: def.displayName,
    isoDx: def.isoDx,
    badgeColor: def.badgeColor,
  };
}

export function toDonorShellMeta(def: DonorShellStaticDef): DonorShellMeta {
  return {
    shell_id: def.shellId,
    display_name: def.displayName,
    short_name: def.shortName,
    brand: def.brand,
    iso_dx: def.isoDx,
    process_label: def.processLabel,
    tier: def.tier,
    is_bonus_asset: def.isBonusAsset,
    introduced_year: def.introducedYear,
    discontinued_year: def.discontinuedYear,
    status_badge: def.statusBadge,
    history_zh: def.historyZh,
    wikipedia_title: def.wikipediaTitle,
    badge_color: def.badgeColor,
    image_url: getDonorShellImageUrl(def.shellId, def.isBonusAsset),
    thumb_url: getDonorShellThumbUrl(def.shellId, def.isBonusAsset),
  };
}

export interface DxContactMatrix {
  row1: readonly boolean[]; // [G, S1, S2, S3, S4, S5] true=silver conductive, false=matte black insulated
  row2: readonly boolean[]; // [G, L1, L2, L3, T1, T2]
  row1Labels: readonly string[];
  row2Labels: readonly string[];
}

// Exact ISO 1007 CAS (Camera Auto Sensing) speed patterns: (S1, S2, S3, S4, S5)
const ISO_DX_BITS: Readonly<Record<number, readonly [boolean, boolean, boolean, boolean, boolean]>> = {
  25: [false, false, false, true, false],
  32: [false, false, false, false, true],
  40: [false, false, false, true, true],
  50: [true, false, false, true, false],
  64: [true, false, false, false, true],
  80: [true, false, false, true, true],
  100: [false, true, false, true, false],
  125: [false, true, false, false, true],
  160: [false, true, false, true, true],
  200: [true, true, false, true, false],
  250: [true, true, false, false, true],
  320: [true, true, false, true, true],
  400: [false, false, true, true, false],
  500: [false, false, true, false, true],
  640: [false, false, true, true, true],
  800: [true, false, true, true, false],
  1000: [true, false, true, false, true],
  1250: [true, false, true, true, true],
  1600: [false, true, true, true, false],
  2000: [false, true, true, false, true],
  2500: [false, true, true, true, true],
  3200: [true, true, true, true, false],
  4000: [true, true, true, false, true],
  5000: [true, true, true, true, true],
};

/**
 * Compute authentic ISO 1007 6x2 DX metallic/insulated contact matrix for 36-exp cartridges.
 */
export function getDxContactMatrix(iso: number, processLabel: string): DxContactMatrix {
  const speedBits = ISO_DX_BITS[iso] ?? ISO_DX_BITS[200];
  // 36 exposures: L1=0, L2=1, L3=1
  // Exposure latitude: slide (E-6/K-14) ±1/2 EV = (0,0); negative C-41/B&W wide = (1,1)
  const isSlide = processLabel === "E-6" || processLabel === "K-14";
  const t1 = !isSlide;
  const t2 = !isSlide;
  return {
    row1: [true, speedBits[0], speedBits[1], speedBits[2], speedBits[3], speedBits[4]],
    row2: [true, false, true, true, t1, t2],
    row1Labels: ["G", "S1", "S2", "S3", "S4", "S5"],
    row2Labels: ["G", "L1", "L2", "L3", "T1", "T2"],
  };
}
