# GSS Personal Film Lab（`Film Lab`）产品需求规格说明书（PRD）

> **文档状态**：定稿（Stage -1 治理基线）
> **基线依据**：`m10_personal_film_lab_v3_4.md` 与已敲定选型决策
> **系统定位**：按 **3–5 年持续演进的个人生产级系统** 标准建设的私人云端胶片冲扫机，服务于旅行当天从徕卡相机导入 DNG 到输出唯一 24MP 仿胶片全尺寸成片的完整暗房工作流。

---

## 1. 产品定位与反功能膨胀红线

本项目**不是**通用在线修图工具或网盘相册，而是一台**极度克制、低干扰、忠于传统暗房三段式节奏的私人云端冲扫机**。

### 1.1 明确裁剪项（Out-of-Scope，严禁在任何版本擅自引入）
* 局部修图工具：涂抹、修复画笔、液化、径向/线性渐变遮罩、AI 抠图或消除。
* 通用参数堆砌：RGB/HSL 曲线编辑器、锐化、清晰度、去朦胧、暗角、色散校正、镜头畸变矫正、任意裁剪/旋转自由构图、花哨装饰边框拼图、水印贴纸（*注：解耦的 ISO 1007 物理 135 齿孔边条合成 `negs/film35` 属于真实底片翻拍/扫描隐喻，不在禁用之列，见 `ADR-013`*）。
* 社交与多租户系统：多用户注册、评论点赞、公开分享广场、与本地 Immich 自动双向同步（*注：`~/film-lab-data/immich-prints/<roll_slug>/` 同盘 POSIX 硬链接单向只读导出属于零空间文件系统归档，与 Immich 完全解耦，不在禁用之列，见 `ADR-016`*）。
* 滑块实时联动渲染：前端拖动曝光或色温滑块时自动触发云端重算（严禁，必须显式点击「重新出样」 / `PROOF`）。

### 1.2 分期边界（严禁 P2 功能提前塞入 P0/P1）
* **P0（架构地基）**：仓库与治理、SQLite WAL + Alembic、`RenderProvider` 抽象 + `ModalRenderProvider`、Proxy Auth + 二进制直传 + `job_id` 幂等、真 DNG 校验与 SHA-256 去重、磁盘 20GB 水位熔断、僵尸任务重置与 24h 分片 GC、Docker 日志轮转、`ExifTool` 回写与 `recipe.json`、统一 `sRGB` ICC、Modal 四态灯与三层余额防线、前后端解耦 + Design Tokens 层、核心暗房三段式界面。
* **P1（出行实战 + 下一阶段）**：iOS/iPadOS `standalone` PWA（`Film Lab`）+ 3 套定制桌面 Icon 选型与深色 Splash Screen、全暗房零汉字与 Leica 字体栈（`LeicaSans`/`LG1050` 本地插槽 + `D-DIN`）、物理防潮柜门锁 4 位 PIN 自动解锁（`DryCabinetDoorOverlay`）、零占位 `Pull-to-Load` 下拉装卷与 3 列干燥箱/方案 A 玻璃显影缸、单页零滚动暗盒收藏柜与全局档案统计铭牌、60s 西德图录复古视觉与 180ms 红蜡笔挑片交互、单卷 `<= 36` 张物理上限与超量自动拆卷（按文件名自然递增排序、追加自动顺延、`MAX+1` 不重排帧号）、方案 B「安全灯微弱单色潜影」未显影态（本地抽 DNG 内嵌预览零 Modal 耗时）、PrintFile 35-6B 6×6 虚拟无酸底片袋接触印相与物理 `CUT` 空槽、统一 120Hz ISO 1007 观片器与 `DarkroomControls`、24MP 晾片绳灯箱与默认无齿孔纯净全画幅母版输出（支持对个别照片按需单张切换 `35MM` 齿孔版或 `PAPER` 相纸白边版）、`immich-prints/` 零空间 POSIX 硬链接单向导出、任意阶段 `ADD DNG`/`DEV +N`、`RE-ROLL` 整卷换卷与滤镜清洗、空盒 `DISCARD` 与非空 `DELETE ROLL`、iOS Screen Wake Lock + 严格单分片（4MB）串行低内存读取器 + 指纹断点续传、成片双通道交付（`navigator.share` + 整卷终稿 ZIP）、每日 `VACUUM INTO` 热备脚本、Tailscale Serve 自动 HTTPS + 90 天 Cookie 4 位数字 PIN 鉴权，以及 **Stage 2E AI 阅卷选卷**（结合整卷画面内容、机身/镜头 EXIF、拍摄时间与 27 款胶卷特性输出 1 个最佳推荐 + 2 个备选推荐）。
* **P2（长周期演进，首版仅预留数据结构与接口位，不实现业务逻辑）**：10x 放大镜按需「6 卷试条」单解码批处理对比（1200px 优先路由 8 vCPU CPU，24MP 终稿走 T4 GPU）、`archived` 冷热分层归档（清理 `raw/` 保留画廊成片与记录）、第三方 Bark/ntfy/Telegram Webhook 主动推送（*注：原生 iOS PWA Web Push 与全链路后台异步化已按 `ADR-033` 提前交付*）、GitHub Actions 自动单测 CI、按镜头（如 `11879` / `11891`）统计出片率与差异化标定。

---

## 2. 用户画像、器材光学与胶片定标原则

### 2.1 拍摄器材与源文件验证标准
* **当前主力机身**：Leica M10（24MP 无低通滤镜全画幅传感器）。
  * **真 DNG 强制校验**：14-bit 无损压缩 DNG，原始 SubIFD 传感维度 `5984x3992`（裁切有效画面 `5976x3992`，单张约 25–33MB）；机内直出 JPG 分辨率为 `5952x3968`。后端入库必须校验 TIFF/DNG 魔数、`DNGVersion` 标签与像素维度（兼容 `5984x3992` 与 `5976x3992`），坚决拦截误传的预览 JPG 或其他格式文件。
  * **多机身扩展预留**：校验规则以可配置机型规则表实现，数据库记录 `camera_model`、`lens_model`、`lens_code_6bit`，确保仓库与架构（`gss-film-lab`）长期支持未来新增机身。
* **镜头光学配合哲学（现代高反差 ASPH 路线）**：
  * **现役主力**：Leica Summicron-M 35mm f/2 ASPH 一代（6-bit 编码 `11879`）。
  * **规划镜头**：Leica Summilux-M 50mm f/1.4 ASPH 一代（`11891`）。
  * **配合原则**：现代 ASPH 镜头提供通透锐利的“骨”，`spektrafilm-rs` 物理光谱引擎提供柔顺的高光滚落与醇厚染料密度的“皮”。底层引擎**严格忠于原版底座与各卷官方 Datasheet**（默认关闭防光晕或按极克制物理特性锁定、颗粒由各卷官方曲线原生决定，绝不在前端暴露颗粒/光晕/校色滑块，亦不在引擎外叠加自创后处理算法）。

### 2.2 移动端导卡链路（使用约定）
* 少量应急单张可通过机身 Wi-Fi（Leica FOTOS 导出纯 DNG）；
* 旅行整卷优先通过外接 SD 读卡器直连 iPhone/iPad，使用 iOS「文件（Files）」App 批量选图上传，规避 iOS「照片」App 将 `DNG+JPG` 合并导致误传 JPG 的问题。

### 2.3 全量 27 + 1 款常用胶卷库（4 大工艺分组 + `unexposed_black` 未显影态）
> **上游底座与资料库复用原则（`ADR-014`）**：光谱渲染基座、官方数字化胶卷资料库（`data/profiles/*.json`，CC BY-SA 4.0）以及 ISO 1007 齿孔边条引擎（`film35`）均直接复用 **`noahhaasis/negs`**（并参考上游 `andreavolpato/spektrafilm` 与 `turbasvin/spektrafilm-rs`），严禁手写编造曲线。

#### `C-41 · NEG`（11 款）
| 胶卷代号（ID） | 展示名称 | 上游 Profile JSON（`data/profiles/`） | 暗盒微标色点 | 物理建模路径与相纸配对 |
| :--- | :--- | :--- | :--- | :--- |
| `kodak_portra_160` | Kodak Portra 160 | `kodak_portra_160.json` | 暖金（主力日常） | 虚拟负片 + `kodak_portra_endura` |
| `kodak_portra_400` | Kodak Portra 400 | `kodak_portra_400.json` | 琥珀金 | 虚拟负片 + `kodak_portra_endura` |
| `kodak_portra_800` | Kodak Portra 800 | `kodak_portra_800.json` | 焦糖琥珀 | 虚拟负片 + `kodak_portra_endura` |
| `kodak_ektar_100` | Kodak Ektar 100 | `kodak_ektar_100.json` | 红金 | 虚拟负片 + `kodak_portra_endura` |
| `kodak_gold_200` | Kodak Gold 200 | `kodak_gold_200.json` | 暖金日光 | 虚拟负片 + `kodak_portra_endura` |
| `kodak_ultramax_400` | Kodak Ultramax 400 | `kodak_ultramax_400.json` | 街头橙金 | 虚拟负片 + `kodak_portra_endura` |
| `kodak_aerocolor_iv_2460` | Kodak Aerocolor 100 | `kodak_aerocolor_2460.json` | 航空朱红 | 虚拟负片 + `kodak_portra_endura` |
| `fuji_pro_400h` | Fujifilm Pro 400H | `fujifilm_pro_400h.json` | 青绿人像 | 虚拟负片 + `fujifilm_crystal_archive_typeii` |
| `fuji_superia_xtra_400` | Fujifilm Superia 400 | `fujifilm_xtra_400.json` | 日系翠绿 | 虚拟负片 + `fujifilm_crystal_archive_typeii` |
| `fuji_c200` | Fujifilm C200 | `fujifilm_c200.json` | 经典草绿 | 虚拟负片 + `fujifilm_crystal_archive_typeii` |
| `harman_phoenix_200` | Harman Phoenix 200 | `harman_phoenix_200.json` | 火焰砖红 | 虚拟负片 + `kodak_portra_endura` |

