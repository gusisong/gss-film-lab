# GSS Film Lab — 在编胶卷物理基线审计与标定归档（现行 **39 款** · `v0.20.0`）

> **现行生效基线（SSOT）**：**`house_calibration.json = 0.20.0-upstream-weak-halation`** · **`WORKER_VERSION = 0.16.0`** · **`shared/stock_catalog.json`（39 + 1 款）**。
> **阅读提示**：以下 **§0 现行速查**反映当前生产真实参数；**§1–§16** 为从 Stage 2F 27 款起始审计到 Stage 3C 的完整不可变标定历史记录。
> **上游锁定版本**：`noahhaasis/negs` commit `91bf26d8420ce77f8a6cd957af82519fdc088b91`（快照见 [`references/negs_91bf26d8_baseline_snapshot.json`](./references/negs_91bf26d8_baseline_snapshot.json)）。

---

## 0. 现行 39 款生效参数速查（`v0.20.0`）

* **入口曝光、测光策略与 `EI` 规则（`ADR-037` / `ADR-038` / `ADR-048` / `ADR-053` / `ADR-055`）**：
  * 全 39 款默认测光策略升级为 **`matrix`（5×5 余弦矩阵测光）**；
  * `AUTO METER = ON`（新卷默认）：负片 31 款统一 `ae_prep_exposure_ev = +0.45 EV`；E-6 / K-14 正片 8 款独立设为 **`-0.05 EV`** 并跳过分卷 offset；
  * `AUTO METER = OFF`（历史旧卷）：负片 `+0.85 EV`（富士 C-41 6 卷 `+1.00 EV`，`500T / 200T / 800T` `+1.10 EV`），E-6 / K-14 **`+0.20 EV`**；
  * E-6 / K-14 原生 `negs` D50 灯箱后级影调：`post = {brightness: 24, contrast: 10, whites: 18, blacks: -2, saturation: 0}`（显影后保色相提亮，防染料漂白）；
  * 全局 `exposure_rating_print_lift_ev = 0.0`（纯暗部趾部/肩部高光柔压）。
* **白平衡分治（`ADR-038`）**：仅 `cinestill_800t`、`kodak_vision3_500t`、`kodak_vision3_200t` 默认 `2850K tungsten`，其余 36 卷维持 `as_shot`。
* **相纸配对**：E-6 / K-14（8 卷）`SCAN_FILM`；富士 C-41（6 卷）`fujifilm_crystal_archive_typeii`；`Vision3 50D / 250D` `kodak_2383`；其余 C-41、`CineStill 50D/400D/800T`、`Vision3 200T/500T` 统一 `kodak_portra_endura`（三款 T 卷开启 `black_correction=true`）；B&W（7 卷）`ilford_mgrc_deluxe_grade2`。
* **颗粒、散射与光晕（`ADR-055` / `ADR-056`）**：全局 `scatter_amount = 0.30`、`scatter_spatial_scale = 1.0`、`grain.blur = 0.89`、`mult_usm_amount = 1.5`、`scanner.unsharp_mask = [0.7, 0.45]`；`cinestill_800t` 切换至官方 `kodak_vision3_500t`（5219）底座并启用方案 `C3` `boost_highlights` 锐利红晕（`base_gamma = 1.15`）；背反射光晕共 **16 款开启 `halation_amount = 1.0`**——含 3 款无碳层电影卷（`cinestill_50d / 400d / 800t`）与全部 **13 款上游 `antihalation = "weak"` 胶卷**（`harman_phoenix_200`、`kodak_aerocolor_iv_2460`、`fuji_velvia_50`、`fuji_astia_100f`、`kodak_kodachrome_64`、`kodak_kodacolor_100`、`kodak_gold_200`、`kodak_ultramax_400`、`fuji_pro_160ns`、`fuji_reala_ace`、`fuji_superia_xtra_400`、`fuji_superia_1600`、`fuji_c200`），其余 **23 款上游 `strong` 档胶卷维持 `0.0`**；`print` `CNR = 65.0` 仅对 7 款非对称电影卷开启，其余 32 卷 `0.0`（`contact` 全系 `0.0`）。

---

## 1. 上游依赖锁定与 27 款起始胶卷数据血统

`gss-film-lab` 在编共计 **27 款胶卷**（E-6 反转片 3 款 + C-41 彩负 11 款 + 电影/去碳层电影卷 6 款 + 黑白银盐 7 款），底层全部调用 `noahhaasis/negs`（Rust 重写的物理光谱渲染管线 `spektrafilm-cli`）。经逐一核查 `data/profiles/*.json` 的 `metadata` 与 `data/CHANGELOG.txt`，27 款胶卷的真实数据来源分为三类：

1. **原生 `spektrafilm`（16 款 · 均源自官方技术手册/实测光谱数据，`manufacturer_data: true`）**：
   - E-6（2 款）：`fuji_provia_100f`、`kodak_ektachrome_e100`
   - C-41（9 款）：`kodak_portra_160`、`kodak_portra_400`、`kodak_portra_800`、`kodak_ektar_100`、`kodak_gold_200`、`kodak_ultramax_400`、`fuji_pro_400h`、`fuji_superia_xtra_400`、`fuji_c200`
   - 电影（4 款）：`kodak_vision3_50d`、`kodak_vision3_250d`、`kodak_vision3_200t`、`kodak_vision3_500t`
   - 黑白（1 款）：`kodak_double_x_5222`（`kodak_doublex`）
2. **经 `Fotufilm` 移植或 `negs` 自建并核对官方手册（8 款，`manufacturer_data: true`, `approximate: false`）**：
   - E-6（1 款）：`fuji_velvia_50`（Fotufilm 移植，官方手册曲线）
   - C-41（1 款）：`kodak_aerocolor_iv_2460`（Fotufilm 移植，官方 Kodak AS-2652 手册）
   - 黑白（6 款）：`ilford_fp4_plus`、`ilford_hp5_plus`、`ilford_delta_3200`、`kodak_tmax_100`（Kodak F-4016）、`fuji_acros_100_ii`（Fujifilm AF3-0259E）、`kodak_trix_400`（`negs` 依据 Kodak F-4017 自建 `kodak_trix400_d76_8min`）
3. **无官方手册、由实拍样张反推建模（3 款，`manufacturer_data: false`）**：
   - `harman_phoenix_200`（`approximate: true`）
   - `cinestill_400d`（`approximate: true`）
   - `cinestill_800t`（`approximate: false`，颗粒/部分参数借用 Vision3 500T）

---

## 2. Stage 2F 标定前 `gss-film-lab` vs `negs` 原生默认配置逐项审计

对照 `modal_worker/pipeline.py`、`modal_worker/profiles/house_calibration.json`（`0.6.0-stage0-negs-as-shot`）与 `negs` 原生默认配置（`data/sidecar-defaults/v3.json`、`crates/spektrafilm-core/src/params.rs`、`pipeline.rs`）：

