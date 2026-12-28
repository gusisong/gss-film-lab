# GSS Personal Film Lab（`Film Lab`）产品需求规格说明书（PRD · 现行基线）

> **文档定位**：本文件为 **`Film Lab` 当前唯一生效的产品规格与 REST v1 接口契约（Living Spec）**。
> **当前版本基线**：`WORKER_VERSION = 0.14.0` · `house_calibration.json = 0.18.0-matrix-ae-e6-lightbox` · `Alembic = 0011_frame_linear_proxy` · 在编胶卷 **`39 + 1`**（SSOT：`shared/stock_catalog.json`）· 盲盒原壳 **`49 / 50`**（SSOT：`shared/donor_shells_catalog.json`）。
> **历史演进查阅**：请见 [`DECISIONS.md`](./DECISIONS.md)（顶部含 `ADR-001`–`ADR-049` 状态索引）。后续规划见 [`ROADMAP.md`](./ROADMAP.md)。

---

## 1. 产品定位与边界红线

`Film Lab` 是一台专为 **Leica M10**（及后续 M 口/多机身拓展）设计的**克制、低干扰、忠于传统暗房节奏的私人云端胶片冲扫机**，遵循**「一室一职」纯暗房管线（`ADR-041`）**：

```text
SFTP / SMB (Travel SD) → ~/RawFiles/_Inbox/ → RAW LIBRARY (只读选片)
    → Film Lab (选卷 · 物理光谱显影 · 4× 观片 · Z-4 1:1 24MP 监看)
    → ~/film-lab-data/immich-prints/ (零空间硬链接 + 15项权限 API 联动) → Immich v3.3.6 (家人共享展墙)
```

### 1.1 明确禁止项（Out-of-Scope）
* **局部修图与通用滑块堆砌**：涂抹、修复画笔、液化、遮罩、AI 消除、RGB/HSL 曲线编辑器、锐化/清晰度/暗角/畸变矫正、自由裁剪、水印贴纸或花哨装饰边框（*注：解耦的 ISO 1007 / SMPTE 93 真实 135 齿孔边条（`ADR-047` SSOT 引擎）与 `PAPER` 光学相纸白边属于真实暗房载体，不在禁用之列*）。
* **社交与多租户 / 公网暴露**：多用户注册、评论点赞、公开分享链接。
* **滑块实时联动计费渲染**：拖动曝光拨轮绝不自动触发云端重算，必须显式点击 `PROOF` 或确认执行。
* **Immich 越权边界**：严禁授予删除权（删库/删图）或开放公网分享；`RawFiles` 对 Immich 严守 `:ro`；**仅** `film_lab_prints` 挂载可写以持久化 Immich `SidecarWrite` 生成的 `.jpg.xmp`（`ADR-042`）。

### 1.2 已退役功能（`ADR-041` / `ADR-043` / `ADR-045`）
为保持管线纯粹，以下早期功能已正式退役（数据库历史表 `upload_sessions` 依 `ADR-009` 保留）：
* 设备端分片直传（`/api/v1/uploads/*`）与手机应急直传按钮；
* RAW ZIP 打包下载（`/raw.zip`）与旧 `/prints.zip` 交付入口；
* 用户侧 PrintFile 35-6B 联系表导出及 Immich `00_contact_sheet.jpg` 封面同步（保留内部 `ai_advisor.py::build_roll_color_contact_sheets` 仅供 AI 阅卷）；
* 独立 24MP 晾片室（`DryingRoomPanel`）与独立 `PrintLightboxModal`；
* `frontend/public/film-tabs/` 2D 机背标墙与旧 `rangefinder` / `loupe` PWA 图标候选。

---

## 2. 拍摄器材、39 + 1 款胶卷与暗房物理决策

### 2.1 主力器材与源文件校验
* **现役主力**：Leica M10（14-bit 无损压缩 DNG，SubIFD `5984×3992` / 有效画面 `5976×3992`），主力镜头 Summicron-M 35mm f/2 ASPH（6-bit `11879`）。
* **多机身索引就绪**：`RAW LIBRARY`（`dng_validator.py`）支持纯 `seek()` 零解码解析 Leica `.DNG`、Sony `.ARW` 与 Fujifilm `.RAF`（`APP1 Exif`）元数据与内嵌预览；多机身光谱标定规划见 [`ROADMAP.md`](./ROADMAP.md)。

