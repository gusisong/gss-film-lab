# GSS Personal Film Lab（`Film Lab`）产品需求规格说明书（PRD · 现行基线）

> **文档定位**：本文件为 **`Film Lab` 当前唯一生效的产品规格与 REST v1 接口契约（Living Spec）**。
> **当前版本基线**：`WORKER_VERSION = 1.0.0` · `fotufilm-engine@ad0eec95`（路径 C `llvmpipe` Vulkan + Vogel）· `Alembic = 0012_fotufilm_engine_migration` · 在编胶卷 **`29 + 1`**（SSOT：`shared/stock_catalog.json`）· 输出介质 **`10`**（`shared/output_media_catalog.json`）· 盲盒原壳 **`49 / 50`**（`shared/donor_shells_catalog.json`）· 线性代理 **`FLP4`**（1200px Rec.2020）· Gain Map HDR 默认 **`+0.8 EV`**。
> **关联文档**：前端 UI/UX 重构蓝图见 [`FRONTEND_UX_ARCHITECTURE.md`](./FRONTEND_UX_ARCHITECTURE.md)；历史演进见 [`DECISIONS.md`](./DECISIONS.md)（`ADR-001`–`ADR-061` 状态索引）；后续规划见 [`ROADMAP.md`](./ROADMAP.md)。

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

### 2.2 全量 29 + 1 款在编胶卷（SSOT：`shared/stock_catalog.json` · `fotufilm-engine@ad0eec95`）

> 底层物理模型全面切换至 **`dhaliwalx/fotufilm-engine@ad0eec95`（Vogel，前后端 100% 同源）**（`ADR-057`）；35mm 齿孔与边字层由双层 SSOT **`shared/film_rebate_specs.json`**（`ADR-047` v2.2）统一驱动。所有新增/修改须首先编辑 `shared/*.json` 并通过 `scripts/validate_catalog_sync.py`。

#### `E-6 · SLIDE`（5 款，含 `K-14`）
| `stock_id` | 上游 Profile | 默认输出介质 | 特殊说明 |
| :--- | :--- | :--- | :--- |
| `fuji_provia_100f` | `provia100f` | `direct_view`（HDR） | 锁 `box` / `normal` |
| `fuji_velvia_50` | `velvia50` | `direct_view`（HDR） | 锁 `box` / `normal` |
| `fuji_astia_100f` | `astia100f` | `direct_view`（HDR） | 锁 `box` / `normal` |
| `kodak_ektachrome_e100` | `ektachromee100` | `direct_view`（HDR） | 锁 `box` / `normal` |
| `kodak_kodachrome_64` | `kodachrome64` | `direct_view`（HDR） | **`K-14`** 徽章 · 锁 `box` / `normal` |

#### `C-41 · NEG`（12 款）
| `stock_id` | 上游 Profile | 默认输出介质 | 特殊说明 |
| :--- | :--- | :--- | :--- |
| `kodak_portra_400` | `portra400` | `lab_scan` / 卷级可选 | **新卷默认配方** |
| `kodak_ektar_100` | `ektar100` | `lab_scan` / 卷级可选 | 高饱和细颗粒 |
| `kodak_kodacolor_100` | `kodacolor100` | `lab_scan` / 卷级可选 | 消费彩负 |
| `kodak_gold_200` | `gold200` | `lab_scan` / 卷级可选 | 暖调消费负片 |
| `kodak_ultramax_400` | `ultramax400` | `lab_scan` / 卷级可选 | 街头消费负片 |
| `kodak_aerocolor_iv_2460` | `aerocolor2460` | `lab_scan` / 卷级可选 | **分装卷（含盲盒）** |
| `fuji_pro_160ns` | `pro160ns` | `lab_scan` / 卷级可选 | 富士柔调彩负 |
| `fuji_pro_400h` | `pro400h` | `lab_scan` / 卷级可选 | 富士青绿肤色 |
| `fuji_reala_ace` | `reala100` | `lab_scan` / 卷级可选 | 日光高锐度 |
| `fuji_superia_xtra_400` | `superia400` | `lab_scan` / 卷级可选 | 富士通用 400 |
| `fuji_c200` | `c200` | `lab_scan` / 卷级可选 | 富士入门 200 |
| `harman_phoenix_200` | `phoenix200` | `lab_scan` / 卷级可选 | 实验高反差 |