#### `E-6 · SLIDE`（3 款）
| 胶卷代号（ID） | 展示名称 | 上游 Profile JSON（`data/profiles/`） | 暗盒微标色点 | 物理建模路径与相纸配对 |
| :--- | :--- | :--- | :--- | :--- |
| `fuji_provia_100f` | Fujifilm Provia 100F | `fujifilm_provia_100f.json` | 富士绿蓝 | 正片染料透射光谱 + D50 观片灯箱 |
| `fuji_velvia_50` | Fujifilm Velvia 50 | `fujifilm_velvia_50.json` | 富士品红 | 正片染料透射光谱（AF3-0221E2，CC BY-SA 4.0） |
| `kodak_ektachrome_e100` | Kodak E100 | `kodak_ektachrome_100.json` | 柯达蓝 | 正片染料透射光谱 + D50 观片灯箱 |

#### `CINE · MOTION`（6 款）
| 胶卷代号（ID） | 展示名称 | 上游 Profile JSON（`data/profiles/`） | 暗盒微标色点 | 物理建模路径与相纸配对 |
| :--- | :--- | :--- | :--- | :--- |
| `kodak_vision3_50d` | Kodak Vision3 50D | `kodak_vision3_50d.json` | 阳光金 | 虚拟负片 + `kodak_2383` 电影正片打印 |
| `kodak_vision3_250d` | Kodak Vision3 250D | `kodak_vision3_250d.json` | 日光琥珀 | 虚拟负片 + `kodak_2383` 电影正片打印 |
| `kodak_vision3_200t` | Kodak Vision3 200T | `kodak_vision3_200t.json` | 青蓝钨丝 | 虚拟负片 + `kodak_2383` 电影正片打印 |
| `kodak_vision3_500t` | Kodak Vision3 500T | `kodak_vision3_500t.json` | 钨丝钢蓝 | 虚拟负片 + `kodak_2383` 电影正片打印 |
| `cinestill_400d` | CineStill 400D | `cinestill_400d.json` | 日光朱橙 | 虚拟负片 + `kodak_portra_endura` |
| `cinestill_800t` | CineStill 800T | `cinestill_800t.json` | 霓虹青蓝 | 虚拟负片 + `kodak_portra_endura` |

#### `B&W · SILVER`（7 款）
| 胶卷代号（ID） | 展示名称 | 上游 Profile JSON（`data/profiles/`） | 暗盒微标色点 | 物理建模路径与相纸配对 |
| :--- | :--- | :--- | :--- | :--- |
| `ilford_fp4_plus` | Ilford FP4 Plus | `ilford_fp4_plus.json` | 温润银灰 | 虚拟黑白负片 + `ilford_mgrc_deluxe_grade2` |
| `ilford_hp5_plus` | Ilford HP5 Plus | `ilford_hp5_plus.json` | 银盐灰 | 虚拟黑白负片 + `ilford_mgrc_deluxe_grade2` |
| `ilford_delta_3200` | Ilford Delta 3200 | `ilford_delta_3200.json` | 深炭银灰 | 虚拟黑白负片 + `ilford_mgrc_deluxe_grade2` |
| `kodak_tmax_100` | Kodak T-MAX 100 | `kodak_tmax_100.json` | 现代浅锡 | 虚拟黑白负片 + `ilford_mgrc_deluxe_grade2` |
| `kodak_trix_400` | Kodak Tri-X 400 | `kodak_trix400_d76_8min.json` | 经典暗黄 | 虚拟黑白负片 + `ilford_mgrc_deluxe_grade2` |
| `kodak_double_x_5222` | Kodak Double-X 5222 | `kodak_doublex.json` | 电影暖灰 | 虚拟黑白负片 + `ilford_mgrc_deluxe_grade2` |
| `fuji_acros_100_ii` | Fujifilm Acros 100 II | `fujifilm_acros_100_ii.json` | 精密青灰 | 虚拟黑白负片 + `ilford_mgrc_deluxe_grade2` |

> **未显影状态暗盒（`unexposed_black`）**：全库仅 `unexposed_black` 保留外露暗琥珀色 35mm 片头，其余 27 款已显影胶卷暗盒一律无外露片头。

### 2.4 物理拍摄与送冲决策项（严格区分“整卷化学定调”与“单张印相光学微调”）

> **参数克制与物理一卷一味原则**：一卷 135 胶片在真实暗房中只会装入同一片种、用同一套测光定调拍摄、在同一个显影罐中完成一次化学显影（`C-41` / `E-6` / `B&W`）。因此前 **3 项（胶卷型号、曝光定调、冲洗工艺）严格锁定在「整卷级别」**（在暗房工作台「入罐显影 / 整卷重冲」时统一指定）；单张 10× 观片放大镜（Level 3）仅保留真实放大机与拍摄镜头阶段的 **2 项光学微调（前置滤镜、成片曝光补偿）**。继续**明确移除**独立颗粒开关（`grain`）、独立光晕开关（`halation`）、前端相纸选择（`paper`，后端按品牌与片种自动匹配专属相纸）以及数码扫描校色（`temp_shift` / `tint_shift`）等数码修图参数。

**整卷级决策项（入罐显影 / 整卷重冲）**：
1. **胶卷型号（`stock`）**：上述 27 选 1。加载对应官方 Datasheet 光谱、银盐颗粒、防光晕特性及自动匹配的品牌/片种冲印相纸基线。
2. **彩负/电影/黑白曝光定调（`exposure_rating`）**：`标准 (Box)` | `过曝 +2/3`（`over_2_3`） | `过曝 +1`（`over_1`）。由 27 款卷的能力位矩阵控制（`supports_overexposure_rating`：彩色负片、电影负片、黑白负片开放；彩色反转片自动隐藏并锁定 `box`）。后端提高底片端 `camera.exposure_compensation_ev`（`+0.67` / `+1.0`）并开启放大机 `print_exposure_compensation` 自动抵消亮度，还原“负片低 ISO 过曝拍摄、冲扫拉回正常亮度”的柔滑高光与细腻暗部。
3. **冲洗工艺（`process_mode`）**：`标准 (N)`（`normal`） | `迫冲 +1`（`push_1`） | `迫冲 +2`（`push_2`）。由 `supports_push_process` 控制（彩色负片、电影负片、黑白负片开放；**反转片锁定 `标准 E-6`**，前端仅展示只读工艺标牌）。迫冲时联动提升原生 `density_curves_morph.gamma_factor` 并按比例放大原生 `grain.rms_granularity`。（*架构预留未来 P2 黑白卷显影液扩展位*）。

**单张级决策项（Level 3 观片放大镜 · 光学微调）**：
4. **镜头前置滤镜（`lens_filter`）**：分两类独立/组合配置：
   * **柔光镜（`diffusion`）**：`无`（`none`，默认） | `黑柔 1/8`（`bpm_1_8`） | `黑柔 1/4`（`bpm_1_4`），直接映射 `spektrafilm-rs` 原生 `camera.diffusion_filter`（`black_pro_mist`）；
   * **色温转换滤镜（`color_temp`）**：由 `supports_color_temp_filter` 控制（彩色卷开放，黑白负片 v1.0 先关闭）。`无`（`none`，默认，使用相机实拍 `as_shot` 白平衡） | `80A` / `80B`（基于原图 `as_shot` 色温相对正 Mired 偏移变冷） | `85` / `85B`（基于原图 `as_shot` 色温相对负 Mired 偏移变暖），在解码层通过原生 `io.raw_white_balance` 施加物理滤镜色温覆盖。
5. **成片曝光补偿（`exposure_ev`）**：`-2.0` 至 `+2.0 EV`（步进 `0.1 EV`，默认 `0.0`）。仅用于修正实拍测光偏差：彩负优先调节放大机 `enlarger.print_exposure`；反转片调节正片曝光 `camera.exposure_compensation_ev`。

> **显式触发原则**：单张 Level 3 仅展示当前整卷只读铭文（片种/定调/工艺）并提供上述第 4、5 项光学微调，参数改动仅停留在本地待提交态，只有用户点击**「重新出样」**才发起一次 1200px 接触印相小样渲染请求；已出 24MP 终稿的底片若重新出样，状态标记为 `print_dirty = true` 提示用户单独重冲覆盖 24MP 终稿。所有有效字段完整写入 `frames.params_json`、`prints/<stem>_<stock>.recipe.json` 与渲染幂等指纹中。

---

## 3. 核心业务流程与状态机

