# GSS Personal Film Lab — 前端架构与 UI/UX 重构蓝图（Google AI Studio 交接规范）

> **文档定位**：本文件为 `Film Lab` 现行前端架构的**单一全景说明**，专为即将进行的 **Google AI Studio 前端 UI/UX 完整重构**编写。
> **阅读方式**：可将本文件与 [`frontend/src/tokens/tokens.css`](../frontend/src/tokens/tokens.css)、[`frontend/src/types/api.ts`](../frontend/src/types/api.ts) 及 [`shared/`](../shared/) 目录一并作为重构上下文输入。
> **对齐基线**：Commit `8031461` 之后（`WORKER_VERSION = 1.0.0` · `fotufilm-engine@ad0eec95` · `Alembic = 0012` · `29 + 1` 原生胶卷 · `10` 输出介质 · `FLP4` · Gain Map HDR `+0.8 EV` · `ADR-001`–`ADR-061`）。

---

## 一、重构边界契约（不可破坏层 vs 可完全重塑层）

在重构 UI/UX 时，必须严格区分**底层物理/网络/契约内核（严禁破坏）**与**表现/交互层（可完全推翻重设计）**。

### 1.1 不可破坏层（Preserve-Contract Layer）

以下模块定义了后端通信、物理色彩渲染、编码解码、三层缓存与 iOS PWA 运行时底线；重构后必须保持其函数签名、语义与状态不变量不变：

| 层级 | 文件 / 目录 | 职责与硬契约 |
| :--- | :--- | :--- |
| **后端 API 契约** | `REST /api/v1/*`（含 `/api/v1/bootstrap`、`/api/v1/sync/batch`、`/api/v1/system/hdr-config`） | 详见 [`PRD.md`](./PRD.md) §5；除 `POST /auth/login` 与 `GET /system/ping` 外均需 90 天 `HttpOnly` Session Cookie。 |
| **SSOT 静态目录** | `shared/stock_catalog.json`（29 卷）、`shared/output_media_catalog.json`（10 介质）、`shared/optical_filters_catalog.json`（3 类滤镜）、`shared/donor_shells_catalog.json`（50 壳）、`shared/film_rebate_specs.json`（v2.2 双层 12 家族边字） | 由 Vite 直接 `import`，严禁在前端组件内硬编码第二份胶卷/滤镜/边字表。 |
| **API 客户端与领域类型** | `frontend/src/api/client.ts`、`frontend/src/types/api.ts`、`frontend/src/api/demoApi.ts` + `api/demo/*` | 封装全部 REST 调用与 `VITE_DEMO_MODE=true` 离线演示实现。 |
| **Vogel WebGPU 引擎与编解码** | `frontend/src/engine/localDarkroomEngine.ts`、`vogelSlots.ts`、`flpCodec.ts`、`gainmapClientDecoder.ts`、`proxyMemoryCache.ts` | Tier-1 OLED EDR 零回读 WebGPU 预览（Asyncify `ccall(..., { async: true })`、Latest-Value Coalescing）、`FLP1/2/3/4` 解码、Gain Map 解码、260 MiB LRU 代理缓存及全局 `interactive` 抢占/取消调度。 |
| **核心底层工具** | `frontend/src/utils/swrCache.ts`、`persistentMediaCache.ts`、`borderExport.ts`、`pushNotifications.ts`、`iosViewportFix.ts`、`gyroscope.ts`、`imagePreload.ts` | SWR 0ms 快照、Tier-2 缩略图缓存、Safari Canvas 极限预合成导出、Push 深链、iOS `--app-vh` 修复、60Hz 陀螺仪归一化、弱网 24MP 门控。 |
| **静态引擎包（注意 `.gitignore`）** | `frontend/public/engine/vogel/` | **不在 Git 追踪内**。含 `vogel.wasm`、`vogel.mjs`（内含 Apple Silicon Metal 64B 对齐 `copyBufToTexAligned` 补丁，**严禁覆盖丢失**）、`wgsl-bundle.json`、`full_catalog.ffpack`、`rec2020-reflectance-prior.coeff`。 |
| **Push-Only Service Worker** | `frontend/public/sw.js` | 保持零 `fetch` 拦截，负责 Web Push 与 `filmlab-nav-v1` 深链 intent。 |

