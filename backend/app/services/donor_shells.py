"""Respooled cinema canister blind-box ('Peel-to-Reveal') domain catalog and draw engine (ADR-039)."""

from __future__ import annotations

import random
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import Settings
from app.models import Roll, ShellCollectionRecord, utcnow

ShellTier = Literal["standard", "uncommon", "discontinued", "chrome", "grail"]
ShellProcess = Literal["C-41", "E-6", "B&W", "K-14"]

# 6 respooled motion-picture / aerial stocks eligible for donor shell unwrapping.
# CineStill 400D/800T use factory-printed commercial canisters and are intentionally excluded.
RESPOOLED_STOCK_IDS: frozenset[str] = frozenset(
    {
        "kodak_vision3_50d",
        "kodak_vision3_200t",
        "kodak_vision3_250d",
        "kodak_vision3_500t",
        "kodak_double_x_5222",
        "kodak_aerocolor_iv_2460",
    }
)

# Probability of drawing from the cross-ISO "NON-DX MIX" pool instead of the ISO-matched pool.
NON_DX_MIX_PROBABILITY: float = 0.16

_REPO_ROOT = Path(__file__).resolve().parents[3]
_DEFAULT_PUBLIC_SHELLS_DIR = _REPO_ROOT / "frontend" / "public" / "canisters" / "shells"


@dataclass(frozen=True)
class DonorShellSpec:
    shell_id: str
    display_name: str
    short_name: str
    brand: str
    iso_dx: int
    process_label: ShellProcess
    tier: ShellTier
    is_bonus_asset: bool
    introduced_year: str
    discontinued_year: str | None
    status_badge: str
    history_zh: str
    wikipedia_title: str
    badge_color: str

    @property
    def image_url(self) -> str:
        if self.is_bonus_asset:
            return f"/canisters/shells/{self.shell_id}.webp?v=2"
        return f"/canisters/{self.shell_id}.webp?v=2"

    @property
    def thumb_url(self) -> str:
        if self.is_bonus_asset:
            return f"/canisters/shells/thumbs/{self.shell_id}.webp?v=2"
        return f"/canisters/thumbs/{self.shell_id}.webp?v=2"