### 3.1 三段式暗房工作流
1. **装卷上传与潜影建卷（Create Roll, Auto-Split ≤ 36 & Latent Stage）**：
   * 建卷与选卷解耦：下拉装卷建卷时**只填卷名**（默认预填日期，不锁定胶卷）；在执行「入罐显影（`DEV`）」前（含 `0/36` 空卷与潜影卷），干燥箱与停泊栏一律渲染哑光纯黑暗盒（`unexposed_black`）。
   * 单卷物理上限严格锁定 **36 张（`01A`–`36A`）**。iOS「文件」App 批量多选后，前端按文件名自然递增排序并自动一张接一张 4MB 串行上传，满 36 张自动顺延新建下一卷（如 `2026-12-01_Kyoto-Day1 #2`）；物理帧号入库即按 `MAX + 1` 永久冻结，红蜡笔划除或 Level 3 硬删除（`REMOVE`）均**绝不重排存留帧号**（尾部自然回收，中间留暗灰剪片空槽）。
   * **任意活跃阶段追加与整卷/空盒回收**：只要未清理原片（`raw_purged = false`），任意阶段均支持 `ADD DNG` 追加新帧（落本地潜影、自动继承当前整卷配方、底部显式 **`DEV +N`** 补冲，绝不自动计费）；空卷支持在 `···` 中手动 **`DISCARD`**，非空卷仅可在卷详情右上角 `···` 底部通过 GitHub 式卷名精确全等核验执行 **`DELETE ROLL`**（含红蜡笔划除帧、活跃任务返回 `409 ACTIVE_JOBS_RUNNING`，绝不触碰 `modal_usage_ledger`）；删空最后一帧绝不自动销毁卷；后台 24h 分片 GC 自动回收 24h 失败溢出空卷（`auto_created = true`）与 7 天废弃空暗盒。
   * **零前端哈希与服务端真去重**：前端不计算 SHA-256，仅传 `filename` + `total_size` 做快速去重与断点续传匹配；分片合并落盘 `mac-server` 后由后端流式计算真实 SHA-256 完成最终去重，随后立即在本地提取 DNG 内嵌预览执行 EXIF 物理旋正（`Orientation = 1`）并对齐 `3:2` 生成 **800px 安全灯单色潜影与 320px 轻量缩略图**（`latent_ready`，零 Modal 消耗）。
   * （*P1 后期/P2*：可选调用 AI 视觉模型“暗房技师”基于本地抽样缩略拼图总结本卷场景并推荐 1 款胶卷）。用户确认本卷胶卷型号与 `EI`/`PUSH` 滚花拨轮并点击 `DEV` 后，Modal 为本卷统一显影生成 1200px 接触印相小样（后端同步切出 320px 缩略图），前端仅在有进行中任务时按 `2.5s` 条件轮询并在 `visibilitychange` 解锁回前台时立即强刷进度。
2. **虚拟无酸底片袋审片（PrintFile 35-6B 三级渐进式检视）**：
   * **Level 1（6×6 无酸底片袋全局概览）**：空卷中央仅置细线圆环 `+`（`LOAD`）；有帧时平铺 6 条横向 6 格胶片带，仅加载 `320px` 轻量缩略图，废除绿色圆点改用三阶介质视觉反差（红蜡笔 `opacity: 0.35` + `180ms` 红斜杠 → 小样 `82%` 明度 → 24MP `100%` D50 全亮 + 银色四角裁切准星 `⌜ ⌝ ⌞ ⌟` + 右下角蚀刻 `24M` 冲孔标，`print_dirty` 转琥珀虚线）；
   * **Level 2（单条 6 帧居中放大检视）**：点击任意一条胶片带压暗背景居中放大该条 6 帧（`l2-middle-viewport` 垂直轨道切换 + `rAF` 像素级横向滚动实时联动右上角 `6×6` 缩图琥珀点，按需加载 `1200px` 接触印相与完整 ISO 1007 齿孔边字），支持左右滑动、红蜡笔挑片与三通道退出；
   * **Level 3（10× 观片放大镜与单张光学暗房台）**：`#1C1A17` 中性暖暗灰衬底；顶部只读整卷铭文 + 右上角 `···`（含硬删除 `REMOVE`）；底部可拖拽横向机械游标 `EV` 刻度尺与 `BPM`/`WB` 分段档位，严格显式点击 `PROOF` 出样并支持静止长按 `A/B` 对比。
3. **正式放大精冲、后台预合成与默认无齿孔纯净交付（Print & Hardlink Export）**：
   * 点击 `PRINT`（已选 N 张），后端调度 Modal（T4 GPU）将选中底片逐张渲染为唯一 **24MP 全尺寸无边框纯净 sRGB 母版（`5976×3992`）**；
   * 回传后在 `mac-server` 本地通过 `ExifTool` 无损拷贝完整原始元数据并写入胶片名称注释，同时落盘伴生 `recipe.json`（含 `engine_commit`），并同步按 `IMMICH_EXPORT_BORDER`（**默认 `none`**）在 `~/film-lab-data/immich-prints/<roll_slug>/` 建立同盘 POSIX 硬链接；
   * **精冲后后台低优先级预合成**：`mac-server` 后台以 `nice -n 15` + 全局单并发锁（`Semaphore(1)`）串行调用 `negs/film35` 预合成带 135 齿孔版（紧接调用 `ExifTool` 完整继承母版 EXIF 与 `sRGB` ICC，且不覆盖新画布宽高）。**Film Lab Print Box 默认保存 `FULL` 无齿孔纯净全画幅母版**，仅当用户对个别照片有需求时按需单张切换 `35MM` 齿孔版并经 `navigator.share` 直接写入 iOS 相册（零 CPU 峰值与零等待）。

### 3.2 底片状态机
```text
uploading ──(分片合并 + 真DNG校验 + SHA-256去重 + 36张自动拆卷)──► latent_ready (本地安全灯单色潜影)
latent_ready ──(确认本卷胶卷并点击「入罐显影」)──────────────────────► contact_queued
contact_queued ──(Modal 1200px 渲染完成)──────────────────────────► contact_ready
contact_ready ──(整卷换卷 / 单张「重新出样」)──────────────────────► contact_queued
contact_ready ──(红蜡笔已选 + 点击「正式冲洗」)─────────────────────► print_queued
print_queued ──(Modal 24MP 纯净母版 + ExifTool + recipe)─────────► print_ready
print_ready ──(修改参数并「重新出样」)─────────────────────────────► print_dirty (显示最新小样，提示重冲覆盖24MP)
print_dirty ──(点击「重冲此张 24MP」)─────────────────────────────► print_queued
任意渲染阶段 ──(重试3次仍失败 或 401/402熔断)──────────────────────► failed / halted (保留任务可一键恢复重试)
```

---

## 4. 前端美学与 iOS / iPadOS PWA 规格

### 4.1 架构原则（先立品位基调、渐进式打磨）
* **技术栈**：React + TypeScript + Vite。
* **绝对解耦**：仅通过 `/api/v1/*` RESTful JSON 与后端通信；视觉层全部由独立 `frontend/src/tokens/tokens.css`（CSS Custom Properties）驱动，不引入厚重后台管理组件库，便于未来数年随时更换排版、微交互与图标而不动后端。

### 4.2 Standalone 桌面应用化（`Film Lab`）
* `manifest.webmanifest`：`name: "GSS Film Lab"`、`short_name: "Film Lab"`、`display: "standalone"`、`orientation: "any"`、`background_color: "#12110F"`、`theme_color: "#12110F"`。
* Apple Meta：`apple-mobile-web-app-capable="yes"`、`apple-mobile-web-app-status-bar-style="black-translucent"`、`viewport-fit=cover` + 全局 `env(safe-area-inset-*)` 贴合刘海/灵动岛与底部指示条。
* **定制图标与无缝暗色启动屏**：
  * 高分辨率直角正方形 PNG（`180×180`、`192×192`、`512×512`，**严禁自带圆角**，由 iOS 自动裁切 Squircle 蒙版，主视觉收敛于中心 **72% 安全区**内），具体规格见 [`docs/PWA_UX_AND_QA_GUIDE.md`](./PWA_UX_AND_QA_GUIDE.md)；
  * 现行生产桌面图标已更新为**平视视角 35mm 黑铬暗盒**（[`icon-canister.svg`](../frontend/public/icon-canister.svg) 光栅化 `canister-{180,192,512}.png?v=2`）；另保留旧版 `rangefinder` / `canister` / `loupe` 候选方案。
  * 启动屏背景严格锁定 `#12110F`（中央极简等宽 `FILM LAB` 与弱琥珀呼吸点），杜绝冷启动白屏闪切。
* **防误触与手势**：全局禁用文本选择与系统长按保存浮层（`user-select: none`、`-webkit-touch-callout: none`）以及整页橡皮筋露白回弹（`overscroll-behavior: none`）；放大镜支持双指捏合与双击缩放。