### 2.2 全量 39 + 1 款在编胶卷（SSOT：`shared/stock_catalog.json` & `house_calibration.json v0.18.0`）

> 底层光谱模型与胶卷档案全部复用 **`noahhaasis/negs`**（`91bf26d8`），严禁手工伪造曲线（`ADR-014`）；35mm 齿孔与边字层由双层 SSOT **`shared/film_rebate_specs.json`**（`ADR-047`）统一驱动。所有新增/修改须首先编辑 `shared/*.json` 并通过 `scripts/validate_catalog_sync.py`。

#### `E-6 · SLIDE`（8 款，含 `K-14` · 透射正片 `SCAN_FILM` D50 观片灯箱）
| `stock_id` | 展示名称 | 上游 Profile | 默认 WB / 特殊说明 | 能力位 |
| :--- | :--- | :--- | :--- | :--- |
| `fuji_provia_100f` | Fujifilm Provia 100F | `fujifilm_provia_100f` | `as_shot` · `prep +0.20 EV`（AE=OFF）/ `-0.05 EV`（AE=ON）+ D50 `post` | 锁 `box` / `normal` |
| `kodak_ektachrome_e100` | Kodak E100 | `kodak_ektachrome_100` | `as_shot` · `prep +0.20 EV`（AE=OFF）/ `-0.05 EV`（AE=ON）+ D50 `post` | 锁 `box` / `normal` |
| `fuji_velvia_50` | Fujifilm Velvia 50 | `fujifilm_velvia_50` | `as_shot` · `prep +0.20 EV`（AE=OFF）/ `-0.05 EV`（AE=ON）+ D50 `post` | 锁 `box` / `normal` |
| `fuji_velvia_100` | Fujifilm Velvia 100 | `fujifilm_velvia_100` | `as_shot` · `ADR-043` 新增 | 锁 `box` / `normal` |
| `fuji_astia_100f` | Fujifilm Astia 100F | `fujifilm_astia_100f` | `as_shot` · `ADR-048` 新增 | 锁 `box` / `normal` |
| `fuji_provia_400x` | Fujifilm Provia 400X | `fujifilm_provia_400x` | `as_shot` · `ADR-048` 新增（原盲盒壳转正） | 锁 `box` / `normal` |
| `fuji_velvia_100f` | Fujifilm Velvia 100F | `fujifilm_velvia_100f` | `as_shot` · `ADR-048` 新增 | 锁 `box` / `normal` |
| `kodak_kodachrome_64` | Kodak Kodachrome 64 | `kodak_kodachrome_64` | `as_shot` · **`K-14`** 独立徽章 + `K-14 LOCK`（`ADR-048`） | 锁 `box` / `normal` |

