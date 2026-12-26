# 回收原暗盒限定图鉴收集清单（Donor Shell Bonus Catalog）

> **用途**：记录 `gss-film-lab`「分装电影卷回收暗盒开盲盒（Peel-to-Reveal）」彩蛋（`ADR-039` / `ADR-040`）的 **20 枚限定原壳**收集清单、视觉规范与一键归一化入库命令（元数据 SSOT：[`../shared/donor_shells_catalog.json`](../shared/donor_shells_catalog.json)）。
>
> **动态激活机制**：全池共注册 **50 枚原壳**（**30 枚现役商业暗盒复用** + **20 枚盲盒限定绝版/经典壳**）。当前 **`49 / 50` 已上线**（`30` 现役 + `19` 枚限定壳），仅剩 `konica_centuria_200` 1 枚保持休眠（放入归一化图片后零改代码自动激活）。

---

## 一、总览

* **适用分装卷（共 6 款）**：`Vision3 50D (5203)`、`Vision3 200T (5213)`、`Vision3 250D (5207)`、`Vision3 500T (5219)`、`Double-X 5222`、`Aerocolor IV 2460`（由 `shared/stock_catalog.json` 的 `is_respooled` 字段驱动）
* **排除商业原厂卷**：`CineStill 50D`、`CineStill 400D`、`CineStill 800T` 及全部常规零售胶卷
* **已复用现役 30 枚**（直接复用 `/canisters/`，无需重复收集）：
  * Kodak：`Portra 160`、`Portra 400`、`Portra 400NC`、`Portra 400VC`、`Portra 800`、`Ektar 100`、`Kodacolor 100`、`Gold 200`、`Ultramax 400`、`Ektachrome E100`、`Kodachrome 64`、`T-MAX 100`、`Tri-X 400`
  * Fujifilm：`Pro 160NS`、`Pro 400H`、`Reala Ace 100`、`Superia X-TRA 400`、`Superia 1600`、`C200`、`Provia 100F`、`Provia 400X`、`Velvia 50`、`Velvia 100`、`Velvia 100F`、`Astia 100F`、`Acros 100 II`
  * Ilford / Harman：`FP4 Plus`、`HP5 Plus`、`Delta 3200`、`Phoenix 200`

---

## 二、原始素材采集规范（对齐 **`ADR-040`**）

每张待入库原图请满足以下要求，以便与现役 40 枚主暗盒（39 款胶卷 + 未曝光黑盒）保持 **0px 齐平**的撕标叠合效果：

1. **存放目录与命名**：放入 `scratch/ai_shells_raw/<shell_id>.png`（也支持 `.webp` / `.jpg`），文件名必须与下表 `shell_id` 完全一致。
2. **视角与比例**：
   * 严格对齐新版 **`~13.5°` 微俯视比例**（不再使用早期 `20°` 偏瘦长比例）；
   * **无外露片头**（clean cylinder without protruding film leader）；
   * 深炭黑缎面金属顶/底盖、暖香槟/古铜卷边、左侧哑黑植绒 C 型护边。
3. **背景**：**均匀纯白棚拍背景**（兼容自带轻微底部棚拍灰影；`scripts/normalize_canisters.py` 的 `_matte_white_studio_canister()` 会自动执行壁线保护防渗漏、剥离灰影与暖炭暗室边缘包裹，同时兼容旧版深底/中灰图）。
4. **干净表面**：剥除所有外贴纸，保留原厂经典排版（无残胶）。

---

## 三、20 枚盲盒限定原壳 + 4 枚转正现役（`ADR-043` / `ADR-048`）清单

### A. Kodak（6 枚）

| 状态 | `shell_id` | 名称 | DX ISO | 工艺 | 历史状态（Wikipedia） | 建议视觉特征 |
| :-: | :--- | :--- | :-: | :-: | :--- | :--- |
| [x] | `kodak_colorplus_200` | Kodak ColorPlus 200 | 200 | C-41 | 在产 · 分装 5207 头号常见原壳 | 经典柯达黄底、深红黑边饰与简约 `ColorPlus 200` 字样 |
| [x] | `kodak_proimage_100` | Kodak Pro Image 100 | 100 | C-41 | 在产 · 专为温暖潮湿气候设计 | 哑光暖黄与炭黑双段，白字 `PRO IMAGE 100` |
| [x] | `kodak_kodachrome_64` | Kodak Kodachrome 64 | 64 | K-14 | **已停产（2009年6月）** · 已转正为现役胶卷复用 `/canisters/`（`ADR-048`） | 复古深红/琥珀黄/象牙白经典配色，`KODACHROME 64` |
| [x] | `kodak_ektachrome_e100vs` | Kodak Ektachrome E100VS | 100 | E-6 | **已停产（2012）** · 高饱和反转片 | 深钴蓝与暖橙黄竖向分割，`E100VS` |
| [x] | `kodak_plus_x_125` | Kodak Plus-X 125 (PXP) | 125 | B&W | **已停产（1954–2011）** · 经典细腻黑白 | 经典哑黑/黄/象牙白三段，`PLUS-X 125` |
| [x] | `kodak_bw400cn` | Kodak BW400CN | 400 | C-41 | **已停产（2014）** · 染料型 C-41 黑白 | 炭黑与冷银灰主调配琥珀细条，`BW400CN` |

### B. Fujifilm（9 枚）