### 4.3 视觉语言、双端布局与 60s 西德图录精修原则（v3.4 / ADR-015 v4）
* **全暗房「零汉字」与 Leica 字体双层栈**：除「Modal 通道与账本」后台诊断抽屉及用户自定义卷名外，**所有暗房前端界面严禁出现任何汉字 UI 文案与说明性长句**（移除所有教学式人话注释与状态汉字胶带贴纸），以 `1.5px` 金属蚀刻图标与极简英文机械代码呈现（`C-41 · NEG` / `EI` / `PUSH` / `EV` / `BPM` / `WB` / `PROOF` / `HOLD A/B` 等）。`tokens.css` 预置 `LeicaSans` / `LG1050` 本地 `.gitignore` 插槽并默认加载开源 `D-DIN` / `DINish`（`tabular-nums`）。
* **色彩与 60s 西德图录体系**：暖硫化橡胶炭黑基底（`#12110F` / `#1A1816` / `#1C1A17` / `#221F1C`）、典藏象牙白（`#EAE3D2`）、暖铅灰（`#8E8679`）、暖香槟黄铜金属细线与选中框（`#C2A679`）、安全灯琥珀（`#D98A2B`）、复古暗红蜡笔（`#C93B2B`）、全局 `2.8%` 静态 SVG 微颗粒底纹，以及「黑铬机身实体机械键 + 左侧凹陷式琥珀指示点」。
* **首页 48px 单顶栏、零占位 `Pull-to-Load` 与四端响应式干燥箱（Dry Cabinet Shelf）**：
  * 顶栏左侧为 3:2 旁轴微标 + `FILM LAB`（轻点平滑回顶），右侧仅保留双态视图切换图标（`3×3` 收藏柜 ↔ 双层搁板干燥箱）与微缩状态灯 `●`；
  * 顶部通过 120fps `rAF` + `translate3d` + `L * tanh(dy / K)` 渐进阻尼实现 `Pull-to-Load` 下拉装卷（`>=68px` 切换琥珀 `RELEASE TO LOAD` 与过片锁止微声，`0 ROLLS` 时中央虚影暗盒 `LOAD FIRST ROLL` 兜底）；
  * 60s 西德图录复古暗盒（约 20° 微俯视、纯圆缎面钢盖暖香槟卷边、左侧 C 形哑黑植绒护边，仅 `unexposed_black` 保留右侧暗琥珀 35mm 片头，经「AI 视觉锚点生图 + `scripts/normalize_canisters.py` `--body-height-ratio 0.85` 高度归一化、中灰棚拍外缘暗室收边与底边 `0 px` 齐平」输出 `660×840` RGBA，**全量 28/28 已实装上线**）按 iPhone 竖屏 **`3 列`** / 横屏 **`5 列`**、iPad 竖屏 **`4–5 列`** / 横屏 **`6 列`** 正立落于 2.5D 陈列龛 `48px` 纵深拉丝暗炭铝台面中段（`perspective(460px) rotateX(56°–69°)` + `10px` 暖香槟倒角前缘 + 3 层接地影 + `0.65×` 颗粒背板 + 顶部暖白光锥与微弱玻璃反光）；**彻底移除旧版右上角牛皮胶带状态贴纸**，仅留 **2 行极简铭文**（卷主题 + 本地时区日期/张数或琥珀 `UNEXPOSED · N/36`），并按首帧 EXIF `DateTimeOriginal` 归类年/月吸顶与速跳索引；`developing`/`printing` 时外罩方案 A 硼硅玻璃显影缸（SVG 波纹与弯月面）。
* **单页零滚动「暗盒收藏柜（Collector's Shadowbox）」与「蚀刻档案铭牌」**：深胡桃炭黑立体外框 + 内凹深绒空格，按 $C_{\min}=5$、$R(C)=\operatorname{round}(C/0.78)$ 动态扩格（`30/48/63/80/108/...`、横屏转置），按时间正序加载 `160×204` 缩略 WebP；底部铭牌展示有效卷时间跨度、总卷数与总导入帧数（含红蜡笔、不含 24M）、`6px` 乳剂光谱色带与上拉分卷明细抽屉（默认仅列出 `roll_count > 0` 的已拍胶卷并标注 `X / 27 EMULSIONS`）。
* **选卷抽屉、46px 停泊栏与 PrintFile 35-6B 三级检视**：
  * 选卷抽屉采用三段固定 Flex（吸顶头 + 按 `C-41 · NEG` / `E-6 · SLIDE` / `CINE · MOTION` / `B&W · SILVER` 聚合排序的 4 列纯净 `1:1` 机背标墙 `frontend/public/film-tabs/` + 永久吸底可拖拽 `EI`/`PUSH` 滚花拨轮，`0.90` 油压惯性衰减与 `1.5–2px` 滚珠落槽回吸及 `E-6 LOCK` 锁片）；
  * 卷详情采用 48px 单顶栏（`<` | `6×6` ↔ `24M` 切换拨片 | `···`）+ 46px 灯箱旁微缩暗盒停泊栏（`22×28px` 暗盒 + 3 行铭文，轻点直达 `RE-ROLL`）+ `360ms` 干燥箱↔底片袋 FLIP 飞入/归位动效；
  * Level 1 废除绿点改用三阶介质反差（红蜡笔 `0.35`/斜杠 → 小样 `82%` → 24MP `100%` 银色四角裁切准星 + `24M` 冲孔标）；Level 2 采用 `l2-middle-viewport` 垂直切条 + `rAF` 联动右上角 `6×6` 缩图琥珀点 + 洁净 EXIF 铭文与 `1px` 暗房片门裁切细线；Level 3 锁定 `#1C1A17` 中性暖灰衬底、只读整卷铭文、右上角 `···`（`REMOVE`）与底部可拖拽 `EV` 标尺 + `BPM`/`WB` 分段 + `PROOF`/`HOLD A/B`。
* **4 位 PIN 锁屏、微声反馈与交付**：PIN 锁屏锁定 **4 位数字**，输完第 4 位自动提交解锁；全站嵌入轻量 Web Audio 物理微声脉冲（`detent`/`latch`/`switch`，后台抽屉可切换开关）；Print Box **默认保存 `FULL` 无齿孔 24MP 纯净全画幅母版**，支持对单张照片按需切换 `35MM` 齿孔版；全部动效曲线统一收敛于 `tokens.css` 并尊重 `prefers-reduced-motion`（完整前端规格见 [`docs/PWA_UX_AND_QA_GUIDE.md`](./PWA_UX_AND_QA_GUIDE.md)）。

### 4.4 iOS Safari 实战上传与交付防坑
* **Wake Lock**：批量上传期间调用 `navigator.wakeLock.request('screen')`，并在界面保持极简状态反馈与断点续传恢复。
* **严格单分片串行读取**：任意时刻内存仅持有当前 1 个 `file.slice(offset, offset + 4MB)`，绝不并发读取多张 30MB DNG 防止 Safari 标签页 OOM 崩溃。
* **指纹与服务端真实 SHA-256 去重**：前端按文件名排序串行切片上传（不计算 SHA-256），服务端 `init` 按 `filename + total_size` 匹配断点续传/去重，落盘后流式算真 SHA-256 完成最终防重。
* **直接存入 iOS 相册交付**：移动端 Print Box 默认以 `FULL`（无齿孔 24MP 纯净全画幅母版）直接通过 `navigator.share({ files })` 存入 Apple「照片」相册，个别照片可按需单张切换 `35MM` 齿孔版（后端保留一次性 Ticket + `/prints.zip` 接口供桌面归档脚本按需调用）。

---

## 5. 云端算力、通道健康与三层预算防线

### 5.1 `RenderProvider` 与物理渲染一致性
* 后端只依赖 `RenderProvider` 接口，`ModalRenderProvider` 为生产实现，`MockRenderProvider` 用于本地单测与离线开发。
* **上游基座复用与不重复造轮子（`ADR-014`）**：云端物理渲染基座、胶卷资料库与本地 `film35` 齿孔引擎统一优先复用 `noahhaasis/negs`（兼容参考 `spektrafilm-rs` / `spektrafilm`），所有后续渲染、解码、档案与光学滤镜需求须先检索上述上游成熟方案，禁止自研重复实现。
* **两段式零 GPU 空转传输 + 幂等**：DNG 上传与 24MP 成片回传均走临时中转卷 `gss-film-lab-staging` 高速数据面（禁止 Base64，上传期零 GPU 计费、单张上限 `60MB`），Proxy-Auth HTTP 端点仅收发轻量 JSON 控制与遥测头（`job_id`、`staging_key`、`output_key`、5 项参数），超时 `120s`；容器删输入写输出后 `commit()`，`mac-server` 拉取成片后立即删除输出对象，确保云端零持久化。
* **Modal 安全与防烧钱参数（强制写死）**：
  * 启用 **Modal Proxy Auth（`requires_proxy_auth=True`）**，由 Modal 边缘网关直接拦截非法请求，绝不唤醒容器；
  * `scaledown_window = 20`（严格锁定 15–30 秒）；
  * `max_containers = 4`（严格限制 3–5 路）；
  * **严禁开启** Region Pinning 与 Non-preemptible 实例。
* **物理尺度一致与元数据闭环**：
  * 1200px 接触印相与 24MP 终稿均按 **35mm 全画幅物理宽（36.0mm）** 传入 `spektrafilm-rs`，等比计算光晕与颗粒；
  * 大小图统一内嵌 `sRGB` ICC Profile；
  * `mac-server` 本地调用 `ExifTool` 从 `raw/` 无损复制 EXIF 到 `prints/` 并追加胶片说明，同时生成 `prints/<stem>_<stock>.recipe.json`。

### 5.2 四态状态灯、零空耗监控与熔断重试
* **四态机械指示灯**：
  * `Ready`（绿）：配置完整、近期调用成功；
  * `Active`（黄）：正在冷启动或并发渲染中（显示 `active/max` 并发数）；
  * `Degraded`（橙）：出现瞬时超时或正在退避重试；
  * `Offline / Halted`（红）：`401/403` 鉴权失效、`402` 额度耗尽、网络不可达或触发本地预算熔断锁。