#### `CINE · MOTION`（5 款）
| `stock_id` | 上游 Profile | 工艺 | 特殊说明 |
| :--- | :--- | :--- | :--- |
| `kodak_vision3_250d` | `vision250d` | **ECN-2** | **分装卷（含盲盒）** |
| `kodak_vision3_500t` | `vision500t` | **ECN-2** | **分装卷（含盲盒）** · 灯光卷 |
| `kodak_verita_200d` | `verita200d` | **ECN-2** | **分装卷（含盲盒）** · 2026 新增（暂复用 250D 占位暗盒） |
| `cinestill_400d` | `cinestill400d` | **C-41** | 去碳层电影日光卷 |
| `cinestill_800t` | `cinestill800t` | **C-41** | 灯光卷（M1.1 专项复测 `LabScan` WB） |

#### `B&W · SILVER`（7 款）
| `stock_id` | 上游 Profile | 默认输出介质 | 特殊说明 |
| :--- | :--- | :--- | :--- |
| `ilford_fp4_plus` | `fp4plus125` | `vc_bw_multigrade` | 锁死色温滤镜，开放黑白反差镜 |
| `ilford_hp5_plus` | `hp5plus400` | `vc_bw_multigrade` | 锁死色温滤镜，开放黑白反差镜 |
| `ilford_delta_3200` | `delta3200` | `vc_bw_multigrade` | 锁死色温滤镜，开放黑白反差镜 |
| `kodak_tmax_100` | `tmax100` | `vc_bw_multigrade` | 锁死色温滤镜，开放黑白反差镜 |
| `kodak_trix_400` | `trix400` | `vc_bw_multigrade` | 锁死色温滤镜，开放黑白反差镜 |
| `kodak_double_x_5222` | `doublex5222` | `vc_bw_multigrade` | **分装卷（含盲盒）** · 锁死色温滤镜 |
| `fuji_acros_100_ii` | `acros100` | `vc_bw_multigrade` | 锁死色温滤镜，开放黑白反差镜 |

* **输出介质目录（10 款，SSOT：`shared/output_media_catalog.json`）**：`direct_view` (HDR)、`lab_scan`、`digital_output`、`endura_premier`、`crystal_archive`、`ektacolor_edge`、`vision_2383` (HDR)、`vision_2393` (HDR)、`eterna_cp` (HDR)、`vc_bw_multigrade`（按工艺 `allowed_processes` 约束）。
* **镜前光学滤镜目录（SSOT：`shared/optical_filters_catalog.json`）**：色温镜 `none | 80a | 80b | 85 | 85b`；黑白反差镜 `none | y8 | g11 | o15 | o21 | r25 | r29`；柔光镜 `none | bpm_1_8 | bpm_1_4`。
* **未显影状态暗盒（`unexposed_black`）**：全库共 30 枚主暗盒资产（29 商业卷 + 1 拉丝哑黑初始暗盒），统一为 `ADR-040` `~13.5°` 白底无损抠图、`660×840` / `160×204` WebP，`?v=2` 缓存控制。

### 2.3 收敛的暗房物理决策（卷级 + 帧级）
* **整卷级化学决策（3D 暗盒选卷台 · 一卷一味）**：
  1. **胶卷型号（`stock`）**：上述 29 选 1；
  2. **输出介质（`output_medium`）**：按工艺过滤的合法相纸/扫描介质；
  3. **曝光定调（`exposure_rating`）**：`Box` | `+2/3` (`over_2_3`) | `+1` (`over_1`)（反转片锁死 `box`）；
  4. **迫冲工艺（`process_mode`）**：`Normal` | `Push +1` | `Push +2`（反转片锁死 `normal`）；
  5. **整卷自动测光（`auto_exposure` · `AUTO METER`）**：新卷默认 `ON`。