#### `C-41 · NEG`（17 款 · 彩负）
| `stock_id` | 展示名称 | 上游 Profile | 配对相纸（`v0.17.0`） | 特殊说明 |
| :--- | :--- | :--- | :--- | :--- |
| `kodak_portra_160` | Kodak Portra 160 | `kodak_portra_160` | `kodak_portra_endura` | 柔和肤色日常基线 |
| `kodak_portra_400` | Kodak Portra 400 | `kodak_portra_400` | `kodak_portra_endura` | 经典全能负片 |
| `kodak_portra_800` | Kodak Portra 800 | `kodak_portra_800` | `kodak_portra_endura` | 高感彩负 |
| `kodak_portra_400nc` | Kodak Portra 400NC | `kodak_portra_400nc` | `kodak_portra_endura` | `ADR-048` 新增（中性自然） |
| `kodak_portra_400vc` | Kodak Portra 400VC | `kodak_portra_400vc` | `kodak_portra_endura` | `ADR-048` 新增（高饱和鲜艳） |
| `kodak_kodacolor_100` | Kodak Kodacolor 100 | `kodak_kodacolor_100` | `kodak_portra_endura` | `ADR-048` 新增 |
| `kodak_ektar_100` | Kodak Ektar 100 | `kodak_ektar_100` | `kodak_portra_endura` | 高饱和超细颗粒 |
| `kodak_gold_200` | Kodak Gold 200 | `kodak_gold_200` | `kodak_portra_endura` | 暖调消费负片 |
| `kodak_ultramax_400` | Kodak Ultramax 400 | `kodak_ultramax_400` | `kodak_portra_endura` | 街头消费负片 |
| `kodak_aerocolor_iv_2460` | Kodak Aerocolor 100 | `kodak_aerocolor_2460` | `kodak_portra_endura` | **分装卷（含盲盒）** · 轻度光晕白名单 |
| `fuji_pro_400h` | Fujifilm Pro 400H | `fujifilm_pro_400h` | `fujifilm_crystal_archive_typeii` | Stage 2H 恢复富士原生相纸 |
| `fuji_pro_160ns` | Fujifilm Pro 160NS | `fujifilm_pro_160ns` | `fujifilm_crystal_archive_typeii` | `ADR-048` 新增 · `AE=OFF +0.15 EV` |
| `fuji_reala_ace` | Fujifilm Reala Ace 100 | `fujifilm_reala_ace` | `fujifilm_crystal_archive_typeii` | `ADR-048` 新增 · `AE=OFF +0.15 EV` |
| `fuji_superia_xtra_400` | Fujifilm Superia 400 | `fujifilm_xtra_400` | `fujifilm_crystal_archive_typeii` | Stage 2H 恢复富士原生相纸 |
| `fuji_superia_1600` | Fujifilm Superia 1600 | `fujifilm_superia_1600` | `fujifilm_crystal_archive_typeii` | `ADR-048` 新增 · `AE=OFF +0.15 EV` |
| `fuji_c200` | Fujifilm C200 | `fujifilm_c200` | `fujifilm_crystal_archive_typeii` | Stage 2H 恢复富士原生相纸 |
| `harman_phoenix_200` | Harman Phoenix 200 | `harman_phoenix_200` | `kodak_portra_endura` | 实验高反差 · 红晕白名单 |

#### `CINE · MOTION`（7 款 · 电影卷与去碳层电影卷）
| `stock_id` | 展示名称 | 上游 Profile | 配对相纸（`v0.17.0`） | 默认 WB / 特殊说明 |
| :--- | :--- | :--- | :--- | :--- |
| `cinestill_50d` | CineStill 50D | `kodak_vision3_50d` | `kodak_portra_endura` | `as_shot` · **C-41** · 红晕白名单（`ADR-043`） |
| `cinestill_400d` | CineStill 400D | `cinestill_400d` | `kodak_portra_endura` | `as_shot` · **C-41** · 红晕白名单 |
| `cinestill_800t` | CineStill 800T | `cinestill_800t` | `kodak_portra_endura` | **`2850K tungsten`** · **C-41** · 纯红光晕 + `black_correction` |
| `kodak_vision3_50d` | Kodak Vision3 50D | `kodak_vision3_50d` | `kodak_2383` | `as_shot` · **ECN-2** · **分装卷（含盲盒）** |
| `kodak_vision3_250d` | Kodak Vision3 250D | `kodak_vision3_250d` | `kodak_2383` | `as_shot` · **ECN-2** · **分装卷（含盲盒）** |
| `kodak_vision3_200t` | Kodak Vision3 200T | `kodak_vision3_200t` | `kodak_portra_endura` | **`2850K tungsten`** · **ECN-2** · **分装卷** · `black_correction` + `base_gamma=1.15` |
| `kodak_vision3_500t` | Kodak Vision3 500T | `kodak_vision3_500t` | `kodak_portra_endura` | **`2850K tungsten`** · **ECN-2** · **分装卷** · `black_correction` + `base_gamma=1.15` |