| 物理模块 | `negs` 原生默认行为 | Stage 2F 之前我方实际传参 | 审计结论与物理影响 |
|---|---|---|---|
| **光晕 & 乳剂散射** (`film_render.halation`) | **`active: true`**；同时执行 Pass 1 乳剂内光学散射（`scatter_amount: 1.0`, `scatter_core_um: [2.2, 2.0, 1.6]`, `scatter_tail_um: [9.3, 9.7, 9.1]`）与 Pass 2 背反射光晕（按 `(use, antihalation)` 分三档） | `negative_defaults` 与 `positive_defaults` 均硬编码 **`"halation": {"active": false}`** | 🔴 **严重偏离**：不仅阉割了 CineStill 400D/800T 与 Phoenix 200 的真实无/弱防光晕红晕，还一并关闭了全部 27 款胶卷的乳剂内部光学散射（MTF 光学柔化），加剧“数码锐利感”。 |
| **迫冲颗粒表** (`stock_rms_granularity`) | `NORMAL` 留空由 `grain.toml` 解析；支持电影卷**三通道非对称颗粒**（如 Vision3 250D `[10, 11, 18]`、500T `[9, 13, 30]`）与黑白高 RMS（`7–19`） | `NORMAL` 正常继承 `grain.toml`；但 **`PUSH +1/+2` 时读取 `house_calibration.json` 标量表强行覆盖 `[s, s, s]`** | 🔴 **严重 Bug（颗粒倒挂）**：旧表沿用低估标量，导致 `PUSH +1`（×1.25）后 Tri-X 400（`17 → 8.125`）、HP5（`16 → 8.125`）、Delta 3200（`19 → 10.625`）、Vision3 250D（`[10,11,18] → [5,5,5]`）、500T/800T（`[9,13,30] → [6.25,6.25,6.25]`）**迫冲颗粒反而比正常冲洗细 2–5 倍**。 |
| **相纸配对** (`--paper`) | 读取胶卷 `info.target_print`（26/27 有定义，`Double-X` 无） | 26/27 与 `target_print` 一致；`Double-X` 配 `ilford_mgrc_deluxe_grade2`（`negs` 黑白电影印片为 `kodak_2302`） | 🟡 **解释了 Fuji Pro 400H 口味偏重**：`fujifilm_crystal_archive_typeii` 中调斜率（`gamma_rgb = [2.41, 2.06, 2.07]`）比 `kodak_portra_endura`（`[2.09, 1.73, 1.79]`）**陡峭约 16–19%**，而 Pro 400H 底片自身斜率仅 `[0.48, 0.47, 0.58]`（比 Portra 400 更柔和）。 |
| **相机曝光 & 放大机补偿** | `camera.auto_exposure: true`；`enlarger.print_exposure_compensation: true` + `normalize_print_exposure: true` | `camera.auto_exposure: false`（ADR-006 锁定保留 Leica M10 手动曝光）；放大机两项保持 `true` | 🟡 **物理正确但影响预期**：两项补偿全开时，卷级 `EI (+2/3 / +1 EV)` 会把高光/暗部拉入肩部或线性区，但放大机自动测光会把中灰亮度拉回同一中灰基准；单帧明暗由放大机 `exposure_ev`（`2 ** (-ev)`）控制。 |
| **DIR 偶联剂 & 片基** | `dir_couplers.active: true`，自动加载 `couplers.toml`（含 11 款陡曲线缩放防折叠） | 未覆盖，100% 透传 `negs` 原生 | ✅ **完全一致**。 |
| **眩光 / 白场 / LUT** | `glare.active: true` (`3%`)；`scanner.white_correction: false`；`use_enlarger_lut: false` / `use_scanner_lut: false` | 反转片关 `glare`、开 `white_correction: true`；全卷开 `use_luts: true`（`17³` LUT）；负片保留 `print_render.glare` | 🟡 **待矩阵校验**：`white_correction: true` 会把暗调反转片最亮点强行拉到 0.98；`17³` LUT 加速渲染但对高饱和色调的精度需与全光谱对比。 |

---

## 3. 全部 27 款胶卷参数与官方手册交叉检验总表

> **说明**：`negs` `RMS` 为 ISO 6328 弥散颗粒度（48 µm 孔径、净密度 D=1.0 时 $\sigma_D \times 1000$）。现代 Kodak 静态彩负（Portra/Ektar）官方手册仅发布 **Print Grain Index (PGI)**（8×10" 放印目视指数，25 为刚可见阈值，每差 4 为 1 个 JND），官方声明不能直接与 RMS 线性换算。`Gamma (RGB)` 为基于 `density_curves` `log_exposure ∈ [-0.6, +0.6]` 区间测算的中调斜率（反转片为负斜率）。

### 3.1 E-6 彩色反转片（3 款 · `--scan-film` 直接透射扫描）

| Stock ID | 血统 | 防光晕 | `negs` Gamma (RGB) | `negs` Dmax | `negs` RMS | Stage 2F 前 `hc` RMS | 官方手册对照与交叉判断 |
|---|---|---|---|---|---|---|---|
| `fuji_provia_100f` | 原生（官方） | `strong` | `[-1.03, -0.98, -0.82]` | `[2.55, 2.55, 2.07]` | `[8.0, 8.0, 8.0]` | `8.0` | ✅ 富士官方手册 RMS **8**、中性线性色调，高度吻合。 |
| `kodak_ektachrome_e100` | 原生（官方） | `strong` | `[-0.93, -0.99, -0.95]` | `[2.51, 2.80, 2.81]` | `[8.0, 8.0, 8.0]` | `8.0` | ✅ 柯达 E-4000 手册 RMS **8**、低反差高宽容反转片，高度吻合。 |
| `fuji_velvia_50` | 移植（官方） | `weak` | `[-1.25, -1.05, -1.11]` | `[3.25, 3.73, 3.61]` | `[9.0, 9.0, 9.0]` | `9.0` | ✅ 富士官方手册 RMS **9**、高反差高饱和（`couplers.toml` 已做 `0.696×` 防折叠缩放），高度吻合。 |

### 3.2 C-41 彩色负片（11 款）

| Stock ID | 血统 | 默认相纸 | 防光晕 | `negs` Gamma (RGB) | `negs` RMS | Stage 2F 前 `hc` | 官方手册对照与交叉判断 |
|---|---|---|---|---|---|---|---|
| `kodak_portra_160` | 原生（官方） | `kodak_portra_endura` | `strong` | `[0.54, 0.49, 0.55]` | `[3.5, 3.5, 3.5]` | `3.5` | 🟡 官方 PGI **~9**（极细），低反差自然肤色；24MP 颗粒极微弱。 |
| `kodak_portra_400` | 原生（官方） | `kodak_portra_endura` | `strong` | `[0.53, 0.49, 0.57]` | `[4.5, 4.5, 4.5]` | `4.5` | 🟡 官方 PGI **~14**（细腻 T-Grain），曲线极佳；24MP 颗粒偏轻。 |
| `kodak_portra_800` | 原生（官方） | `kodak_portra_endura` | `strong` | `[0.52, 0.48, 0.53]` | `[6.0, 6.0, 6.0]` | `5.5` ⚠️ | 🟡 官方 PGI **~18**（高感可控颗粒）；旧 `hc` 5.5 偏低。 |
| `kodak_ektar_100` | 原生（官方） | `kodak_portra_endura` | `strong` | `[0.61, 0.53, 0.59]` | `[4.0, 4.0, 4.0]` | `4.0` | ✅ 官方 PGI **~8**（全系最细之一）、高反差高饱和（注：`negs` 4.0 略高于 Portra 160 的 3.5）。 |
| `kodak_gold_200` | 原生（官方） | `kodak_portra_endura` | `weak` | `[0.54, 0.50, 0.57]` | `[5.0, 5.0, 5.0]` | `4.5` ⚠️ | 🟡 经典暖调消费卷；旧 `hc` 4.5 偏低。 |
| `kodak_ultramax_400` | 原生（官方） | `kodak_portra_endura` | `weak` | `[0.51, 0.48, 0.53]` | `[6.0, 6.0, 6.0]` | `5.2` ⚠️ | 🟡 消费级 400 度卷；旧 `hc` 5.2 偏低；24MP 下 6.0 仍较干净。 |
| `kodak_aerocolor_iv_2460` | 移植（AS-2652） | `kodak_portra_endura` | `weak` | `[0.50, 0.46, 0.62]` | `[8.5, 8.5, 8.5]` | `3.2` 🔴 | ✅ `negs` 8.5 严格吻合 Kodak AS-2652（C-41 3:15 显影 RMS **8.5**）；🔴 旧 `hc` `3.2` 严重错误；透明 Estar 片基有轻微漏光晕特性。 |
| `fuji_pro_400h` | 原生（官方） | `fujifilm_crystal_archive_typeii` | `strong` | `[0.48, 0.47, 0.58]` | `[4.0, 4.0, 4.0]` | `4.5` ⚠️ | 🟡 富士官方 RMS **4**、底片极其柔和（0.48）；**反差偏硬源自配对相纸过陡**，须矩阵对比 `kodak_portra_endura`。 |
| `fuji_superia_xtra_400` | 原生（官方） | `fujifilm_crystal_archive_typeii` | `weak` | `[0.57, 0.58, 0.74]` | `[4.0, 4.0, 4.0]` | `5.0` ⚠️ | 🟡 富士官方 RMS **4**，蓝层陡峭（`0.74`，冷绿阴影）；配富士相纸偏硬。 |
| `fuji_c200` | 原生（官方） | `fujifilm_crystal_archive_typeii` | `weak` | `[0.54, 0.55, 0.68]` | `[4.0, 4.0, 4.0]` | `4.5` ⚠️ | 🟡 富士官方 RMS **4**，消费级高反差色彩。 |
| `harman_phoenix_200` | 移植（**样张反推**） | `kodak_portra_endura` | `weak` | `[1.08, 1.15, 1.25]` | `[9.5, 9.5, 9.5]` | `6.0` 🔴 | 🟡 高反差（gamma > 1.0）与明显颗粒（9.5）非常传神；🔴 需启用 `halation` 还原其无防碳层高光红/橙晕，并修正 `hc`。 |