> **特别提醒**：`sw.js` 的 `activate` 事件会清理旧版前缀为 `filmlab-media-` 的 CacheStorage。若重构后调整了 Service Worker 版本，请同步核对 `persistentMediaCache.ts` 的缓存名 `filmlab-media-v1` 以避免误清。

### 1.2 可完全重塑层（Freely Redesignable UI/UX Layer）

以下目录承载视觉布局、排版、空间转场、组件结构、样式与微交互，可在 AI Studio 中按全新审美与交互语言彻底重构：

* `frontend/src/pages/*`（`RollsListPage.tsx`、`RollWorkspacePage.tsx`、`LabStatusPage.tsx`）
* `frontend/src/components/*`（除 `engine` 相关调用协议外的所有 UI 视图、抽屉、弹窗、图标、35mm SVG 呈现包装、原语组件）
* `frontend/src/hooks/*`（手势、视差、抽屉拖拽、背景任务轮询等交互钩子）
* `frontend/src/styles/*` 与 `frontend/src/tokens/tokens.css`（设计令牌、色板、字号、圆角、阴影、动画曲线）

---

## 二、数据流、网络与三层缓存架构（蜂窝原生体验契约）

新 UI 必须延续以下网络与缓存契约，确保在 5G 蜂窝网络下具备接近原生 App 的 0ms 跟手体验。

### 2.1 启动与导航数据流（SWR）

```text
App 启动
 ├─ 0ms：读取 swrCache.readCachedBootstrap()（localStorage: filmlab_swr_bootstrap_v1）→ 立即渲染干燥箱
 ├─ 后台静默：GET /api/v1/bootstrap（单 RTT 合并 rolls + archive_stats + modal_status + storage_status + active_jobs）
 │    └─ 成功后写入 localStorage 并无闪烁更新 UI
 └─ 空闲时：localDarkroomEngine.prewarmEngineCache()（静默下载并持久化 7MB Vogel 资产）

点击进入某卷
 ├─ 0ms：读取 swrCache.readCachedRollDetail(rollId)（最近 16 卷 LRU）→ 立即渲染 PrintFile
 └─ 后台静默：GET /api/v1/rolls/{rollId} → 更新状态并回写缓存
```

### 2.2 三层持久化 `CacheStorage` 与 `localStorage`

| 层级 | 名称 / Key | 容量 / 策略 | 存储内容 |
| :--- | :--- | :--- | :--- |
| **Metadata SWR** | `localStorage`: `filmlab_swr_bootstrap_v1`、`filmlab_swr_roll_details_v1` | 最近 16 卷 LRU（超限降级至 4 卷） | `BootstrapResponse`、`RollDetail` |
| **Tier-1 引擎包** | `CacheStorage`: `filmlab-engine-<version>` | 按引擎版本永久缓存，自动清理旧版本 | `vogel.wasm`、`vogel.mjs`、`wgsl-bundle.json`、`full_catalog.ffpack`、`rec2020-reflectance-prior.coeff` |
| **Tier-2 媒体与缩略图** | `CacheStorage`: `filmlab-media-v1` + 内存 180 条 `ObjectURL` LRU | 仅缓存带 `?v=N` 或 `/canisters/` 的不可变 URL | 暗盒 WebP/PNG、PrintFile 缩略图、接触图 |
| **Tier-3 线性代理** | `CacheStorage`: `filmlab-flp-v2` + 内存 12 帧 LRU（自动清理旧 `filmlab-flp-v1`） | **`260 MiB`** LRU 硬上限 | 1200px `FLP4`（向后兼容 `FLP3`）Rec.2020 线性代理（均帧 `~1.78–2.00 MiB`） |

### 2.3 网络优先级与取消纪律（严禁破坏）