* **单帧级光学微调（4× ISO 1007 观片器）**：
  6. **放大曝光补偿（`exposure_ev`）**：`-2.0` 至 `+2.0 EV`（`0.1 EV` 机械滚花拨轮 `KnurledEvWheel`），本地 WebGPU 零回读实时预览并防抖回写 `sync/batch`；
  7. **镜前光学滤镜（`lens_filter`）**：收口于可折叠副栏，支持 `color_temp` / `bw_contrast` / `diffusion`（不占底栏盲操槽位）。

---

## 3. 核心暗房工作流与前端体验规格

1. **物理防潮柜门锁（`DryCabinetDoorOverlay`）**：4 位数字 PIN 自动提交解锁（90 天 `HttpOnly` Cookie），880ms 3D 左开柜门动效；支持 iOS Web Push 深链解锁后直达目标卷/帧/1:1 监看层（`?roll=...&frame=...&inspect=24m`）。
2. **连续 Z 轴空间舞台（`.home-spatial-stage`）**：
   * **干燥箱（Dry Cabinet）**：独享顶栏状态灯与底部可交互除湿底座（`dry-cabinet-plinth`）；`Pull-to-Load` 下拉只填卷名建卷（默认 `unexposed_black`）；3/5/4-5/6 列 2.5D 陈列龛搁板（`51.4%` 光轴 + 6 态物理金属嵌条，零文字角标）；`developing`/`printing` 显示 20° 真圆柱硼硅玻璃显影缸。
   * **收藏盒（Collector's Shadowbox）**：双指缩放 / 顶栏居中微轨 / 底座上滑 / 顶框下拉平滑切换；零滚动网格（$C_{\min}=5, R(C)=\operatorname{round}(C/0.78)$）+ Zero-Scroll Scrub；默认剥皮原壳视图（`49 / 50` 已激活盲盒），支持 `EMULSIONS | OPTICS | SHELLS` 档案年鉴。
3. **统一权威 `RAW LIBRARY` 入库（`ADR-030`）**：SFTP/SMB 落入 `~/RawFiles/_Inbox/`，后台 60s 巡检自动归档至 `Image/YYYY/YYYY-MM-DD/` 并执行全局 `SHA-256` 1:1 去重；单卷物理上限 **36 张（`01A`–`36A`）**，超量自动拆卷，物理帧号 `MAX + 1` 永久冻结（`REMOVE` 硬删除不重排）。
4. **3D 暗盒选卷台与 AI「老友暗房来信」（`PRINTER'S NOTE` · `ADR-060`）**：
   * `FilmStockDrawer` 仅高优抢占拉取 1 张代表帧做 **Vogel WebGPU Tier-1 EDR 实时预览**；提供 29 款胶卷、卷级 `output_medium`、`AUTO METER`、滚花 `EI`/`PUSH` 拨轮与非阻塞本地缓存计数；点击 `DEV / RE-ROLL` 后手动 3 路并发补齐缺失 `.flp4.gz` 代理并执行本地冲洗。
   * `PRINTER'S NOTE`（`ADR-060`）：已移除前置 3 张选卷推荐卡片，改为冲后手动触发、输入冲后 `3×3` 联系表，接入 `240s` 异步退避队列与 Web Push 通知；输出 `240gsm` 棉纸「老友暗房来信」（可点击帧锚点直跳 Loupe、一键采纳推荐卷名、每帧 `10–15` 字短评同步 `frames.ai_caption` 与 Immich 描述）。