### 3.3 电影卷 & 去碳层电影卷（6 款）

| Stock ID | 血统 | 默认相纸 | 防光晕 | `negs` Gamma (RGB) | `negs` RMS | Stage 2F 前 `hc` | 官方手册对照与交叉判断 |
|---|---|---|---|---|---|---|---|
| `cinestill_400d` | 移植（**样张反推**） | `kodak_portra_endura` | **`no`** | `[0.48, 0.56, 0.54]` | **`[4.0, 4.0, 4.0]`** 🔴 | `4.5` | 🔴 **双重失真**：① 必须开启 `halation` 还原去碳层招牌红晕；② `negs` 给 `[4,4,4]` 远细于同源 Vision3 250D（`[10,11,18]`），导致实测成片几乎无颗粒。 |
| `cinestill_800t` | 移植（**无手册**） | `kodak_portra_endura` | **`no`** | `[0.47, 0.57, 0.55]` | `[9.0, 13.0, 30.0]` | `5.0` 🔴 | 🟡 `negs` 正确沿用 Vision3 500T 三通道颗粒与 `BB3200`；🔴 必须开启 `halation` 还原去碳层红晕，并修复 `hc` 迫冲倒挂。 |
| `kodak_vision3_50d` | 原生（官方） | `kodak_2383` | `strong` | `[0.45, 0.46, 0.52]` | `[7.0, 7.0, 12.0]` | `3.0` 🔴 | ✅ 电影级极细低反差，配 2383 正宗；🔴 修复 `hc` 倒挂。 |
| `kodak_vision3_250d` | 原生（官方） | `kodak_2383` | `strong` | `[0.46, 0.44, 0.51]` | `[10.0, 11.0, 18.0]` | `4.0` 🔴 | ✅ 1:1 真实颗粒与电影色彩俱佳；🔴 修复 `hc` 倒挂。 |
| `kodak_vision3_200t` | 原生（官方） | `kodak_2383` | `strong` | `[0.46, 0.42, 0.50]` | `[7.0, 8.0, 17.0]` | `3.8` 🔴 | ✅ 吻合柯达官方“200T 拥有 100 速胶片颗粒结构”；🔴 修复 `hc` 倒挂。 |
| `kodak_vision3_500t` | 原生（官方） | `kodak_2383` | `strong` | `[0.47, 0.40, 0.52]` | `[9.0, 13.0, 30.0]` | `5.0` 🔴 | ✅ 高感电影颗粒（蓝层 30 还原暗部彩色颗粒）；🔴 修复 `hc` 倒挂。 |

### 3.4 黑白银盐负片（7 款）

| Stock ID | 血统 | 默认相纸 | 防光晕 | `negs` 默认显影时间 | `negs` RMS | Stage 2F 前 `hc` | 官方手册对照与交叉判断 |
|---|---|---|---|---|---|---|---|
| `ilford_fp4_plus` | 移植（官方核对） | `ilford_mgrc_deluxe_grade2` | `strong` | `[6, 8, 9]` | `[10.0]` | `4.5` 🔴 | ✅ 吻合官方/电影同源 RMS **10**；🔴 修复 `hc` 倒挂。 |
| `ilford_hp5_plus` | 移植（官方核对） | `ilford_mgrc_deluxe_grade2` | `strong` | `[6.5, 9.5, 14]` | `[16.0]` | `6.5` 🔴 | ✅ 吻合官方经典立方银盐 RMS **16**；🔴 修复 `hc` 倒挂。 |
| `ilford_delta_3200` | 移植（官方核对） | `ilford_mgrc_deluxe_grade2` | `strong` | `[7, 9, 12, 16]` | `[19.0]` | `8.5` 🔴 | ✅ 全系最粗黑白核壳晶粒（19）；🔴 修复 `hc` 倒挂。 |
| `kodak_tmax_100` | 移植（F-4016） | `ilford_mgrc_deluxe_grade2` | `strong` | `[6.0, 7.5]` | `[8.0]` | `4.0` 🔴 | ✅ 吻合 Kodak F-4016 官方 RMS **8**（超细 T-Grain）；🔴 修复 `hc` 倒挂。 |
| `kodak_trix_400` | `negs` 自建（F-4017） | `ilford_mgrc_deluxe_grade2` | `strong` | `[8]` (D-76) | `[17.0]` | `6.5` 🔴 | ✅ 吻合 Kodak F-4017 官方 RMS **17**；🔴 修复 `hc` 倒挂。 |
| `kodak_double_x_5222` | 原生（官方） | `ilford_mgrc_deluxe_grade2` (`negs`: 无) | `strong` | `[4, 5, 6.5, 9, 12]` | `[14.0]` | `6.0` 🔴 | ✅ 吻合柯达 5222 官方 RMS **14**；可对比 `kodak_2302` 电影黑白正片；🔴 修复 `hc` 倒挂。 |
| `fuji_acros_100_ii` | 移植（AF3-0259E） | `ilford_mgrc_deluxe_grade2` | `strong` | `[4, 7, 10]` | `[7.0]` | `3.5` 🔴 | ✅ 吻合富士 AF3-0259E 官方 RMS **7**（全系最细黑白）；🔴 修复 `hc` 倒挂。 |

---

## 4. `negs` 全部 11 款相纸 Profile 实测光学曲线对比

| Paper ID | 类型 | 中调斜率 `gamma_rgb`（`[-0.4, +0.4]`） | `dmax` (RGB) | 物理特性定位 |
|---|---|---|---|---|
| `kodak_portra_endura` | 彩色相纸 | `[2.09, 1.73, 1.79]` | `[2.46, 2.07, 1.82]` | **柔和低反差人像/日常通用相纸**（默认基准） |
| `kodak_ektacolor_edge` | 彩色相纸 | `[2.19, 1.88, 1.84]` | `[2.42, 1.94, 1.77]` | 中等反差消费冲印相纸，微高于 Portra Endura |
| `kodak_supra_endura` | 彩色相纸 | `[2.46, 1.87, 2.01]` | `[2.48, 2.01, 1.93]` | 红/蓝反差增强型 |
| `kodak_endura_premier` | 彩色相纸 | `[2.52, 2.03, 2.18]` | `[2.43, 1.89, 1.91]` | 现代高反差高饱和商业相纸 |
| `kodak_ultra_endura` | 彩色相纸 | `[2.19, 1.50, 2.19]` | `[2.51, 1.52, 2.02]` | 高饱和商业相纸（绿通道较特殊） |
| `fujifilm_crystal_archive_typeii` | 彩色相纸 | `[2.41, 2.06, 2.07]` | `[2.43, 2.20, 1.96]` | **反差明显偏陡（比 Portra Endura 陡 16–19%）**，导致富士负片直出偏硬偏浓 |
| `agfa_print_cp30` | 彩色相纸 | `[2.38, 1.79, 1.78]` | `[3.60, 3.10, 2.82]` | 极高 Dmax 深黑阶调 |
| `kodak_2383` | 电影印片正片 | `[2.36, 1.97, 1.85]` | `[3.38, 3.47, 3.20]` | Vision3 电影卷标准高密度印片正片 |
| `kodak_2393` | 电影印片正片 | `[2.39, 1.92, 1.87]` | `[4.36, 4.58, 4.38]` | 超高密度电影正片 |
| `kodak_2302` | 黑白电影正片 | `[1.44, 1.64, 1.78]` | `[3.51, 3.91, 4.61]` | 电影黑白印片（适合 `Double-X 5222` 对比） |
| `ilford_mgrc_deluxe_grade2` | 黑白 RC 相纸 | `[2.12]` | `[2.04]` | 标准 2 号反差黑白 RC 相纸 |