1. **浏览零整卷下载**：打开干燥箱、进入 PrintFile、打开 Loupe 时，**绝不允许自动触发整卷 `.flp` 下载**。
2. **选卷/看片高优抢占**：`FilmStockDrawer` 打开或切换胶卷、以及 `FilmStripModal` 请求单帧预览时，必须通过 `proxyMemoryCache` 传入 **`priority: "interactive"` + `AbortController`**——仅拉取 **1 张代表帧**，切换或关闭时立刻中止旧请求；任何后台批量请求在 `interactiveCount > 0` 时自动让路暂停。
3. **手动两阶段整卷准备与冲洗**：用户在 `FilmStockDrawer` 点击 `DEV` / `RE-ROLL` 时才触发 `runLocalRollRecipe`：
   - **Phase 1（准备）**：3 路并发补齐整卷缺失的 `.flp4.gz` 代理（带实时进度 `ready/total`）；
   - **Phase 2（显影）**：本地 WebGPU 逐帧冲洗并按 **4 帧微批**流式调用 `POST /api/v1/sync/batch` 回写 `mac-server`（`$0` 云端算力消耗）。
4. **单帧 EV 调参**：观片器内拖动 EV 拨轮时仅调用本地 WebGPU 零回读预览（`~16–22 ms`），停止后防抖提交单帧微调结果至 `sync/batch`；**绝不自动触发付费 24MP 云端放大**。

### 2.4 核心 TypeScript 领域模型（摘自 `frontend/src/types/api.ts`）

```ts
// 29 款原生 Fotufilm 胶卷（SSOT: shared/stock_catalog.json）
// drawerGroup: "C-41" (12) | "E-6" (5, 含 K-14) | "CINE" (5) | "B&W" (7)
export interface StockMeta {
  id: StockId;
  displayName: string;
  shortName: string;
  upstreamName: string;
  category: "positive" | "negative";
  brand: "fuji" | "kodak" | "cinestill" | "ilford" | "harman";
  isBw: boolean;
  isCinema: boolean;
  isTungsten: boolean;
  isRespooled: boolean; // 5 款分装卷支持 Peel-to-Reveal 开盲盒
  drawerGroup: "C-41" | "E-6" | "CINE" | "B&W";
  processLabel: "E-6" | "K-14" | "C-41" | "ECN-2" | "B&W";
  canisterImage: string;      // /canisters/{id}.png?v=2
  canisterThumbImage: string; // /canisters/thumbs/{id}.webp?v=2
  supportsOverexposureRating: boolean;
  supportsPushProcess: boolean;
  supportsColorTempFilter: boolean;
  defaultOutputMedium: OutputMediumId;
}

// 10 款输出介质（SSOT: shared/output_media_catalog.json，受工艺约束）
// direct_view(HDR) | lab_scan | digital_output | endura_premier | crystal_archive
// ektacolor_edge | vision_2383(HDR) | vision_2393(HDR) | eterna_cp(HDR) | vc_bw_multigrade
export interface OutputMediumMeta {
  id: OutputMediumId;
  displayName: string;
  shortLabel: string;
  vogelMedium: string;
  allowedProcesses: readonly string[];
  supportsHdr: boolean;
}

// 暗房核心参数（卷级：stock/output_medium/exposure_rating/process_mode/auto_exposure；帧级：exposure_ev/lens_filter）
export interface DarkroomParams {
  stock: StockId;
  exposure_rating: "box" | "over_2_3" | "over_1";
  process_mode: "normal" | "push_1" | "push_2";
  lens_filter: {
    diffusion: "none" | "bpm_1_8" | "bpm_1_4";
    color_temp: "none" | "80a" | "80b" | "85" | "85b";
    bw_contrast?: "none" | "y8" | "g11" | "o15" | "o21" | "r25" | "r29";
  };
  exposure_ev: number; // -2.0 .. +2.0
  auto_exposure?: boolean;
  output_medium?: OutputMediumId;
}

// 启动聚合响应（GET /api/v1/bootstrap）
export interface BootstrapResponse {
  rolls: RollSummary[];
  archive_stats: ArchiveStatsResponse;
  modal_status: ModalStatusResponse;
  storage_status: StorageStatusResponse;
  active_jobs: BackgroundJobRecord[];
}

// 后台 HDR 配置（GET/PUT /api/v1/system/hdr-config，不在前台每次手动滑块调节）
export interface HdrConfig {
  hdr_specular_expand: number;      // 默认 0.8（建议 0.0..1.5）
  hdr_headroom_stops: number;
  slide_hdr_output_default: boolean;
}
```