#### `B&W · SILVER`（7 款 · 黑白银盐负片）
| `stock_id` | 展示名称 | 上游 Profile | 配对相纸 | 特殊说明 |
| :--- | :--- | :--- | :--- | :--- |
| `ilford_fp4_plus` | Ilford FP4 Plus | `ilford_fp4_plus` | `ilford_mgrc_deluxe_grade2` | 锁死色温滤镜 |
| `ilford_hp5_plus` | Ilford HP5 Plus | `ilford_hp5_plus` | `ilford_mgrc_deluxe_grade2` | 锁死色温滤镜 |
| `ilford_delta_3200` | Ilford Delta 3200 | `ilford_delta_3200` | `ilford_mgrc_deluxe_grade2` | 锁死色温滤镜 |
| `kodak_tmax_100` | Kodak T-MAX 100 | `kodak_tmax_100` | `ilford_mgrc_deluxe_grade2` | 锁死色温滤镜 |
| `kodak_trix_400` | Kodak Tri-X 400 | `kodak_trix400_d76_8min` | `ilford_mgrc_deluxe_grade2` | 锁死色温滤镜 |
| `kodak_double_x_5222` | Kodak Double-X 5222 | `kodak_doublex` | `ilford_mgrc_deluxe_grade2` | **分装卷（含盲盒）** · 锁死色温滤镜 |
| `fuji_acros_100_ii` | Fujifilm Acros 100 II | `fujifilm_acros_100_ii` | `ilford_mgrc_deluxe_grade2` | 锁死色温滤镜 |

* **未显影状态暗盒（`unexposed_black`）**：全库共 40 枚主暗盒资产（39 商业卷 + 1 拉丝哑黑初始暗盒），统一为 `ADR-040` `~13.5°` 白底无损抠图、`660×840` / `160×204` WebP，`?v=2` 缓存控制。

### 2.3 收敛的 4 项前端物理决策 + 卷级 `AUTO METER`
> 依据 `ADR-036` 与 `ADR-037`，当前前端仅暴露 4 项纯粹暗房物理控制与 1 项卷级自动测光开关：

* **整卷级化学决策（3D 暗盒选卷台 · 一卷一味）**：
  1. **胶卷型号（`stock`）**：上述 39 选 1，自动加载官方光谱曲线、颗粒标尺与配对相纸。
  2. **曝光定调（`exposure_rating`）**：`Box` | `+2/3` (`over_2_3`) | `+1` (`over_1`)。反转片物理锁死 `box`。依据 `ADR-037`，`exposure_rating_print_lift_ev` 全局归零——纯粹模拟暗部趾部提升与肩部高光柔压，不人为提亮整图。
  3. **迫冲工艺（`process_mode`）**：`Normal` | `Push +1` | `Push +2`。反转片物理锁死 `normal`。联动 `gamma_factor` 与原生颗粒系数（`1.25×` / `1.50×`）。
  4. **整卷自动测光（`auto_exposure` · `AUTO METER`）**：全 39 款采用 **`matrix`（5×5 余弦矩阵测光）**；新卷默认 `ON`（负片 `ae_prep_exposure_ev = +0.45 EV`、正片 **`-0.05 EV` + D50 灯箱 `post`**，清零分卷 offset）；历史旧卷保持 `OFF`（负片保留 Stage 2O/2R 各卷 `prep` 偏移，正片 `0.20 EV` + D50 `post`）。
* **单帧级光学微调（4× ISO 1007 观片器内嵌双行控制台）**：
  5. **放大曝光补偿（`exposure_ev`）**：`-2.0` 至 `+2.0 EV`（`0.1 EV` 机械滚花拨轮 `KnurledEvWheel`），支持 **7 档纵向包围曝光试条（`BRK`：`+1.0 → 0.0 BASE → -1.0`）** 与 `$0` 秒级应用。
* **引擎底层保留兼容能力（当前 UI 隐藏）**：`lens_filter.diffusion`（`none | bpm_1_8 | bpm_1_4`）与 `lens_filter.color_temp`（`none | 80a | 80b | 85 | 85b`）已在 `ADR-036` 中从观片器界面移除以保持极简，但后端 Schema、历史配方与 Modal Worker 渲染协议完整保留兼容。

---

## 3. 核心暗房工作流与前端体验规格