DONOR_SHELL_CATALOG: dict[str, DonorShellSpec] = {
    # =========================================================================
    # 19 ACTIVE REUSED COMMERCIAL SHELLS (assets already in /canisters/)
    # =========================================================================
    "kodak_gold_200": DonorShellSpec(
        shell_id="kodak_gold_200",
        display_name="Kodak Gold 200",
        short_name="Gold 200",
        brand="KODAK",
        iso_dx=200,
        process_label="C-41",
        tier="standard",
        is_bonus_asset=False,
        introduced_year="1986",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="柯达最具代表性的消费级日光彩色负片（ISO 200），以偏暖的影调、宽广的曝光宽容度与亲民价格闻名，是日常抓拍与电影卷分装最常见的回收原暗盒之一。",
        wikipedia_title="Kodak Gold",
        badge_color="#DDA026",
    ),
    "kodak_ultramax_400": DonorShellSpec(
        shell_id="kodak_ultramax_400",
        display_name="Kodak UltraMax 400",
        short_name="UltraMax 400",
        brand="KODAK",
        iso_dx=400,
        process_label="C-41",
        tier="standard",
        is_bonus_asset=False,
        introduced_year="1986",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="柯达高感消费级彩色负片（ISO 400），兼具明亮饱和度与弱光适应力。由于流通量巨大，现实中分装 500T（5219）电影卷时常复用 UltraMax 400 的回收暗盒。",
        wikipedia_title="Kodak Gold",
        badge_color="#C95F28",
    ),
    "kodak_portra_160": DonorShellSpec(
        shell_id="kodak_portra_160",
        display_name="Kodak Portra 160",
        short_name="Portra 160",
        brand="KODAK",
        iso_dx=160,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=False,
        introduced_year="1998",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="柯达 Portra 专业人像系列诞生于 1998 年，主打细腻颗粒、柔和肤色与卓越的扫描宽容度。Portra 160 以极细的乳剂结构适合明亮日光与棚拍环境。",
        wikipedia_title="Kodak Portra",
        badge_color="#E5A93C",
    ),
    "kodak_portra_400": DonorShellSpec(
        shell_id="kodak_portra_400",
        display_name="Kodak Portra 400",
        short_name="Portra 400",
        brand="KODAK",
        iso_dx=400,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=False,
        introduced_year="1998",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="源于 1998 年问世的 Kodak Portra 家族，现代版融合了 Vision 电影乳剂相关的细颗粒技术，被誉为全球最具通用性的专业中速彩色负片之一。",
        wikipedia_title="Kodak Portra",
        badge_color="#D98A2B",
    ),
    "kodak_portra_800": DonorShellSpec(
        shell_id="kodak_portra_800",
        display_name="Kodak Portra 800",
        short_name="Portra 800",
        brand="KODAK",
        iso_dx=800,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=False,
        introduced_year="1998",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="Portra 系列中的高速专业彩色负片（ISO 800），在弱光下仍能维持纯净的暗部层次与自然肤色，亦可迫冲至 EI 1600 使用。",
        wikipedia_title="Kodak Portra",
        badge_color="#C47628",
    ),
    "kodak_ektar_100": DonorShellSpec(
        shell_id="kodak_ektar_100",
        display_name="Kodak Ektar 100",
        short_name="Ektar 100",
        brand="KODAK",
        iso_dx=100,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=False,
        introduced_year="2008",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="Ektar 品牌最早于 1989 年推出，现行 Ektar 100 于 2008 年重新发布，以超高色彩饱和度、高反差以及柯达自称极细腻的彩色负片颗粒著称。",
        wikipedia_title="Kodak Ektar",
        badge_color="#C83E2B",
    ),
    "kodak_ektachrome_e100": DonorShellSpec(
        shell_id="kodak_ektachrome_e100",
        display_name="Kodak Ektachrome E100",
        short_name="E100",
        brand="KODAK",
        iso_dx=100,
        process_label="E-6",
        tier="chrome",
        is_bonus_asset=False,
        introduced_year="2018",
        discontinued_year=None,
        status_badge="E-6 CHROME",
        history_zh="Ektachrome 品牌创立于 1946 年，曾在 2012 年停产；现行重制版 Ektachrome E100 于 2018 年回归，采用 E-6 反转冲洗工艺，中性灰与冷调高光极为清澈。",
        wikipedia_title="Ektachrome",
        badge_color="#0055A4",
    ),
    "kodak_tmax_100": DonorShellSpec(
        shell_id="kodak_tmax_100",
        display_name="Kodak T-MAX 100",
        short_name="T-MAX 100",
        brand="KODAK",
        iso_dx=100,
        process_label="B&W",
        tier="standard",
        is_bonus_asset=False,
        introduced_year="1986",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="1986 年推出的 T-Max 系列采用柯达 T-Grain 平板状卤化银颗粒技术。T-Max 100 具备极高解像力与细腻银盐质感，深受建筑与风光摄影师青睐。",
        wikipedia_title="Kodak T-Max",
        badge_color="#A89F88",
    ),
    "kodak_trix_400": DonorShellSpec(
        shell_id="kodak_trix_400",
        display_name="Kodak Tri-X 400",
        short_name="Tri-X 400",
        brand="KODAK",
        iso_dx=400,
        process_label="B&W",
        tier="standard",
        is_bonus_asset=False,
        introduced_year="1954",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="Tri-X 最初于 1940 年以页片形式问世，1954 年发布 35mm 与 120 卷片。凭借经典立方体颗粒、耐用的反差表现与强大迫冲能力，成为新闻与街头摄影传奇。",
        wikipedia_title="Kodak Tri-X",
        badge_color="#C9A43B",
    ),
    "fuji_c200": DonorShellSpec(
        shell_id="fuji_c200",
        display_name="Fujifilm C200",
        short_name="Fuji C200",
        brand="FUJIFILM",
        iso_dx=200,
        process_label="C-41",
        tier="standard",
        is_bonus_asset=False,
        introduced_year="2000s",
        discontinued_year="2021",
        status_badge="DISCONTINUED · 2021",
        history_zh="Fujicolor C200 曾是富士极具代表性的高性价比消费级彩色负片（ISO 200），以清新自然的中性绿色调与柔和肤色闻名；近年逐步退市，分装 5207 时经常能撕出它的旧暗盒。",
        wikipedia_title="List of photographic films",
        badge_color="#4FA348",
    ),
    "fuji_superia_xtra_400": DonorShellSpec(
        shell_id="fuji_superia_xtra_400",
        display_name="Fujifilm Superia X-TRA 400",
        short_name="Superia 400",
        brand="FUJIFILM",
        iso_dx=400,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=False,
        introduced_year="1998",
        discontinued_year="2024",
        status_badge="DISCONTINUED",
        history_zh="富士 Superia 系列搭载标志性的第四感色层技术，有效改善荧光灯等混合光源下的偏色。其经典的翠绿配红条纹暗盒已成为无数胶片玩家的时代记忆。",
        wikipedia_title="Fujifilm Superia",
        badge_color="#2D8A56",
    ),
    "fuji_pro_400h": DonorShellSpec(
        shell_id="fuji_pro_400h",
        display_name="Fujifilm Pro 400H",
        short_name="Pro 400H",
        brand="FUJIFILM",
        iso_dx=400,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=False,
        introduced_year="2004",
        discontinued_year="2021",
        status_badge="DISCONTINUED · 2021",
        history_zh="富士顶级专业彩色负片，以清透的蓝绿青调、柔和过曝过渡与细腻第四感色层著称。2021 年 1 月富士宣布因原材料采购困难全面停产，如今撕出原壳格外令人惊喜。",
        wikipedia_title="Fujicolor Pro 400H",
        badge_color="#489680",
    ),
    "fuji_provia_100f": DonorShellSpec(
        shell_id="fuji_provia_100f",
        display_name="Fujichrome Provia 100F",
        short_name="Provia 100F",
        brand="FUJIFILM",
        iso_dx=100,
        process_label="E-6",
        tier="chrome",
        is_bonus_asset=False,
        introduced_year="2000",
        discontinued_year=None,
        status_badge="E-6 CHROME",
        history_zh="富士旗舰专业日光彩色反转片（代号 RDP III），以忠实的色彩还原、极低 RMS 颗粒度与优异的长时间曝光互易律失效控制成为灯箱检视标杆。",
        wikipedia_title="Provia",
        badge_color="#008B8B",
    ),
    "fuji_velvia_50": DonorShellSpec(
        shell_id="fuji_velvia_50",
        display_name="Fujichrome Velvia 50",
        short_name="Velvia 50",
        brand="FUJIFILM",
        iso_dx=50,
        process_label="E-6",
        tier="chrome",
        is_bonus_asset=False,
        introduced_year="1990",
        discontinued_year=None,
        status_badge="E-6 CHROME",
        history_zh="传奇高饱和风光反转片（代号 RVP 50）。初代产品曾于 2005 年因环保法规原料问题停产，后由富士重新配方作为 Velvia 50（II）复活至今。",
        wikipedia_title="Velvia",
        badge_color="#B22266",
    ),
    "fuji_acros_100_ii": DonorShellSpec(
        shell_id="fuji_acros_100_ii",
        display_name="Fujifilm Acros 100 II",
        short_name="Acros 100 II",
        brand="FUJIFILM",
        iso_dx=100,
        process_label="B&W",
        tier="uncommon",
        is_bonus_asset=False,
        introduced_year="2019",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="初代 Neopan 100 Acros 于 2018 年停产，随后富士于 2019–2020 年间推出改良配方 Acros 100 II，保留了几乎无敌的长曝光互易律特性与细腻灰阶。",
        wikipedia_title="Fujifilm Neopan",
        badge_color="#6B8C7E",
    ),
    "ilford_fp4_plus": DonorShellSpec(
        shell_id="ilford_fp4_plus",
        display_name="Ilford FP4 Plus",
        short_name="FP4 Plus",
        brand="ILFORD",
        iso_dx=125,
        process_label="B&W",
        tier="standard",
        is_bonus_asset=False,
        introduced_year="1990",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="伊尔福 FP（Fine Grain Panchromatic）家族始于 1935 年。FP4 问世于 1968 年，现行升级版 FP4 Plus 于 1990 年推出，拥有细腻颗粒与扎实中间调。",
        wikipedia_title="Ilford FP4",
        badge_color="#8E959E",
    ),
    "ilford_hp5_plus": DonorShellSpec(
        shell_id="ilford_hp5_plus",
        display_name="Ilford HP5 Plus",
        short_name="HP5 Plus",
        brand="ILFORD",
        iso_dx=400,
        process_label="B&W",
        tier="standard",
        is_bonus_asset=False,
        introduced_year="1989",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="HP5 最初于 1976 年取代 HP4，升级版 HP5 Plus 于 1989 年发布。宽广的曝光宽容度与温和的阴影反差，使其成为人文纪实与暗房迫冲最稳健的黑白底片之一。",
        wikipedia_title="Ilford HP5",
        badge_color="#7E848C",
    ),
    "ilford_delta_3200": DonorShellSpec(
        shell_id="ilford_delta_3200",
        display_name="Ilford Delta 3200",
        short_name="Delta 3200",
        brand="ILFORD",
        iso_dx=3200,
        process_label="B&W",
        tier="uncommon",
        is_bonus_asset=False,
        introduced_year="1998",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="1998 年推出的核壳结构超高感黑白负片，标称 EI 3200 专为无闪灯夜拍与演出纪实而生，拥有极富表现力的粗犷银盐颗粒。",
        wikipedia_title="Ilford Delta",
        badge_color="#5C6168",
    ),
    "harman_phoenix_200": DonorShellSpec(
        shell_id="harman_phoenix_200",
        display_name="Harman Phoenix 200",
        short_name="Phoenix 200",
        brand="HARMAN",
        iso_dx=200,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=False,
        introduced_year="2023",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="2023 年 12 月由英国 Harman Technology（Ilford Photo 母公司）自主研发发布的实验性 35mm 彩色负片，以高反差、强烈颗粒与显著高光光晕展现独特个性。",
        wikipedia_title="Harman Phoenix",
        badge_color="#B84735",
    ),
    # =========================================================================
    # 21 BONUS BLIND-BOX-EXCLUSIVE SHELLS (activated once normalized into /canisters/shells/)
    # =========================================================================
    "kodak_colorplus_200": DonorShellSpec(
        shell_id="kodak_colorplus_200",
        display_name="Kodak ColorPlus 200",
        short_name="ColorPlus 200",
        brand="KODAK",
        iso_dx=200,
        process_label="C-41",
        tier="standard",
        is_bonus_asset=True,
        introduced_year="2000s",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="柯达经典的入门级 C-41 彩色负片（ISO 200），影调偏温暖复古。由于全球产量与流通量巨大，在手工分装 5207 市场里是最常开出的原暗盒之一。",
        wikipedia_title="List of photographic films",
        badge_color="#DC9E22",
    ),
    "kodak_proimage_100": DonorShellSpec(
        shell_id="kodak_proimage_100",
        display_name="Kodak Pro Image 100",
        short_name="Pro Image 100",
        brand="KODAK",
        iso_dx=100,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=True,
        introduced_year="1997",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="柯达专为温暖潮湿气候设计的高性价比专业彩色负片，可在常温下长期保存而无需冷藏，最初主要面向亚洲与拉美市场供应。",
        wikipedia_title="List of photographic films",
        badge_color="#CFA02E",
    ),
    "kodak_kodachrome_64": DonorShellSpec(
        shell_id="kodak_kodachrome_64",
        display_name="Kodak Kodachrome 64",
        short_name="Kodachrome 64",
        brand="KODAK",
        iso_dx=64,
        process_label="K-14",
        tier="grail",
        is_bonus_asset=True,
        introduced_year="1974",
        discontinued_year="2009",
        status_badge="DISCONTINUED · 2009",
        history_zh="胶片史上的传奇正片，依赖极其复杂的 K-14 工艺冲洗。2009 年 6 月 22 日柯达宣布停产 135 规格 Kodachrome 64，2010 年底全球最后一家冲洗实验室关闭。",
        wikipedia_title="Kodachrome",
        badge_color="#9E2626",
    ),
    "kodak_ektachrome_e100vs": DonorShellSpec(
        shell_id="kodak_ektachrome_e100vs",
        display_name="Kodak Ektachrome E100VS",
        short_name="E100VS",
        brand="KODAK",
        iso_dx=100,
        process_label="E-6",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="1999",
        discontinued_year="2012",
        status_badge="DISCONTINUED · 2012",
        history_zh="E100VS 意为 Vivid Saturated（鲜明高饱和），曾是柯达与 Velvia 分庭抗礼的风光反转片。2012 年随 E100G 等旧版 Ektachrome 家族一同宣布停产。",
        wikipedia_title="Ektachrome",
        badge_color="#1B4684",
    ),
    "kodak_plus_x_125": DonorShellSpec(
        shell_id="kodak_plus_x_125",
        display_name="Kodak Plus-X 125",
        short_name="Plus-X 125",
        brand="KODAK",
        iso_dx=125,
        process_label="B&W",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="1954",
        discontinued_year="2011",
        status_badge="DISCONTINUED · 2011",
        history_zh="柯达经典的低中速全色黑白负片（PXP），全色版本自 1954 年沿用数十年，以超细颗粒与极佳锐度闻名，最终于 2011 年正式停产。",
        wikipedia_title="Kodak Plus-X",
        badge_color="#D49A28",
    ),
    "kodak_bw400cn": DonorShellSpec(
        shell_id="kodak_bw400cn",
        display_name="Kodak BW400CN",
        short_name="BW400CN",
        brand="KODAK",
        iso_dx=400,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="2004",
        discontinued_year="2014",
        status_badge="DISCONTINUED · 2014",
        history_zh="柯达推出的染料型黑白负片，最大特点是可直接送入普通彩冲店用 C-41 药水冲洗，拥有如丝般平滑的灰阶与宽广宽容度，2014 年停产。",
        wikipedia_title="List of discontinued photographic films",
        badge_color="#92979E",
    ),
    "fuji_industrial_100": DonorShellSpec(
        shell_id="fuji_industrial_100",
        display_name="Fujifilm Industrial 100",
        short_name="Industrial 100",
        brand="FUJIFILM",
        iso_dx=100,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="1990s",
        discontinued_year="2019",
        status_badge="DISCONTINUED",
        history_zh="俗称「富士业务卷 100（業務用 100）」，原本以简装大盒面向日本企业与机构供应，拥有清澈准确的日光色彩与亲民身价，停产后成为胶片圈怀旧收藏。",
        wikipedia_title="List of photographic films",
        badge_color="#277446",
    ),
    "fuji_superia_200": DonorShellSpec(
        shell_id="fuji_superia_200",
        display_name="Fujifilm Superia 200",
        short_name="Superia 200",
        brand="FUJIFILM",
        iso_dx=200,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="1998",
        discontinued_year="2018",
        status_badge="DISCONTINUED",
        history_zh="经典 Superia 消费级彩色负片家族的中速成员，同样采用富士第四感色层技术；随着胶片市场收缩已逐步退出全球货架。",
        wikipedia_title="Fujifilm Superia",
        badge_color="#338E52",
    ),
    "fuji_superia_premium_400": DonorShellSpec(
        shell_id="fuji_superia_premium_400",
        display_name="Fujifilm Superia Premium 400",
        short_name="Premium 400",
        brand="FUJIFILM",
        iso_dx=400,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=True,
        introduced_year="2009",
        discontinued_year=None,
        status_badge="JAPAN MARKET",
        history_zh="面向日本及亚洲市场发售的 Superia 衍生型号，针对日本人像肤色进行了专属优化并具备宽广的曝光宽容度，在海外常被视为日系街拍代表。",
        wikipedia_title="Fujifilm Superia",
        badge_color="#247C4B",
    ),
    "fuji_superia_venus_800": DonorShellSpec(
        shell_id="fuji_superia_venus_800",
        display_name="Fujifilm Superia Venus 800",
        short_name="Venus 800",
        brand="FUJIFILM",
        iso_dx=800,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="2000s",
        discontinued_year="2019",
        status_badge="DISCONTINUED · 2019",
        history_zh="日本本土市场的高感 Superia 800 衍生款，依靠第四感色层精准平衡弱光与室内混合光。富士于 2019 年 5 月宣布停产，年末正式结束供货。",
        wikipedia_title="Fujifilm Superia",
        badge_color="#2A3B6E",
    ),
    "fuji_natura_1600": DonorShellSpec(
        shell_id="fuji_natura_1600",
        display_name="Fujifilm Natura 1600",
        short_name="Natura 1600",
        brand="FUJIFILM",
        iso_dx=1600,
        process_label="C-41",
        tier="grail",
        is_bonus_asset=True,
        introduced_year="2004",
        discontinued_year="2017",
        status_badge="DISCONTINUED · 2017",
        history_zh="传奇的 ISO 1600 超高感日光彩色负片，专为搭配富士 Natura 系列大光圈傻瓜机无闪灯夜拍而生。2016 年全球退市，2017 年在日本彻底停产。",
        wikipedia_title="Fujifilm Superia",
        badge_color="#1F5B42",
    ),
    "fuji_velvia_100": DonorShellSpec(
        shell_id="fuji_velvia_100",
        display_name="Fujichrome Velvia 100",
        short_name="Velvia 100",
        brand="FUJIFILM",
        iso_dx=100,
        process_label="E-6",
        tier="chrome",
        is_bonus_asset=False,
        introduced_year="2005",
        discontinued_year=None,
        status_badge="E-6 CHROME",
        history_zh="代号 RVP 100，在保持经典 Velvia 家族浓烈高饱和与深邃暗部的基础上，将感光度提升至 ISO 100 并进一步细腻化了 RMS 颗粒。",
        wikipedia_title="Velvia",
        badge_color="#822A4C",
    ),
    "fuji_provia_400x": DonorShellSpec(
        shell_id="fuji_provia_400x",
        display_name="Fujichrome Provia 400X",
        short_name="Provia 400X",
        brand="FUJIFILM",
        iso_dx=400,
        process_label="E-6",
        tier="grail",
        is_bonus_asset=True,
        introduced_year="2006",
        discontinued_year="2013",
        status_badge="DISCONTINUED · 2013",
        history_zh="代号 RXP，胶片时代罕见的 ISO 400 高速专业反转片，色彩通透且迫冲潜力出众，2013 年宣布停产后再无同级替代品。",
        wikipedia_title="Provia",
        badge_color="#23346E",
    ),
    "fuji_astia_100f": DonorShellSpec(
        shell_id="fuji_astia_100f",
        display_name="Fujichrome Astia 100F",
        short_name="Astia 100F",
        brand="FUJIFILM",
        iso_dx=100,
        process_label="E-6",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="2003",
        discontinued_year="2012",
        status_badge="DISCONTINUED · 2012",
        history_zh="代号 RAP 100F，专为时尚与人像摄影调校的柔和低反差反转片，肤色温润自然。2011 年 9 月宣布停产，2012 年 3 月完全退市。",
        wikipedia_title="Fujichrome Astia",
        badge_color="#6E4A68",
    ),
    "fuji_neopan_400_presto": DonorShellSpec(
        shell_id="fuji_neopan_400_presto",
        display_name="Fujifilm Neopan 400 Presto",
        short_name="Neopan 400",
        brand="FUJIFILM",
        iso_dx=400,
        process_label="B&W",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="1989",
        discontinued_year="2013",
        status_badge="DISCONTINUED · 2013",
        history_zh="富士极具口碑的经典中高速黑白全色负片，常年与 Tri-X 及 HP5 并称街头三杰，最终于 2013 年停产，如今仅余 Acros II 延续 Neopan 血脉。",
        wikipedia_title="Fujifilm Neopan",
        badge_color="#8D929A",
    ),
    "agfa_vista_plus_200": DonorShellSpec(
        shell_id="agfa_vista_plus_200",
        display_name="AgfaPhoto Vista Plus 200",
        short_name="Vista 200",
        brand="AGFAPHOTO",
        iso_dx=200,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="2000s",
        discontinued_year="2018",
        status_badge="DISCONTINUED · 2018",
        history_zh="身披经典爱克发红白壳的消费级负片，实际在 2000 年代中期至 2018 年间由富士授权代工，因浓郁饱满的红色与亲民售价深受年轻玩家喜爱。",
        wikipedia_title="AgfaPhoto",
        badge_color="#B82E26",
    ),
    "agfa_vista_plus_400": DonorShellSpec(
        shell_id="agfa_vista_plus_400",
        display_name="AgfaPhoto Vista Plus 400",
        short_name="Vista 400",
        brand="AGFAPHOTO",
        iso_dx=400,
        process_label="C-41",
        tier="discontinued",
        is_bonus_asset=True,
        introduced_year="2000s",
        discontinued_year="2018",
        status_badge="DISCONTINUED · 2018",
        history_zh="AgfaPhoto Vista 家族的高速版本（ISO 400），延续富士代工体系的轻快反差与鲜艳红色，于 2018 年与 Vista 200 一同停产。",
        wikipedia_title="AgfaPhoto",
        badge_color="#B02822",
    ),
    "ilford_xp2_super_400": DonorShellSpec(
        shell_id="ilford_xp2_super_400",
        display_name="Ilford XP2 Super 400",
        short_name="XP2 Super",
        brand="ILFORD",
        iso_dx=400,
        process_label="C-41",
        tier="uncommon",
        is_bonus_asset=True,
        introduced_year="1998",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="英国伊尔福出品的染料型黑白胶卷，采用标准 C-41 彩负药水冲洗，在同一卷内可兼顾宽泛曝光指数，暗部细腻且扫描极少产生划痕。",
        wikipedia_title="Ilford XP2",
        badge_color="#4A3C6E",
    ),
    "ilford_pan_f_plus_50": DonorShellSpec(
        shell_id="ilford_pan_f_plus_50",
        display_name="Ilford Pan F Plus 50",
        short_name="Pan F Plus",
        brand="ILFORD",
        iso_dx=50,
        process_label="B&W",
        tier="uncommon",
        is_bonus_asset=True,
        introduced_year="1992",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="伊尔福低速超高解像力传统银盐黑白卷（ISO 50），极细的颗粒结构与锐利边缘让它成为强日光、建筑与静物摄影的理想搭档。",
        wikipedia_title="Ilford Pan F Plus",
        badge_color="#9E3430",
    ),
    "konica_centuria_200": DonorShellSpec(
        shell_id="konica_centuria_200",
        display_name="Konica Centuria 200",
        short_name="Centuria 200",
        brand="KONICA",
        iso_dx=200,
        process_label="C-41",
        tier="grail",
        is_bonus_asset=True,
        introduced_year="1999",
        discontinued_year="2006",
        status_badge="DISCONTINUED · 2006",
        history_zh="柯尼卡 Centuria 消费彩色负片曾风靡亚洲街头。随着 2003 年柯尼卡与美能达合并，柯尼卡美能达于 2006 年 3 月彻底退出胶片与影像耗材业务。",
        wikipedia_title="Konica Minolta",
        badge_color="#285896",
    ),
    "fomapan_400_action": DonorShellSpec(
        shell_id="fomapan_400_action",
        display_name="Fomapan 400 Action",
        short_name="Fomapan 400",
        brand="FOMA",
        iso_dx=400,
        process_label="B&W",
        tier="standard",
        is_bonus_asset=True,
        introduced_year="1990s",
        discontinued_year=None,
        status_badge="IN PRODUCTION",
        history_zh="由捷克百年胶片厂 Foma Bohemia（前身为创立于 1921 年的 Fotochema）生产，以经典的欧式颗粒质感与高性价比成为全球黑白入门与散装卷常客。",
        wikipedia_title="Foma Bohemia",
        badge_color="#C86428",
    ),
}