---

## 三、完整页面/视图树与状态机（Z-0 至 Z-4 + 抽屉与弹窗）

```text
Z-0  DryCabinetDoorOverlay (4 位 PIN 自动解锁 + Push 深链 ?roll=&frame=&inspect=24m)
 └─ Z-1  .home-spatial-stage（连续 Z 轴缩放过渡，禁止左右横滑）
     ├─ RollsListPage（干燥箱：独享状态灯 ● & 除湿底座）
     │   ├─ Pull-to-Load 下拉建卷（RollCreateModal）
     │   ├─ CanisterCard × N（6 态层板金属嵌条 + 未撕标微翘折角 + 长按 CanisterQuickActions）
     │   ├─ TimelineJumpDrawer（年份/月份速跳）
     │   └─ 底部除湿底座 / 顶栏状态灯 → ModalStatusDrawer（包裹 LabStatusPage: LOCAL | CLOUD | PREFS）
     └─ ShadowboxView（收藏盒：零滚动矩阵 shells / labels + Yearbook EMULSIONS | OPTICS | SHELLS）
          └─ 上拉档案抽屉（统计与 50 枚原壳图鉴，未解锁黑曜石剪影）
Z-2  RollWorkspacePage（单卷底片工作台）
 ├─ RollWorkspaceHeader（返回 / 卷名 / RAW LIBRARY 入口 / 溢出菜单 / 2px 传输进度条）
 ├─ PrintFileSleeveView（6×6 无酸底片袋，brightness(1)，CUT 剪片空槽，零文字光学编码）
 ├─ 底栏（统一阳极氧化铝底座：PRINTER'S NOTE | 全站唯一 ENLARGE · N）
 └─ RollWorkspaceDrawers & RollDangerModals
     ├─ FilmStockDrawer（29 卷 3D 托盘 + 1 帧实时 WebGPU EDR 预览 + 介质选择 + EI/PUSH + AUTO METER + 本地缓存计数）
     ├─ DevelopingTankOverlay（手动 DEV/RE-ROLL 两阶段：准备缺失 FLP4 → GPU 显影液面与秒表）
     ├─ PrinterNoteDrawer（冲后 AI「老友暗房来信」，240gsm 棉纸，可点击帧锚点直跳 Loupe + 一键采纳卷名）
     ├─ ServerVaultDrawer（RAW LIBRARY：Timeline / Folder / Focus Lightbox，异步导入）
     └─ CanisterPeelModal（5 款分装卷 Peel-to-Reveal 撕标开盲盒）
Z-3  FilmStripModal（4× ISO 1007 / SMPTE 93 光学观片器）
 ├─ 连续零 <mask> SSOT SVG 齿孔轨（KS-1870 / BH-1866，含 64 孔动态 Keykode 与富士 Pixel-LED）
 ├─ 镜筒 12 点钟光学宝石灯 + 6×6 LoupeMinimap
 ├─ 可折叠帧级光学滤镜副栏（color_temp / bw_contrast / diffusion）
 ├─ 盲操双行控制台（[± 归零 | 宽幅 KnurledEvWheel] + [CULL/KEEP | 常驻 5 叶旋涡 IMMICH]）
 └─ 200ms 静止长按 A/B 对比（已撤出 3D 幻灯片夹入口）
Z-4  LoupeEnlargerInspectLayer（在 Z-3 内双击或双指张开直潜，非独立页面）
 ├─ 3 槽连续轮播（L0→L1→L2 持久底图，settledZoom 重采样，严禁 will-change: transform）
 ├─ Clean Mode 单击切换，最高 8× 缩放
 └─ 固定三槽位底栏：[FULL | PAPER | 35MM] + [SYNC/BASE | SAVE (0ms 预合成分享) | IMMICH (同步 <a>)]
```

### 3.1 各核心视图关键交互要点

1. **干燥箱（`RollsListPage`）**：
   - 陀螺仪视差应**减弱暗盒自身旋转倾角**，重点放在背景、铝板、灯锥、阴影与弧面高光层的视差（消除“纸片感”）。
   - 顶栏算力状态灯与底部除湿底座仅归属干燥箱；暗盒本身保持零文字角标（不挂 `CLOUD`/`LOCAL`/`SYNC` 胶囊）。