---

## 5. 光晕（Halation）与乳剂内散射（Emulsion Scatter）物理把关

深入检查 `crates/spektrafilm-model/src/diffusion.rs`（`apply_halation_um`）与 `crates/spektrafilm-core/src/pipeline.rs`（`halation_preset`）可知，`negs` 的 `halation` 开关实际上包含 **两个彼此独立的物理通道**：

1. **Pass 1：乳剂内部光学散射（`scatter_amount`，微米尺度 `2–9 µm`）**：
   - `scatter_core_um: [2.2, 2.0, 1.6]` + `scatter_tail_um: [9.3, 9.7, 9.1]`（权重 `[0.78, 0.65, 0.67]`）。
   - 模拟入射光在多层卤化银乳剂内部发生真实光学散射造成的微米级 MTF 柔化（让 24MP 锐利数字镜头边缘融入乳剂纹理，**绝非戏剧化的红晕**）。
2. **Pass 2：片基背反射红光晕（`halation_amount`，宏观尺度 `50–65 µm`，多轮反弹衰减）**：
   - `no`（`[0.30, 0.10, 0.015]`）：强红光晕，适用于**真正缺少防光晕碳层（Remjet）或防光晕涂层**的电影拆卷/实验卷。
   - `weak`（`[0.08, 0.02, 0.0]`）：消费卷与透明片基卷自带的微弱红色高光溢出。
   - `strong`（`[0.015, 0.005, 0.0]`）：现代带强力防光晕底层的专业负片/黑白/反转片，在极高点光源下仅有极其微弱的理论漏光。

**Stage 2F 把关策略（杜绝“数码强加戏剧性假红晕”）**：
* **全系开启 Pass 1 乳剂内散射**：`negative_defaults.halation` 与 `positive_defaults.halation` 设为 `{"active": true, "scatter_amount": 1.0, "halation_amount": 0.0}`，为全部 27 款胶卷恢复真实物理乳剂 MTF。
* **Pass 2 背反射光晕严格按真实物理构造白名单开启**：
  * `cinestill_400d` / `cinestill_800t`（无 Remjet 碳层）：`halation_amount: 1.0`（完整激活 `no` 档 `[0.30, 0.10, 0.015]`）；
  * `harman_phoenix_200`（无常规防光晕层，高光明显红/金溢出）：`halation_amount: 1.0`（激活 `weak` 档 `[0.08, 0.02, 0.0]`）；
  * `kodak_aerocolor_iv_2460`（透明 Estar 航拍片基，存在一定高光漏光）：暂设 `halation_amount: 0.5` 并纳入矩阵 B 目视校验；
  * **其余 23 款带正常防光晕层的专业负片、反转片、带碳层 Vision3 电影卷与黑白卷**：默认保持 `halation_amount: 0.0`（先在矩阵 B 检验消费 `weak` 卷是否需要极微弱开启，否则保持克制）。

---

## 6. 24MP 成片“无颗粒感”的实证根因分析

我们对 `mac-server` 线上生产库真实 24MP 原图（`5976×3984`）抽取 `512×512` 1:1 无损切片并测算像素高频噪声标准差（平滑区域 1px 二阶差分 MAD / 3px 颗粒团 MAD，满量程 255）：

| 实测线上 24MP 成片 | 尺寸 | 1px 高频噪声 σ (RGB) | 3px 颗粒团 σ (RGB) | 目视与诊断 |
|---|---|---|---|---|
| `L1000089_kodak_vision3_250d.jpg` / `L1000140` | `5976×3984` | `[1.21, 1.21, 1.21]` | `[3.15, 2.10, 2.10]` | **1:1 切片颗粒清晰、锐利、质感极佳**（证明后端 GPU 颗粒引擎完全正常） |
| `L1000237_cinestill_400d.jpg` / `L1000260` | `3984×5976` | `[0.61–1.21, 0.61, 0.61]` | `[1.05–2.10, 1.05, 1.05]` | **显著偏弱**：受上游错误预设 `[4,4,4]` 拖累，几乎看不出 400 度无碳层电影卷质感 |
| `03_portra_160_over23_print.jpg` | `5976×3984` | `[0.61, 0.61, 0.61]` | `[1.05, 1.05, 1.05]` | 极度平滑干净，接近无颗粒感 |
| `05_trix_400_bw_push1_print.jpg` | `5976×3984` | 受旧 `hc` 错砍为 `8.125` | 偏细 | 恢复 `17 × 1.25 = 21.25` 后才符合真实 Tri-X Push+1 |

**三大根因叠加**：
1. **`negs` 存在“双轨颗粒标度”**：黑白卷（7–19）与 Vision3 电影卷（7–30）在 24MP 上观感真实；但静态 C-41 彩负（3.5–6.0）因 `coarsest_area_from_curves` 将 `rms` 锚定在 Dmax 峰值（中灰处仅剩 `0.85–0.93×`），且叠加 `blur=0.89px` 与 `blur_dye_clouds_um=2.0µm` 染料云柔化，使 18% 灰卡 L* 起伏仅 `0.48–0.69`（远弱于真实 Frontier/Noritsu 扫片颗粒）。
2. **`cinestill_400d` 上游数据失真**：`grain.toml` 误设为 `[4.0, 4.0, 4.0]`（同源 250D 为 `[10, 11, 18]`）。
3. **iPhone 17 灯箱缩放未达 1:1 物理像素**：iPhone 17 物理宽度 `1206 px`（402 pt × 3 DPR），5976 px 横图在灯箱 `1×` 呈 `5.4×` 降采样；双击 `2.6×` 仍处于 `2.1×` 降采样，需放大到 **~5.5×** 才达 1:1 原生像素，故连原本已有清晰颗粒的 `Vision3 250D` 在手机双击视图下也被大幅平滑。

---

## 7. Stage 2F 标定样张基线（4 张客观选定的 Leica M10 DNG）

基于 `mac-server` 现有两卷真实 Leica M10 实拍帧的全量直方图与 EXIF 统计，选定以下 4 张典型极端与日常场景 DNG 作为 Stage 2F 横向标定样张：

| 帧文件 | 所在卷 | 维度 | EXIF | 亮度/反差特征 (`meanL` / `lo%` / `rgb_std`) | 标定代表场景 |
|---|---|---|---|---|---|
| `L1000284.DNG` | `2026-12-13` | `3992×5984` | ISO 200 · 1/750s | `meanL=101.0`, `lo%=3.7%` | **明亮通透日间/高调场景**（检验 Pro 400H 日系清透感与细腻亮部颗粒） |
| `L1000237.DNG` | `2026-12-13` | `3992×5984` | ISO 320 · 1/250s | `meanL=99.3`, `rgb_std=[49,56,60]` | **丰富街景色彩/红牌绿叶/细节纹理**（检验色彩还原、相纸反差、LUT vs 全光谱） |
| `L1000110.DNG` | `2026-12-13-2` | `5984×3992` | ISO 320 · 1/250s | `meanL=80.3`, `lo%=31.5%`, `rgb_std=[69,73,74]` | **全卷最高反差/强光暗部大光比**（检验 `halation` 高光溢出、高光保留与黑白银盐灰阶） |
| `L1000122.DNG` | `2026-12-13-2` | `5984×3992` | ISO 320 · 1/250s | `meanL=37.1`, `lo%=62.1%` | **暗调/欠曝室内或夜景弱光**（检验 `+2/3 EV` 补偿机制、暗部彩色颗粒与反转片 `white_correction`） |