# ISO-matched weighted pools per respooled film stock.
_ISO_MATCHED_POOLS: dict[str, tuple[tuple[str, int], ...]] = {
    "kodak_vision3_50d": (
        ("kodak_ektar_100", 22),
        ("kodak_tmax_100", 18),
        ("ilford_fp4_plus", 16),
        ("fuji_acros_100_ii", 12),
        ("fuji_velvia_50", 10),
        ("fuji_provia_100f", 8),
        ("kodak_ektachrome_e100", 8),
        ("fuji_industrial_100", 18),
        ("kodak_proimage_100", 18),
        ("kodak_plus_x_125", 10),
        ("ilford_pan_f_plus_50", 12),
        ("fuji_velvia_100", 8),
        ("fuji_astia_100f", 6),
        ("kodak_ektachrome_e100vs", 5),
    ),
    "kodak_aerocolor_iv_2460": (
        ("kodak_ektar_100", 24),
        ("kodak_tmax_100", 16),
        ("ilford_fp4_plus", 16),
        ("fuji_acros_100_ii", 10),
        ("kodak_portra_160", 12),
        ("fuji_provia_100f", 7),
        ("kodak_ektachrome_e100", 7),
        ("fuji_industrial_100", 22),
        ("kodak_proimage_100", 20),
        ("kodak_plus_x_125", 10),
        ("fuji_velvia_100", 6),
        ("fuji_astia_100f", 5),
    ),
    "kodak_vision3_250d": (
        ("kodak_gold_200", 30),
        ("fuji_c200", 28),
        ("kodak_portra_160", 10),
        ("harman_phoenix_200", 8),
        ("kodak_colorplus_200", 30),
        ("fuji_superia_200", 16),
        ("agfa_vista_plus_200", 12),
        ("konica_centuria_200", 4),
    ),
    "kodak_vision3_200t": (
        ("kodak_gold_200", 30),
        ("fuji_c200", 28),
        ("kodak_portra_160", 10),
        ("harman_phoenix_200", 8),
        ("kodak_colorplus_200", 30),
        ("fuji_superia_200", 16),
        ("agfa_vista_plus_200", 12),
        ("konica_centuria_200", 4),
    ),
    "kodak_double_x_5222": (
        ("kodak_gold_200", 22),
        ("fuji_c200", 22),
        ("ilford_fp4_plus", 18),
        ("kodak_tmax_100", 16),
        ("kodak_portra_160", 8),
        ("harman_phoenix_200", 6),
        ("kodak_colorplus_200", 24),
        ("kodak_plus_x_125", 14),
        ("fuji_superia_200", 10),
        ("agfa_vista_plus_200", 8),
    ),
    "kodak_vision3_500t": (
        ("kodak_ultramax_400", 30),
        ("fuji_superia_xtra_400", 28),
        ("ilford_hp5_plus", 22),
        ("kodak_trix_400", 20),
        ("kodak_portra_400", 12),
        ("fuji_pro_400h", 10),
        ("fuji_superia_premium_400", 18),
        ("ilford_xp2_super_400", 12),
        ("fomapan_400_action", 14),
        ("agfa_vista_plus_400", 12),
        ("kodak_bw400cn", 10),
        ("fuji_neopan_400_presto", 10),
        ("fuji_provia_400x", 5),
        ("kodak_portra_800", 6),
        ("fuji_superia_venus_800", 6),
    ),
}