* **零空耗健康检查铁律**：严禁定时轮询调用云端渲染函数探活；默认综合配置与最近任务结果判断，仅在用户手动点击「测试通道」时执行一次极轻无 GPU 探活路由。
* **重试与熔断**：网络超时/5xx 执行最多 3 次指数退避（`5s -> 15s -> 45s`）；遇 `401/402/403` **立即熔断整条渲染队列**，保留待处理任务在 SQLite，人工排查后可一键恢复。

### 5.3 三层余额防线（适配 Starter 每月 `$30` 免费额度）
1. **第一层（平台级）**：用户于 Modal Dashboard 设置 Workspace 月度硬消费上限（如 `$25.00` 或 `$28.00`）。
2. **第二层（本地实时账本 `modal_usage_ledger`）**：Modal 每次返回响应头附带 `X-Compute-Seconds` 与硬件规格，`mac-server` 按费率表并分摊保活窗口时长实时记账，自然月 UTC 1 日 00:00 自动归零；支持前端手动录入官方 Dashboard 实测已用金额校准偏移。
3. **第三层（PWA 仪表盘与软件熔断）**：实时显示本月估算已用/剩余额度、出片张数、单张均价及直达 Modal Billing Dashboard 链接；达到 **80%（$24.00）** 顶部预警；达到 **90%（$27.00）** 自动软件熔断阻止新渲染请求（支持前端知情后手动临时解锁）。

---

## 6. 核心 RESTful JSON API 契约（v1）

所有接口均以 `/api/v1` 为前缀；除 `/api/v1/auth/login` 与 `/api/v1/system/ping` 外均需有效 HttpOnly Session Cookie（90 天有效期）。

### 6.1 鉴权（Auth）
* `POST /api/v1/auth/login`：`{ "pin": "..." }` -> 校验哈希后下发 `HttpOnly; Secure; SameSite=Lax` Cookie（90 天）；失败返回 `401`。
* `POST /api/v1/auth/logout`：清除 Session Cookie。
* `GET /api/v1/auth/session`：返回当前登录状态。

### 6.2 卷管理（Rolls）
* `GET /api/v1/rolls`：列出所有卷（严格按卷内首帧 EXIF `DateTimeOriginal` 归类年/月倒序，仅 `0/36` 空卷临时回退 `created_at`；含 `frame_count/36`、`stock_locked` 未定卷标识、待补冲 `latent_count`、潜影/接触印相/精冲完成数与 `default_stock`）。
* `POST /api/v1/rolls`：`{ "title": "2026.12.05", "default_stock"?: "..." }` -> `default_stock` 可选，新建默认未定卷（`stock_locked=false`），生成规范 `slug` 目录及 `raw/`、`contact/`、`prints/` 子目录。
* `GET /api/v1/rolls/{roll_id}`：返回卷详情与所属全部 `frames` 列表（含物理帧号 `frame_number`、`params_json`、`selected_for_print`、当前渲染阶段与遥测）。
* `DELETE /api/v1/rolls/{roll_id}`：删除整卷。当 `frame_count == 0`（含红蜡笔划除帧在内无任何帧）时兼容无请求体直接 `DISCARD`；当 `frame_count > 0` 时，若存在活跃任务（`uploading` / `contact_queued` / `print_queued` / 队列中 `RenderJob` / 活跃 `UploadSession`）返回 `409 ACTIVE_JOBS_RUNNING`，否则校验请求体 `{ "confirm_title": "..." }` 与 `roll.title` 严格全等（不匹配返回 `409 CONFIRM_TITLE_MISMATCH`）；单事务原子删除 `upload_sessions`、`render_jobs`、`frames` 与 `rolls`（**绝不触碰 `modal_usage_ledger`**）并 `COMMIT`，随后将 `rolls/<slug>` 与 `immich-prints/<slug>` 原子重命名为 `.deleting_<uuid>` 后异步清理。（后台 24h 分片 GC 亦自动清理 24h 失败溢出空卷与 7 天废弃空暗盒。）
* `POST /api/v1/rolls/{roll_id}/develop`：`{ "stock": "...", "exposure_rating": "...", "process_mode": "..." }` -> 确认整卷胶卷、定调与显影工艺（锁定 `stock_locked=true`）后，将本卷内所有 `latent_ready` 底片（含任意阶段 `ADD DNG` 后的显式 **`DEV +N`** 补冲）送入 Modal 批量显影生成 1200px 接触印相。
* `POST /api/v1/rolls/{roll_id}/apply-stock`（`RE-ROLL`）：`{ "stock": "...", "scope": "all", "exposure_rating": "...", "process_mode": "..." }` -> 强制 `scope="all"` 整卷换卷重显影；清空并删除原有 24MP 终稿、35mm 齿孔版、recipe sidecar 与 `immich-prints/` 硬链接（`print_dirty = false`、`border_35mm_status = "none"`），按能力位矩阵自动清洗不支持滤镜（如切黑白时清 `color_temp`，保留 `diffusion` 与 `exposure_ev`），全卷递增 `render_generation`；`raw_purged = true` 时返回 `409 Conflict`。
* `POST /api/v1/rolls/{roll_id}/print`：将本卷所有 `selected_for_print=true` 且尚未出最新 24MP 终稿的底片送入正式冲洗队列。
* `POST /api/v1/rolls/{roll_id}/prints-zip-ticket?border=none|35mm` / `GET /api/v1/rolls/{roll_id}/prints.zip`：（默认 `border=none` 纯净全画幅；移动端 PWA 前台统一采用勾选后直存 iOS 相册方案）。
* `GET /api/v1/rolls/{roll_id}/raw.zip`：打包下载该卷原始 DNG（供归档冷备）。
* `DELETE /api/v1/rolls/{roll_id}/raw`：清理该卷 `raw/` 原始 DNG 并将 `rolls.raw_purged` 设为 `true`（前端置灰所有改参/重出样/精冲/`RE-ROLL`/`ADD DNG` 入口，后端对应入口返回 `409 Conflict`；保留 `contact/`、`prints/` 终稿、`immich-prints/` 硬链接与数据库记录）。
* *(P1 后期/P2 预留)* `POST /api/v1/rolls/{roll_id}/recommend-stock`：基于本地抽样 DNG 内嵌预览拼图调用视觉模型返回场景总结与推荐胶卷。

### 6.3 分片上传与磁盘熔断（Uploads）
* `POST /api/v1/uploads/init`：`{ "roll_id", "filename", "total_size" }`（可选附带 `sha256`；前端默认不算哈希）
  * 先检查磁盘剩余空间 `< 20 GiB` -> 直接拒绝返回 **`507 Insufficient Storage`**；
  * 若 `total_size > 60 MiB` -> 返回 **`413 Payload Too Large`**；
  * 若目标卷已清理原片（`raw_purged = true`）-> 返回 **`409 Conflict`**；
  * 若同卷组已有相同 `filename + total_size`（或匹配可选 `sha256`）-> 返回 `{ "status": "duplicate", "frame_id": ... }` 跳过重传；
  * 若存在未过期同 `filename + total_size` 会话 -> 返回已有 `uploaded_chunks` 列表实现断点续传；
  * 若目标卷已满 `36` 格，按文件名上传顺序顺延新建并绑定溢出卷（如 `<title> #2`，标记 `auto_created = true`）；响应返回实际归属 `target_roll_id` 与按 `MAX + 1` 分配的物理帧号 `frame_number`（`01A`–`36A`）。
* `PUT /api/v1/uploads/{session_id}/chunks/{chunk_index}`：接收 `application/octet-stream`（`<= 4 MiB`）。
* `POST /api/v1/uploads/{session_id}/complete`：合并分片 -> 磁盘流式算真 `SHA-256` 最终去重 -> 执行 `dng_validator`（校验真 DNG 与 M10 `5976x3992` 维度，拦截误传 JPG 返回 **`422 Unprocessable Entity`**）-> 解析写入基础 EXIF 字段（含 `DateTimeOriginal`）-> 落盘 `raw/` 并生成 EXIF 物理旋正且对齐 `3:2` 的 800px 安全灯潜影 + 320px 轻量缩略图（`latent_ready`；若所属卷已锁定胶卷则自动继承当前整卷配方并由底部 `DEV +N` 显式补冲）。