---

## 8. Stage 2F 实测定标落盘参数表与 Matrix A–G 验收归档（2026-12-15 锁定）

基于 4 张 Leica M10 实拍 DNG 在 Modal T4 GPU 上完成的 78 张全尺寸横向对比（**Matrix A–D** 56 张 + **Matrix E–G** 22 张），最终锁定 `modal_worker/profiles/house_calibration.json`（`v0.8.0-stage2f-calibrated`，`WORKER_VERSION = 0.4.0`）以下 27 卷生产参数：

### 8.1 全局物理开关（`house_calibration.json` + `modal_worker/pipeline.py`）
* **C-41 相纸统一**：所有 C-41 彩色负片（含 Fujifilm `pro_400h` / `superia_xtra_400` / `c200`、`cinestill_400d/800t`、`harman_phoenix_200`、`kodak_aerocolor_iv_2460`）统一配对柔和反差 `kodak_portra_endura`（`Kodak Vision3` 保留 `kodak_2383`，黑白 7 卷保留 `ilford_mgrc_deluxe_grade2`，E-6 反转片走 `SCAN_FILM`）。
* **放大机自动中灰拉回**：保持 `print_exposure_compensation: true` 与 `normalize_print_exposure: true`（还原真实放大机逻辑：`EI` 控制高光/暗部密度曲线与细节，单帧画面提亮/压暗通过 `EV` 标尺调节）。
* **Pass 1 / Pass 2 光晕门控**：全系开启 `scatter_amount: 1.0`；背反射红光晕 `halation_amount` 仅对 4 卷白名单开启（`cinestill_400d: 1.0`、`cinestill_800t: 1.0`、`harman_phoenix_200: 1.0`、`kodak_aerocolor_iv_2460: 0.5`），其余 23 卷严格保持 `0.0`。
* **`print` 专属色噪收敛（CNR）**：`output_mode == "contact"` 强制将 `scanner.chroma_noise_reduction` 设为 `0.0`（维持 ~2s 预览）；`output_mode == "print"`（24MP）按工艺启用半径 `40.0 µm` 的色度收敛，剥离彩色噪斑而完整保留暗部 > 亮部的银盐亮度颗粒结构。
* **E-6 D50 观片台质感**：`glare: false`、`white_correction: true`、`black_correction: false`、`black_level: 0.01`，实测维持 `Dmax ≈ 0–2` 深黑通透与高饱和反差，杜绝扫描发灰。
* **LUT 等价性**：Matrix 实测 `use_luts=True` 与 `False` 误差 `MAE = 0.000/255`（`PSNR = 99.90 dB`），继续启用 LUT 加速。

### 8.2 全库 27 款胶卷锁定参数总表

| 胶卷 ID | 工艺 | 冲印相纸 / 模式 | Halation (`halation_amount`) | 35mm 颗粒基准 `[R, G, B]` | 24MP `print` CNR | `contact` CNR |
|---|---|---|---|---|---|---|
| `kodak_ektar_100` | C-41 | `kodak_portra_endura` | `0.0` | `[5.2, 5.2, 5.2]` | `70.0` | `0.0` |
| `kodak_portra_160` | C-41 | `kodak_portra_endura` | `0.0` | `[5.6, 5.6, 5.6]` | `70.0` | `0.0` |
| `fuji_pro_400h` | C-41 | `kodak_portra_endura` | `0.0` | `[6.8, 6.8, 6.8]` | `70.0` | `0.0` |
| `fuji_c200` | C-41 | `kodak_portra_endura` | `0.0` | `[7.2, 7.2, 7.2]` | `70.0` | `0.0` |
| `kodak_portra_400` | C-41 | `kodak_portra_endura` | `0.0` | `[7.4, 7.4, 7.4]` | `70.0` | `0.0` |
| `kodak_gold_200` | C-41 | `kodak_portra_endura` | `0.0` | `[8.2, 8.2, 8.2]` | `70.0` | `0.0` |
| `fuji_superia_xtra_400` | C-41 | `kodak_portra_endura` | `0.0` | `[8.6, 8.6, 8.6]` | `70.0` | `0.0` |
| `kodak_aerocolor_iv_2460` | C-41 | `kodak_portra_endura` | `0.5` | `[8.5, 8.5, 8.5]` | `70.0` | `0.0` |
| `kodak_portra_800` | C-41 | `kodak_portra_endura` | `0.0` | `[9.2, 9.2, 9.2]` | `70.0` | `0.0` |
| `kodak_ultramax_400` | C-41 | `kodak_portra_endura` | `0.0` | `[10.2, 10.2, 10.2]` | `70.0` | `0.0` |
| `harman_phoenix_200` | C-41 | `kodak_portra_endura` | `1.0` | `[11.5, 11.5, 11.5]` | `60.0` | `0.0` |
| `fuji_provia_100f` | E-6 | `SCAN_FILM` | `0.0` | `[8.0, 8.0, 8.0]` | `40.0` | `0.0` |
| `kodak_ektachrome_e100` | E-6 | `SCAN_FILM` | `0.0` | `[8.0, 8.0, 8.0]` | `40.0` | `0.0` |
| `fuji_velvia_50` | E-6 | `SCAN_FILM` | `0.0` | `[9.0, 9.0, 9.0]` | `40.0` | `0.0` |
| `cinestill_400d` | Cine | `kodak_portra_endura` | `1.0` | `[9.5, 10.5, 15.0]` | `70.0` | `0.0` |
| `cinestill_800t` | Cine | `kodak_portra_endura` | `1.0` | `[9.0, 13.0, 30.0]` | `65.0` | `0.0` |
| `kodak_vision3_50d` | ECN-2 | `kodak_2383` | `0.0` | `[7.0, 7.0, 12.0]` | `65.0` | `0.0` |
| `kodak_vision3_200t` | ECN-2 | `kodak_2383` | `0.0` | `[7.0, 8.0, 17.0]` | `65.0` | `0.0` |
| `kodak_vision3_250d` | ECN-2 | `kodak_2383` | `0.0` | `[10.0, 11.0, 18.0]` | `65.0` | `0.0` |
| `kodak_vision3_500t` | ECN-2 | `kodak_2383` | `0.0` | `[9.0, 13.0, 30.0]` | `65.0` | `0.0` |
| `fuji_acros_100_ii` | B&W | `ilford_mgrc_deluxe_grade2` | `0.0` | `[7.0, 7.0, 7.0]` | `0.0` | `0.0` |
| `kodak_tmax_100` | B&W | `ilford_mgrc_deluxe_grade2` | `0.0` | `[8.0, 8.0, 8.0]` | `0.0` | `0.0` |
| `ilford_fp4_plus` | B&W | `ilford_mgrc_deluxe_grade2` | `0.0` | `[10.0, 10.0, 10.0]` | `0.0` | `0.0` |
| `kodak_double_x_5222` | B&W | `ilford_mgrc_deluxe_grade2` | `0.0` | `[14.0, 14.0, 14.0]` | `0.0` | `0.0` |
| `ilford_hp5_plus` | B&W | `ilford_mgrc_deluxe_grade2` | `0.0` | `[16.0, 16.0, 16.0]` | `0.0` | `0.0` |
| `kodak_trix_400` | B&W | `ilford_mgrc_deluxe_grade2` | `0.0` | `[17.0, 17.0, 17.0]` | `0.0` | `0.0` |
| `ilford_delta_3200` | B&W | `ilford_mgrc_deluxe_grade2` | `0.0` | `[19.0, 19.0, 19.0]` | `0.0` | `0.0` |