# Cross-ISO "NON-DX MIX" pool favoring slide films, discontinued icons, and museum grails.
_NON_DX_MIX_POOL: tuple[tuple[str, int], ...] = (
    ("fuji_velvia_50", 14),
    ("fuji_provia_100f", 14),
    ("kodak_ektachrome_e100", 14),
    ("fuji_pro_400h", 14),
    ("kodak_portra_800", 10),
    ("ilford_delta_3200", 8),
    ("fuji_acros_100_ii", 8),
    ("kodak_ektar_100", 6),
    ("fuji_superia_xtra_400", 6),
    ("fuji_c200", 6),
    ("fuji_natura_1600", 12),
    ("fuji_provia_400x", 10),
    ("fuji_astia_100f", 10),
    ("fuji_industrial_100", 12),
    ("fuji_neopan_400_presto", 10),
    ("fuji_superia_venus_800", 9),
    ("fuji_velvia_100", 10),
    ("kodak_ektachrome_e100vs", 8),
    ("kodak_plus_x_125", 8),
    ("kodak_bw400cn", 8),
    ("agfa_vista_plus_200", 10),
    ("agfa_vista_plus_400", 8),
    ("konica_centuria_200", 7),
    ("kodak_kodachrome_64", 4),
)


def _shell_asset_exists(shell_dir: Path, shell_id: str) -> bool:
    return (shell_dir / f"{shell_id}.webp").is_file() or (shell_dir / f"{shell_id}.png").is_file()