### 6.4 底片操作与资产获取（Frames）
* `PATCH /api/v1/frames/{frame_id}/selection`：`{ "selected_for_print": false }`（红蜡笔挑片状态切换；不释放 `36` 张物理帧号额度）。
* `DELETE /api/v1/frames/{frame_id}`（Level 3 `REMOVE`）：硬删除单帧，**存留帧号永久不可变**（新帧严格按 `MAX + 1` 分配），同步清理宿主机 `raw/`、`latent/`、`contact/`、`prints/` 与 `immich-prints/` 硬链接；删空最后一帧时绝不自动销毁卷。
* `POST /api/v1/frames/{frame_id}/preview`：`{ "stock", "exposure_rating", "process_mode", "lens_filter": { "diffusion", "color_temp" }, "exposure_ev" }` -> 显式 `PROOF` 并递增 `render_generation` 乐观锁（当前前端 UI 锁定整卷 `stock`/`exposure_rating`/`process_mode`，单张仅传当前卷值并调整 `lens_filter` 与 `exposure_ev`；仅更新接触印相 + 320px 缩略图，若已有 24MP 终稿则置 `print_dirty = true`；按 27 款卷能力位矩阵规范化参数）。
* *(P1 后期/P2 预留)* `POST /api/v1/frames/{frame_id}/test-strip`：在 10x 放大镜对单张底片触发单次 DNG 解码连跑 6 款胶卷 1200px 试条对比（优先路由 8 vCPU CPU）。
* `POST /api/v1/frames/{frame_id}/print`：单独将本张提交/重冲 24MP 纯净母版并同步更新 `immich-prints/` 硬链接，同时触发后台 `Semaphore(1)` 预合成 35mm 齿孔版（覆盖旧母版与 `recipe.json`）。
* `GET /api/v1/frames/{frame_id}/latent?size=full|thumb&v={gen}`：返回 800px 潜影或 320px 缩略图 JPEG（带 `?v=` 时返回 `immutable` 缓存头）。
* `GET /api/v1/frames/{frame_id}/contact?size=full|thumb&v={gen}`：返回 1200px 接触印相或 320px 缩略图 JPEG（带 `?v=` 时返回 `immutable` 缓存头）。
* `GET /api/v1/frames/{frame_id}/contact-baseline?v={gen}`：返回单帧持久化未微调 A/B 基准接触图 JPEG（`Alembic 0007_frame_baseline_contact`，`os.link` 零拷贝锚定，支持旧帧惰性回填）。
* `POST /api/v1/frames/{frame_id}/ev-bracket/async` / `GET /api/v1/frames/{frame_id}/ev-bracket/job` / `GET /api/v1/frames/{frame_id}/ev-bracket/{variant_key}` / `POST /api/v1/frames/{frame_id}/ev-bracket/apply`：异步渲染单帧 6+1 档 EV 包围曝光试条（默认 `-1.0..-0.3, 0.0 BASE, +0.3..+1.0`，按 `__ae1`/`__ae0` 缓存隔离），支持 `$0` 秒级应用选中档位至当前接触图。
* `GET /api/v1/frames/{frame_id}/print?border=none|35mm&v={gen}`：纯静态读取返回 24MP 终稿 JPEG（**默认 `border=none` 返回纯净全画幅母版**；`border=35mm` 返回后台预合成且已继承 EXIF/`sRGB` ICC 的齿孔版；带 `?v=` 时返回 `immutable` 缓存头）。

### 6.5 全局档案统计、Modal 通道与系统状态（Stats, Modal & System）
* `GET /api/v1/stats/archive`：返回收藏柜底部「蚀刻档案铭牌」所需的全局统计数据——仅统计有效卷（`frame_count > 0` 且已完成显影锁定胶卷型号），底片数量统计**总导入帧数（含红蜡笔划除帧，不含 24MP 精冲数）**，时间跨度取全部有效卷内最早与最晚 EXIF `DateTimeOriginal`，并返回按 27 款胶卷降序排列的分卷卷数与帧数明细。
* `GET /api/v1/modal/status`：返回四态状态灯、当前并发数、本月账本汇总（估算已用/校准后已用/剩余额度、小样数、终稿数、均价、是否 80% 预警或 90% 熔断）、最近一次任务遥测。
* `POST /api/v1/modal/probe`：用户手动点击「测试通道」时调用一次轻量无 GPU 探活路由。
* `POST /api/v1/modal/ledger/calibrate`：`{ "official_used_usd": 1.25 }`（手动对齐官方 Dashboard 账单）。
* `POST /api/v1/modal/circuit-breaker/unlock`：在 90% 软件熔断或队列停机排查后手动恢复队列。
* `GET /api/v1/system/storage`：返回宿主机 `DATA_ROOT` 总量、可用空间（GiB）及是否触发 `< 20 GiB` 熔断。

### 6.6 RAW Library（统一权威 `RawFiles` 总库、自动归档与时间轴选片）
* `GET /api/v1/vault/roots`：返回唯一只读权威根 `raw_library`（`/raw_library`，对应宿主机 `~/RawFiles`）。
* `GET /api/v1/vault/timeline?roll_id=...&filter=all|new&camera=...&sync=true`：按需立即巡检 `~/RawFiles/_Inbox/` 自动归档至 `Image/YYYY/YYYY-MM-DD/`（全局 `SHA-256` 去重、撞名加 `_<sha8>`），返回按拍摄日期倒序分组的 RAW 资产列表、归一化多相机筛选列表（含 `camera_label` 与 `FUJIFILM X100V` 等完整短名）及 `IN ROLL`/`LOADED` 状态（`filter=new` 自动隐藏已入卷资产）。
* `GET /api/v1/vault/browse?root=raw_library&path=...&roll_id=...&camera=...`：只读浏览 `RawFiles/` 物理目录树（`Image/`、`Scan/`、`_Inbox/`），与时间轴共用 `SHA-256` 1:1 状态匹配及多相机过滤。
* `GET /api/v1/vault/thumb?root=raw_library&path=...&size=320|1200&v=...`：按需 `seek()` 提取内嵌彩色 JPEG 预览并落盘缓存至 `/data/vault_cache/`（全局 `Semaphore(2)` 限流）；Fujifilm `.RAF` 同步经 `APP1 Exif` 纯 `seek()` 解析真实机型、拍摄时间与方向。
* `POST /api/v1/vault/import`：批量将选中 Leica M10 DNG 按自然排序导入目标卷（同卷严格按 `SHA-256` 禁重，跨卷允许重选冲扫，共用 36 帧拆卷与潜影生成）。
* *注*：`POST /api/v1/uploads/{session_id}/complete`（手机应急直传，仅由 `RAW LIBRARY` 顶栏无文字硬件微键触发）自动将原片同步归档至 `RawFiles/Image/YYYY/YYYY-MM-DD/`；Film Lab 前端对 `RawFiles` 严格只读，不提供删除原片或建目录写接口。1200px 放大预览灯箱支持横向滑动切图与动效、相邻帧预加载、紧凑两行元数据顶栏及 `□`/`☑` 等高拟物底栏 + 常驻超薄 `N SEL · +N ROLL(S)` 眉栏。

### 6.7 Web Push 通知与后台异步任务（Push & Background Jobs · `ADR-033`）
* `GET /api/v1/push/config`：返回 VAPID 公钥（若 `.env` 未显式配置，后端自动生成 P-256 密钥对并持久化至 `system_state["vapid_keypair"]`；默认 `VAPID_SUBJECT=mailto:gss-film-lab@users.noreply.github.com` 兼容 Apple APNs 校验）。
* `POST /api/v1/push/subscriptions` / `DELETE /api/v1/push/subscriptions`：注册或注销当前设备的 Web Push 订阅（端点、加密密钥 `p256dh`/`auth` 及独立推送偏好）。
* `GET /api/v1/push/subscriptions/status`：查询当前订阅状态及 6 项事件开关偏好。
* `PATCH /api/v1/push/subscriptions/preferences`：持久化更新 6 项推送事件开关（`roll_develop`、`roll_print`、`frame_print`、`ai_note`、`test_strip`、`system_alert`；第三梯队 `_Inbox` 自动归档不纳入推送）。
* `POST /api/v1/push/test`：向当前订阅发送一条真实锁屏测试推送，用于真机链路验收。
* `GET /api/v1/jobs/active` / `GET /api/v1/jobs/{job_id}`：查询后台异步任务列表与单任务进度/结果（基于 `background_jobs` 表，`Alembic 0006_ios_pwa_push_and_async_jobs`；应用启动自动重置僵尸任务）。
* `POST /api/v1/rolls/{roll_id}/ai-recommend/async`：异步提交整卷 `PRINTER'S NOTE` AI 阅卷手记生成，完成后推送结果摘要并附带深链。
* `POST /api/v1/frames/{frame_id}/test-strip/async`：异步提交单帧 6 卷试条对比任务，完成后推送摘要并附带深链。
* `POST /api/v1/vault/import/async`：异步批量导入 `RawFiles` 选中原片至目标卷（静默后台执行、前端轮询进度，不发送锁屏推送）。
* *推送约束*：采用 Push-Only `/sw.js`（零 `fetch` 缓存拦截，`Cache-Control: no-cache`，满足 Apple `userVisibleOnly` 必弹要求）；全量推送无前台抑制心跳；`RenderBatch` 配合原子 `notified: 0 → 1` 将整卷 `DEV` / `RE-ROLL` / `PRINT` 聚合为 **1 条汇总通知**（单帧 `PROOF` 与全量 `superseded` 跳过）；80%/90% 预算预警与 `401/402/403` 停机告警按解锁/跨月去重；文案采用简洁 Title/Sentence Case 主动换行排版（去除重复 `FILM LAB` 前缀，点击直达对应卷/帧，兼容锁屏 PIN 解锁后跳转）。

---

## 7. 存储目录规范与长周期运维要求

### 7.1 `mac-server` 人类可读目录布局（`~/film-lab-data`）
```text
film-lab-data/
├── db/
│   ├── lab.sqlite                         # SQLite (WAL) 核心数据库
│   └── backups/                           # 每日 VACUUM INTO 在线热备包
├── profiles/                              # 27 款常用胶卷物理配置文件（noahhaasis/negs）与 house_calibration.json
├── tmp_uploads/                           # 4MB 临时分片目录（超过 24h 自动 GC）
├── immich-prints/                         # 零空间同盘 POSIX 硬链接只读导出（受 IMMICH_EXPORT_BORDER=none|35mm 默认 none 控制）
│   └── 2026-12-01_Kyoto-Day1/
│       └── L1001024_Portra160.jpg
└── rolls/
    └── 2026-12-01_Kyoto-Day1/
        ├── raw/                           # 原始 M10 DNG
        │   └── L1001024.DNG
        ├── latent/                        # 安全灯单色潜影小样（本地零云端消耗提取）
        │   └── L1001024.jpg
        ├── contact/                       # 1200px 接触印相小样（永久保留供画廊浏览）
        │   └── L1001024.jpg
        └── prints/                        # 唯一 24MP 全尺寸成片与伴生配方
            ├── L1001024_Portra160.jpg
            └── L1001024_Portra160.recipe.json
```