> 注：以上负片颗粒基准在 `push_1` 统一乘以 `1.25×`、在 `push_2` 统一乘以 `1.50×`。前端 `PrintLightboxModal.tsx` 同步升级至 `8×` 捏合缩放、双击三级循环（`1× → 2.6× → 5.5× ≈ iPhone 1:1 物理像素 → 1×`）与顶栏实时倍率读数，方便真机随时查验 24MP 银盐质感。

---

## 9. Stage 2G 日光卷横向曝光定标与 Portra 饱和度核验归档（2026-12-16 锁定）

* **背景与问题定位**：Stage 2F 上线后首轮真机 24MP 实冲发现 `Portra 400 (+2/3)` 整体偏暗发脏、暖区泛暗棕红且颗粒对比弱，`Provia 100F` 暗部略欠曝。经 `negs` 源码与像素审计，确认系 Leica M10 RAW 入口低 `~1.0 EV`、漏关负片 `print_render.glare`（3% 灰雾）与未开负片 `scanner.white_correction` 叠加所致。
* **61 帧 Modal T4 横向标定结论（`house_calibration.json` v`0.9.0-stage2g-daylight-calibrated`，`WORKER_VERSION = 0.5.0`）**：
  1. 接入 `prep.exposure_ev`：负片统一 **`+0.85 EV`**、E-6 反转片统一 **`+0.65 EV`**，横向覆盖 `Portra 400`、`Portra 160`、`Ektar 100`、`Vision3 250D (5207)`、`Vision3 50D (5203)`、`Provia 100F`、`Ektachrome E100`；
  2. 负片全面注入 `print_render.glare.active = false` 与 `scanner.white_correction = true`（`black_correction = false`）；
  3. 过曝评级透传 `exposure_rating_print_lift_ev`: `{"box": 0.0, "over_2_3": 0.15, "over_1": 0.25}`；
  4. 保留原生 `grain.blur = 0.89` 与 Stage 2F 27 卷 RMS 阶梯，并在 CIELAB 空间完成 Portra 饱和度量化核验。
* **完整评测报告归档**：
  * Stage 2F Matrices A–D：[`docs/references/STAGE2F_CALIBRATION_MATRIX_A_TO_D.md`](./references/STAGE2F_CALIBRATION_MATRIX_A_TO_D.md)
  * Stage 2F Matrices E–G：[`docs/references/STAGE2F_GRAIN_AND_SLIDE_CHECK_E_TO_G.md`](./references/STAGE2F_GRAIN_AND_SLIDE_CHECK_E_TO_G.md)
  * Stage 2G Matrices H1–H4 与 Portra Chroma 核验：[`docs/references/STAGE2G_DAYLIGHT_CALIBRATION_H1_TO_H4.md`](./references/STAGE2G_DAYLIGHT_CALIBRATION_H1_TO_H4.md)

---

## 10. Stage 2H 颗粒与富士发色定标 + 原生 `negs` `film35-cli` 升级归档（2026-12-17 锁定）

* **背景与三项专项验证（40 帧 Modal T4 横向对比 + 7 帧复验 + 28 款边框审计）**：
  1. **C-41 细腻彩负颗粒增强与彩噪收敛微调（`1A`）**：实测确认 `v0.9.0` 在 `24MP print`（`+2/3 EV`）下 `Portra 160`（高光 `2px_Y = 1.12–1.77`）与 `Portra 400`（`1.25–2.42`）颗粒大幅细于 `Vision3 250D / 5207`（`3.33–4.80`），且 `CNR = 70.0` 完全剥离高光 `1px_RG` 色度微粒。Stage 2H 在保留 `grain.blur = 0.89` 有机染料云形态下，将 C-41 专业彩负 RMS 上调一档（`Ektar 100: 6.2`、`Portra 160: 7.2`、`Pro 400H: 8.8`、`Fuji C200: 9.2`、`Aerocolor IV: 9.5`、`Portra 400: 9.8`、`Gold 200: 10.2`、`Superia 400: 10.6`、`Portra 800: 11.0`、`UltraMax 400: 11.8`、`Phoenix 200: 13.0`），并将 C-41 24MP `print` 的 `CNR` 由 `70.0` 调整至 `50.0`（`Phoenix 200: 45.0`）；快测实证 `Portra 400 (+2/3)` 高光 `2px_Y` 提升约 `29%–34%`（`L1000284: 1.52 → 2.03`、`L1000290: 2.42 → 3.11`）。
  2. **富士彩负恢复原生 `fujifilm_crystal_archive_typeii` + `+0.15 EV` 防沉补偿（`2A`）**：CIELAB 实测 Stage 2F 将富士彩负改配 `kodak_portra_endura` 后，`Pro 400H` 与 `Portra 400` 全图色差仅 `ΔE₀₀ = 2.14–2.65`（且高光微偏品红）。Stage 2H 将 `fuji_pro_400h`、`fuji_superia_xtra_400`、`fuji_c200` 及 `brand_default_papers.fuji` 恢复配对 **`fujifilm_crystal_archive_typeii`**，并新增 `stock_prep_exposure_offsets_ev: +0.15 EV`；快测证实 `Pro 400H` 与 `Portra 400` 色差拉开至 **`ΔE₀₀ = 4.17–4.31`**（阴影保持富士青绿 `da = -2.32 to -2.86`），同时阴影亮度压沉由 `-3.93` 修复至 `-0.13`（`L1000284`）。
  3. **原生 `negs` `film35-cli` 24MP 边框升级（`3A-2`）**：生产镜像（`backend/Dockerfile`）新增 `rust:1-slim` 编译阶段，链接 `noahhaasis/negs`（`91bf26d8`）`spektrafilm-io` 编译 `2.3 MiB` 独立纯 CPU 二进制 `/usr/local/bin/film35` 并打包 `material.png`，解决此前 `760×700` WebP 放大 `8.3×` 模糊与固定 `12 / 12A` 帧号问题（实测 24MP 合成耗时 `~2.93s`、峰值内存 `249.4 MiB`）；`backend/app/services/border.py` 补全内部 `stock_id → upstream_name` 映射并支持老卷按需合成缓存。
* **锁定配置版本**：`house_calibration.json` `v0.10.0-stage2h-grain-fuji-calibrated` · `WORKER_VERSION = 0.6.0`。

---

## 11. Stage 2M 夜景 AI 选卷优化与钨丝电影卷（5219 / 5213）曝光定标归档（2026-12-19 锁定）

* **实测范围**：基于 `/home/gusisong/Pictures/Leica` 13 张京都实拍夜景筛选出的 7 张核心锚点（`L1000056/059/063/065/067/070/071`）完成 **150 帧 Modal T4 横向渲染**（Matrices N1–N5，含 44 帧 24MP 1:1 颗粒与 Halation 切片）与 **4 轮 AI 暗房选卷实测**。
* **核心定标与优化结论**：
  1. **钨丝电影卷 `Vision3 500T (5219)` & `200T (5213)` `+0.15 EV` 防沉补偿**：因 `kodak_2383` 高密度电影印片正片（`Dmax ≈ 3.4`）反差陡峭，两款卷在 7 张夜景上平均亮度比 M10 原图低 `-0.14 to -0.16 EV`。经 Matrix N2 实测确认，`stock_prep_exposure_offsets_ev` 补充 `+0.15 EV`（`prep = +1.00 EV`）可在死守夜空 `p05 = 1.0` 深黑与高光零截断的前提下充分展开暗巷细节；
  2. **确认维持优秀夜景基线**：锁定 `raw_decode.wb_mode = "as_shot"`（验证 `custom 5500K` 未对齐 M10 增益会严重偏橘红 `R/B = 2.25–6.60`）、`800T / 500T` `CNR = 65.0`（24MP 1:1 实测剥离 64–75% 蓝黄/红绿彩噪且保持 `2px_Y > 1px_Y` 有机颗粒团）与 `cinestill_800t` `halation_amount = 1.0`；
  3. **AI 暗房选卷弱光遥测与时段纠偏（`ai_advisor.py`）**：将 `18–20` 时段改为中性 `Evening / Dusk-to-Night (18-20)` 消除夏季 `19:00` 误标 `Blue Hour` 偏置，接入轻量 `collect_roll_scene_telemetry()`（输出 `Measured Luminance Telemetry` 与 `As-Shot White Balance Telemetry`），并在 System Prompt 强化夜景 `box / push` 物理评级纪律。