def discover_available_shell_ids(settings: Settings | None = None) -> frozenset[str]:
    """Return all currently renderable donor shell IDs (19 active + bonus shells present on disk)."""
    available: set[str] = {
        sid for sid, spec in DONOR_SHELL_CATALOG.items() if not spec.is_bonus_asset
    }
    candidate_dirs: list[Path] = []
    if settings is not None and settings.frontend_dist_dir is not None:
        candidate_dirs.append(settings.frontend_dist_dir / "canisters" / "shells")
    candidate_dirs.append(_DEFAULT_PUBLIC_SHELLS_DIR)

    for shell_dir in candidate_dirs:
        if not shell_dir.is_dir():
            continue
        for sid, spec in DONOR_SHELL_CATALOG.items():
            if spec.is_bonus_asset and _shell_asset_exists(shell_dir, sid):
                available.add(sid)
    return frozenset(available)


def _weighted_choice(
    entries: tuple[tuple[str, int], ...],
    allowed: AbstractSet[str],
    rng: random.Random,
) -> str | None:
    filtered = [(sid, w) for sid, w in entries if sid in allowed and w > 0]
    if not filtered:
        return None
    ids = [sid for sid, _ in filtered]
    weights = [w for _, w in filtered]
    return rng.choices(ids, weights=weights, k=1)[0]