5. **蜂窝原生体验架构（`ADR-061`）**：
   * 启动单 RTT `GET /api/v1/bootstrap` + `swrCache.ts`（`localStorage` 0ms 呈现干燥箱与最近 16 卷 PrintFile）；
   * 三层持久化 `CacheStorage`：`filmlab-engine-<commit>`（7MB Vogel 引擎包）、`filmlab-media-v1`（暗盒与缩略图）、`filmlab-flp-v2`（260 MiB LRU 的 `FLP4` 紧凑线性代理，均帧 `~1.78–2.00 MiB`）；
   * 浏览绝不自动拉整卷 `.flp`，切换/退出即 `AbortController` 取消旧请求。
6. **PrintFile 35-6B 零文字光学态 → 4× ISO 1007 观片器 → 内嵌 Z-4 1:1 24MP 监看层**：
   * **Level 1（6×6 底片袋）**：`brightness(1)`，四角裁切准星、左下 `3.5px` 琥珀蜡点、右下几何形态微标与物理 `CUT` 剪片空槽，右下角为全站唯一 `ENLARGE · N` 入口。
   * **统一 4× 光学观片器（`FilmStripModal`）**：零 `<mask>` 连续 ISO 1007 / SMPTE 93（KS/BH）SSOT SVG 齿孔轨、镜筒 12 点钟光学宝石灯、可折叠帧级光学滤镜副栏、`KnurledEvWheel` + `CULL` + 常驻 `IMMICH`、200ms Hold-A/B（**已撤出并冻结 3D 幻灯片夹入口**，见 `ROADMAP.md`）。
   * **内嵌 Z-4 1:1 24MP 监看层（`LoupeEnlargerInspectLayer`）**：双击或双指张开直潜，3 槽连续轮播、`L0→L1→L2` 持久底图、`settledZoom` 重采样（禁用 `will-change: transform`）与 Clean Mode；固定三槽位底栏 `FULL | PAPER | 35MM` + `SYNC/BASE | SAVE | IMMICH`（0ms 预合成分享与同步 `immich://` 直跳）。
7. **Gain Map HDR 与 Immich `v4.0+` 展墙联动（`ADR-042` / `ADR-059`）**：
   * ISO 21496-1 + Ultra HDR XMP 双标准封装（`scale_factor=4`、`gm_quality=85`、`base_quality=92`），默认 **`hdr_specular_expand = 0.8`**（后台 `GET/PUT /api/v1/system/hdr-config` 可调，非 HDR 设备零过曝）；前台 `PREFS` 暴露 `SLIDE HDR OUTPUT`（默认 ON）与 `CINE NIGHT HDR`（默认 OFF）。
   * `exif.py` 收窄保段参数保护 MPF/XMP-hdrgm；`border.py` / `border_35mm.py` 分别合成 SDR 与 Gain Map 后重封装；15 项最小权限后台异步队列联动 Immich（`FilmLab/*` 标签、Stack、`Film Lab ·` 短评与 `.jpg.xmp`）。
8. **分装卷开盲盒彩蛋（`Peel-to-Reveal`，`ADR-039`/`040`）**：5 款在编分装卷（`Vision3 250D/500T`、`Verita 200D`、`Double-X 5222`、`Aerocolor IV 2460`）冲洗后可撕除贴纸露出回收原壳（永久收藏于 `shell_collection_records`）。
9. **iOS Web Push 锁屏推送与全链路异步化（`ADR-033`）**：VAPID ES256 自动生成密钥、Push-Only `/sw.js`（零 `fetch` 拦截 + `no-cache`）、`RenderBatch` 整卷单条聚合、持久化事件开关与 `BackgroundJobManager`。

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

