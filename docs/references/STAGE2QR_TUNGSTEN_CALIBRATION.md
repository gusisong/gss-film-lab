# Stage 2Q / 2Q-R 灯光电影卷（CineStill 800T / Vision3 500T / Vision3 200T）物理重标定归档

> **定稿基线**：`house_calibration.json` **`0.15.0-stage2r-tungsten-calibrated`** · `WORKER_VERSION = "0.11.0"` · `negs 91bf26d8`（完整叠加于 Stage 2Q `AUTO METER` `0.14.0` / `ADR-037` 之上）  
> **实测规模**：Stage 2Q 灯光卷评测（124 帧）+ Stage 2Q-R（Phase 0 探针 4 帧 + Track 1/2 矩阵 45 帧）+ 上线前合体配方闸门（4 帧），全量 24MP 成片 `icc_ok=true`、`errors=0`。  
> **参考真图**：用户提供的 3 张实拍 `Kodak Vision3 500T (5219)` 夜景扫描（`Ref1` `p05=2.6, R/B=0.82, C=7.7`、`Ref2` `p05=5.6, R/B=0.92, C=14.7`、`Ref3` `p05=5.6, R/B=0.55, C=13.3`）。

---

## 一、核心根因与实证结论

1. **为什么之前 `800T / 500T` 缺乏冷蓝氛围？**
   - `negs` 白平衡物理模型无误；原配置全局 `as_shot`（Leica M10 机内 AWB）把 5000K–5600K 冷白街灯中和成中性灰（`N1 500T as_shot: R/B=1.01, sh_b=+0.2`）。
   - `custom 3200K` 在 `N1` 仍偏中性（`R/B=0.99`），**`tungsten (2850K)`** 精准复现 `5219` 真图冷青暗影与暖高光分离（`N1 500T R/B=0.66–0.70, sh_b=-5.3 to -7.1`；混光人像 `N3` 与 `3600K` 居酒屋 `N4` 肤色/木质暖调自然）。
   - 傍晚阴天 `D1 (10356K)` 在 `tungsten` 下会强偏蓝（`R/B=0.21–0.28`）。因此采纳 **方案 W1**：3 款 `T` 卷统一锁定 `tungsten`，其余 24 款日光/黑白/反转片严格保留 `as_shot`（`ADR-006`），并在 `ai_advisor.py` 注入说明提醒避开含多张傍晚/白天帧的混合卷。

2. **为什么此前 `boost_ev` 未能增强 `CineStill 800T` 猩红光晕？**
   - `boost_ev` 同步拉亮 RGB 三通道；在 `tungsten (2850K)` 下白色 LED 蓝绿通道能量高，导致 `boost_ev >= 3.5`（尤其 `5.0`）轰爆出牛奶蓝白光雾，稀释红晕（`N2 redHalo: 39.5% → 27.6%`）。
   - Phase 0 探针证实 `spektrafilm-cli` 原生完整支持 `halation_strength`（RGB 数组）、`halation_first_sigma_um`（RGB 数组）与 `halation_renormalize`：
     - `p0_def`（默认 `[0.3,0.1,0.015]`, `65µm`, `scatter=0.30`）：`full_MAE=0.000`（全图肉眼几乎不可见）；
     - `p0_str`（`[1.5,0.12,0.0]`, `scatter=0.15`）：`full_MAE=2.305`（`R=3.318`），路灯出现清晰红晕；
     - **`p0_sig` / `red_rich`**（`[1.5,0.12,0.0]`, `first_sigma_um=[200.0,120.0,65.0]`, `renormalize=true`, `scatter=0.15`, `boost_ev=0.0`）：`full_MAE=4.104`（`R=8.072`），正常全图即一眼可见干净猩红光晕（`N1 lamps: 25.1% → 46.9%`、`N5 lanterns: 61.7% → 71.7%`、`N5 merc LED: 25.6% → 66.2%`；`D2` 白天白墙量化 `1.4%`）；
     - `p0_noren`（`renormalize=false`）：`full_MAE_R=49.088`，整图铺满粉红雾，淘汰。