def draw_donor_shell(
    source_stock: str,
    available_shell_ids: AbstractSet[str] | None = None,
    rng: random.Random | None = None,
) -> tuple[str, bool]:
    """Draw a donor shell ID and dx_mismatch flag for a respooled stock."""
    allowed = (
        frozenset(available_shell_ids)
        if available_shell_ids is not None
        else discover_available_shell_ids()
    )
    if not allowed:
        allowed = frozenset(
            sid for sid, spec in DONOR_SHELL_CATALOG.items() if not spec.is_bonus_asset
        )
    gen = rng or random.Random()
    is_mix = gen.random() < NON_DX_MIX_PROBABILITY

    if is_mix:
        picked = _weighted_choice(_NON_DX_MIX_POOL, allowed, gen)
        if picked is not None:
            return picked, True

    matched_pool = _ISO_MATCHED_POOLS.get(source_stock, ())
    picked = _weighted_choice(matched_pool, allowed, gen)
    if picked is not None:
        return picked, False

    fallback = sorted(allowed)
    return gen.choice(fallback), True


def sync_roll_donor_shell(
    roll: Roll,
    available_shell_ids: AbstractSet[str] | None = None,
    rng: random.Random | None = None,
) -> bool:
    """Assign/preserve/clear a roll's donor shell based on its locked stock.

    Returns True if any roll column changed.
    """
    if roll.stock_locked and roll.default_stock in RESPOOLED_STOCK_IDS:
        # Anti-reroll-farming: keep the same shell when tweaking EI/Push/AE on the same stock.
        if roll.donor_shell_id and roll.donor_shell_stock == roll.default_stock:
            return False
        shell_id, dx_mismatch = draw_donor_shell(
            roll.default_stock,
            available_shell_ids=available_shell_ids,
            rng=rng,
        )
        roll.donor_shell_id = shell_id
        roll.donor_shell_stock = roll.default_stock
        roll.donor_shell_dx_mismatch = dx_mismatch
        roll.donor_shell_peeled_at = None
        return True

    if (
        roll.donor_shell_id is not None
        or roll.donor_shell_stock is not None
        or roll.donor_shell_dx_mismatch
        or roll.donor_shell_peeled_at is not None
    ):
        roll.donor_shell_id = None
        roll.donor_shell_stock = None
        roll.donor_shell_dx_mismatch = False
        roll.donor_shell_peeled_at = None
        return True

    return False


