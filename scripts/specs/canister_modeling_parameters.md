# 1:1 35mm 暗盒建模与渲染参数清单（Gate 2 精修版）

> **用途**：汇总当前 Gate 2 精修版素模（[build_canister_master.py](file:///home/gusisong/Code/gss-film-lab/scripts/build_canister_master.py) 与 [iso1007_dimensions.json](file:///home/gusisong/Code/gss-film-lab/scripts/specs/iso1007_dimensions.json)）的全部几何、路径、相机、渲染参数与 Gate 3 材质/布局锁死红线，用于 Gate 2 目视放行。
> **状态**：已按用户复核规格完成素模精修并重渲 `scratch/clay_review.png`；待目视确认后再推进 Gate 3（贴图与批量渲染），未改动 `frontend/public/canisters/`。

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
| `velvet_recess_mm` | `-0.15` | mm | 防漏光植绒相对金属唇口前缘的缩进量（负值表示前缘微露 `0.15` mm 黑绒边） |

### 3. 上下冲压钢盖（`crimped_steel_end_caps`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `cap_outer_diameter_mm` | `25.4` | mm | 纯圆端盖外径（半径 `12.7` mm，单边外扩 `+0.30` mm） |
| `cap_rim_height_mm` | `2.0` | mm | 端盖卷边翻边高度 |
| `cap_recess_depth_mm` | `1.1` | mm | 端盖顶面/底面同心凹台深度 |

### 4. 不对称片轴（`asymmetric_spool_core`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `total_height_with_spool_mm` | `47.2` | mm | 暗盒底面至片轴顶部总高度 |
| `spool_top_protrusion_mm` | `5.6` | mm | 片轴相对壳体顶部（`41.6` mm）的伸出高度 |
| `spool_top_od_mm` | `11.5` | mm | 片轴伸出段外径（半径 `5.75` mm） |
| `spool_top_id_mm` | `9.15` | mm | 片轴顶部内孔径（半径 `4.575` mm，**径向壁厚减薄至 `1.175` mm**） |
| `spool_bottom_flush_offset_mm` | `0.2` | mm | 片轴底端相对暗盒底平面的内缩量 |

### 5. 裸露片头与 KS 齿孔（`exposed_film_leader`）
| 参数键名 | 当前值 | 单位 | 说明 |
| --- | --- | --- | --- |
| `enabled_for_stocks` | `["unexposed_black"]` | — | 仅未拍黑盒启用片头，其余 12 款胶卷全部隐藏 `Film_Leader` |
| `film_width_mm` | `35.0` | mm | 135 胶片全幅宽度 |
| `film_thickness_mm` | `0.14` | mm | 片基厚度 |
| `ks_perf_width_mm` | `1.98` | mm | KS 方孔宽度 |
| `ks_perf_height_mm` | `2.80` | mm | KS 方孔高度 |
| `ks_perf_pitch_mm` | `4.75` | mm | 齿孔中心节距 |
| `ks_perf_corner_radius_mm` | `0.50` | mm | KS 齿孔四角圆角半径 |
| `leader_exposed_length_mm` | `43.0` | mm | 唇口以外伸出的总弧长（含绕壳过渡段与右侧带微曲悬伸段） |

---

## 二、Blender 程序化几何参数（[build_canister_master.py](file:///home/gusisong/Code/gss-film-lab/scripts/build_canister_master.py)）

坐标系约定：单位制 `METRIC` / `MILLIMETERS`（`MM = 0.001`）。局部坐标系中，`Z` 为暗盒轴线（`0 ~ 41.6` mm），出片口默认位于 `-X / -Y` 切向位置，由父节点 `Canister_Root` 绕 Z 轴旋转到相机视角。

### 1. 壳体 `Body_Shell`
- 圆柱基准半径：`r_base = 12.4` mm。
- 切向出片唇：`x_lip = -16.9` mm；前切线壁 `y_front = -12.4` mm（在 `x = 0, y = -12.4` 与圆柱 $C^1$ 相切）；后壁 `y_back = -9.2` mm。
- 后壁凹过渡圆角：$C^1$ 圆弧半径 `r_fillet = 3.5` mm，圆心 `cy = -5.7` mm、`cx = -sqrt(15.9^2 - 5.7^2) ≈ -14.843` mm。
- 板厚与锐边：壁厚 `0.27` mm；唇口前端卷边中心沿 `-X` 偏移 `-0.27 * 0.45 = -0.1215` mm；挂载并应用 `EdgeSplit`（`35°`），体现薄马口铁折弯锐度。
- 垂直范围：`z_bot = 1.85` mm（`rim_h - 0.15`）~ `z_top = 39.75` mm（`h_shell - rim_h + 0.15`），主圆柱各嵌入端盖翻边 `0.15` mm 消缝，左侧切向金属唇在端盖上下肩处独立探出。
- 横向环切高度：`z_levels = sorted({1.85, 2.0, 20.8, 39.6, 39.75})`。
- UV 映射：`u` 为外周长归一化弧长（`0..1`），`v = clamp((z - 2.0) / 37.6, 0, 1)`。

### 2. 防漏光植绒 `Velvet_Trap`
- `X` 向范围：`x_velvet_front = -17.05` mm（相对唇口前缘 `-16.9` mm 微露 `0.15` mm 黑绒边）~ `x_velvet_back = -10.4` mm。
- `Y` 向双条分布：`y_front_inner = -12.13` mm、`y_back_inner = -9.47` mm，单条植绒厚 `pad_thick = 0.96` mm（中间留缝 `0.74` mm 供 `0.14` mm 片基无穿模穿过）。
- `Z` 向台阶外露：`z0 = 0.85` mm（`rim_h - 1.15`）~ `z1 = 40.75` mm（`h_shell - rim_h + 1.15`），相对金属唇口上下缘（`1.85` / `39.75` mm）**各多探出 `1.0` mm**，紧贴纯圆端盖卷边侧肩且不穿模，倒角 `0.22` mm（`3` 段）。

### 3. 上下纯圆冲压端盖 `Cap_Top` / `Cap_Bottom`
- 轮廓方式：`96` 段绕 Z 轴**纯圆形旋转体**（`r_cap = 12.70` mm、`OD = 25.4` mm），**不再包覆左侧切向出片唇**。
- `Cap_Top` 截面轮廓 `(r, z)`（mm，`Cap_Bottom` 做 `z -> 41.6 - z` 镜像）：
  - `(12.38, 39.60)` -> `(12.70, 39.60)`：底缘锐利冲压台阶暗缝；
  - `(12.70, 41.42)` -> `(12.647, 41.547)` -> `(12.52, 41.60)`：外滚边倒角收缩至 **`0.18` mm**，消除粗橡胶圈感；
  - `(10.25, 41.60)` -> `(10.12, 41.52)` -> `(9.85, 40.50)`：利落同心凹台折角（`cap_recess_depth_mm = 1.1` mm）；
  - `(6.00, 40.50)` -> `(6.00, 39.90)`：中心孔半径 **`r_bore = 6.00` mm**（`11.5 / 2 + 0.25`），紧凑贴合片轴。
- 棱线处理：挂载并应用 `EdgeSplit`（`32°`）。

### 4. 片轴 `Spool_Core`
- 高度范围：`z0 = 0.2` mm ~ `z1 = 47.2` mm（`64` 段圆周分段）。
- 外/内径与壁厚：`r_out = 5.75` mm（`OD 11.5` mm），`r_in = 4.575` mm（`ID 9.15` mm），**径向壁厚 `1.175` mm**。
- 顶部倒角与内腔结构：顶部内外倒角均锐化至 **`0.16` mm**；中心盲孔底面 `z_floor = 39.2` mm；内部横筋 `y = ±0.55` mm（厚 `1.1` mm），`z = 39.7 ~ 44.8` mm；内壁新增 **`4` 条纵向传动加强肋**（方位 `45° / 135° / 225° / 315°`，向内凸出 `0.55` mm、宽 `0.80` mm，`z = 39.2 ~ 46.0` mm）；挂载并应用 `EdgeSplit`（`35°`）。

### 5. 裸露片头 `Film_Leader`（顺时针绕背后、短悬伸带微曲）
- 暗盒内起始段：中心位于 `y_slot = -10.8` mm，从 `x_root = -10.4` mm 到唇口 `x_lip_tip = -16.9` mm（内部弧长 `u_lip = 6.5` mm）；`z_mid = 20.8` mm，全宽 `35.0` mm（`z = 3.3 ~ 38.3` mm）。
- 世界坐标平面路径（在 `Canister_Root` 绕 Z 旋转 `yaw_deg = -71.0°` 后）：
  - 唇口出口点：`p_lip_w = (-15.714, +12.463)` mm，初始切线方向 `dir_lip_w = (-0.325568, +0.945519)`。
  - 三次贝塞尔过渡段：`P0 = (-15.714, +12.463)`，`P1 = (-17.179, +16.718)`，`P2 = (-7.5, +14.4)`，`P3 = (0.0, +14.4)`。
  - 贴壳圆弧绕行段：以 `(0, 0)` 为圆心、半径 `r_wrap = 14.4` mm 顺时针绕行 `90° -> 66°`，脱离点 `(+5.857, +13.155)` mm。
  - 右侧带微曲悬伸段：沿切线 `dir_ex = (+0.9135, -0.4067)` 伸出 **`exit_len = 19.2` mm**，同时沿法线 `norm_ex` 叠加二次弧弯 `0.80 * t²` mm 与轻微纵向扭转 `0.25 * t² * (v / 17.5)` mm，最远端到达 **`(+23.72, +6.07)` mm**（相对圆柱右缘 `X = +12.4` mm 额外伸出 **`11.32` mm**）。
- 片舌阶梯裁切与齿孔布局：
  - 阶梯起点 `u_cut_start = l_total - 16.5` mm，终点 `u_cut_end = l_total - 12.5` mm，尖端圆角 `R = 2.0` mm（`tip_r = 2.0` mm）。
  - 下半幅裁切线 `v_step_bot = -3.0` mm，右侧舌片范围 `z = 17.8 ~ 38.3` mm（舌高 `20.5` mm）。
  - KS 齿孔由右端倒推排布：最右孔中心锚定于 `u_last = l_total - 1.9` mm（按节距 `4.75` mm 向左递减至 `u_lip + 1.0`），上下排中心 `v_perf_top = +14.1` mm（`z = 34.9` mm）、`v_perf_bot = -14.1` mm（`z = 6.7` mm），使最右连续 3 枚齿孔完整/半露紧凑收尾。
  - 网格细分：沿弧长 `u` 每 `1.0` mm 切分，挂载 Solidify `0.14` mm 与 EdgeSplit `35°`。

---

## 三、机位、旋转与渲染参数

| 类别 | 参数 | 当前值 | 说明 |
| --- | --- | --- | --- |
| 暗盒姿态 | `yaw_deg`（`Canister_Root`） | `-71.0°` | 绕 Z 轴顺时针（CW）旋转角度，收窄左侧切向翼面投影、端正圆筒正面 |
| 相机 | `lens` / `sensor_width` | `110.0` mm / `36.0` mm | 近似无畸变中长焦产品镜头 |
| 相机 | `target` | `(+2.5, 0.0, 22.8)` mm | 配合缩短片头收紧水平偏移，筒身轴心居中且底部齐平于 `Z = 0` |
| 相机 | `pitch_deg` / `dist` | `8.5°` / `232.0` mm | 减小俯视角，使暗盒纵向比例更修长挺拔 |
| 环境光 | `studio_small_08_2k.exr` | `Strength = 0.95`，`Rot Z = -38.0°` | Poly Haven CC0 棚拍 HDRI |
| 补光 | `Rim_Area_Light` | `1.6 W`，尺寸 `18 × 90` mm，位置 `(+75, +65, +42)` mm | 指向 `(0, 0, +22)` mm 的右侧轮廓背光 |
| 地面 | `Darkroom_Ground_Bounce` | `0.4 × 0.4` m，`Z = -0.02` mm | `visible_camera = False`，`visible_shadow = False`，暗灰漫反 `0.004/0.004/0.005`，粗糙度 `0.92` |
| 渲染器 | Cycles | 后端优先级 `OPTIX -> CUDA -> CPU`；`samples = 48`（素模）/ 目标 `1320×1680`；阈值 `0.015`；OIDN 降噪；透明底 `film_transparent = True` | 13 张复用同一相机框体 |

---

## 四、本轮精修对照清单（相对初版 Gate 2）

| 项目 | 初版参数 | 本轮精修值 | 目标效果 |
| --- | --- | --- | --- |
| 上下端盖 | 跟随唇口钥匙孔形，`0.32` mm 粗滚边，`r_bore = 6.10` mm | **纯圆形**（`OD 25.4` mm，不包覆唇口），滚边 **`0.18` mm**，`r_bore = 6.00` mm，应用 `EdgeSplit 32°` | 薄钣金冲压锐度，消除粗橡胶圈感 |
| 植绒 `Velvet_Trap` | `velvet_recess = +0.6` mm（藏死），`Z = 1.4 ~ 40.2` mm | `velvet_recess = -0.15` mm（微露黑绒边），`Z = 0.85 ~ 40.75` mm（上下探出 `1.0` mm） | 还原 135 暗盒左上/左下黑绒台阶剪影 |
| 片轴 `Spool_Core` | `ID = 7.1` mm（壁厚 `2.20` mm），倒角 `0.35 / 0.25` mm，仅横筋 | `ID = 9.15` mm（壁厚 `1.175` mm），倒角 **`0.16` mm**，新增 **4 条内壁纵肋** | 干脆薄壁注塑 ABS 机械内腔质感 |
| 片头 `Film_Leader` | `exit_len = 24.5` mm（右探出 `14.56` mm），全直 | `exit_len = 19.2` mm（右探出 **`11.32` mm**），`u_last = l_total - 1.9` mm / `tip_r = 2.0` mm，叠加 **`0.80` mm 弧弯 + `0.25` mm 微扭** | 消除长留白与硬纸板感，露出紧贴右缘的 3 枚齿孔 |
| 姿态与相机 | `yaw = -60°`，`pitch = 10.0°`，`target.x = +4.2` mm | `yaw = -71.0°`，`pitch = 8.5°`，`target.x = +2.5` mm | 正面端正、比例挺拔、片翼收敛 |

---

## 五、Gate 3 材质与布局锁死红线（预先锁定，防止漂移）

1. **端盖材质**：上下纯圆冲压钢盖统一使用**缎面黑烤漆金属（Satin-Black Painted Steel）**，禁止裸银色铁盖。
2. **正面标签视角（方案 A）**：主品牌 Logo 与色块居中面向相机，DX 金属编码留在背面，正面右侧不得露出 DX 方块。
3. **片头开关**：仅 `unexposed_black` 显示暗琥珀棕半透片头，其余 12 款已显影胶卷全部隐藏 `Film_Leader`。
4. **分装电影卷材质**：Kodak Vision3（`5203 / 5207 / 5219`）保持黑铁盒底材 + 三段式哑光纸标（上下缘各留 `1 ~ 1.5` mm 裸露黑铁边）。