3. **黑位发灰修复与 `500T / 200T` 合体配方（4 帧 24MP 闸门）**
   - 此前 `800T` 配 `kodak_portra_endura`（`black_correction=false`）导致暗部发灰（`p05 = 14.1–17.0`）。开启 `black_correction=true`（`black_level=0.01`）后，`800T` 黑位收敛至 `p05 = 3.0–8.6`，且保留完整衣物与暗部细节；
   - `500T / 200T` 按用户目视偏好统一采用 `kodak_portra_endura + black_correction=true` 保留暗部细节，并叠加 `AE=OFF` 下 `prep_offset=+0.25 EV`（总 `+1.10 EV`）与乘法 `stock_base_gamma_factors=1.15`（与 `push_1` `1.15×` / `push_2` `1.30×` 正确相乘：`normal=1.15`, `push_1=1.3225`, `push_2=1.495`）。
   - **与 `ADR-037`（`AUTO METER`）兼容性**：`AE=ON` 时全 27 卷统一使用 `ae_prep_exposure_ev = +0.45 EV` 并跳过分卷 `stock_prep_exposure_offsets_ev`（防止高光过曝）；3 款 `T` 卷依然自动享受 `tungsten` WB、`kodak_portra_endura`、`black_correction=true`、`800T red_rich` 与 `500T/200T base_gamma=1.15`。
   - **4 帧上线前最终闸门量化结果（全量 `clip>250 = 0.0%`）**：

| 场景 / 配方 | `p05` | `p50` | `p95` | `blk<10` | `R/B` | 彩度 `C` | 阴影 `(a*, b*)` | 高光 `(a*, b*)` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `N1 (L1000070)` `500T` 最终 | `8.1` | `35.1` | `153.6` | `6.3%` | `0.70` | `9.5` | `(-2.1, -7.1)` | `(-3.6, +1.9)` |
| `N2 (L1000059)` `500T` 最终 | `4.1` | `8.8` | `102.1` | `57.2%` | `0.80` | `3.4` | `(-2.1, -1.6)` | `(-5.5, -0.9)` |
| `N4 (L1000067)` `500T` 最终 | `5.1` | `27.2` | `145.9` | `23.2%` | `1.54` | `10.0` | `(+2.3, +8.1)` | `(-2.8, +17.9)` |
| `N1 (L1000070)` `200T` 最终 | `6.9` | `34.6` | `153.6` | `6.9%` | `0.69` | `9.8` | `(-2.5, -7.3)` | `(-3.8, +2.4)` |
| `N1 (L1000070)` `800T` 最终 | `8.6` | `36.1` | `144.3` | `5.8%` | `0.86` | `8.1` | `(+0.4, -4.0)` | `(-3.8, +3.3)` |

4. **`CNR = 65.0` 保持不变**：Stage 2Q Group C 实测 `CNR = 65`（`500T RG=2.42, BY=2.42`；`800T RG=1.82, BY=1.82`）高度吻合真图 3 砖墙（`RG=1.82, BY=1.21`），比 `CNR = 0` 砍掉 `~70%` 绿/紫彩噪且几乎不伤 `800T` 红晕饱和度。
5. **与实拍 5219 的客观差距备忘**：用户 3 张实拍 5219 阴影带轻微靛蓝/品紫倾向（`sh_a = +2.1 to +13.0`），`negs` 当前呈偏纯青绿蓝；此为原生乳剂/扫仪差异，严守不引入自创像素后处理红线。

---

## 二、最终落盘配置（`0.15.0-stage2r-tungsten-calibrated`）

| 字段 | `cinestill_800t` | `kodak_vision3_500t` | `kodak_vision3_200t` | 其余 24 款 |
| :--- | :---: | :---: | :---: | :---: |
| `stock_raw_wb_overrides` | `tungsten` | `tungsten` | `tungsten` | `as_shot`（默认） |
| `stock_default_papers` | `kodak_portra_endura` | `kodak_portra_endura` | `kodak_portra_endura` | 不变（`50D/250D` 仍为 `kodak_2383`） |
| `prep.exposure_ev`（`AE=OFF`） | `0.85`（偏移 `0.0`） | `1.10`（偏移 `+0.25`） | `1.10`（偏移 `+0.25`） | 不变 |
| `ae_prep_exposure_ev`（`AE=ON`） | `0.45`（零偏移） | `0.45`（零偏移） | `0.45`（零偏移） | `0.45`（零偏移） |
| `stock_base_gamma_factors` | `1.0`（未设） | `1.15`（与 Push 相乘） | `1.15`（与 Push 相乘） | `1.0` |
| `halation` | `red_rich` (`[1.5,0.12,0.0]`, `[200,120,65]`, `renorm=true`, `scatter=0.15`) | `amount=0.0`（保持碳层物理） | `amount=0.0`（保持碳层物理） | 不变 |
| `scanner.black_correction` | `true` (`black_level=0.01`) | `true` (`black_level=0.01`) | `true` (`black_level=0.01`) | `false` |
| `scanner.chroma_noise_reduction` | `65.0`（`contact=0.0`） | `65.0`（`contact=0.0`） | `65.0`（`contact=0.0`） | 不变 |