### 5.3 底片、代理、试条与 Immich 形态（`frames.py` / `offline_sync.py`）
* `PATCH /frames/{frame_id}/selection` · `DELETE /frames/{frame_id}`（硬删除不重排帧号，联动清理 `.jpg.xmp` 与 Immich 相册）
* `POST /frames/{frame_id}/preview` · `POST /frames/{frame_id}/print`
* `GET /frames/{frame_id}/linear-proxy`（`FLP4` 1200px Rec.2020，LRU 0 DB 查询直发）· `GET /frames/{frame_id}/latent` · `GET /frames/{frame_id}/contact` · `GET /frames/{frame_id}/contact-baseline` · `GET /frames/{frame_id}/print?border=none|35mm|paper&v={gen}`
* `GET /rolls/{roll_id}/offline-manifest` · `POST /rolls/{roll_id}/prepare-offline-proxies` · `POST /sync/batch`（批量回写重命名/卷配方/选片/`$0` 本地预览与显式确认后的 `queue_24mp_frame_ids`）
* `PUT /frames/{frame_id}/immich-editions` · `GET /frames/{frame_id}/immich-link?edition=none|paper|35mm`
* *历史兼容保留（UI 已退役）*：`test-strip/*` 与 `ev-bracket/*`

### 5.4 `RAW LIBRARY` 只读索引与导入（`vault.py`）
* `GET /vault/roots` · `GET /vault/timeline` · `GET /vault/browse` · `GET /vault/thumb`
* `POST /vault/import` · `POST /vault/import/async`（静默后台批量导入，不发锁屏推送）

### 5.5 异步任务与 Web Push（`jobs.py` / `push.py`）
* `GET /jobs/active` · `GET /jobs/{job_id}`
* `GET /push/config` · `GET /push/subscriptions/status` · `POST /push/subscriptions` · `PATCH /push/subscriptions/preferences` · `DELETE /push/subscriptions` · `POST /push/test`

### 5.6 启动聚合、档案统计、Modal 通道、HDR 配置与 Immich 运维（`system.py`）
* `GET /system/ping` · `GET /bootstrap`（单 RTT 聚合 `rolls` + `archive_stats` + `modal_status` + `storage_status` + `active_jobs`）· `GET /system/storage`
* `GET /stats/archive` · `GET /stats/shells`
* `GET /modal/status` · `POST /modal/probe` · `POST /modal/ledger/calibrate` · `POST /modal/circuit-breaker/unlock`
* `GET /system/hdr-config` · `PUT /system/hdr-config`（后台持久化 `hdr_specular_expand` 等 HDR 参数）
* `GET /system/immich-status` · `POST /system/immich-backfill`

---

## 6. 存储目录与运维纪律

```text
~/film-lab-data/
├── db/
│   ├── lab.sqlite                         # SQLite WAL（Alembic 0012）
│   └── backups/                           # 每日 VACUUM INTO 热备包
├── profiles/                              # 校准/Profile 目录
├── vault_cache/                           # RAW Library 缩略图与 proxies/ 内容寻址 FLP4 预热缓存
├── immich-prints/<roll_slug>/             # 零空间硬链接 + Immich 可写 .jpg.xmp
│   ├── 01A_L1001024_kodak_portra_400.jpg
│   ├── 01A_L1001024_kodak_portra_400.jpg.xmp
│   ├── 01A_L1001024_kodak_portra_400_paper.jpg    # 按需开启
│   └── 01A_L1001024_kodak_portra_400_35mm.jpg     # 按需开启
└── rolls/<roll_slug>/
    ├── raw/                               # 原始 DNG
    ├── proxy/                             # 1200px FLP4 紧凑线性代理（.flp4.gz，均帧 ~2.0 MiB）
    ├── latent/                            # 800px 安全灯潜影 + 320px 缩略图
    ├── contact/                           # 1200px 接触印相 + _baseline.jpg + 320px 缩略图
    ├── test_strips/ & ev_brackets/        # 历史兼容缓存
    └── prints/                            # 24MP 纯净母版（含双标准 Gain Map HDR）+ .recipe.json + 按需 _paper/_35mm 缓存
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