### 7.2 运维红线与发布纪律
* **磁盘水位熔断**：剩余 `< 20 GiB` 拒绝新上传并在前端顶栏告警。
* **启动自检与 GC**：应用启动重置 SQLite 僵尸任务（`uploading` / `developing`）；定时任务每小时清理超过 24 小时未完成的临时分片。
* **数据库演进**：强制使用 Alembic 管理所有表结构升级，禁止删库重建。
* **Docker 日志轮转**：`max-size: "10m"`, `max-file: "3"`。
* **在线热备**：每日由宿主机定时器执行 `sqlite3 lab.sqlite "VACUUM INTO '...'"` 与 `profiles/` 归档（禁止直接 `cp` WAL 数据库）。
* **Tag 发布**：生产环境按语义化 Git Tag（如 `v1.0.0`）部署，便于异常时快速回滚。

---

## 8. 阶段验收标准（Acceptance Criteria）

* **阶段 -1**：私有仓库 `gusisong/gss-film-lab` 建立，`.gitignore`、`README.md`、`docs/PRD.md`、`agent.md`、`docs/DECISIONS.md` 已提交推送并获用户确认。
* **阶段 0**：Modal 无状态镜像（`LibRaw` + `spektrafilm-rs` CLI，严禁任何底座外自创像素后处理算法）跑通真实 M10 + `11879` DNG；产出 8 vCPU CPU vs T4/L4 GPU 实测耗时与单张成本报告；并产出 **4 项可视化参数对比评测集**经用户目视定稿固化进 `profiles/house_calibration.json`：
  1. **白平衡输入基准与 M10 内嵌校正**：对比 `as_shot` 与 `daylight`（及 `80A/80B` 物理滤镜覆盖），验证确认以 `as_shot` 为默认基线保障成片率，并确认 M10 DNG `OpcodeList` 校正策略；
  2. **反转片「D50 观片灯箱质感」专项标定**：评测 `glare`、`scanner.black_correction`、关闭 `auto_exposure` 与色域压缩在 `Velvia 50`（采自 `noahhaasis/negs` 官方数字化曲线）、`Provia 100F`、`E100` 上的通透感与 Dmax；
  3. **品牌/片种自动相纸配对**：按品牌与片种自动匹配专属冲印相纸（柯达彩负/CineStill 配 `kodak_portra_endura`、富士彩负配 `fujifilm_crystal_archive_typeii`、Vision3 电影卷配 `kodak_2383`、黑白卷配 `ilford_mgrc_deluxe_grade2`）；
  4. **现代 ASPH 镜头（`11879`）微反差、迫冲与滤镜全局标定**：在锁死 `film_format = 36.0mm` 下定稿原生颗粒/DIR 观感、彩负迫冲（`+1 / +2`）联动系数与黑柔滤镜（`1/8 / 1/4`）物理强度。