2. **选卷台（`FilmStockDrawer`）**：
   - 4 个工艺锚点：`C-41`（12）· `E-6`（5，含 `K-14`）· `CINE`（5）· `B&W`（7）。
   - 顶部/预览区支持**单张代表帧实时 Vogel WebGPU EDR 预览**（高优 `interactive` + `AbortController`），切换胶卷与输出介质应即时出图。
   - 底部展示**非阻塞**的本地缓存帧数条（如已缓存 `N/M`），`DEV / RE-ROLL` 按钮不再因后台拉取而锁死。
   - 卷级提供**输出介质（`output_medium`）**选择，自动按工艺过滤合法选项。
   - `E-6` / `K-14` 反转片物理锁定 `EI = box` / `PUSH = normal`。
3. **4× 光学观片器（`FilmStripModal`）**：
   - 水平滑帧跳过 `CUT` 空槽；竖拍维持 `is-portrait-ccw` `-90°` 横躺。
   - 镜前光学滤镜（色温转换镜 `80A/80B/85/85B`、黑白反差滤镜 `Y8/G11/O15/O21/R25/R29`、柔光镜 `BPM 1/8 | 1/4`）置于可折叠副栏，**不破坏底部固定盲操槽位**。
   - 双击/双指张开下潜 Z-4 1:1 24MP 监看层。
4. **控制台（`ModalStatusDrawer` / `LabStatusPage`）**：
   - **`LOCAL`**：`LocalEnginePanel`（WebGPU/WASM 状态、引擎 commit、SDR/EDR 支持、手动预热检测）。
   - **`CLOUD`**：Modal 通道状态、预算账本与熔断解锁、Immich 连通性/15 权限诊断/历史回填。
   - **`PREFS`**：Web Push 开关、机械微声开关、陀螺仪视差开关与权限申请、`SLIDE HDR OUTPUT`（默认 ON）、`CINE NIGHT HDR`（默认 OFF）、`LOW-BANDWIDTH 24M: AUTO | ON | OFF`、**后台 HDR 增益配置（`hdr_specular_expand` 默认 `0.8`，通过 `GET/PUT /system/hdr-config` 持久化）**。
5. **AI 暗房来信（`PrinterNoteDrawer`）**：
   - **仅冲后手动触发**，异步后台生成 + Web Push 通知。
   - 呈现形式为 `240gsm` 三折痕棉纸手记（`KingHwaOldSong`），内含**可点击帧锚点**直跳 Loupe 对应帧、**推荐卷名**一键采纳、每帧 `10–15` 字短评同步 `frames.ai_caption` 与 Immich 描述。

### 3.2 已退役与已冻结范围（重构时严禁重新引入）

* **已退役（ADR-041 / ADR-050 / ADR-060）**：设备端直传、RAW/Prints ZIP 下载、用户侧联系表导出、独立 24MP 晾片室、`PrintLightboxModal`、前置 3 张 AI 选卷推荐卡片、`TEST STRIP` 三联试条、`BRK` 7 档包围曝光条、`PROOF` 手动提交按钮、`film-tabs/` 2D 机背标墙。
* **已冻结暂缓（ADR-061）**：**3D 幻灯片夹观赏（`SlideMount3DModal.tsx` / `slideMount3dRenderer.ts`）**——源码保留冻结在仓库中，前端入口已撤出并记入 [`ROADMAP.md`](./ROADMAP.md)，本次重构不要重新挂载 `3D` 按钮。

---

## 四、视觉设计系统、Token 规范与 iOS PWA 工程红线

### 4.1 现行 Design Tokens 速查（`frontend/src/tokens/tokens.css`）

重构若保留经典 1960s 西德光学图录基调，可直接沿用以下 Token；若打造全新视觉语言，也建议继续通过 `tokens.css` 变量集中收敛：