def backfill_respooled_donor_shells(
    db: Session,
    available_shell_ids: AbstractSet[str] | None = None,
) -> int:
    """Idempotently assign donor shells to historical developed respooled rolls."""
    rolls = db.scalars(
        select(Roll)
        .options(selectinload(Roll.frames))
        .where(
            Roll.stock_locked.is_(True),
            Roll.default_stock.in_(tuple(RESPOOLED_STOCK_IDS)),
            Roll.donor_shell_id.is_(None),
        )
    ).all()
    changed = 0
    for roll in rolls:
        if not roll.frames:
            continue
        if sync_roll_donor_shell(roll, available_shell_ids=available_shell_ids):
            changed += 1
    if changed:
        db.commit()
    return changed


def peel_roll_donor_shell(db: Session, roll: Roll) -> tuple[bool, int]:
    """Idempotently mark a roll's donor shell peeled and record it in the permanent archive.

    Returns (is_first_discovery, total_collected_count_for_shell).
    """
    assert roll.donor_shell_id is not None
    shell_id = roll.donor_shell_id
    source_stock = roll.donor_shell_stock or roll.default_stock

    existing_for_shell = db.scalars(
        select(ShellCollectionRecord.id).where(ShellCollectionRecord.shell_id == shell_id)
    ).all()
    was_unlocked_before = len(existing_for_shell) > 0

    if roll.donor_shell_peeled_at is None:
        roll.donor_shell_peeled_at = utcnow()

    existing_record = db.scalar(
        select(ShellCollectionRecord).where(
            ShellCollectionRecord.roll_id == roll.id,
            ShellCollectionRecord.shell_id == shell_id,
            ShellCollectionRecord.source_stock == source_stock,
        )
    )
    is_first_discovery = False
    if existing_record is None:
        db.add(
            ShellCollectionRecord(
                shell_id=shell_id,
                roll_id=roll.id,
                roll_title=roll.title,
                source_stock=source_stock,
                dx_mismatch=bool(roll.donor_shell_dx_mismatch),
                peeled_at=roll.donor_shell_peeled_at,
            )
        )
        db.flush()
        is_first_discovery = not was_unlocked_before

    total_count = len(
        db.scalars(
            select(ShellCollectionRecord.id).where(ShellCollectionRecord.shell_id == shell_id)
        ).all()
    )
    return is_first_discovery, total_count