1. **物理防潮柜门锁（`DryCabinetDoorOverlay`）**：4 位数字 PIN 自动提交解锁（90 天 `HttpOnly` Cookie），880ms 3D 左开柜门动效；支持 iOS Web Push 深链解锁后直达目标卷/帧/1:1 监看层（`?roll=...&frame=...&inspect=24m`）。
2. **连续 Z 轴空间舞台（`.home-spatial-stage`）**：
   * **干燥箱（Dry Cabinet）**：独享顶栏状态灯与底部可交互除湿底座（`dry-cabinet-plinth`）；`Pull-to-Load` 下拉只填卷名建卷（默认 `unexposed_black`）；3/5/4-5/6 列 2.5D 陈列龛搁板（`51.4%` 光轴 + 6 态物理金属嵌条，零文字角标）；`developing`/`printing` 显示 20° 真圆柱硼硅玻璃显影缸。
   * **收藏盒（Collector's Shadowbox）**：双指缩放 / 顶栏居中微轨 / 底座上滑 / 顶框下拉平滑切换；零滚动网格（$C_{\min}=5, R(C)=\operatorname{round}(C/0.78)$）+ Zero-Scroll Scrub；默认剥皮原壳视图（`49 / 50` 已激活盲盒），支持 `EMULSIONS | OPTICS | SHELLS` 档案年鉴。
3. **统一权威 `RAW LIBRARY` 入库（`ADR-030`）**：SFTP/SMB 落入 `~/RawFiles/_Inbox/`，后台 60s 巡检自动归档至 `Image/YYYY/YYYY-MM-DD/` 并执行全局 `SHA-256` 1:1 去重；单卷物理上限 **36 张（`01A`–`36A`）**，超量自动拆卷，物理帧号 `MAX + 1` 永久冻结（`REMOVE` 硬删除不重排）。
4. **3D 暗盒选卷台与 AI 阅卷手记（`PRINTER'S NOTE`）**：
   * `FilmStockDrawer` 三段固定 Flex：吸顶工艺锚点 + 3D 暗盒标本托盘 + 顶栏 `◉ AUTO METER` + 吸底滚花 `EI`/`PUSH` 拨轮与击发键；
   * `PRINTER'S NOTE`（`ADR-026/032`）：本地零 GPU 拼装最多 4 张 `1260×840` 3×3 彩色联系表，经 Gemini `hydrogen → helium → 3.8-flash → 3-flash-preview`（`medium` 档，`55s`）生成三卡牌组 + 自托管 `KingHwaOldSong` 折痕棉纸手记，支持单帧 3 卷光谱 `TEST STRIP` 异步对比。
5. **PrintFile 35-6B 零文字光学态 → 4× ISO 1007 观片器 → 内嵌 Z-4 1:1 24MP 监看层**：
   * **Level 1（6×6 底片袋）**：废除 `24M`/`±` 文字角标，改用四角裁切准星、左下 `3.5px` 琥珀蜡点、右下几何形态微标与物理 `CUT` 剪片空槽。
   * **统一 4× 光学观片器（`FilmStripModal`）**：零 `<mask>` 连续 ISO 1007 / SMPTE 93（KS/BH）SSOT SVG 齿孔轨、两行徕卡顶栏、镜筒 12 点钟光学宝石灯、双行黑铬控制台（`KnurledEvWheel`、`BRK`、`CULL`、`PROOF`、长按底片持久化 A/B 对比）。
   * **内嵌 Z-4 1:1 24MP 监看层（`LoupeEnlargerInspectLayer`）**：双击或双指张开直潜，3 槽连续轮播、`L0→L1→L2` 持久底图、`settledZoom` 重采样（禁用 `will-change: transform`）与 Clean Mode；集成 `FULL | PAPER | 35MM` 实时预览、独立同步锁存开关、单张按住放大 `HoldToEnlargeButton` 与零 `await` 同步 `<a href="immich://...">` 原生直跳。
6. **分装卷开盲盒彩蛋（`Peel-to-Reveal`，`ADR-039`/`040`）**：6 款分装卷（`Vision3 50D/200T/250D/500T`、`Double-X 5222`、`Aerocolor IV 2460`）冲洗后可撕除贴纸露出回收原壳（`16%` `NON-DX MIX` 混装池，永久收藏于 `shell_collection_records`）。
7. **Immich `v3.3.6` 展墙深度联动（`ADR-042`）**：默认仅自动为纯净全出血母版建立硬链接；`PAPER`/`35MM` 开关开启后本地低优先级合成独立 `_paper.jpg`/`_35mm.jpg` 硬链接；15 项最小权限后台异步队列完成 `1.5s` 防抖扫库、无裂图共享相册同步、多版本自动堆叠（Stack）、`FilmLab/*` 四维层级标签（冲突旧工艺标签自动互斥解绑）、非破坏性 `Film Lab ·` 受控注记与 `.jpg.xmp` 持久化生命周期。
8. **iOS Web Push 锁屏推送与全链路异步化（`ADR-033`）**：VAPID ES256 自动生成密钥、Push-Only `/sw.js`（零 `fetch` 拦截 + `no-cache`）、`RenderBatch` 整卷单条聚合、6 项持久化事件开关与 `BackgroundJobManager`（`ai_recommend` / `test_strip` / `ev_bracket` / `vault_import`）。

