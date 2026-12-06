# 1:1 35mm 暗盒建模与渲染参数清单（Gate 2 复核用）

> **用途**：汇总当前 Gate 2 素模（[build_canister_master.py](file:///home/gusisong/Code/gss-film-lab/scripts/build_canister_master.py) 与 [iso1007_dimensions.json](file:///home/gusisong/Code/gss-film-lab/scripts/specs/iso1007_dimensions.json)）的全部几何、路径、相机与渲染参数，并与用户提供的 Kodak 400TX 实拍参考图逐项对比，便于确定微调数值。
> **状态**：待用户复核确认后修改素模；暂未进入 Gate 3（贴图与批量渲染）及 `frontend/public/canisters/`。

---

## 一、ISO 1007 / GB/T 9185-2003 基准尺寸（23 项）

来源：[iso1007_dimensions.json](file:///home/gusisong/Code/gss-film-lab/scripts/specs/iso1007_dimensions.json)

### 1. 马口铁圆筒壳体（`tinplate_shell`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `shell_outer_diameter_mm` | `24.8` | mm | 主圆柱外径（半径 `12.4` mm） |
| `shell_height_mm` | `41.6` | mm | 壳体总高 |
| `sheet_metal_thickness_mm` | `0.27` | mm | 冲压马口铁板厚 |
| `printable_height_mm` | `37.6` | mm | 上下盖边缘之间的可印刷/贴图标签高度 |

### 2. 切向防漏光出片口（`tangent_light_trap_lip`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `lip_tangent_protrusion_mm` | `4.5` | mm | 出片口沿切线方向超出主圆柱外径（`12.4` mm）的伸出量（前缘 `X = -16.9` mm） |
| `lip_outer_thickness_mm` | `3.2` | mm | 出片口前后外壁总厚度 |
| `lip_slot_gap_mm` | `2.66` | mm | 扣除两层板厚（`2 × 0.27` mm）后的内腔开口间距 |
| `velvet_recess_mm` | `0.6` | mm | 防漏光植绒相对金属唇口的缩进深度 |

### 3. 上下冲压钢盖（`crimped_steel_end_caps`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `cap_outer_diameter_mm` | `25.4` | mm | 端盖外径（相对壳体单边外扩 `+0.30` mm，半径 `12.7` mm） |
| `cap_rim_height_mm` | `2.0` | mm | 端盖卷边翻边高度 |
| `cap_recess_depth_mm` | `1.1` | mm | 端盖顶面/底面同心凹台深度 |

### 4. 不对称片轴（`asymmetric_spool_core`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `total_height_with_spool_mm` | `47.2` | mm | 暗盒底面至片轴顶部总高度 |
| `spool_top_protrusion_mm` | `5.6` | mm | 片轴相对壳体顶部（`41.6` mm）的伸出高度 |
| `spool_top_od_mm` | `11.5` | mm | 片轴伸出段外径（半径 `5.75` mm） |
| `spool_top_id_mm` | `7.1` | mm | 片轴顶部内孔径（半径 `3.55` mm，当前径向壁厚 `2.20` mm） |
| `spool_bottom_flush_offset_mm` | `0.2` | mm | 片轴底端相对暗盒底平面的内缩量 |

### 5. 裸露片头与 KS 齿孔（`exposed_film_leader`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `enabled_for_stocks` | `["unexposed_black"]` | — | 仅未拍黑盒启用片头，其余状态隐藏 `Film_Leader` |
| `film_width_mm` | `35.0` | mm | 135 胶片全幅宽度 |
| `film_thickness_mm` | `0.14` | mm | 片基厚度 |
| `ks_perf_width_mm` | `1.98` | mm | KS 方孔宽度 |
| `ks_perf_height_mm` | `2.80` | mm | KS 方孔高度 |
| `ks_perf_pitch_mm` | `4.75` | mm | 齿孔中心节距 |
| `ks_perf_corner_radius_mm` | `0.50` | mm | KS 齿孔四角圆角半径 |
| `leader_exposed_length_mm` | `48.5` | mm | 唇口以外伸出的总弧长（含绕壳过渡段与右侧悬伸段） |

---

## 二、Blender 程序化几何参数（[build_canister_master.py](file:///home/gusisong/Code/gss-film-lab/scripts/build_canister_master.py)）

坐标系约定：单位制 `METRIC` / `MILLIMETERS`（`MM = 0.001`）。局部坐标系中，`Z` 为暗盒轴线（`0 ~ 41.6` mm），出片口默认位于 `-X / -Y` 切向位置，随后由父节点 `Canister_Root` 绕 Z 轴旋转到相机视角。

### 1. 壳体 `Body_Shell`
- 圆柱基准半径：`r_base = 12.4` mm。
- 出片口位置：`x_lip = -16.9` mm；前切线壁 `y_front = -12.4` mm（在 `x = 0, y = -12.4` 与圆柱 $C^1$ 相切）；后壁 `y_back = -9.2` mm。
- 后壁凹过渡圆角：$C^1$ 圆弧半径 `r_fillet = 3.5` mm，圆心 `cy = -5.7` mm、`cx = -sqrt(15.9^2 - 5.7^2) ≈ -14.843` mm。
- 板厚与收边：壁厚 `0.27` mm；唇口前端卷边中心沿 `-X` 偏移 `-0.27 * 0.45 = -0.1215` mm。
- 垂直范围：`z_bot = 0.25` mm ~ `z_top = 41.35` mm；横向环切高度 `z_levels = sorted({0.25, 2.0, 20.8, 39.6, 41.35})`。
- UV 映射：`u` 为外周长归一化弧长（`0..1`），`v = clamp((z - 2.0) / 37.6, 0, 1)`。

### 2. 防漏光植绒 `Velvet_Trap`
- `X` 向范围：`x_velvet_front = -16.3` mm（相对唇口缩进 `0.6` mm）~ `x_velvet_back = -10.4` mm。
- `Y` 向双条分布：`y_front_inner = -12.13` mm、`y_back_inner = -9.47` mm，单条植绒厚 `pad_thick = 0.92` mm（中间留缝 `0.82` mm）。
- `Z` 向范围：`z0 = 1.4` mm ~ `z1 = 40.2` mm，倒角 `0.12` mm（`2` 段）。

### 3. 上下端盖 `Cap_Top` / `Cap_Bottom`
- 轮廓方式：当前按 `build_canister_perimeter_mm(spec, radial_offset_mm=+0.30)` 跟随壳体 + 唇口的“钥匙孔/水滴形”截面放大冲压（主圆 `OD = 25.4` mm，唇口盖缘 `x = -17.2` mm，后圆角 `r_fillet = 3.2` mm）。
- 卷边参数：翻边高度 `rim_h = 2.0` mm（顶盖底缘 `z_rim_edge = 39.6` mm，底盖顶缘 `2.0` mm）；外滚边弧 `0.32` mm；顶面内收 `inset_xy = 0.68` mm；内裙边偏置 `0.35` mm。
- 同心阶梯凹台与中心孔：`r_step = 10.1` mm（`96` 段）斜收至 `9.55` mm，凹台高度 `z_recess = 40.5` mm（顶）/ `1.1` mm（底）；中心孔半径 `r_bore = 6.10` mm（`11.5 / 2 + 0.35`），翻边高度 `z_inner_skirt = 39.9` mm（顶）/ `1.7` mm（底）。

### 4. 片轴 `Spool_Core`
- 高度范围：`z0 = 0.2` mm ~ `z1 = 47.2` mm（`64` 段圆周分段）。
- 外/内径与壁厚：`r_out = 5.75` mm（`OD 11.5` mm），`r_in = 3.55` mm（`ID 7.1` mm），**当前径向壁厚 `2.20` mm**。
- 倒角与内腔：顶部外倒角 `0.35` mm / `0.30` mm，内倒角 `0.25` mm / `0.30` mm；中心盲孔底面 `z_floor = 39.2` mm；内部横筋 `y = ±0.65` mm（厚 `1.3` mm），`z = 39.7 ~ 45.0` mm。

### 5. 裸露片头 `Film_Leader`（顺时针绕背后出片路径）
- 暗盒内起始段：中心位于 `y_slot = -10.8` mm，从 `x_root = -10.4` mm 到唇口 `x_lip_tip = -16.9` mm（内部弧长 `u_lip = 6.5` mm）；`z_mid = 20.8` mm，全宽 `35.0` mm（`z = 3.3 ~ 38.3` mm）。
- 世界坐标平面路径（在 `Canister_Root` 绕 Z 旋转 `yaw_deg = -60.0°` 后）：
  - 唇口出口点：`p_lip_w = (-17.803, +9.236)` mm，初始切线方向 `dir_lip_w = (-0.5, +0.866025)`。
  - 三次贝塞尔过渡段：`P0 = (-17.803, +9.236)`，`P1 = (-20.803, +14.432)`，`P2 = (-8.5, +14.4)`，`P3 = (0.0, +14.4)`。
  - 贴壳圆弧绕行段：以 `(0, 0)` 为圆心、半径 `r_wrap = 14.4` mm 顺时针绕行 `90° -> 78°`，脱离点 `(+2.994, +14.085)` mm。
  - 右侧直线悬伸段：沿切线 `dir_ex = (+0.9781, -0.2079)` 伸出 **`exit_len = 24.5` mm**，最远端到达约 **`(+26.96, +8.99)` mm**（相对圆柱右侧边缘 `X = +12.4` mm 额外伸出 **`~14.56` mm**）。
- 片舌阶梯裁切与齿孔布局：
  - 阶梯起点 `u_cut_start = l_total - 22.0` mm，终点 `u_cut_end = l_total - 17.5` mm。
  - 下半幅裁切线 `v_step_bot = -3.0` mm，右侧保留舌片垂直范围 `z = 17.8 ~ 38.3` mm（舌高 `20.5` mm），尖端圆角 `R = 3.2` mm。
  - 上下排 KS 齿孔中心：`v_perf_top = +14.1` mm（`z = 34.9` mm）、`v_perf_bot = -14.1` mm（`z = 6.7` mm），首孔起始 `u_first = u_lip + 1.0 = 7.5` mm，节距 `4.75` mm，终止于 `l_total - 2.4` mm 之前。
  - 网格细分：沿弧长 `u` 每 `1.0` mm 切分一次，挂载 Solidify `0.14` mm 与 EdgeSplit `35°`。

---

## 三、机位、旋转与渲染参数

| 类别 | 参数 | 当前值 | 说明 |
| --- | --- | --- | --- |
| 暗盒姿态 | `yaw_deg`（`Canister_Root`） | `-60.0°` | 绕 Z 轴顺时针（CW）旋转角度，控制左侧切向翼面宽度与正面视角 |
| 相机 | `lens` / `sensor_width` | `110.0` mm / `36.0` mm | 近似无畸变中长焦产品镜头 |
| 相机 | `target` | `(+4.2, 0.0, 22.8)` mm | 略向 `+X` 偏移以兼顾右侧片头 |
| 相机 | `pitch_deg` / `dist` | `10.0°` / `232.0` mm | 俯视角与物距 |
| 环境光 | `studio_small_08_2k.exr` | `Strength = 0.95`，`Rot Z = -38.0°` | Poly Haven CC0 棚拍 HDRI |
| 补光 | `Rim_Area_Light` | `1.6 W`，尺寸 `18 × 90` mm，位置 `(+75, +65, +42)` mm | 指向 `(0, 0, +22)` mm 的右侧轮廓背光 |
| 地面 | `Darkroom_Ground_Bounce` | `0.4 × 0.4` m，`Z = -0.02` mm | `visible_camera = False`，`visible_shadow = False`，暗灰漫反 `0.004/0.004/0.005`，粗糙度 `0.92` |
| 渲染器 | Cycles | 后端优先级 `OPTIX -> CUDA -> CPU`；`samples = 48`（素模）/ 目标 `1320×1680`；阈值 `0.015`；OIDN 降噪；透明底 `film_transparent = True` | 素模四视图预览分辨率与正式输出保持一致比例 |

---

## 四、与 Kodak 400TX 实拍参考图的差异审计与微调建议

对比当前的 `scratch/clay_review.png` 与用户提供的 Kodak 400TX 实拍图，核心视觉差异集中在以下 4 点：

| 对比维度 | 当前建模现状 | Kodak 400TX 实拍参考图特征 | 建议微调方向（待确认） |
| --- | --- | --- | --- |
| **1. 右侧片头伸出长度** | `exit_len = 24.5` mm，最右端 `X ≈ +27.0` mm（超出圆柱右缘 `~14.56` mm，约占圆柱直径 `59%`），右侧完整露出 3 个方孔且末尾留白较长 | 右侧伸出长度显著更短（估算超出圆柱右缘 **`~10.5 ~ 11.5` mm**，约占圆柱直径 `42% ~ 46%`），最右端几乎紧贴第 3 个齿孔外缘收尾（末尾留白极短） | 将 `exit_len` 从 `24.5` mm 缩短至 **`18.5 ~ 20.5` mm**（对应 `leader_exposed_length_mm` 同步下调约 `4 ~ 6` mm），同时收紧 `u_cut_start/u_cut_end` 使裁切台阶与实拍图匹配 |
| **2. 暗盒旋转角度 `yaw_deg`** | `-60.0°` CW，正面偏右、左侧平直切向翼面在画面中略显宽厚（投影宽 `~7.9` mm） | 左侧翼面更窄更收拢（更靠近圆柱左边缘切线），印刷圆筒正面朝向更正 | 将 `yaw_deg` 从 `-60.0°` 调整为 **`-68.0° ~ -72.0°` CW**，同步微调 `target.x`（如 `+2.5 ~ +3.0` mm）以居中构图 |
| **3. 片轴壁厚（`spool_top_id_mm`）** | `OD = 11.5` mm、`ID = 7.1` mm → 径向壁厚高达 **`2.20` mm**，素模 View 1/2/4 中显得过厚实 | 顶部片轴筒壁薄而锐利（估算径向壁厚约 **`1.1 ~ 1.25` mm**，内孔更大） | 保持 `OD = 11.5` mm 不变，将 `spool_top_id_mm` 由 `7.1` mm 放宽至 **`9.0 ~ 9.3` mm**（同步调整 `Cap_Top` 中心孔与 `Spool_Core` 倒角） |
| **4. 端盖造型（工艺路线确认）** | 跟随壳体+唇口的**原厂冲压马口铁“钥匙孔”端盖**（金属唇口包裹内缩植绒，常见于 Portra / Provia / CineStill 等原厂铁壳） | 实拍图为**可拆式塑料卡口圆形端盖**（`25.4` mm 纯圆盖，不包覆左侧直翼，黑色植绒在上下端略微外露于唇口台阶） | **需您定夺**：① 继续保留**原厂冲压铁壳**造型（符合 Portra/Provia/250D 等现代主流胶卷真实质感，仅修短片头/调角度/减薄片轴）；或 ② 改用类似实拍图的**圆形端盖 + 独立外露植绒翼片**造型 |
