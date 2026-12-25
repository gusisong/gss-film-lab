# 回收原暗盒限定图鉴收集清单（Donor Shell Bonus Catalog）

> **用途**：记录 `gss-film-lab`「分装电影卷回收暗盒开盲盒（Peel-to-Reveal）」彩蛋（`ADR-039`）的 **21 枚限定原壳**收集清单、视觉规范与一键归一化入库命令。
>
> **动态激活机制**：本功能现已通过复用仓库现有的 **19 枚商业原壳**完整跑通。以下 **21 枚限定原壳**已在前后端图鉴与概率引擎中预注册完毕——**未放入图片前自动保持休眠（不会抽出、不会出现裂图）**；你后续可以分批或一次性收集齐任意数量的原图，运行一次归一化命令即可自动激活对应暗盒。

---

## 一、总览

* **适用分装卷（共 6 款）**：`Vision3 50D (5203)`、`Vision3 200T (5213)`、`Vision3 250D (5207)`、`Vision3 500T (5219)`、`Double-X 5222`、`Aerocolor IV 2460`
* **排除商业原厂卷**：`CineStill 400D`、`CineStill 800T` 及全部常规零售胶卷
* **原壳总池**：`20` 枚现役复用暗盒（含已入库的 `Velvia 100`）+ **`8` 枚已激活盲盒限定暗盒** = **`28 / 40` 已上线**（其余 `12` 枚保持休眠待补齐）
* **已复用现役 20 枚**（无需重复收集）：
  * Kodak：`Portra 160`、`Portra 400`、`Portra 800`、`Ektar 100`、`Gold 200`、`Ultramax 400`、`Ektachrome E100`、`T-MAX 100`、`Tri-X 400`
  * Fujifilm：`Pro 400H`、`Superia X-TRA 400`、`C200`、`Provia 100F`、`Velvia 50`、`Velvia 100`、`Acros 100 II`
  * Ilford / Harman：`FP4 Plus`、`HP5 Plus`、`Delta 3200`、`Phoenix 200`

---

## 二、原始素材采集规范（对齐 `ADR-015 v4`）

每张待入库原图请尽量满足以下要求，以便与现役 28 枚暗盒保持 **1px 严丝合缝**的撕标叠合效果：

1. **存放目录与命名**：放入 `scratch/ai_shells_raw/<shell_id>.png`（也支持 `.webp` / `.jpg`），文件名必须与下表 `shell_id` 完全一致。
2. **视角与造型**：
   * 约 **18°–20° 微俯视视角**（与现有 28 枚暗盒一致）；
   * **无外露片头**（clean cylinder without protruding film leader）；
   * 深炭黑缎面金属顶/底盖、暖香槟/古铜卷边、左侧哑黑植绒 C 型护边。
3. **背景**：纯净 `#0D0D0F` 深炭黑底，或均匀中性灰棚拍背景（`normalize_canisters.py` 会自动去底与暗室边缘收边）。
4. **干净表面**：剥除所有外贴纸，保留原厂经典排版（无残胶）。

---

## 三、21 枚盲盒限定原壳收集清单（Wikipedia 核验资料）

### A. Kodak（6 枚）

| 状态 | `shell_id` | 名称 | DX ISO | 工艺 | 历史状态（Wikipedia） | 建议视觉特征 |
| :-: | :--- | :--- | :-: | :-: | :--- | :--- |
| [x] | `kodak_colorplus_200` | Kodak ColorPlus 200 | 200 | C-41 | 在产 · 分装 5207 头号常见原壳 | 经典柯达黄底、深红黑边饰与简约 `ColorPlus 200` 字样 |
| [ ] | `kodak_proimage_100` | Kodak Pro Image 100 | 100 | C-41 | 在产 · 专为温暖潮湿气候设计 | 哑光暖黄与炭黑双段，白字 `PRO IMAGE 100` |
| [x] | `kodak_kodachrome_64` | Kodak Kodachrome 64 | 64 | K-14 | **已停产（2009年6月）** · 博物馆级彩蛋 | 复古深红/琥珀黄/象牙白经典配色，`KODACHROME 64` |
| [ ] | `kodak_ektachrome_e100vs` | Kodak Ektachrome E100VS | 100 | E-6 | **已停产（2012）** · 高饱和反转片 | 深钴蓝与暖橙黄竖向分割，`E100VS` |
| [ ] | `kodak_plus_x_125` | Kodak Plus-X 125 (PXP) | 125 | B&W | **已停产（1954–2011）** · 经典细腻黑白 | 经典哑黑/黄/象牙白三段，`PLUS-X 125` |
| [ ] | `kodak_bw400cn` | Kodak BW400CN | 400 | C-41 | **已停产（2014）** · 染料型 C-41 黑白 | 炭黑与冷银灰主调配琥珀细条，`BW400CN` |

### B. Fujifilm（9 枚）