* **完整评测报告归档**：[`docs/references/STAGE2I_NIGHT_CALIBRATION_AND_AI_EVAL.md`](./references/STAGE2I_NIGHT_CALIBRATION_AND_AI_EVAL.md)。
* **锁定配置版本**：`house_calibration.json` `0.11.0-stage2m-night-calibrated` · `WORKER_VERSION = 0.7.0`。

---

## 12. Stage 2N 24MP 空间分辨率（MTF）修复与全库 27 卷官方手册颗粒回归归档（2026-12-20 锁定）

* **背景与根因**：比对 Leica M10 直出 `L1000260 (2).jpg` 与 FilmLab 24MP 终稿 `31A_L1000260_kodak_portra_400.jpg`（`v0.11.0`），远景文字频段（`0.12–0.18 / 0.18–0.25 / 0.25–0.35 cyc/px`）对齐交叉谱 MTF 传递率跌至 **`0.516 / 0.370 / 0.277`**。溯源 `noahhaasis/negs`（`91bf26d8`）与 `cuda_backend.rs` 证实三大叠加根因：
  1. `scatter_amount = 1.0` 在 24MP（`pix_um = 6.024 µm/px`）下以 `~9.4 µm`（`1.56 px`）尾核涂抹 65%–78% 全图能量，将 MTF50 压至 `~27 cyc/mm`（且 `stock_film_render_overrides` 对 4 款防光晕卷冗余硬编码了 `scatter_amount: 1.0`）；
  2. Stage 2H 将 11 款 C-41 卷 RMS 人为上调 `1.8×–2.65×`（偏离 Kodak/Fujifilm 官方手册与 `negs` `grain.toml`），联动放大了 `dye_cloud_sigma_px`；
  3. 对静态彩负与 E-6 反转片额外开启 `CNR = 40–50`（`r = 40 µm`）抹平了原生彩色染料云团并模糊 `Cr` 文字边缘，同时使单张 24MP 耗时由 `~3.9s` 暴涨至 `~13.8s`（3.5× 慢/贵）。
* **10 帧 Modal T4 实测消融结论（`L1000260.DNG`，总费用 `\$0.02026`）**：
  1. **全局乳剂散射锁定 `A2`（`scatter_amount = 0.30, scatter_spatial_scale = 1.0`）**：远景文字 MTF 跃升至 **`1.058 / 0.858 / 0.691`**（提升 **2.05×–2.49×**），拟合 Kodak E-4050 手册并保留自然胶片滚降；同步清除 `stock_film_render_overrides` 中 4 款卷冗余写死的 `scatter_amount: 1.0`，确保全库 27 卷统一继承（仅保留背反射 `halation_amount` 白名单）。
  2. **保留 `negs` 原生 `grain.blur = 0.89`**：实测 `0.70`（`A4`）使高频 `1px` 噪点暴增 ~2.3×、云团凝聚比 `3px/1px` 从 `2.43×` 跌至 `1.83×`。
  3. **全库 27 卷严格回归官方手册 / `negs` `grain.toml` 真实 RMS**：`Portra 160: 3.5`、`Portra 400: 4.5`、`Portra 800: 6.0`、`Ektar 100: 4.0`、`Gold 200: 5.0`、`UltraMax 400: 6.0`、`Aerocolor IV: 8.5`、`Fuji Pro 400H / Superia 400 / C200: 4.0`、`Harman Phoenix 200: 9.5`；无官方手册的 `cinestill_400d` 按物理母体 Vision3 250D 对齐为 **`[10.0, 11.0, 18.0]`**；其余 15 款 E-6 / Vision3 / 800T / B&W 保持既有手册值。
  4. **`CNR` 差异化锁定（兼顾真实染料云与 3.5× 提速降本）**：C-41（11 款）、E-6（3 款）、B&W（7 款）共 **21 款全部回归 `negs` 原生 `CNR = 0.0`**（单张 ~3.9s / `~$0.0009`，原生染料云团与远字 `Cr` 锐度最佳）；仅对 **6 款三通道非对称电影卷**（`Vision3 50D/200T/250D/500T` + `CineStill 400D/800T`）保留 `CNR = 65.0`（保留亮度银盐颗粒并收敛蓝层高 RMS 彩斑）。
* **锁定配置版本**：`house_calibration.json` `0.12.0-stage2n-resolution-datasheet-calibrated` · `WORKER_VERSION = 0.8.0`。

---

## 13. Stage 2O（24MP 染料云团形态、自然锐度与 E-6 灯箱曝光基线定标，2026-12-20）

* **实拍真片与全图矩阵依据**：
  * 对照真实胶片扫描件（精益 8100：`5207` 135、`5219` 135；EPSON GTX980：`Gold 200` 6×6、`Provia 100F` 6×6 共 10 张，全部经 XMP 核验零锐化/零降噪/零加颗粒），确认 24MP 下 `v0.8.0` 颗粒感偏弱且存在负自相关振铃（`ac_r3 = -0.058`）的根因在于 `grain.micro_structure` 默认 `[0.2, 30.0]` 未跨越 24MP 激活阈值（`clump_nm * 0.001 / 6.024 > 0.05` ⇒ **`clump_nm > 301.2 nm`**），且双层 USM 叠加过锐；
  * Round 1（13 张 24MP 全图，`L1000260.DNG`）检验不同 `micro_structure` 云团尺度；Round 2（19 张 24MP 全图，`L1000260.DNG` + 人像 `L1000287 / L1000290 / L1000293.DNG`，总算力 `90.9s` / `\$0.02514`）定稿 USM、黑白 400 对照与 E-6 灯箱曝光/白点校正。
* **最终锁定参数**：
  1. **负片统一启用 `subtle` 染料云团（全部 24 款：C-41 / 电影负片 / B&W）**：`negative_defaults.grain = {"micro_structure": [8.0, 350.0], "mult_usm_amount": 1.5}`，跨越 `301.2 nm` 激活阈值，彻底消除高频负自相关振铃并避免高反差 RA-4 相纸（`γ ≈ 2.1`）放大较大 `clump_nm`（`450–700 nm`）导致的色块噪点，且不模糊图像本身。
  2. **E-6 反转片启用极细 `M5` 染料云团（全部 3 款：`Provia 100F` / `Ektachrome E100` / `Velvia 50`）**：`positive_defaults.grain = {"micro_structure": [8.0, 600.0], "mult_usm_amount": 1.5}`（E-6 无 RA-4 高反差二次放大，600 nm 云团柔和细腻、零彩噪）。
  3. **全局自然扫描锐度**：`negative_defaults.scanner.unsharp_mask` 与 `positive_defaults.scanner.unsharp_mask` 统一锁定 **`[0.7, 0.45]`**（`H_Y[0.12-0.18]`: `Portra 400 0.9359`、`5207 0.8730`），以综合胶片观感优先取代轻微过锐。
  4. **E-6 观片灯箱曝光基准与白点校正**：保持 `as_shot` WB（`ADR-006`）不变，将 `positive_defaults.prep_exposure_ev` 由 `+0.65 EV` 抬升至 **`+0.95 EV`** 并保留 **`scanner.white_correction = true`**。`L1000260` 与 3 帧人像 DNG 实测全部 **`0.0%` 死白溢出**（`L1000287` 白瓷砖墙 `L*: 60.9 → 66.7`、肤色 `L*: 46.0 → 52.2`；`L1000290` `Provia`/`E100` 肤色清透自然且暗部呈现干净蓝紫层次 `a=+3.82, b=-4.92` / `a=+4.10, b=-5.60`）。对比确认关闭 `white_correction` 会令高光发灰（`p99` 下降 `3.1–3.8 L*`）且削弱肤色红润度。