---

## 4. 算力安全、预算熔断与色彩闭环

* **Modal 硬参数**：`requires_proxy_auth=True`、`scaledown_window=20s`、`max_containers=4`、单次 `<= 60MB` / 超时 `120s`、禁用 Region Pinning 与 Non-preemptible；两段式 Modal Volume v2 中转（含 45 分钟 `sha256` 短缓存与 2 小时孤儿 GC）。
* **零空耗健康监测**：严禁定时探活；仅手动点击「测试通道」触发无 GPU 轻量探活。
* **三层预算防线（`$30/月` Starter）**：Dashboard 硬上限 + 本地 `modal_usage_ledger` 实时记账 + **80%（$24）预警 / 90%（$27）自动软件熔断**（遇 `401/402/403` 立即停机保护）。
* **色彩与溯源**：全画幅物理宽锁死 `36.0mm`，统一内嵌 `sRGB` ICC，`ExifTool` 完整继承机身/镜头 EXIF 并落盘 `.recipe.json`（含 `engine_commit` 与 `profile_hash`）。

---

## 5. RESTful JSON API v1 契约（1:1 对齐 7 个现行 Router）

前缀 `/api/v1`；除 `POST /auth/login` 与 `GET /system/ping` 外均需 90 天 `HttpOnly` Session Cookie。

### 5.1 鉴权（`auth.py`）
* `POST /auth/login` · `POST /auth/logout` · `GET /auth/session`

### 5.2 卷管理、盲盒与 AI 阅卷（`rolls.py`）
* `GET /rolls` · `POST /rolls` · `GET /rolls/{roll_id}` · `PATCH /rolls/{roll_id}`（改名联动 Immich 卷标签）
* `DELETE /rolls/{roll_id}`（空盒直接 `DISCARD`；非空卷须无活跃任务 `409` 且 `confirm_title === roll.title`，单事务删库保 `modal_usage_ledger`，`.deleting_<uuid>` 清理磁盘并移出 Immich 相册）
* `POST /rolls/{roll_id}/develop` · `POST /rolls/{roll_id}/apply-stock`（`RE-ROLL`，强制 `scope="all"`）· `POST /rolls/{roll_id}/print`
* `GET /rolls/{roll_id}/donor-shell` · `POST /rolls/{roll_id}/donor-shell/peel`
* `POST /rolls/{roll_id}/ai-recommend` · `POST /rolls/{roll_id}/ai-recommend/async` · `GET /rolls/{roll_id}/ai-recommend/job`
* `DELETE /rolls/{roll_id}/raw`（清理原片置 `raw_purged=true`，后续渲染/改参返回 `409`）

### 5.3 底片、试条、包围曝光与 Immich 形态（`frames.py`）
* `PATCH /frames/{frame_id}/selection` · `DELETE /frames/{frame_id}`（硬删除不重排帧号，联动清理 `.jpg.xmp` 与 Immich 相册）
* `POST /frames/{frame_id}/preview`（显式 `PROOF`）· `POST /frames/{frame_id}/print`
* `GET /frames/{frame_id}/latent` · `GET /frames/{frame_id}/contact` · `GET /frames/{frame_id}/contact-baseline` · `GET /frames/{frame_id}/print?border=none|35mm|paper&v={gen}`
* `POST /frames/{frame_id}/test-strip` · `POST /frames/{frame_id}/test-strip/async` · `GET /frames/{frame_id}/test-strip/job` · `GET /frames/{frame_id}/test-strip/{variant_key}`（共享 `plan_test_strip`，均透传 `auto_exposure`）
* `POST /frames/{frame_id}/ev-bracket/async` · `GET /frames/{frame_id}/ev-bracket/job` · `GET /frames/{frame_id}/ev-bracket/{variant_key}` · `POST /frames/{frame_id}/ev-bracket/apply`
* `PUT /frames/{frame_id}/immich-editions`（独立开关 `paper` / `35mm` 硬链接，`$0` Modal 消耗）· `GET /frames/{frame_id}/immich-link?edition=none|paper|35mm`