* **阶段 1**：基于 `MockRenderProvider` 的后端静态检查与单元测试全绿；前端类型检查与构建通过；接入真实 Modal Volume v2 与 Endpoint 完成真实 M10 DNG 上传、潜影、接触印相、显式重新出样、24MP 精冲、EXIF 回写、`recipe.json`、四态灯、账本熔断与多阶段 Docker 镜像构建闭环验证（**已完成**）。
* **阶段 2（拆分为 2A / 2B / 2D / 2C 推进，验收标准详见 [`docs/PWA_UX_AND_QA_GUIDE.md`](./PWA_UX_AND_QA_GUIDE.md)）**：
  * **阶段 2A（PWA 图标与初始资产规范，已完成）**：3 套无圆角纯净正方形 PNG 图标（默认 `rangefinder` 内嵌 **3:2 横向长方形** 35mm 亮线取景框，主视觉收敛中心 72% 安全区）、`#0D0D0F` 无缝暗色启动屏及暗盒伴生 WebP 落地；
  * **阶段 2B（初版暗房器材美学与核心交互，已完成）**：初版干燥箱搁板、PrintFile D50 灯箱、连续 ISO 1007 35mm KS 齿孔胶片带、`#1C1A17` 放大镜与直存 iOS 相册联调落地；
  * **阶段 2D（v3.3–v3.4 视觉精修、交互重构与物理光影动效，按步推进）**：
    * **2D-1（后端与 API 闭环，已完成）**：建卷解耦（可选 `default_stock` / `stock_locked`）、EXIF 归类年月、`RE-ROLL`（强制 `scope="all"` + 清空旧 24MP 与硬链接 + 滤镜清洗）、任意阶段 `ADD DNG` / `DEV +N`、`DELETE /frames/{id}` 硬删除不重排帧号（`MAX+1`）、空盒 `DISCARD` 与 24h/7d GC、`GET /api/v1/stats/archive`，以及 `immich-prints/` 零空间硬链接（`IMMICH_EXPORT_BORDER` 默认 `none`）；
    * **2D-2（暗盒与机背标管线升级至 `ADR-015 v4`，已完成 28/28）**：废弃旧版 Blender 建模与 UV 烘焙方案，转向「AI 视觉锚点批量生图（60s 西德图录喷绘风） + `scripts/normalize_canisters.py` 自动化抠底、暗室收边与 `0 px` 齐平校准」；全量胶卷库扩充至 27 + 1 款（共 28 枚暗盒，仅 `unexposed_black` 保留右侧外露片头），已生成 27 张 `256×256` `1:1` 机背方块标至 `frontend/public/film-tabs/<stock_id>.webp` 并完成全部 28 枚复古定稿暗盒实装；
    * **2D-3（全局基线、4 位 PIN、3 列干燥箱与单页收藏柜，已完成）**：全暗房零汉字重构、`LeicaSans`/`LG1050` 本地插槽 + `D-DIN` 字体栈、4 位 PIN 自动解锁、48px 单顶栏 + 零占位 `Pull-to-Load`、3/5/4-5/6 列干燥箱（移除牛皮胶带贴纸、20px 层板、EXIF 吸顶与方案 A 硼硅玻璃显影缸）、单页零滚动暗盒收藏柜（$R(C)=\operatorname{round}(C/0.78)$、时间正序、横屏转置）与底部「蚀刻档案铭牌」；
    * **2D-4（选卷台滚花拨轮、停泊栏、Level 2/3 与 FLIP 动效，已完成）**：三段 Flex 固定选卷抽屉 + 真拖拽 `EI`/`PUSH` 滚花拨轮 + `E-6 LOCK`、卷详情 46px 停泊栏 + 干燥箱↔底片袋 FLIP 过渡、废除绿点改用三阶介质反差、Print Box 默认 `FULL` 无齿孔交付（按需单张切换 `35MM`）、Level 2 `l2-middle-viewport` 垂直切条与 `rAF` 缩图联动、Level 3 `#1C1A17` + `REMOVE` + 可拖拽 `EV` 标尺与 `HOLD A/B`；
    * **2D-5 / 2D-6A / 2D-6B（60s 西德图录视觉、一室一职、三层蚀刻图标、全站手势仲裁与真圆柱硼硅玻璃显影缸，已完成）**：详见 `docs/DECISIONS.md` ADR-017 / ADR-018 及 `docs/PWA_UX_AND_QA_GUIDE.md`；
    * **2D-6C（Level 2 ISO 1007 真实 35mm 底片带、非空整卷安全删除与发版收口对齐，已完成）**：Level 2 抽离为整条连续 SVG `<mask>` 等距 KS 齿孔轨道（单槽 8 孔、38:35 / 36:2 精确几何、动态绑定 `frame.frame_number` 与 5 大品牌家族 `rebateStyles.ts` 真实边字及光学潜影光晕）、非空整卷 `DELETE ROLL`（`confirm_title` 精确全等核验、活跃任务 `409` 拦截、原子删库 + `.deleting_<uuid>` 磁盘清理且保留 `modal_usage_ledger`），并完成全仓文档与云端 27 卷 Profile 核验；
    * **2D-7（暗房光学融合、PrintFile 35-6B 物理质感、ISO 1007 几何纠偏与 4× 西德光学观片器，已完成，详见 [`docs/STAGE_2D7_SPEC.md`](./STAGE_2D7_SPEC.md)）**：干燥箱与收藏柜暗盒暗室压光/自遮罩受光/台面进深落地影与木格檐影；Level 1 `2px` 冲切薄片、`18px` 丝印顶条、热压封口纹、条件式薄膜隆起与连续 SVG `<pattern>` 微缩齿孔；Level 2 移除齿孔暗描边恢复 D50 镂空透光极性、分乳剂片基密度、修正 Fujifilm `02 → ▷02A` 递增顺序、120Hz 零逐帧 `setState` 与单帧 WAAPI 俯身放镜 + 固定 4× 西德光学观片器；清零返回干燥箱 FLIP 重影与长按菜单 `RE-ROLL` 折行瑕疵。
    * **2D-8 / 2D-9（物理门锁、统一 120Hz 观片器、物理 `CUT` 空槽、24MP 晾片绳与 `PAPER` 相纸白边，已完成）**：`DryCabinetDoorOverlay` 3D 防潮柜门锁、统一 120Hz ISO 1007 观片器（集成 `DarkroomControls` 与 `HoldToEnlargeButton`）、Level 1 物理 `CUT` 剪片空槽、1.7× 切帧步调、Print Box 24MP 晾片绳灯箱（`PrintLightboxModal`）及 `PAPER` 光学白边导出。
  * **阶段 2E（AI 暗房阅卷手记与实测 QA 修复，已完成）**：结合整卷本地嵌入式预览（最多 4 张 `1260×840` 3×3 彩色联系表 + 帧号时间角标）、EXIF 与 27 款经典胶卷物理特性，通过中性盲测多模型容灾路由（`gemini-4-hydrogen` → `gemini-3.8-flash` → `deepseek-flash`）与 Alembic `0004_stage2e_ai_advisor` 缓存输出 **1 款最佳推荐 + 2 款备选推荐**，并在 PrintFile 底部提供 `PRINTER'S NOTE` 三态拟物牌组与自托管 `KingHwaOldSong` 折痕棉纸手记；同步完成 iPhone 实测 7 项修复（3 分片并发上传 + 磁盘 `.part` 扫描、`<picture key>` 防 WebKit 暗盒不重绘、24MP 灯箱布局重采样、Pillow 全分辨率 35mm 齿孔合成、中性 Prompt 清洗、平视暗盒 PWA 图标 `?v=2`）。
  * **阶段 2F（全库 27 款胶卷横向物理标定与 24MP 检焦升级，已完成）**：依据 [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./FILM_STOCK_BASELINE_AUDIT.md) 完成 Matrix A–G（78 帧 M10 实拍横向评测）与 `house_calibration.json` v`0.8.0-stage2f-calibrated` 固化：Fuji C-41 统一切换 `kodak_portra_endura`、全系乳剂散射 + 4 卷背反射红光晕白名单（`cinestill_400d/800t`、`harman_phoenix_200`、`kodak_aerocolor_iv_2460`）、27 卷 35mm 银盐颗粒阶梯在 `normal`/`push` 全模式生效、`24MP print` 专属色噪收敛（`contact` 强制归 `0.0` 保持 ~2s 速度）、E-6 观片台对比基线、保留放大机中灰自动补偿；前端 `PrintLightboxModal` 升级至 `8×` 捏合与 `1× → 2.6× → 5.5×` 双击 1:1 颗粒检视，并同步 `ai_advisor.py` 暗房物理基准。
  * **阶段 2G（日光卷与 Leica M10 曝光对齐标定，已完成）**：基于 Matrix H1–H4（61 帧日光彩负/电影负片/E-6 反转片实测）固化 `house_calibration.json` v`0.9.0-stage2g-daylight-calibrated`（`WORKER_VERSION = 0.5.0`）：引入 `prep.exposure_ev` 校准 Leica M10 线性 RAW 入口（负片 `+0.85 EV` / 反转片 `+0.65 EV`）、关闭负片 `print_render.glare` 并开启 `scanner.white_correction` 根治灰雾与纸白发暗、配置 `exposure_rating_print_lift_ev`（`+0.15 / +0.25 EV`）呈现柔和清淡过曝感、保留 `grain.blur = 0.89` 有机染料云形态，并将 Stage 2F/2G 全部评测报告归档于 `docs/references/`。
  * **阶段 2N（24MP 空间分辨率 MTF 修复与官方手册颗粒基线，已完成）**：固化 `house_calibration.json` `0.12.0-stage2n-resolution-datasheet-calibrated`（`WORKER_VERSION = 0.8.0`，详见 `ADR-034`）：全局乳剂散射回归 `scatter_amount = 0.30 @ 1.0`（远字 MTF `0.516 → 1.058`）、27 卷 RMS 严格回归官方 35mm 手册（`cinestill_400d` 对齐 `250D`）、21 款静态/黑白卷回归原生 `CNR = 0.0`（仅 6 款非对称电影卷保留 `CNR = 65.0`，提速降本约 `3.5×`）。
  * **阶段 2O（染料云团形态、自然扫描锐度与 E-6 灯箱曝光基线，已完成）**：结合真实胶片扫描件与 Round 1–3 共 39 张 24MP 全图对比（`L1000260`、`L1000211` + 人像 `L1000287/290/293`）固化 `house_calibration.json` `0.13.1-stage2o-p1-grain-usm-restored`（`WORKER_VERSION = 0.9.1`，详见 `ADR-035`）：`pipeline.py` 透传默认 `grain` 字典，24 款负片启用 `subtle [8.0, 350.0]`、3 款 E-6 反转片启用 `M5 [8.0, 600.0]`（保留上游原生 **`mult_usm_amount = 1.5`** 补偿 `grain.blur = 0.89`，温和扫描锐度 `scanner.unsharp_mask = [0.7, 0.45]`），E-6 `prep_exposure_ev` 抬升至 **`+0.95 EV`** 并保留 `scanner.white_correction = true` 与 `as_shot` WB（`0.0%` 死白溢出），同步更新 `ai_advisor.py`。
  * **阶段 2P（Loupe 精简双行控制台、纵向 7 档 EV 包围试条、持久化 A/B 基准与整卷 `AUTO METER`，已完成）**：详见 `ADR-036`。移除 `WB`/`BPM`/`Reset`/弹窗抽屉，Loupe 升级为无冗余两行徕卡铭文 + 嵌入式双行黑铬控制台（`KnurledEvWheel` + `1:2` `CULL / PROOF`）+ 长按底片 A/B 对比（`Alembic 0007_frame_baseline_contact`）与 PrintFile `±` 角标；EV 包围曝光重构为从上到下 `+1.0 → 0.0 BASE → -1.0` 纵向拟物试条（`STRIP | 1×`，默认居中 `BASE` + 右侧游标标尺 + `$0` 秒级应用）；新增整卷级 `AUTO METER`（`Alembic 0008_roll_auto_exposure`，新卷默认 `ON`、旧卷 `OFF`，经线上 Modal `calibration_overrides` 零重建下发 Condition C）；后端 `69/69`、Playwright `390×844` `9/9` 全部通过。
  * **阶段 2Q（`AUTO METER` 统一 `+0.45 EV` 入口标定与全局 `EI` 零放印提亮，已完成）**：详见 `ADR-037`。基于 5 张真实 M10 DNG（58 帧 Modal T4 实测）将 `house_calibration.json` 升级至 `0.14.0-stage2q-ae-calibrated-zero-lift`（`WORKER_VERSION = 0.10.0`）：`AE = ON` 全 27 卷统一使用 `ae_prep_exposure_ev = +0.45 EV` 并清零分卷 offset（`AE = OFF` 旧卷完整保留 Stage 2O 基准）；全局 `exposure_rating_print_lift_ev` 归零，使 `+2/3` / `+1` 档位纯粹模拟暗部趾部提升与肩部高光柔压；试条/包围曝光 AE 缓存后缀升至 `__ae2` 并同步更新 `ai_advisor.py`。
  * **阶段 2C（宿主机部署、真机 QA Gate 与 `v1.0.0` 发布）**：部署更新后的 `mac-server` 统一容器与每日 `VACUUM INTO` 定时热备，核验 `immich-prints/` 硬链接导出；iPhone/iPad 通过 Tailscale Serve HTTPS 安装为 `Film Lab`，逐项通过真机实测后发布 `v1.0.0` Tag。
* **阶段 3（提前实施 · `ADR-033`，已完成）**：原生 iOS PWA Web Push 锁屏推送与全链路后端异步化落地（`Alembic 0006_ios_pwa_push_and_async_jobs`）。完成 VAPID ES256 自动生成与持久化（修复 `Vapid.from_pem` 反序列化及 Apple APNs 拒收 `.local` 域名的 `403 BadJwtToken` 问题）、Push-Only `/sw.js`（零 `fetch` 拦截 + `no-cache`）、`RenderBatch` 整卷单条聚合推送、6 项事件持久化开关、简洁 Title Case 锁屏通知排版与深链跳转、`BackgroundJobManager` 异步化改造（`ai-recommend` / `test-strip` / `vault/import`）及活跃任务 `409` 删除拦截；后端 `63/63`、Playwright `390×844` `7/7` 及 iPhone 实机锁屏推送验收通过并已合入 `main`。
* **阶段 3 待办 — 多机身 RAW 适应性标定（Backlog）**：后续接入 **Sony A7R3（`42MP .ARW`）**、**Sony A7M2（`24MP .ARW`）** 与 **Fujifilm X100V（`26MP APS-C .RAF`）** 实现与 Leica M10 一致的观感前，需完成四项专项适配：
  1. 按机身标定 `prep_exposure_ev` 偏移（不同机身测光保守度与高光余量差异）；
  2. 像素间距与 `film_format_mm` / `micro_structure` 染料云团一致性校准（A7R3 `42MP` 约 `4.5 µm/px` vs M10/A7M2 `24MP` 约 `6.0 µm/px`；X100V APS-C `1.5×` 画幅等效颗粒尺度）；
  3. Worker 端 `.ARW` / `.RAF`（含 X-Trans CFA）输入校验与 LibRaw 解码兼容性验证（当前 `InvalidDngError` 仅校验 TIFF/DNG 文件头）；
  4. 分机身色彩矩阵与人像肤色对照 Leica M10 基线交叉核验。