| 类别 | 现行 Token 与值 |
| :--- | :--- |
| **基底表面** | `--bg-base: #12110f`、`--bg-shelf: #141210`、`--bg-surface: #1a1816`、`--bg-loupe: #1c1a17`、`--bg-elevated: #221f1c`、`--bg-hover: #2b2723` |
| **文字墨色** | `--text-primary: #eae3d2`（象牙白）、`--text-secondary: #b4aa9a`、`--text-muted: #756e63` |
| **金属与强调** | `--accent-brass: #c2a679`（香槟黄铜）、`--accent-safelight: #d98a2b`（琥珀安全灯）、`--accent-china-red: #c93b2b`（中国红） |
| **状态灯** | `--state-ready: #39b56a`、`--state-active: #e5a93c`、`--state-degraded: #e07a2f`、`--state-halted: #c93b2b` |
| **字体栈** | `--font-sans`（预置 `LeicaSans` 私有插槽 → `D-DIN-PRO` / `D-DIN`）、`--font-mono`（`LG1050` → `D-DIN`）、`--font-retro-zh`（`KingHwaOldSong`）、`--font-handwriting`（`Kalam`） |
| **圆角** | `--radius-xs: 4px`、`--radius-sm: 6px`、`--radius-md: 10px`、`--radius-lg: 14px`、`--radius-pill: 9999px` |
| **动效曲线** | `--ease-mechanical: cubic-bezier(0.22, 1.03, 0.36, 1)`、`--ease-detent: cubic-bezier(0.2, 0, 0, 1)`、`--duration-press: 90ms`、`--duration-fast: 140ms`、`--duration-drawer: 340ms`、`--duration-flip: 360ms` |

### 4.2 不可逾越的 iOS Standalone PWA 与暗房工程红线

1. **视口单位铁律**：全屏 `position: fixed` 容器**严禁**硬编码 `100dvh` 或 `inset: 0`，统一使用 `top: 0; left: 0; right: 0; height: var(--app-vh)`（规避 iOS Standalone `62pt` 底部死边 Bug）。
2. **24MP 缩放容器禁止 `will-change: transform`**：避免 Safari 将放大后的 24MP 纹理锁死为低清位图。
3. **iOS Safari 60Hz `rAF` 归一化**：iOS 默认将 `requestAnimationFrame` 限制在 60Hz，所有阻尼、弹簧与惯性物理动画必须按实测 `dt` 归一化（禁止假设 120Hz 固定帧步长）。
4. **合成器性能红线**：`touchmove` / `scroll` 回调内禁止触发 React `setState`；大型覆盖动画层（如显影罐）严禁使用重型 `backdrop-filter: blur(...)`，优先走 `translate3d` / `rotate3d` / `scaleX` / `opacity`。
5. **零误触计费与破坏性操作**：`ENLARGE 24M`、`REMOVE`、`DISCARD`、`DELETE ROLL` 严禁直接绑定滑动或单次无确认手势；必须显式点击或二次确认。
6. **暗房语言与文案红线**：除运维控制台、用户自定义卷名、开盲盒胶卷小志及 `PRINTER'S NOTE` 棉纸手记外，主操作界面保持极简英文代号 + 蚀刻几何图标（`EtchedIcons.tsx`）；中文文案严守 `agent.md` 红线 #9。
7. **`immich://` 零 `await` 同步直跳**：跳转按钮必须直接渲染 `<a href={assetUrl || albumUrl}>`，避免 iOS 拦截异步拉起的自定义协议。
8. **图片缓存破坏**：所有图片 URL 必须附带 `?v={render_generation}` 或 `?v=2`（暗盒），避免脏读。
9. **WebGPU 预览稳定性**：保持 `SlideMount3D` 冻结；若在 `FilmStockDrawer` 与 `FilmStripModal` 中复用共享 WebGPU `<canvas>`，确保 unmount/切卷时及时取消旧的 `AbortController` 与清理监听，防止内存泄漏或上下文丢失。

---

## 五、前端源码文件分层索引（`frontend/src/`）

