# Stage 2F 横向标定对比矩阵与目视拍板报告（Matrices A–D 归档）

> **测试范围**：在 Modal T4 GPU 上基于 4 张代表性 Leica M10 DNG（`L1000284` 明亮日间、`L1000237` 丰富街景色彩、`L1000110` 最高光比、`L1000122` 低光暗调）完成 **56 组**实拍对比渲染（含 24MP `5976×3984` 原分辨率 **1:1 无损像素切片**）。
> **前置基线文档**：[`docs/FILM_STOCK_BASELINE_AUDIT.md`](../FILM_STOCK_BASELINE_AUDIT.md) & [`docs/references/negs_91bf26d8_baseline_snapshot.json`](./negs_91bf26d8_baseline_snapshot.json)。
> **视觉对比大图**：评测期间生成的原图拼图 `matrix_a_pro400h_papers.png`、`matrix_b_halation_crops.png`、`matrix_c_grain_1to1.png`、`matrix_d_bw_and_slide.png` 存放在本地会话产物目录，未纳入 Git 仓库以保持仓库轻量。

---

## 矩阵 A — FUJI Pro 400H 相纸曲线与过曝补偿机制

### 观察结论与实测数据
1. **相纸反差是 Pro 400H 观感差异的决定性变量**：
   * `1. Crystal Archive II · box`（原默认）：均值/标准差 `L=97.3 / std=56.8`（L284）、`95.9 / 59.7`（L237）、`41.8 / 49.1`（L122），暗部发沉、反差偏重。
   * **`2. Portra Endura · box`（最终采用）**：`L=100.0 / std=53.8`、`98.3 / 56.8`、`45.2 / 47.6` —— 阴影细节拉开且高光过渡绵密，整体更为清透柔和，遂将全部 Fuji C-41 彩负统一配对 `kodak_portra_endura`。
   * `3. Ektacolor Edge · box`：`std=59.5 / 61.3 / 49.7`，反差略高于 Crystal Archive II。
2. **`+2/3 EV` 过曝评级与 `print_exposure_compensation` 机制实证**：
   * 当 `print_exposure_compensation: true` 时，选择 `+2/3 EV` 后放大机自动测光会把整图亮度拉回几乎一致的中灰基准（`100.4` vs `100.0`、`98.4` vs `98.3`、`45.0` vs `45.2`）。
   * 当关闭 `print_exposure_compensation: false` 时，画面按真实过曝规律整体提亮约 `+2/3` 档（`100.0 → 126.4`、`45.2 → 57.7`）。
   * 最终物理策略演进：Stage 2F 保持 `print_exposure_compensation: true`；至 Stage 2G 补齐 M10 入口基线后引入温和的 `exposure_rating_print_lift_ev`（`+0.15 / +0.25 EV`）以还原真实 Frontier/Noritsu 过曝负片通透感。

---

## 矩阵 B — 光晕（Halation）与乳剂内散射（Scatter）把关（1:1 420×420 高光切片）

### 观察结论与把关结果
1. **无防碳层/实验卷的真实物理还原**：
   * `CineStill 800T`：`OFF` 时强白高光边缘偏干硬数码；`ScatterOnly` 柔和了微米级 MTF 边缘但无红晕；`Full Halation` 在 `L1000110` 白色遮阳帽边缘与 `L1000122` 逆光白帐篷轮廓出现克制自然的暖红/橙边缘晕。
   * `CineStill 400D` & `Harman Phoenix 200`：`Full Halation` 准确还原了去碳层/无防光晕层的高光红橙溢出。
2. **传统带防光晕层胶卷保持克制**：
   * `Gold 200`、`Portra 400` 等 23 款带防光晕层胶卷锁定 `ScatterOnly`（`scatter_amount: 1.0, halation_amount: 0.0`）。
   * `Kodak Aerocolor IV 2460`（透明 Estar 片基）设定 `halation_amount: 0.5`。

---

## 矩阵 C — C-41 彩负与 CineStill 400D 颗粒标度（1:1 420×420 原生像素切片）

| 胶卷 & 档位 | `1px` 高频噪声 σ (RGB) | `3px` 颗粒团 σ (RGB) | 1:1 肉眼观感 |
|---|---|---|---|
| **Pro 400H `1.0×` (RMS 4.0)** | `[0.61, 0.61, 0.61]` | `[2.10, 2.10, 1.05]` | 平滑区域几乎看不出颗粒，过于干净 |
| **Pro 400H `1.5×` (RMS 6.0)** | `[1.21, 1.21, 1.21]` | `[3.15, 2.10, 2.10]` | 颗粒隐约浮现，非常细腻含蓄 |
| **Pro 400H `2.0×` (RMS 8.0)** | `[2.42, 1.82, 1.82]` | `[5.24, 3.15, 3.15]` | 天空与过渡区呈清晰细腻的真实 135 扫片颗粒 |
| **Portra 400 `1.0×` → `1.5×` → `2.0×`** | `3.03 → 4.24 → 4.84` | `9.44 → 11.53 → 13.63` | 对应 `1.5× (6.75)` 至 `2.0× (9.0)` 过渡自然 |
| **CineStill 400D `1.0×` (RMS 4.0)** | `[1.21, 0.61, 0.61]` | `[2.10, 1.05, 1.05]` | 严重偏平滑（与 400 度电影底片不符） |
| **CineStill 400D `1.75×` (RMS 7.0)** | `[1.82, 1.21, 1.21]` | `[4.19, 3.15, 2.10]` | 颗粒适中 |
| **CineStill 400D `250D [10, 11, 18]`** | `[3.63, 2.42, 2.42]` | `[7.34, 4.19, 5.24]` | 极具真实 Kodak Vision3 电影三层彩色颗粒质感 |

> **LUT 精度实测（Pro 400H on L1000237）**：`use_luts=True` vs `use_luts=False` 像素级差异 **`MAE = 0.000 / 255`、`PSNR = 99.90 dB`**（`1.94s` vs `1.88s`），精度完全无损。

---

## 矩阵 D — Tri-X 迫冲 Bug 修复、Double-X 相纸与 Provia 白场校正

1. **`Tri-X 400` 1:1 切片**：原 `OLD BUG (8.1)` 把迫冲颗粒错误砍半，画面异常糊滑（`1px=0.61`）；修复对齐至 `17 × 1.25 = 21.25` 后恢复了硬朗有机的银盐颗粒。
2. **`Double-X 5222`**：`Ilford MGRC G2`（`L=88.6 std=76.3`）反差硬朗通透；`Kodak 2302`（`L=86.6 std=69.9`）略偏灰柔，保持 `ilford_mgrc_deluxe_grade2`。
3. **`Provia 100F`**：保留 `white_correction: true`、`black_correction: false`、`black_level: 0.01`。