* **Round 3 回归修复 `P1`（`L1000211.DNG` + `L1000260.DNG`，总算力 `40.0s` / `\$0.01364`）**：实测 `v0.9.0` 将 `mult_usm_amount` 由原生 `1.5` 降为 `0.9` 后，与 `grain.blur = 0.89` 叠加损失了 15%–22% 的 1–3px 颗粒振幅（`L1000211` 平坦区 `l1: 1.47 → 1.17`，亮部水泥贴平数码直出）。恢复上游原生 **`mult_usm_amount = 1.5`**（保持 `micro_structure` 与 `scanner.unsharp_mask = [0.7, 0.45]` 不变）后，`L1000211` 平坦区恢复至 `l1=1.39 / l2=3.05 / l3=3.97`，`L1000260` `Portra 400` `H_Y[0.12-0.18] = 1.0077`（`5207` `l1: 2.72 → 3.31`）。
* **锁定配置版本**：`house_calibration.json` `0.13.1-stage2o-p1-grain-usm-restored` · `WORKER_VERSION = 0.9.1`。

---

## 14. Stage 2R 灯光电影卷（`800T / 500T / 200T`）物理重标定归档（2026-12-24 锁定）

* **评测与依据**：对标用户 3 张实拍 `Kodak Vision3 500T (5219)` 夜景扫描真图，完成 Stage 2Q（124 帧）+ Stage 2Q-R（49 帧，含 3 列大图与 Phase 0 探针）+ 4 帧合体配方闸门实测，并完整叠加于 `ADR-037`（`AUTO METER +0.45 EV` / 零放印提亮）之上；详见 [`docs/references/STAGE2QR_TUNGSTEN_CALIBRATION.md`](./references/STAGE2QR_TUNGSTEN_CALIBRATION.md) 与 `ADR-038`。
* **最终锁定参数（其余 24 款零改动）**：
  1. **W1 白平衡分治**：仅 `cinestill_800t / kodak_vision3_500t / kodak_vision3_200t` 通过 `stock_raw_wb_overrides` 默认锁定 `mode: "tungsten"`；其余 24 款保持全局 `as_shot`。
  2. **`CineStill 800T` 纯红光晕（`red_rich`）**：`scatter_amount = 0.15`、`halation_amount = 1.0`、`halation_strength = [1.5, 0.12, 0.0]`、`halation_first_sigma_um = [200.0, 120.0, 65.0]`、`halation_renormalize = true`、`boost_ev = 0.0`；`500T / 200T` 维持 `halation_amount = 0.0`。
  3. **相纸、黑位与 `CNR`**：三款 `T` 卷统一配对 `kodak_portra_endura` + `black_correction = true (black_level = 0.01)` 并保持 `print` `CNR = 65.0`（`contact = 0.0`）；`50D / 250D` 保持 `kodak_2383`。
  4. **`500T / 200T` 曝光与乘法反差（兼容 `ADR-037`）**：`AE=OFF` 下 `stock_prep_exposure_offsets_ev = 0.25`（总 `1.10 EV`），`AE=ON` 下统一 `ae_prep_exposure_ev = 0.45 EV`（跳过偏移防过曝）；新增 `stock_base_gamma_factors = 1.15`（与 `push_1 / push_2` 相乘：`1.15 / 1.3225 / 1.495`）；`800T` 维持 `prep = 0.85 EV`（`AE=OFF`）与 `base_gamma = 1.0`。
  5. **AI 选卷提示同步**：`ai_advisor.py` 动态注入 `Tungsten WB (2850K)` 说明，避免向包含多张傍晚/白天帧的混合卷推荐 `T` 卷。
* **锁定配置版本**：`house_calibration.json` `0.15.0-stage2r-tungsten-calibrated` · `WORKER_VERSION = 0.11.0`。

---

## 15. Stage 2S 新增胶卷（`fuji_velvia_100` & `cinestill_50d`，`ADR-043`，2026-12-26）

* **`fuji_velvia_100`（E-6 · 第 4 款反转片）**：上游 `fujifilm_velvia_100`，遵循 `SCAN_FILM` D50 灯箱与 `+0.95 EV`（AE=OFF）/ `+0.45 EV`（AE=ON）统一基线；同步作为第 20 枚现役复用原壳激活。
* **`cinestill_50d`（CINE / C-41 · 第 7 款电影/去碳层卷）**：上游 `kodak_vision3_50d`，配对 `kodak_portra_endura`、`as_shot` 日光 WB，并加入背反射红光晕白名单（无 Remjet 碳层）。
* **锁定配置版本**：`house_calibration.json` **`0.16.0-velvia100-cinestill50d`** · `WORKER_VERSION = 0.12.0`（SSOT 注册于 `shared/stock_catalog.json`）。

---

## 16. Stage 3C 新增 10 款高可信胶卷（`29 → 39` 款，`ADR-048`，2026-12-26）

* **筛选标准**：扩展至 `2010+` 停产历史热门经典卷及传奇 `Kodachrome 64`，仅收录 `noahhaasis/negs`（`91bf26d8`）中官方手册/原生实测高可信 Profile（剔除 `approximate: true` 的 `fujifilm_superia_200` 与 `lomography_color_100`）。
* **新增 10 款参数总表（严格继承 `v0.16.0` 基线）**：

| `stock_id` | 工艺 | 冲印相纸 / 模式 | `AE=OFF` offset | `negs` 官方 RMS | 光晕 / `CNR` |
| :--- | :-: | :--- | :-: | :---: | :-: |
| `kodak_kodacolor_100` | C-41 | `kodak_portra_endura` | `0.00 EV` | `[5.0, 5.0, 5.0]` | `0.0` / `0.0` |
| `kodak_portra_400nc` | C-41 | `kodak_portra_endura` | `0.00 EV` | `[4.5, 4.5, 4.5]` | `0.0` / `0.0` |
| `kodak_portra_400vc` | C-41 | `kodak_portra_endura` | `0.00 EV` | `[4.5, 4.5, 4.5]` | `0.0` / `0.0` |
| `fuji_reala_ace` | C-41 | `fujifilm_crystal_archive_typeii` | `+0.15 EV` | `[4.0, 4.0, 4.0]` | `0.0` / `0.0` |
| `fuji_pro_160ns` | C-41 | `fujifilm_crystal_archive_typeii` | `+0.15 EV` | `[3.0, 3.0, 3.0]` | `0.0` / `0.0` |
| `fuji_superia_1600` | C-41 | `fujifilm_crystal_archive_typeii` | `+0.15 EV` | `[7.0, 7.0, 7.0]` | `0.0` / `0.0` |
| `fuji_astia_100f` | E-6 | `SCAN_FILM` | `0.00 EV` | `[7.0, 7.0, 7.0]` | `0.0` / `0.0` |
| `fuji_provia_400x` | E-6 | `SCAN_FILM` | `0.00 EV` | `[11.0, 11.0, 11.0]` | `0.0` / `0.0` |
| `fuji_velvia_100f` | E-6 | `SCAN_FILM` | `0.00 EV` | `[8.0, 8.0, 8.0]` | `0.0` / `0.0` |
| `kodak_kodachrome_64` | K-14 | `SCAN_FILM` | `0.00 EV` | `[10.0, 10.0, 10.0]` | `0.0` / `0.0` |

* **锁定配置版本**：`house_calibration.json` **`0.17.0-stage3c-39stocks`** · `WORKER_VERSION = 0.13.0`（SSOT 注册于 `shared/stock_catalog.json` 与 `shared/film_rebate_specs.json` v2.0.0）。