| 状态 | `shell_id` | 名称 | DX ISO | 工艺 | 历史状态（Wikipedia） | 建议视觉特征 |
| :-: | :--- | :--- | :-: | :-: | :--- | :--- |
| [x] | `fuji_industrial_100` | Fujifilm Industrial 100 (業務用 100) | 100 | C-41 | **已停产** · 日本商用大宗卷 | 朴素深绿与白底，`業務用 100` / `FUJICOLOR 100` |
| [x] | `fuji_superia_200` | Fujifilm Superia 200 | 200 | C-41 | **已停产** · 经典消费负片 | 复古翠绿、米白与暗红条纹，`SUPERIA 200` |
| [x] | `fuji_superia_premium_400` | Fujifilm Superia Premium 400 | 400 | C-41 | 日本市场限定（人像肤色特调） | 经典富士绿配金色/暗红竖条，`PREMIUM 400` |
| [x] | `fuji_superia_venus_800` | Fujifilm Superia Venus 800 | 800 | C-41 | **已停产（2019年12月）** · 日本四感色层高感 | 深蓝紫与翠绿拼接，`VENUS 800` |
| [x] | `fuji_natura_1600` | Fujifilm Natura 1600 | 1600 | C-41 | **已停产（全球 2016 / 日本 2017）** · 传奇夜拍 | 经典暗墨绿/浅米白与金红细节，`NATURA 1600` |
| [x] | `fuji_velvia_100` | Fujichrome Velvia 100 | 100 | E-6 | 在产 · 已转正为现役胶卷复用 `/canisters/`（`ADR-043`） | 森林绿与深洋红/品红双拼，`Velvia 100` |
| [x] | `fuji_provia_400x` | Fujichrome Provia 400X | 400 | E-6 | **已停产（2013）** · 已转正为现役胶卷复用 `/canisters/`（`ADR-048`） | 森林绿、深靛蓝与银白分割，`PROVIA 400X` |
| [x] | `fuji_astia_100f` | Fujichrome Astia 100F | 100 | E-6 | **已停产（2012年3月）** · 已转正为现役胶卷复用 `/canisters/`（`ADR-048`） | 森林绿与柔和紫灰双拼，`ASTIA 100F` |
| [x] | `fuji_neopan_400_presto` | Fujifilm Neopan 400 Presto | 400 | B&W | **已停产（2013）** · 传奇黑白街拍卷 | 炭黑与冷银灰经典双色，`NEOPAN 400 PRESTO` |

### C. Agfa / Ilford / Konica / Foma / Lomography（9 枚）

| 状态 | `shell_id` | 名称 | DX ISO | 工艺 | 历史状态（Wikipedia） | 建议视觉特征 |
| :-: | :--- | :--- | :-: | :-: | :--- | :--- |
| [x] | `agfa_vista_plus_200` | AgfaPhoto Vista Plus 200 | 200 | C-41 | **已停产（2018）** · 富士代工红白经典 | 暖朱红与象牙白经典大色块，`VISTA 200` |
| [x] | `agfa_vista_plus_400` | AgfaPhoto Vista Plus 400 | 400 | C-41 | **已停产（2018）** · 高感红白壳 | 暖朱红、深炭灰与白条，`VISTA 400` |
| [x] | `ilford_xp2_super_400` | Ilford XP2 Super 400 | 400 | C-41 | 在产 · 染料型 C-41 黑白 | 哑光灰白底配经典深青紫/靛蓝边饰，`XP2 SUPER` |
| [x] | `ilford_pan_f_plus_50` | Ilford Pan F Plus 50 | 50 | B&W | 在产 · 超细颗粒低感黑白 | 灰白底配暗砖红竖带，`PAN F PLUS` |
| [ ] | `konica_centuria_200` | Konica Centuria 200 | 200 | C-41 | **已停产（2006年3月）** · 柯尼卡退出胶片前绝唱 | 复古钴蓝、象牙白与暖红细条，`CENTURIA 200` |
| [x] | `fomapan_400_action` | Fomapan 400 Action | 400 | B&W | 在产 · 捷克百年厂 Foma Bohemia（1921） | 经典暗炭黑配复古橙/琥珀条，`FOMAPAN 400` |
| [x] | `lomo_color_100` | Lomography Color Negative 100 | 100 | C-41 | 在产 · `ADR-048` 新增限定壳 | 哑光黑底白字极简排版，`100` |
| [x] | `lomo_color_400` | Lomography Color Negative 400 | 400 | C-41 | 在产 · `ADR-048` 新增限定壳 | 深炭灰白字极简排版，`400` |
| [x] | `lomo_color_800` | Lomography Color Negative 800 | 800 | C-41 | 在产 · `ADR-048` 新增限定壳 | 曜石黑底白字极简排版，`800` |

---

## 四、归一化入库与自动激活步骤

```bash
# 1. 对白底棚拍原图一键无损抠底、高度归一化、y_bot=807 0px 齐平并导出 660x840 / 160x204
.venv/bin/python scripts/normalize_canisters.py \
  --shells \
  --body-height-ratio 0.85 \
  --tone-normalize \
  --review-out scratch/donor_shells_review.png

# 2. 目视检查验收拼图 scratch/donor_shells_review.png（白标签无渗漏、无灰边、0px 底边齐平）

# 3. 校验 SSOT 与静态资产一致性
.venv/bin/python scripts/validate_catalog_sync.py

# 4. 构建前端（后端运行时会自动探测磁盘文件并激活新原壳）
cd frontend && npm run build
```