| 分层 | 文件 |
| :--- | :--- |
| **入口与状态编排** | `main.tsx`、`App.tsx`、`vite-env.d.ts`、`webgpu.d.ts` |
| **API 与演示层** | `api/client.ts`、`api/demoApi.ts`、`api/demoRenderer.ts`、`api/demo/{demoFixtures,demoImmich,demoJobs,demoTypes,demoVault}.ts` |
| **类型与配置** | `types/api.ts`、`config/donorShells.ts`、`config/rebateStyles.ts` |
| **引擎与代理缓存（保留契约）** | `engine/{localDarkroomEngine,vogelSlots,flpCodec,gainmapClientDecoder,proxyMemoryCache}.ts`；*冻结*：`engine/slideMount3dRenderer.ts` |
| **底层工具（保留契约）** | `utils/{swrCache,persistentMediaCache,borderExport,pushNotifications,iosViewportFix,gyroscope,imagePreload,motionPhysics,mechanicalAudio,dateFormat,dom,taskIndicators,vaultGrouping}.ts` |
| **页面层（可重构）** | `pages/{RollsListPage,RollWorkspacePage,LabStatusPage}.tsx` |
| **交互 Hooks（可重构）** | `hooks/{useBottomDrawerDrag,useDryCabinetParallax,usePinchHierarchy,useRollBackgroundTasks,useWorkspaceSwipeGestures,useZoomPanLightbox}.ts` |
| **通用拟物 UI 原语（可重构）** | `components/ui/{ChipStrip,DrawerHeader,SegmentedSwitch,StickySectionHeader,TactileIconButton,index}.ts`、`components/icons/EtchedIcons.tsx` |
| **干燥箱与收藏柜（可重构）** | `components/{DryCabinetDoorOverlay,CanisterCard,CanisterPeelModal,ShadowboxView,TopBar,DarkroomToast,ChinaRedSlash,HoldToEnlargeButton}.tsx`、`components/cabinet/{CanisterQuickActions,RollCreateModal,TimelineJumpDrawer}.tsx` |
| **工作台、选卷与显影（可重构）** | `components/workspace/{PrintFileSleeveView,RollDangerModals,RollWorkspaceDrawers,RollWorkspaceHeader}.tsx`、`components/{FilmStockDrawer,DarkroomControls,DevelopingOverlay,DevelopingTankOverlay,PrinterNoteDrawer,ServerVaultDrawer,ModalStatusDrawer,LocalEnginePanel}.tsx` |
| **原料库（可重构）** | `components/vault/{VaultFileTile,VaultFocusLightbox,VaultFolderView,VaultTimelineView,vaultFormatters}.tsx` |
| **观片器、1:1 监看与 35mm 边字（可重构）** | `components/{FilmStripModal,LoupeEnlargerInspectLayer,WestGermanLoupe4xOverlay}.tsx`、`components/loupe/{IsoFilmStripSvg,LoupeControlDeck,LoupeMinimap,loupeStripGeometry,useLoupeStripPhysics}.ts`、`components/film/{FilmFrameBorderOverlay,FilmRebateSvgParts,filmRebateSpec}.tsx`；*冻结*：`components/SlideMount3DModal.tsx` |
| **样式与设计令牌（可重构）** | `tokens/tokens.css`、`styles/{base,cabinet-door,canister-peel,darkroom,dry-cabinet,film-stock-drawer,loupe-level2,offline,printer-note,server-vault,shadowbox-archive,slide-mount-3d,test-strip-and-bracket,ui-primitives,workspace-printfile}.css` |

---

## 六、Google AI Studio 协同重构建议流程

1. **首轮定调**：投喂本文件 + `tokens.css` + `types/api.ts`，先确认整体视觉方向、信息架构简化点与单手暗房人体工学方案（可重点打磨干燥箱陈列感、选卷抽屉对比体验、PrintFile 阅读感与 `PRINTER'S NOTE` 来信排版）。
2. **分域输出组件**：建议按 **① Design Tokens & UI 原语 → ② Z-1 干燥箱 & 收藏盒 → ③ Z-2 PrintFile & `FilmStockDrawer` → ④ Z-3 观片器 & Z-4 1:1 监看 → ⑤ `PrinterNoteDrawer` / `LabStatusPage` / `ServerVaultDrawer`** 分批重构，避免一次性重写导致丢失状态接线。
3. **回仓验收门禁**：新 UI 迁回仓库后必须通过 `npm run typecheck && npm run build && npm run test:e2e`，并在 iPhone 实机 5G 蜂窝下复核「0ms SWR 打开 / 单帧抢占出图 / `--app-vh` 无死边 / 24MP 缩放无糊图」。