| 状态 | `shell_id` | 名称 | DX ISO | 工艺 | 历史状态（Wikipedia） | 建议视觉特征 |
| :-: | :--- | :--- | :-: | :-: | :--- | :--- |
| [x] | `fuji_industrial_100` | Fujifilm Industrial 100 (業務用 100) | 100 | C-41 | **已停产** · 日本商用大宗卷 | 朴素深绿与白底，`業務用 100` / `FUJICOLOR 100` |
| [ ] | `fuji_superia_200` | Fujifilm Superia 200 | 200 | C-41 | **已停产** · 经典消费负片 | 复古翠绿、米白与暗红条纹，`SUPERIA 200` |
| [x] | `fuji_superia_premium_400` | Fujifilm Superia Premium 400 | 400 | C-41 | 日本市场限定（人像肤色特调） | 经典富士绿配金色/暗红竖条，`PREMIUM 400` |
| [ ] | `fuji_superia_venus_800` | Fujifilm Superia Venus 800 | 800 | C-41 | **已停产（2019年12月）** · 日本四感色层高感 | 深蓝紫与翠绿拼接，`VENUS 800` |
| [x] | `fuji_natura_1600` | Fujifilm Natura 1600 | 1600 | C-41 | **已停产（全球 2016 / 日本 2017）** · 传奇夜拍 | 经典暗墨绿/浅米白与金红细节，`NATURA 1600` |
| [x] | `fuji_velvia_100` | Fujichrome Velvia 100 | 100 | E-6 | 经典高饱和反转片（已作为现役胶卷入库复用 `/canisters/`） | 森林绿与深洋红/品红双拼，`Velvia 100` |
| [x] | `fuji_provia_400x` | Fujichrome Provia 400X | 400 | E-6 | **已停产（2013）** · 高速反转片绝唱 | 森林绿、深靛蓝与银白分割，`PROVIA 400X` |
| [ ] | `fuji_astia_100f` | Fujichrome Astia 100F | 100 | E-6 | **已停产（2012年3月）** · 柔和肤色反转片 | 森林绿与柔和紫灰双拼，`ASTIA 100F` |
| [x] | `fuji_neopan_400_presto` | Fujifilm Neopan 400 Presto | 400 | B&W | **已停产（2013）** · 传奇黑白街拍卷 | 炭黑与冷银灰经典双色，`NEOPAN 400 PRESTO` |

### C. Agfa / Ilford / Konica / Foma（6 枚）

| 状态 | `shell_id` | 名称 | DX ISO | 工艺 | 历史状态（Wikipedia） | 建议视觉特征 |
| :-: | :--- | :--- | :-: | :-: | :--- | :--- |
| [x] | `agfa_vista_plus_200` | AgfaPhoto Vista Plus 200 | 200 | C-41 | **已停产（2018）** · 富士代工红白经典 | 暖朱红与象牙白经典大色块，`VISTA 200` |
| [ ] | `agfa_vista_plus_400` | AgfaPhoto Vista Plus 400 | 400 | C-41 | **已停产（2018）** · 高感红白壳 | 暖朱红、深炭灰与白条，`VISTA 400` |
| [ ] | `ilford_xp2_super_400` | Ilford XP2 Super 400 | 400 | C-41 | 在产 · 染料型 C-41 黑白 | 哑光灰白底配经典深青紫/靛蓝边饰，`XP2 SUPER` |
| [ ] | `ilford_pan_f_plus_50` | Ilford Pan F Plus 50 | 50 | B&W | 在产 · 超细颗粒低感黑白 | 灰白底配暗砖红竖带，`PAN F PLUS` |
| [ ] | `konica_centuria_200` | Konica Centuria 200 | 200 | C-41 | **已停产（2006年3月）** · 柯尼卡退出胶片前绝唱 | 复古钴蓝、象牙白与暖红细条，`CENTURIA 200` |
| [ ] | `fomapan_400_action` | Fomapan 400 Action | 400 | B&W | 在产 · 捷克百年厂 Foma Bohemia（1921） | 经典暗炭黑配复古橙/琥珀条，`FOMAPAN 400` |

---

## 四、归一化入库与自动激活步骤

每当你收集好一批（或全部 21 张）原图并放入 `scratch/ai_shells_raw/` 后，只需执行：

```bash
# 1. 一键自动抠底、高度归一化、0px 齐平并输出 660x840 与 160x204 缩略图
.venv/bin/python scripts/normalize_canisters.py \
  --shells \
  --body-height-ratio 0.85 \
  --tone-normalize \
  --review-out scratch/donor_shells_review.png

# 2. 目视检查验收拼图 scratch/donor_shells_review.png（无灰边、无锯齿、底边齐平）

# 3. 确认产物已导出到：
#    frontend/public/canisters/shells/<shell_id>.{png,webp}
#    frontend/public/canisters/shells/thumbs/<shell_id>.webp

# 4. 重新构建并部署前端即可自动激活（后端会自动探测磁盘文件并开启随机抽取）
cd frontend && npm run build
```

> **提示**：你也可以直接把原始图片交给我，我来帮你完成抠图质检、归一化、更新本清单的 `[x]` 勾选状态与提交入库。