### 5.4 `RAW LIBRARY` 只读索引与导入（`vault.py`）
* `GET /vault/roots` · `GET /vault/timeline` · `GET /vault/browse` · `GET /vault/thumb`
* `POST /vault/import` · `POST /vault/import/async`（静默后台批量导入，不发锁屏推送）

### 5.5 异步任务与 Web Push（`jobs.py` / `push.py`）
* `GET /jobs/active` · `GET /jobs/{job_id}`
* `GET /push/config` · `GET /push/subscriptions/status` · `POST /push/subscriptions` · `PATCH /push/subscriptions/preferences` · `DELETE /push/subscriptions` · `POST /push/test`

### 5.6 档案统计、Modal 通道与 Immich 运维（`system.py`）
* `GET /system/ping` · `GET /system/storage`
* `GET /stats/archive`（`EMULSIONS` + `OPTICS` 光圈/Keeper Rate 年鉴）· `GET /stats/shells`（50 枚原壳图鉴收集进度）
* `GET /modal/status` · `POST /modal/probe` · `POST /modal/ledger/calibrate` · `POST /modal/circuit-breaker/unlock`
* `GET /system/immich-status`（连通性与 15 项权限诊断）· `POST /system/immich-backfill`（幂等历史回填并纠偏冲突标签）

---

## 6. 存储目录与运维纪律

```text
~/film-lab-data/
├── db/
│   ├── lab.sqlite                         # SQLite WAL（Alembic 0011）
│   └── backups/                           # 每日 VACUUM INTO 热备包
├── profiles/                              # 校准/Profile 目录
├── vault_cache/                           # RAW Library 缩略图缓存（30 天 GC）
├── immich-prints/<roll_slug>/             # 零空间硬链接 + Immich 可写 .jpg.xmp
│   ├── 01A_L1001024_kodak_portra_400.jpg
│   ├── 01A_L1001024_kodak_portra_400.jpg.xmp
│   ├── 01A_L1001024_kodak_portra_400_paper.jpg    # 按需开启
│   └── 01A_L1001024_kodak_portra_400_35mm.jpg     # 按需开启
└── rolls/<roll_slug>/
    ├── raw/                               # 原始 DNG
    ├── latent/                            # 800px 安全灯潜影 + 320px 缩略图
    ├── contact/                           # 1200px 接触印相 + _baseline.jpg + 320px 缩略图
    ├── test_strips/ & ev_brackets/        # 按 variant_key (__ae2/__ae0) 隔离缓存
    └── prints/                            # 24MP 纯净母版 + .recipe.json + 按需 _paper/_35mm 缓存
```

* **宿主机护栏**：可用磁盘 `< 20 GiB` 返回 `507`；Docker 日志轮转 `10m × 3`；每日 `VACUUM INTO` 热备；周期 GC 自动清理过期空卷（24h 溢出 / 7d 普通）与 `vault_cache`。
* **iOS 视口规范**：全屏弹窗统一使用 `--app-vh` Token（禁止硬编码 `100dvh` 或 `inset: 0`，`ADR-036`）。

---

## 7. 发布与质量门禁

发版（如 `v1.0.0`）须同时满足：
1. `scripts/validate_catalog_sync.py` 与 `scripts/validate_canister_palettes.py` 全绿；
2. `modal_worker/tests/`、`backend` `ruff check` + `pytest`（含 E-6 Immich 标签与同步/异步 AE 回归）全绿；
3. `frontend` `npm run typecheck && npm run build && npm run test:e2e`（12 项 `390×844` Playwright 冒烟）全绿；
4. `mac-server` 容器 `healthy`，通过 [`REAL_DEVICE_TEST_MANUAL.md`](./REAL_DEVICE_TEST_MANUAL.md) 真机验收清单；
5. 线上首次部署含 `ADR-045` 的镜像后，在 `LabStatusPage` 执行一次 `Immich Backfill` 自动修正历史 E-6 反转片标签。
