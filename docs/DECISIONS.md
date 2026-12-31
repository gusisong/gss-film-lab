# Architecture Decision Records (`DECISIONS.md`)

本文档以不可变决策记录（ADR）形式固化 **GSS Personal Film Lab（`Film Lab`）** 的核心架构与审美边界。**硬性规则**：任何后续 AI 会话或人工迭代在重构、扩写或修改关键链路前，必须先通读本文件，防止跨会话“架构漂移”。

---

## ADR 状态总览索引（`ADR-001` – `ADR-061`）

> 历史 ADR 正文保持不可变；后续版本对既有决策的覆写或演进，统一在此索引与对应 ADR 状态行标注 `Partially Superseded` / `Superseded by`。

| ADR | 主题 | 状态 |
| :--- | :--- | :--- |
| ADR-001 | 零本地算力 + Modal Serverless + `RenderProvider` 抽象 | Active（`ADR-049` 窄口径豁免 Path A `nice(19)` 半分辨率代理子进程） |
| ADR-002 | Modal Proxy Auth 边缘鉴权 | Active |
| ADR-003 | React/TS/Vite 解耦 + Tokens + 60s 西德图录基线 | Partially Superseded (`ADR-036/040/041/043/044`) |
| ADR-004 | 统一 `sRGB` ICC Profile | Partially Superseded (`ADR-059` ISO 21496-1 Gain Map HDR) |
| ADR-005 | 反功能膨胀与引擎纯净（物理控制项收敛与胶卷库） | Partially Superseded (`ADR-036/038/043/050`) |
| ADR-006 | 原生 `as_shot` WB 基线、36.0mm 锁定与 `ExifTool` 闭环 | Partially Superseded (`ADR-038` T 卷 2850K) |
| ADR-007 | Modal Volume v2 两段式传图（零 GPU 空转） | Partially Superseded (`ADR-041` 退役前端分片上传) |
| ADR-008 | 零定时探活、三层预算防线与防烧钱参数锁定 | Active |
| ADR-009 | SQLite WAL + Alembic + `VACUUM INTO` 热备 | Active |
| ADR-010 | `<20GB` 磁盘熔断、僵尸恢复、GC 与日志轮转 | Partially Superseded (`ADR-045` 去空转上传 GC) |
| ADR-011 | 去单一机型命名（`gss-film-lab` / `Film Lab`）与多器材 Schema | Active |
| ADR-012 | 语义化 Git Tag 发布（黄金样张与 72h 冻结退役） | Active |
| ADR-013 | 36 帧物理上限、安全灯潜影、PrintFile 35-6B 与 `film35` | Partially Superseded (`ADR-041/047`) |
| ADR-014 | 优先复用 `noahhaasis/negs` 生态、严禁重复造轮子 | Superseded by `ADR-057`（切换至 `fotufilm-engine`） |
| ADR-015 | 暗盒 AI 生图 + Python 像素归一化管线 | Partially Superseded (`ADR-040` `~13.5°` 白底抠图) |
| ADR-016 | 卷/帧生命周期闭环、空盒 GC 与 Immich 硬链接 | Partially Superseded (`ADR-041/042`) |
| ADR-017 | 一室一职顶层减法、蚀刻图标与底部抽屉规范 | Partially Superseded (`ADR-041/043`) |
| ADR-018 | 手势仲裁矩阵、120Hz 3D 干燥箱与硼硅玻璃显影缸 | Partially Superseded (`ADR-041/044`) |
| ADR-019 | Level 2 ISO 1007 连续 SVG 齿孔轨与 `DELETE ROLL` | Partially Superseded (`ADR-047` 35mm 边条层) |
| ADR-020 | Stage 2D-7 暗房光学融合、PrintFile 与 4× 观片器 | Partially Superseded (`ADR-036/040/041`) |
| ADR-021 | 物理柜门锁、统一 120Hz 观片器、`CUT` 空槽与 `PAPER` 边框 | Partially Superseded (`ADR-041` 退役独立晾片室) |
| ADR-022 | AI 阅卷盲测路由与 iPhone 实测 7 项修复 | Partially Superseded (`ADR-031/032/041/047`) |
| ADR-023 | Stage 2F 27 卷横向标定、CNR 与 1:1 检视 | Partially Superseded (`ADR-034/035/037/038/041`) |
| ADR-024 | Stage 2G M10 `prep.exposure_ev` 对齐与去灰雾 | Partially Superseded (`ADR-035/037`) |
| ADR-025 | Immich 只读 External Library 与 `inotify` 自动入册 | Superseded by `ADR-042` |
| ADR-026 | Stage 2I 单源 Prompt、`sha256` 缓存、三联试条与联系表导出 | Partially Superseded (`ADR-041/050` 退役联系表与试条) |
| ADR-027 | Stage 2J Portal 隔离、120Hz 棉纸手记与 PrintFile 解耦 | Partially Superseded (`ADR-041`) |
| ADR-028 | Stage 2K 收藏柜 `OPTICS` 年鉴与 Immich 封面 | Partially Superseded (`ADR-041` 退役联系表封面) |
| ADR-029 | Stage 2L 前端 CSS/组件拆分与 `390×844` Playwright E2E | Active（`test-strip-and-bracket.css` 见 `ADR-045`） |
| ADR-030 | 统一权威 `RawFiles` 总库、`_Inbox` 自动归档与 SHA-256 去重 | Active（手机应急上传已由 `ADR-041` 退役） |
| ADR-031 | AI 路由去除 DeepSeek 并启用结构化日志 | Partially Superseded (`ADR-032` 模型链与 `medium` 档) |
| ADR-032 | AI `medium` 档提速、Modal `.aio()` 超时与返回防闪回 | Active |
| ADR-033 | iOS PWA Web Push 锁屏推送与全链路后台异步化 | Partially Superseded (`ADR-049` SW 安全分层缓存) |
| ADR-034 | Stage 2N 24MP MTF 修复与官方手册颗粒 / `CNR` 基线 | Active（叠加 `ADR-035/037/038/043`） |
| ADR-035 | Stage 2O 染料云团形态、自然锐度与 E-6 `+0.95 EV` | Partially Superseded (`ADR-037/038/043/053`) |
| ADR-036 | Stage 2P 嵌入式 EV 控制台、7 档包围试条、`AUTO METER` 与 `--app-vh` | Partially Superseded (`ADR-050` 退役 `BRK`) |
| ADR-037 | Stage 2Q `AE=ON` 统一 `+0.45 EV` 与全局 `EI` 零放印提亮 | Partially Superseded (`ADR-053` `matrix` AE + E-6 `-0.05 EV`) |
| ADR-038 | Stage 2R 灯光电影卷纯红光晕、黑位保留与 2850K WB 分治 | Partially Superseded (`ADR-055`) |
| ADR-039 | 分装电影卷回收暗盒开盲盒（Peel-to-Reveal）与 40 原壳图鉴 | Active（几何由 `ADR-040` 重标定） |
| ADR-040 | 全套 38 枚 `~13.5°` 白底无损暗盒与 8 枚盲盒壳激活 | Active |
| ADR-041 | 纯暗房管线、Z 轴空间过渡、观片器内嵌 1:1 监看与 `immich://` | Active |
| ADR-042 | Immich `v3.3.6` 15 项权限联动、Stack、标签与 `.jpg.xmp` | Partially Superseded (`ADR-059` `v4.0+` / `ADR-060` 短评) |
| ADR-043 | `FilmStockDrawer` 3D 暗盒标本托盘与 `Velvia 100` / `CineStill 50D` | Active |
| ADR-044 | 120Hz WAAPI 速度继承弹簧、光学落焦与 24MP 3 槽连续轮播 | Active |
| ADR-045 | 顶层设计对齐：`shared/` SSOT、5 层文档、Service 收口与残留清理 | Active |
| ADR-046 | Stage 3A 前端 5 个暗房拟物 UI 原语统一与 5 大单文件拆解 | Active |
| ADR-047 | SSOT 双层参数化 35mm 齿孔与边字引擎 v2.2（12 家族模板、SMPTE 93 BH-1866 `0.352mm` + D50 散射、开放零 `ChakraPetch` + `5×7` Keykode、富士全系 Pixel-LED 字库/阶梯五边形箭头/动态批号、ISO 1007 `N → NA` 排布校准） | Active |
| ADR-048 | Stage 3C 胶卷扩容（29 → 39 款高可信手册卷，含 `K-14`）与盲盒原壳扩至 `49 / 50` | Partially Superseded (`ADR-057` 29 款原生 Fotufilm 目录) |
| ADR-049 | Local-First Apple Silicon Darkroom PWA（M0 实测验证、SW 安全分层缓存、OPFS/IDB 离线仓、`CLOUD`/`LOCAL` 徽章与批量同步） | Partially Superseded (`ADR-050`) |
| ADR-050 | Pure Local-First 解耦暗房、IndexedDB 代理仓、强制核心包门禁、三段控制台与拟物微标识规范 | Active |
| ADR-051 | 无持久缓存的本地实时计算 PWA（Push-Only SW、3 帧纯内存 LRU、4 帧微批） | Partially Superseded (`ADR-061` 三层持久化 `CacheStorage` + SWR) |
| ADR-052 | 统一阳极氧化铝控制台基准、盲操固定槽位、显影罐流水线与双缓冲零闪 EV | Active |
| ADR-053 | 全系 `matrix` 矩阵测光升级、E-6/K-14 去漂白 D50 灯箱 `post` 校准与 `house_calibration.json` `no-cache` | Active |
| ADR-054 | `FLP2` 64 字节线性代理矩阵头（精确 `as_shot → daylight`）、常驻 `nice(19)` 优先级工人与异步导入/逐帧流水线 | Partially Superseded (`ADR-058` `FLP3` Rec.2020 + `_Inbox` 预热) |
| ADR-055 | `CineStill 800T` 切换至官方 Kodak 5219 底座与 `boost_highlights` 锐利红晕（方案 `C3`） | Superseded by `ADR-057`（M1.1 专项复测 `800T`） |
| ADR-056 | 恢复 13 款上游 `weak` 防光晕胶卷 `halation_amount = 1.0`（零主观调色、保留现行相纸与 23 款 `strong` 为 `0.0`） | Superseded by `ADR-057` |
| ADR-057 | 全面切换 `fotufilm-engine@ad0eec95`（Modal 路径 C `llvmpipe` Vulkan + Vogel）、29 款原生胶卷 SSOT、Alembic `0012` 映射与解耦边框 | Active |
| ADR-058 | Vogel WebGPU 零回读预览（Tier 1 EDR + Asyncify）、`FLP3` Rec.2020 `_Inbox` 自动预热、3D 幻灯片夹与陀螺仪视差（60Hz `dt` 归一化） | Partially Superseded (`ADR-061` `FLP4` 紧凑编码、冻结 3D 幻灯片夹) |
| ADR-059 | ISO 21496-1 + Ultra HDR XMP 双标准 Gain Map HDR（默认 `+0.8 EV` 后台可调）、安全 `ExifTool` 保段与 `Immich v4.0+` 升级 | Active |
| ADR-060 | AI「老友暗房来信」全面重构（去前置选卷卡片、冲后 3×3 联系表异步退避队列、帧锚点与 Immich 短评） | Active |
| ADR-061 | `FLP4` 紧凑线性代理、`/api/v1/bootstrap`、SWR 0ms 跳转、三层 `CacheStorage`、抢占取消、Metal 64B 对齐补丁与冻结 3D 幻灯片夹 | Active |

---

## ADR-001：彻底放弃本地 `mac-server` 算力，强制全链路 Modal Serverless + `RenderProvider` 抽象
* **状态**：Accepted（2026-11-30）
* **背景**：`mac-server` 为 2011 款 Intel i5-2415M（2C/4T、无独显、不支持 Vulkan、8GB 内存且需与 Immich/Jellyfin/qBittorrent 共存），直接运行 24MP 物理光谱渲染耗时久且极易 OOM 影响同机服务；实测其有线千兆上行带宽 `> 100 Mbps`（传一张 25MB DNG 仅约 2 秒）。
* **决策**：`mac-server` 仅保留轻量控制面与冷备仓职责，零本地图像渲染；全部物理光谱渲染卸载至 Modal Serverless（Starter 每月 `$30` 免费额度）。同时后端强制定义 `RenderProvider` 抽象接口（首版实现 `ModalRenderProvider` 与测试用 `MockRenderProvider`）。
* **影响**：彻底消除本地主机负载与 OOM 风险，实现快速并行冲扫；通过接口抽象永久保留未来无缝迁移至新主机或本地 GPU 的退出路径。

## ADR-002：启用 Modal Proxy Auth 边缘鉴权替代仅应用层验签
* **状态**：Accepted（2026-11-30）
* **背景**：若仅在 Modal FastAPI 函数代码内校验 Bearer Token，恶意请求一旦打到公开 URL 仍会触发容器冷启动并消耗 Starter 额度。
* **决策**：在 `@modal.fastapi_endpoint` 上强制开启 `requires_proxy_auth=True`，由 `mac-server` 在请求头携带 `Modal-Key` 与 `Modal-Secret`。
* **影响**：非法请求在 Modal 边缘网关层直接返回 `401` 拦截，绝不唤醒后端容器，从根源防止额度盗刷。

## ADR-003：前端采用 React + TypeScript + Vite，与后端彻底解耦并独立抽离 Design Tokens
* **状态**：Accepted（2026-11-30；2026-12-04 阶段 2 前端精雕与真机 QA 基线修订；2026-12-05 v3.3 德系精密光学暗房规格修订；2026-12-08 60s 西德图录复古视觉与机械物理反馈修订） — _Partially Superseded by ADR-036/040/041/043/044_
* **背景**：用户对暗房视觉与旁轴机械手感品味要求高，需要在真机使用中持续收集灵感并渐进式微调前端细节，同时绝不希望前端改版波及稳定的渲染控制面。
* **决策**：前端采用 React + TypeScript + Vite 构建独立 SPA/PWA，仅通过 RESTful JSON API（`/api/v1/*`）与后端通信；所有颜色、字体、间距、圆角、动效曲线集中抽离至 `frontend/src/tokens/tokens.css`。同时将**60s 西德图录视觉体系**、**有质量的德系机械阻尼手感**与**精密光学器材感**确立为一级基线：
  1. **60s 西德图录色板、全暗房「零汉字」与 Leica 字体双层栈**：基底采用暖硫化橡胶炭黑（`#12110F` / `#1A1816` / `#1C1A17` / `#221F1C`）、典藏象牙白（`#EAE3D2`）、暖香槟黄铜细线（`#C2A679`）与复古暗红（`#C93B2B`），全局叠加 `2.8%` 静态 SVG 微颗粒层并将主按钮统一为「黑铬机身实体机械键 + 左侧凹陷式琥珀指示点」。除「Modal 通道与账本」诊断抽屉及用户自定义卷名外，所有暗房前端界面严禁出现汉字 UI 文案或教学长句；`tokens.css` 预置私有官方字体 `LeicaSans` / `LG1050` 本地 `.gitignore` 插槽，默认内置开源 `D-DIN` / `DINish`（`tabular-nums`）。
  2. **极简 48px 顶栏、120fps `Pull-to-Load` 与 3 列干燥箱**：首页 48px 单顶栏右侧仅保留双态视图切换图标与状态灯 `●`；通过 `overscroll-behavior-y: none` + 原生 `{ passive: false }` 方向锁、`rAF` 直写 `translate3d` 与 $L \cdot \tanh(\Delta y / K)$ 阻尼实现 120fps 下拉装卷（`>=68px` 切换琥珀 `RELEASE TO LOAD`，建卷只填卷名默认 `unexposed_black`，`0 ROLLS` 时保留 `LOAD FIRST ROLL` 空态）；四端网格采用 iPhone 竖屏 `3 列` / 横屏 `5 列`、iPad 竖屏 `4–5 列` / 横屏 `6 列`，统一未定卷琥珀 `UNEXPOSED` 口径与本地时区日期格式化，并配以 20px 拉丝暗炭铝暖香槟层板与方案 A 硼硅玻璃显影缸。
  3. **单页零滚动「暗盒收藏柜」与档案铭牌**：深胡桃炭黑外框 + 内凹深绒空格，通过 $R(C)=\operatorname{round}(C/0.78)$（$C_{\min}=5$、横屏转置）动态扩格呈现时间正序的 `160×204` 暗盒矩阵，底部嵌「蚀刻档案铭牌」+ `6px` 乳剂光谱色带与上拉分卷明细抽屉（默认仅列出 `roll_count > 0` 的已拍胶卷）。
  4. **三段固定选卷台、停泊栏、4 位 PIN 与德系机械物理反馈**：选卷抽屉采用三段 `flex` 固定布局（4 大工艺聚合 + 品牌排序 4 列纯净 `1:1` 机背标墙 + `rAF` 0.90 油压惯性/1.8px 滚珠落槽回吸/动态香槟高光的 `EI`/`PUSH` 滚花拨轮 + `E-6 LOCK` 锁片）；卷详情引入 46px 微缩暗盒停泊栏 + `360ms` 干燥箱↔底片袋 FLIP 飞入/归位过渡；废除绿色圆点改用三阶介质反差；Level 2 采用 `l2-middle-viewport` 垂直切条、`1px` 暗房片门细线与 `rAF` 联动右上角 `6×6` 缩图琥珀点；Level 3 衬底锁定 `#1C1A17` 并配备惯性可拖拽 `EV` 游标与 `BPM`/`WB` 分段；PIN 锁屏锁定 4 位数字并输完第 4 位自动解锁；补齐 `1.5px` 实体键程按压反馈与轻量 Web Audio 物理微声脉冲（`detent`/`latch`/`switch`，支持后台静音开关）。详见 [`docs/PWA_UX_AND_QA_GUIDE.md`](./PWA_UX_AND_QA_GUIDE.md)。
* **影响**：视觉与手势迭代完全局限在前端展示层，开发期无重构波及风险。

## ADR-004：统一输出色彩空间锁定 `sRGB` 并强制大小图内嵌 ICC Profile
* **状态**：Accepted（2026-11-30）
* **背景**：iPhone/iPad 屏幕原生为 Display P3，若输出无 ICC 标记图片或 P3 图片发至不完全支持色彩管理的微信/社交平台，易出现跨端偏色或发灰；同时需保证 1200px 接触印相与 24MP 终稿在浏览器与 iOS 相册内观感完全一致。
* **决策**：接触印相 JPEG 与 24MP 终稿 JPEG 统一转换并强制内嵌标准 `sRGB` ICC Profile。
* **影响**：跨设备、跨浏览器、跨社交平台色彩一致性最高，零预览与存相册色差。

## ADR-005：反功能膨胀与引擎纯净红线——物理拍摄/送冲决策收敛与零自创算法
* **状态**：Accepted（2026-11-30；2026-12-02 赛博胶片体验升级修订；2026-12-07 27 款常用胶卷库基线扩充） — _Partially Superseded by ADR-036/038/043_
* **背景**：工具若滑向全功能修图软件，或保留数码调色/自定义后处理滤镜，会毁掉与 Leica M 旁轴配合的专注胶片节奏，并破坏 `spektrafilm-rs` 物理光谱与银盐化学模拟的真实性。
* **决策**：
  1. **锁定 27 款常用胶卷库（4 大工艺分组 + `unexposed_black` 共 28 枚暗盒）**：
     * **`C-41 · NEG`（11 款）**：`Kodak Portra 160`、`Kodak Portra 400`、`Kodak Portra 800`、`Kodak Ektar 100`、`Kodak Gold 200`、`Kodak Ultramax 400`、`Kodak Aerocolor 100`（`kodak_aerocolor_2460`）、`Fujifilm Pro 400H`、`Fujifilm Superia 400`（`fujifilm_xtra_400`）、`Fujifilm C200`、`Harman Phoenix 200`；
     * **`E-6 · SLIDE`（3 款）**：`Fujifilm Provia 100F`、`Fujifilm Velvia 50`、`Kodak E100`（全部直接采用 `noahhaasis/negs` 社区数字化官方 Datasheet，CC BY-SA 4.0，禁止脚本手工改写曲线）；
     * **`CINE · MOTION`（6 款）**：`Kodak Vision3 50D (5203)`、`Kodak Vision3 250D (5207)`、`Kodak Vision3 200T (5213)`、`Kodak Vision3 500T (5219)`、`CineStill 400D`、`CineStill 800T`；
     * **`B&W · SILVER`（7 款）**：`Ilford FP4 Plus`、`Ilford HP5 Plus`、`Ilford Delta 3200`、`Kodak T-MAX 100`、`Kodak Tri-X 400`、`Kodak Double-X 5222`、`Fujifilm Acros 100 II`（全部 27 款均直接复用 `noahhaasis/negs` 官方档案，详表见 [`docs/PRD.md`](./PRD.md) §2.3）。
  2. **前端控制项严格收敛为 5 项纯粹物理决策（严格区分“整卷化学定调”与“单张光学微调”，配合 27 款卷能力位矩阵）**：
     * **整卷级化学决策（入罐显影 / 整卷重冲，一卷一味）**：
       * `stock`：胶卷型号；
       * `exposure_rating`：曝光定调（`box` | `over_2_3` | `over_1`，彩色负片/电影负片/黑白负片开放，彩色反转片隐藏并锁定 `box`）；
       * `process_mode`：冲洗工艺（`normal` | `push_1` | `push_2`，彩色负片/电影负片/黑白负片开放，反转片锁定 `E-6`）。
     * **单张级光学微调（Level 3 放大镜：仅调整拍摄前置镜与放大机曝光）**：
       * `lens_filter`：镜头前置滤镜（柔光镜 `none | bpm_1_8 | bpm_1_4` + 色温转换镜 `none | 80a | 80b | 85 | 85b`，彩色卷开放、黑白负片 v1.0 先关闭）；
       * `exposure_ev`：成片曝光补偿（`-2.0..+2.0 EV`）。
  3. **明确移除 4 类数码化配置**：彻底移除前端独立的颗粒开关/档位（`grain`）、光晕开关/档位（`halation`）、前端相纸选择器（`paper`，后端按片种与品牌自动匹配专属相纸：柯达彩负/CineStill 800T/400D/Harman Phoenix 200 配 `kodak_portra_endura`、富士彩负（`Pro 400H` / `Superia 400` / `C200`）配 `fujifilm_crystal_archive_typeii`、Vision3 电影卷（`50D` / `250D` / `200T` / `500T`）配 `kodak_2383`、全部 7 款黑白负片（含 `Fujifilm Acros 100 II`、`Kodak Double-X 5222`、`Kodak T-MAX 100`、`Ilford FP4 Plus`、`Ilford Delta 3200`）显式配 `ilford_mgrc_deluxe_grade2`，反转片强制走正片透射路径）、扫描校色（`temp_shift` / `tint_shift`）及任何通用修图/花哨装饰边框或水印贴纸功能（*注：解耦的 ISO 1007 物理 135 齿孔边条合成 `negs/film35` 按 `ADR-013` 执行，不在禁止之列*）。
  4. **底座纯净红线（Engine Purity）**：严禁在 `spektrafilm-rs` 与 `LibRaw` 原生参数体系之外自行编写像素级颗粒、暗部偏色或滤色后处理函数；所有底层基调参数经阶段 0 对比评测定稿后固化进 `profiles/house_calibration.json`。
  5. **显式触发原则**：调整参数绝不自动发请求，必须显式点击「重新出样」。
* **影响**：界面极度克制，完全对齐真实暗房与拍摄/送冲心流，同时确保物理光谱与银盐模拟 100% 源自官方 Datasheet 与原生底座。

## ADR-006：原生 `as_shot` 白平衡基线、全画幅 35mm（36.0mm）锁定与本地 `ExifTool` 闭环
* **状态**：Accepted（2026-11-30；2026-12-03 阶段 0 实测修订） — _Partially Superseded by ADR-038_
* **背景**：阶段 0 实测对比显示，强行关闭 `as_shot` 锁定 `daylight` 白平衡会在室内外复杂光源下导致严重的冷暖偏色及反转片整体偏黄，而 `noahhaasis/negs` 默认采用 `io.raw_white_balance.mode = "as_shot"` 以保障稳定成片率；同时若小样与终稿不锁死 135 物理画幅，或允许切换 120/Super 8 尺寸，会导致颗粒与光学散射尺度失真；且需完整保留徕卡 EXIF 元数据。
* **决策**：
  1. **对齐 `negs` 默认 `as_shot` 白平衡基线**：解码 M10 DNG 时默认使用 `io.raw_white_balance.mode = "as_shot"` 以还原现场真实白平衡并确保高成片率；当用户显式挂载前置色温转换滤镜（`80A/80B`、`85/85B`）时，基于原图 `as_shot` 估算色温施加相对 Mired 偏移（`80A/80B` 必定变冷、`85/85B` 必定变暖），仅通过原生 `io.raw_white_balance`（`custom` 色温）传参，不引入自创 RGB 后处理。
  2. **严格锁定 35mm（`36.0mm`）物理画幅**：1200px 接触印相与 24MP 终稿均硬性锁死 `film_format_mm = 36.0` 传入引擎，绝不提供人为切换 120 中画幅或更小画幅的选项。
  3. **本地 `ExifTool` 与 `recipe.json` 闭环**：Modal 仅回传纯净 sRGB ICC JPEG，`mac-server` 本地调用 `ExifTool` 从原始 DNG 无损拷贝完整 EXIF 并追加胶片说明，同步落盘 `prints/<stem>_<stock>.recipe.json`。
* **影响**：真实还原每款胶卷对现场光源的物理色温响应与 135 旁轴的光学/银盐尺度，成片具备完整可追溯性与多年后的精确复现能力。

## ADR-007：两段式零 GPU 空转云端暂存（Volume Staging）+ 原始二进制流直传 + 4MB 前端串行分片
* **状态**：Accepted（2026-11-30；2026-12-01 阶段 0 实测修订；2026-12-08 阶段 2C 网络实测回归 Volume v2 默认通道） — _Partially Superseded by ADR-041_
* **背景**：Base64 编码会使 30MB DNG 膨胀约 33% 并浪费服务端内存；iOS Safari 一次性把多张 30MB DNG 读入内存会触发标签页 OOM；海外弱网切后台极易断传。且阶段 0 实测显示，若直接通过 `@modal.fastapi_endpoint` 向 GPU 容器 `POST` 上传 25–33MB DNG，在跨境链路较慢时会触发 120s/150s HTTP 超时并在收包期间白白消耗 GPU 空转算力。同时 2026-12-08 阶段 2C 实机网络对比显示：`mac-server` 直连美东单路 HTTPS 下行（430–480ms RTT）实测仅约 `120 KB/s`（`return_inline=true` 回传 242 KB 耗时 `15.37s`、10.5 MB 超过 `180s` 停滞），而 Modal Volume v2 分片并发拉取实测可达 `~244 KB/s`（242 KB `7.63s`、10.5 MB `42.97s`）。
* **决策**：
  1. 前端调用 Wake Lock 并严格按文件名自然递增排序，一张接一张串行读取单个 `4 MiB` 切片（内存同时只持有一块）；**严禁在前端计算整张 DNG 的 SHA-256**，`uploads/init` 阶段仅传 `filename` + `total_size` 做快速去重与断点续传匹配，分片合并落盘 `mac-server` 后由后端在磁盘流式计算真实 SHA-256 完成最终去重。
  2. `mac-server` 向 Modal 发送 DNG 与回传成片默认采用**两段式零 GPU 空转 Volume v2 传输**（上限 `60 MiB`，严禁 Base64）：
     * **阶段 A（DNG 上传暂存）**：通过 **Modal Volume v2** `modal.Volume.batch_upload` 将原始二进制 DNG 写入 `gss-film-lab-staging` 隔离单任务路径 `jobs/{job_id}/input.DNG`（并在启动/发新任务时搭便车清理 `mtime > 2 小时` 的残留孤儿目录，上传期间零容器唤醒、`$0` GPU/CPU 计费、不受 150s HTTP 单次超时限制）。
     * **阶段 B（边缘鉴权触发与成片取回）**：携带 `Modal-Key` / `Modal-Secret`（`requires_proxy_auth=True`）发送轻量 JSON 触发请求（`{job_id, staging_key, output_key, params, return_inline: false}`）；容器内 `reload` 读取并在渲染后将内嵌 `sRGB` ICC 的 JPEG 写回 `gss-film-lab-staging`、同时删除输入 DNG 并 `commit()`，仅通过 HTTP 回传轻量 JSON 与遥测头；`mac-server` 经 `modal.Volume.read_file_into_fileobj` 拉取成片后立即删除临时输出对象，确保云端零持久化。（*注：Worker 与控制面同步保留可选环境变量 `MODAL_RETURN_INLINE=true` 直传模式，供未来接入低延迟代理或直连专线时按需开启。*）
* **影响**：彻底消除 Safari OOM、重复存储与跨国慢速上传导致的 GPU 空转计费及超时风险，确保在 `mac-server` 当前跨境链路下稳定利用 Volume v2 多分片传输，同时保留 `ADR-002` 边缘 `401` 防盗刷能力。

## ADR-008：零定时心跳探活规则、三层预算防线与防烧钱参数锁定
* **状态**：Accepted（2026-11-30）
* **背景**：Modal Starter 套餐提供 `$30/月` 免费额度，定时空跑探活或容器保活过长都会在无照片冲洗时持续产生计费。
* **决策**：
  1. **严禁**任何定时心跳探活；四态状态灯基于本地状态推断，仅手动「测试通道」时触发一次无 GPU 极轻探活。
  2. 容器硬编码 `scaledown_window=20`、`max_containers=4`，禁用 Region Pinning 与 Non-preemptible。
  3. 三层防线：Modal Dashboard 硬预算锁 + 本地 `modal_usage_ledger`（响应头 `X-Compute-Seconds` 实时记账、UTC 月初归零、支持手动账单校准）+ 80%（$24）预警与 90%（$27）软件熔断（支持知情后手动解锁）。
  4. 5xx/超时最多 3 次指数退避（5s/15s/45s），401/402/403 立即熔断整条队列。
* **影响**：把免费额度损耗压到极致且账目透明可控，避免意外产生账单。

## ADR-009：SQLite WAL + Alembic 迁移 + `VACUUM INTO` 在线热备
* **状态**：Accepted（2026-11-30）
* **背景**：系统需按 3–5 年长周期演进，未来必然增加镜头统计或归档字段，不能每次改版删库；WAL 模式下直接复制 `.sqlite` 文件会导致镜像损坏。
* **决策**：第一版即引入 Alembic 管理全部 Schema 变更；开启 SQLite WAL 模式；宿主机每日定时任务统一使用 `sqlite3 lab.sqlite "VACUUM INTO '...'"` 与 `profiles/` 打包热备。
* **影响**：历年胶卷、配方与账本记录可安全平滑跨年演进与异地恢复。

## ADR-010：宿主机 `< 20GB` 磁盘水位熔断、僵尸恢复、24h 分片 GC 与日志轮转
* **状态**：Accepted（2026-11-30；2026-12-12 修订：移除冗余遥测采集脚本） — _Partially Superseded by ADR-045_
* **背景**：`mac-server` 为 2011 款 i5-2415M / 8GB RAM，当前与 Immich、Jellyfin、qBittorrent 共用，一旦磁盘写满或残留分片堆积会影响同机相册与媒体库。
* **决策**：每次初始化上传前强检可用磁盘 `>= 20 GiB`（不足即 `507` 拒绝）；启动自动重置中断的 `uploading`/`developing` 任务；后台定期清理超 24h 废弃分片；Docker Compose 强制 `json-file` 日志轮转（`10m` × `3`）。原阶段 2 引入的 `collect_host_telemetry.py` / `mac-server-telemetry.jsonl` 持续采样门禁对个人自托管单用户场景属于过度工程，予以退役移除（保留正常部署时人工排查即可）。
* **影响**：聚焦轻量可靠的存储水位保护与自愈机制，消除冗余运维脚本维护负担。

## ADR-011：去单一机型命名（`gss-film-lab` / `Film Lab`）与多器材前瞻 Schema
* **状态**：Accepted（2026-11-30）
* **背景**：用户除现役 M10 与 `11879` 外，规划购入 `11891` 且未来可能新增机身，项目定位为 3–5 年私人暗房平台。
* **决策**：GitHub 仓库与部署目录定名为 `gss-film-lab`，PWA 桌面短名称定为 `Film Lab`；首版数据库即解析记录 `camera_model`、`lens_model`、`lens_code_6bit`，DNG 校验器采用按机型规则表扩展的设计（首版激活 Leica M10 `5976x3992` 规则）。
* **影响**：无需推倒重来即可在未来平滑接纳新机身与新镜头。

## ADR-012：语义化 Git Tag 发布（原黄金样张回归与 72h 冻结门禁已退役）
* **状态**：Superseded / Simplified（2026-12-12 修订）
* **背景**：原阶段 -1 设立了 5 张黄金样张自动化回归脚本与行前 72h 冻结制度；但在个人自用且 `modal_worker` 渲染算法已定稿的场景下，维护 `run_golden_suite.py` 与 `verify_mac_server.py` 属于不必要的重型仪式。
* **决策**：退役并移除 `run_golden_suite.py` 与 `verify_mac_server.py`，取消 72h 硬冻结门禁；仅保留语义化 Git Tag（如 `v1.0.0`）发布习惯，版本质量由单测 + 真机实测直接把关。
* **影响**：显著简化发布流程，避免与个人高频迭代冲突。

## ADR-013：36 张物理卷上限、安全灯潜影、PrintFile 无酸底片袋与解耦 `negs/film35` 齿孔边字合成
* **状态**：Accepted（2026-12-02；2026-12-05 v3.3 交付默认值与单帧生命周期修订） — _Partially Superseded by ADR-041_
* **背景**：旅行单天拍摄常超过 36 张，若全塞入单卷会丧失 135 胶卷的物理节律；导入 DNG 后直接展示数码预览会剧透原色并破坏暗房等待感；用户期望在接触印相阶段看到 **PrintFile 35-6B** 式的 6×6 无酸底片袋，24MP 终稿日常默认保留无齿孔纯净全画幅母版（同时支持对个别照片按需下载带真实 135 齿孔与动态帧号边字的版本），且支持任意活跃阶段补加单帧或物理剪除废帧而不破坏存留帧号。
* **决策**：
  1. **单卷严格 `<= 36` 帧物理上限与帧号冻结（`MAX + 1` 递增、硬删除不重排）**：多选文件按文件名自然递增排序逐张串行上传，服务端按 `MAX(frame_index) + 1` 分配 `01A`–`36A`（满 36 帧才自动顺延新建溢出卷）；物理帧号一旦入库永久不可更改，红蜡笔划除或 Level 3 硬删除（`REMOVE`）中间帧时均**绝不重排存留帧号**（尾部删除自然回收，中间删除在底片袋中保留暗灰剪片空槽）；任意活跃阶段允许 `ADD DNG` 追加本地潜影并显式通过 `DEV +N` 补冲（绝不自动发起云端计费）。
  2. **导入后未显影前呈现方案 B「安全灯微弱单色潜影」**：`mac-server` 本地从 DNG 提取内嵌缩略图执行 EXIF 物理旋正（`Orientation = 1`）并对齐 `3:2` 生成 800px 低反差单色潜影与 320px 缩略图（零 Modal 消耗），确保横/竖拍底片渐显为 `contact` 图时零 90° 旋转或构图跳动；未执行「入罐显影」的新卷一律显示纯黑未定卷暗盒（`unexposed_black`）。
  3. **PrintFile 35-6B 三级渐进式检视（取代整页捏合缩放）**：Level 1 为无外框、无水印的 D50 背光灯箱 6×6 微缩 `320px` 概览；Level 2 为点击单条居中放大的 6 帧连续 ISO 1007 1200px 胶片带（`l2-middle-viewport` 居中垂直切条 + `rAF` 联动右上角 `6×6` 缩图琥珀点，每帧上下 8 枚竖长 KS 齿孔，片基与齿孔内零文字/按钮遮挡）；Level 3 为 10× 放大镜与单张光学暗房台（只读整卷配方铭文 + 镜头前置滤镜与 EV 游标微调）。
  4. **精冲后后台低优先级预合成 `negs/film35` 与默认无齿孔纯净交付**：Modal 永远只渲染并回传无边框纯净全画幅母版（`5976×3992` sRGB），`mac-server` 完成 `ExifTool` 归档与 `recipe.json`（含 `engine_commit`）后，后台以 `nice -n 15` + 全局 `Semaphore(1)` 串行预合成 `border=35mm` 版并紧接调用 `ExifTool` 完整继承母版 EXIF 与 `sRGB` ICC（不覆盖新画布宽高）。**Film Lab Print Box 交付面板及 `immich-prints/` 默认均保存/导出无齿孔纯净全画幅母版（`FULL` / `border=none`）**，仅当用户对个别照片有需求时按需单张切换 `35MM` 齿孔版并通过 `navigator.share({ files })` 直存 iOS 相册（纯静态读取零峰值等待；后端保留 60s 一次性 Ticket `/prints.zip` 接口作冷归档能力）。
  5. **P1 后期/P2 演进预留（单解码试条与双硬件路由、AI 暗房技师）**：整卷默认统一 1 款胶卷保持仪式感；关键单张可在 10x 放大镜按需触发「6 卷试条」单次 DNG 解码批处理（1200px 接触印相与试条优先路由至 8 vCPU CPU 约 `$0.00063/张`，24MP 终稿保留 T4 GPU）；可选 AI 视觉模型仅读取本地内嵌预览拼图总结并推荐 1 款胶卷（零 Modal 算力）。
  6. **分期推进纪律**：阶段 0 仍严格保持纯无边框样张完成色彩与曲线定标；`negs/film35` 边条合成、36 张底片袋与方案 B 潜影在阶段 1/2 接入。
* **影响**：在零额外云端 GPU 费用与零污染母版的前提下，既确保日常 24MP 纯净全画幅归档，又完整保留“装卷→潜影→无酸底片袋审片→按需齿孔翻拍分享”的极致赛博胶片体验。

## ADR-014：上游生态复用优先原则——以 `noahhaasis/negs` 为核心底座并严禁重复造轮子
* **状态**：Accepted（2026-12-02）
* **背景**：`noahhaasis/negs` 基于 `andreavolpato/spektrafilm` 与 `turbasvin/spektrafilm-rs` 深度优化，已原生提供更快且显存占用更低的 GPU 渲染引擎、70+ 官方数字化胶卷档案（含 `Velvia 50`、`CineStill 800T`、`Vision3 500T` 等）以及 ISO 1007 `film35` 齿孔边条引擎。`gss-film-lab` 的差异化价值在于旅行移动端赛博胶片体验、36 张虚拟无酸底片袋与家用长期归档，而非底层光谱/图像引擎自研。
* **决策**：
  1. **统一复用 `noahhaasis/negs` 三大基座能力**：
     * **渲染引擎基座**：以 `noahhaasis/negs` 优化后的渲染内核/CLI 为核心目标底座（兼容并参考 `turbasvin/spektrafilm-rs` 与 `andreavolpato/spektrafilm`），降低 Modal GPU 显存占用与单张渲染耗时；
     * **官方数字化胶卷资料库**：直接复用 `noahhaasis/negs` 的 `data/profiles/*.json`（CC BY-SA 4.0）作为全量 27 款常用胶卷库（`C-41 · NEG` 11 款、`CINE · MOTION` 6 款、`B&W · SILVER` 7 款、`E-6 · SLIDE` 3 款）及后续扩充卷的权威档案来源；
     * **ISO 1007 齿孔边条引擎**：直接复用 `noahhaasis/negs` 的 `film35` 引擎及实拍扫描片基底纹（`data/borders/35mm/`），按 `ADR-013` 在本地解耦合成。
  2. **上游优先检索铁律（禁止从头造轮子）**：后续所有涉及光谱渲染、RAW 解码、胶卷档案、物理光学滤镜（如色温滤镜、黑柔）或齿孔边条的开发任务，**必须优先**在 `noahhaasis/negs`、`andreavolpato/spektrafilm`、`turbasvin/spektrafilm-rs` 三个上游项目库中检索已有成熟解决方案并直接复用，严禁擅自手写重复实现。
  3. **许可合规说明**：`gss-film-lab` 为纯个人私有自托管项目，复用 GPL-3.0 / CC BY-SA 4.0 上游组件完全合规，同时须在仓库与元数据中完整保留上游原始版权与许可署名。
* **影响**：将工程精力 100% 聚焦于个人赛博胶片工作流与移动暗房体验，彻底杜绝底层重复造轮子与多上游碎片化维护。

## ADR-015（v4）：35mm 暗盒资产采用「AI 视觉锚点批量生图（60s 西德图录喷绘风） + Python 自动化像素对齐后处理」管线
* **状态**：Accepted（2026-12-07 v4 修订；2026-12-13 全量 28/28 完结入库） — _Partially Superseded by ADR-040_
* **背景**：旧版 `Pillow` 圆柱投影与 `Blender`/`EXR` UV 贴图烘焙管线维护成本高且难以兼顾细腻复古商业美学；同时为避免后期频繁零星补卷，一次性将胶卷库从 12 款扩充至 27 + 1 款（共 28 枚暗盒）。现代 AI 图像模型在锁定单张视觉锚点与极简纯色块+大字构图红线的前提下，能够稳定产出高度统一的 **1960s 西德工业图录喷绘风（Mid-Century Leitz / Agfa Catalog Style）** 质感，而所有尺寸、透明抠底与 `Z = 0` 搁板 `0 px` 齐平误差则交由确定性 Python 脚本彻底消除。
* **决策**：
  1. **正式废止 3D/UV 渲染路线并解除 AI 生图禁令**：清理/归档原 `Blender` 建模、EXR UV 烘焙与旧版 Pillow 3D 圆柱投影脚本，正式确立 **「实拍提炼核心配色 → 固定视觉锚点批量 AI 生图 → 人工目视质检 → Python 自动化像素对齐后处理」** 管线。
  2. **前端零改动契约不变（全量 27 + 1 = 28 枚已全量落地）**：严格输出 `frontend/public/canisters/<stock_id>.png` / `.webp`（`660×840` RGBA 透明底，零地面投影）及 `frontend/public/canisters/thumbs/<stock_id>.webp`（`160×204`）。其中 27 款已显影胶卷全部实装复古商业贴纸，未显影初始暗盒 `unexposed_black` 采用无印刷字样、无外露片头的**拉丝素钢金属暗盒**，全套 28 枚一律无外露片头，统一保持干净的干燥箱搁板轮廓。
  3. **60s 西德图录极简商业视觉与开源隔离**：
     * 正面仅保留 **2–3 块微降饱和复古油墨主题色块 + 极简竖排大号商业品牌名与胶卷型号**，严禁卡通黑描边，固定约 20° 微俯视、纯圆深炭黑缎面钢盖、暖香槟卷边高光与左切向 C 形哑黑植绒护边；
     * 当前个人自托管版本直接使用清晰商业品牌名与型号；若未来公开开源仓库，只需将 `frontend/public/canisters/` 纳入 `.gitignore` 或提供占位图即可规避商标风险。
  4. **确定性脚本工具链与三步门禁（2026-12-13 已通过全量 28 枚门禁验收）**：
     * `scripts/specs/canister_palettes.json` 与 `scripts/validate_canister_palettes.py`：固化 28 枚暗盒配色表（全量 `verified`）、构图模板与标准化 AI Prompt，并生成 **门禁 1** 色卡拼图；
     * **门禁 2**：人工逐批核查原图拼写、俯角、金属卷边与片头规则，推荐使用 `#808080` 中灰纯底避免白晕或黑边粘连；
     * `scripts/normalize_canisters.py`：纯 Python + Pillow 支持 `.png/.webp/.jpg/.jpeg` 输入，自动识别 `#0D0D0F` 深底、`#808080` 中灰纯底及 AI 假棋盘格背景执行边界连通域抠底与边缘去污，并在 `1320×1680` 超采样画布上执行垂直筒身腰线几何拉直（消除 `1–2px` 锯齿抖动）、`85%` 主筒身高度归一化（`--body-height-ratio 0.85 --tone-normalize`）与底部 `0 px` 齐平校准（`master_y_bot=807`），导出 `660×840` & `160×204` 资产与 **门禁 3** 干燥箱/`5×6` 收藏柜验收拼图 `scratch/canisters_28_review.png`；
     * `scripts/generate_film_tabs.py`：读取 `canister_palettes.json` 自动生成 27 张 `256×256` 矢量风 `1:1` 机背方块标至 `frontend/public/film-tabs/<stock_id>.webp`。
* **影响**：彻底免除 Blender 重型依赖，同时以确定性代码硬约束保障全部 28 枚暗盒像素级齐平与统一图录质感，并彻底填满干燥箱、选卷抽屉 27 枚 `film-tabs/` 方块标与 `5×6` 收藏柜。

## ADR-016：卷/帧生命周期闭环、空盒 GC 与 `immich-prints/` 零空间 POSIX 硬链接单向导出
* **状态**：Accepted（2026-12-05） — _Partially Superseded by ADR-041/042_
* **背景**：用户需要完整闭环的胶片生命周期操作（已显影后整卷 `RE-ROLL` 换卷、任意活跃阶段补加 `ADD DNG` 显式 `DEV +N`、Level 3 永久移除单张废片 `REMOVE`、空暗盒 `DISCARD` 与自动化孤儿回收），同时希望同机运行的 Immich External Library 能零空间占用、只读访问 `Film Lab` 的 24MP 终稿而不耦合双向状态或产生额外磁盘拷贝。
* **决策**：
  1. **整卷换卷（`RE-ROLL`）**：`POST /api/v1/rolls/{roll_id}/apply-stock` 强制 `scope = "all"`；清空并删除原有 24MP 终稿、35mm 齿孔版、recipe sidecar 与 `immich-prints/` 硬链接（`print_dirty = false`、`border_35mm_status = "none"`），使全卷彻底回退到新配方重洗流程；按 27 款卷能力位矩阵自动清洗不支持的滤镜（如切黑白时清 `color_temp`，保留 `diffusion` 与 `exposure_ev`）；全卷递增 `render_generation`；若 `raw_purged = true` 返回 `409 Conflict`。
  2. **任意阶段单帧追加与硬删除**：任意活跃阶段（`raw_purged = false`）允许 `ADD DNG` 追加新帧落入本地 `latent_ready`（自动继承当前整卷配方），由前端底部显式触发 `DEV +N` 补冲，绝不自动消耗云端算力；`DELETE /api/v1/frames/{frame_id}`（`REMOVE`）同步清理磁盘衍生文件与硬链接，**存留帧号永久不变**，后续新帧按 `MAX + 1` 分配；删空最后一帧不自动销毁卷。
  3. **空盒 `DISCARD`、非空卷精确核验 `DELETE ROLL` 与分片 GC**：`DELETE /api/v1/rolls/{roll_id}` 兼容空卷无体 `DISCARD`；非空卷（含红蜡笔划除帧）拦截活跃任务（`409 ACTIVE_JOBS_RUNNING`）并要求请求体 `confirm_title == roll.title`（严格全等，不匹配返回 `409 CONFIRM_TITLE_MISMATCH`），原子事务删库（**绝不触碰 `modal_usage_ledger`**）后将 `rolls/<slug>` 与 `immich-prints/<slug>` 原子重命名为 `.deleting_<uuid>` 再 `rmtree`；后台 24h 分片 GC 同步自动回收 24h 失败溢出空卷（`auto_created = true`）与 7 天废弃空暗盒。
  4. **Immich 零空间单向硬链接导出（`immich-prints/`）**：`mac-server` 在 `~/film-lab-data/immich-prints/<roll_slug>/` 通过同盘 POSIX 硬链接（`os.link`）维护 24MP 终稿映射，受 `IMMICH_EXPORT_BORDER=none|35mm` 控制（**默认 `none`**，即同步无齿孔 24MP 纯净全画幅母版；单张需 `35mm` 齿孔版可在应用内按需切换下载）；当重新冲洗覆盖或删除单帧时原子同步更新/清理对应硬链接。该目录仅作文件系统单向输出供 Immich 只读 External Library 扫描，**不违背 `PRD §1.1` 禁止与 Immich 双向同步之红线**。
* **影响**：彻底打通真实暗房装卷、换卷、补片、剪片、空盒清理与家用长期只读媒体库归档闭环，零额外存储开销且与 Immich 完全解耦。

## ADR-017：Stage 2D-6A「一室一职」顶层减法、三层物理蚀刻图标与底部抽屉统一规范
* **状态**：Accepted（2026-12-09） — _Partially Superseded by ADR-041/043_
* **背景**：Stage 2D-5 实机检视中暴露出三类体验摩擦：(1) Level 3 放大镜顶栏与底栏控件过密，挤占画幅且存在跨职责按钮（切帧、缩放、`EXPORT`/`SAVE` 与调参出样混排）；(2) 多处辅助信息字号低于 `12px`（`9.5px–11px`）且 `--text-secondary` 在 `#12110F` 基底上对比度偏低；(3) `RENAME ROLL` 输入框样式失配导致 iOS 获焦出现白底蓝框，且打开底部抽屉时键盘 `^ v ✓` 辅助条残留。
* **决策**：
  1. **「一室一职」职责边界收拢**：
     * **Level 3 专注调参定版**：移除顶栏切帧/`Zoom`/`CULL`/`×`，仅保留 `<` ｜ 单行不截断 EXIF ｜ `···`（收纳 `REMOVE`）；彻底移除 Level 3 的 `EXPORT`/`SAVE`（导出职责统一交由 **Print Box `24M`** 承担）；底栏收拢为「红蜡笔键 + 单颗上下文感知 4 态主机械键」（改参亮琥珀点 `PROOF` → 未印未划 `24M` → 已印只读 `24M ✓` → 划除禁用 `24M`）。
     * **Level 2 专注条带挑片**：移除顶栏 `STRIP n/m` 胶囊边框与底栏 `SAVE`，保留对称双键（红蜡笔 + `10×`）。
     * **Level 1 停泊栏只读化与热区收敛**：停泊栏增高至 `60px`（`28×36px` 暗盒），移除卷名旁铅笔及行内重命名热区（`RENAME` 统一收归顶栏 `···`），仅保留第 3 行暖香槟黄铜色（`#C2A679`）工艺热区直达 `RE-ROLL`/`DEV`。
     * **保护红线维持**：Level 1 / Level 2 竖拍底片继续保持 `is-portrait-ccw` 横向片门内 90° 横躺，不自动旋正。
  2. **三层物理蚀刻图标体系与 `12px` 字阶基线**：
     * 统一在 `frontend/src/components/icons/EtchedIcons.tsx` 封装全站暗房 SVG（`strokeWidth="1.5"`、`square`/`miter` + 黑铬双层蚀刻阴影），严格区分纯图标、硬件代号键与红色危险动作（`#C93B2B`）；
     * `--text-secondary` 提亮至 `#B4AA9A`、`--text-muted` 调整至 `#756E63`；全局功能性 UI 字号基线强制 `≥12px`（仅物理载体微标 `.punch-24m` 豁免）。
  3. **选卷抽屉与 27 张 `film-tabs` 资产升级**：
     * `scripts/generate_film_tabs.py` 移除卡面冗余 `C-41`/`E-6`/`ECN-2` 小字并将核心型号字号放大约 30%；选卷抽屉改回 3 列大卡，并在顶栏下方增设 `34px` 吸顶 4 工艺速跳锚点（`C-41` · `E-6` · `CINE` · `B&W` + `IntersectionObserver` 高亮）。
  4. **底部抽屉统一与 iOS 输入修复**：
     * 将「Modal 通道与账本」（`ModalStatusDrawer`）由右侧全屏滑出抽屉统一改为 `88dvh` 底部抽屉，与选卷抽屉、档案明细、月份索引共同移除右上角 `×`、刻设顶部居中 `36×3.5px` 暖香槟拉条并支持点击遮罩关闭；
     * 统一在打开任何底部抽屉/浮层前执行 `blurActiveElement()` 清除 iOS 键盘 `^ v ✓` 辅助条，并将 `RENAME ROLL` 与 `LOAD ROLL` 统一至 `.text-input`（`appearance: none; background: var(--bg-input); font-size: 16px; outline: none;`）。
* **影响**：显著扩大 Level 3 观片画幅并降低误触风险，全暗房在 iPhone 17 实机上达到一致的 Leica 铭文可读性与德系物理按键秩序，同时为 Stage 2D-6B 手势交互预留静默 `A/B` 位与抽屉拉条结构。

## ADR-018：Stage 2D-6B 全站直觉手势仲裁矩阵、120Hz 3D 干燥箱与真圆柱硼硅玻璃显影缸
* **状态**：Accepted（2026-12-09） — _Partially Superseded by ADR-041/044_
* **背景**：在 Stage 2D-6A 完成视觉减法后，iPhone 17（`402×874 pt`）单手暗房操作需要一套零误触、零轴向打架的手势状态机，同时将干燥箱层板与显影缸由平面二维渲染升级为 120Hz GPU 加速的物理空间纵深体验；此外实机测出重复修改参数出样时 `render_generation` 提前自增会污染浏览器不可变缓存并失效 `A/B` 对比。
* **决策**：
  1. **三项不可逾越手势红线**：一切云端计费或破坏性动作（`DEV` / `DEV +N` / `RE-ROLL` / `PROOF` / `24M` / `REMOVE` / `DISCARD` / `DELETE ROLL`）严禁直接绑定手势，必须保留实体机械键/确认弹窗；干燥箱 ↔ 收藏柜严禁全屏左右横滑；全程滚动与手势追踪走 `useRef` + 单 `rAF` 直写 GPU `transform`，严禁在 `touchmove` / `scroll` 触发 React `setState`。
  2. **全站手势仲裁矩阵**：
     * **底部抽屉下拉关闭**：`useBottomDrawerDrag` 统一接管顶部 `44px` 拉条与内容区 `scrollTop <= 0` 的下拉手势（`> 88px` 或 `vy > 0.55 px/ms` 关闭，否则油压回弹）。
     * **`6×6` ↔ `24M` 横滑与左缘返回仲裁**：`10px` 轴向死区（`|dx| > 1.4 * |dy|`）；停留在 `24M` 时右滑优先 1:1 拖动顶栏滑块回 `6×6` 绝不退卷；停留在 `6×6` 时，`clientX <= 28px` 右滑触发 Edge Swipe Back 衔接 FLIP 飞回干燥箱，非左缘左滑 1:1 联动顶栏切入 `24M`。
     * **Level 2 / Level 3 手势与 `1×` 硬阻尼防穿透**：Level 2 支持居中画幅双击直入 Level 3 与双向双指缩放；Level 3 **禁用 28px 左缘返回**（水平轴 100% 专属切帧并跳过空槽不重排），`scale === 1` 时支持左/右切帧、下拉微缩退出、双击 `1× ↔ 2×` 与静止长按 `300ms` 激活本地 Blob/DataURL 原样对比（静默位由 `A/B` 切琥珀 `BEFORE`，松手还原）；`scale > 1` 时单指仅平移；双指捏合先硬停在 `1.0×` 并触发 `detent` 脉冲且锁定本轮会话，松手后再捏合才退回 Level 2。
     * **收藏柜零滚动掠过查卷与干燥箱长按快捷条**：收藏柜取消中间 `OPEN` 浮条，轻点直入、按住 `>= 180ms` 或滑动 `>= 8px` 实时更新底部铭牌、双指立即中断交还 Pinch；干燥箱长按暗盒 `400ms` 原位浮出按状态分流的快捷条（空卷 `RENAME · DISCARD`，有帧未显影 `RENAME · DEV`，已显影 `RENAME · RE-ROLL`；在干燥箱原位弹选卷台，严禁非空 `DELETE ROLL`）。
  3. **120Hz 3D 干燥箱与真圆柱硼硅玻璃缸**：干燥箱配置 `perspective: 1000px; perspective-origin: 50% 44%;`、视口裁剪单 `rAF` 3D 倾角/景深/速度惯性（含未畸变 `offsetWidth/offsetHeight` FLIP 基准矩形保真）、视口锁定顶置暖白光锥、`0.78×` 颗粒背板视差及底部毛毡 `tanh` 阻尼；`BorosilicateTankOverlay.tsx` 以纯 SVG（零 `backdrop-filter`）重绘 20° 俯视真圆柱玻璃壁折射与椭圆弯月面。
  4. **重出样缓存防污染修复**：`serialize_frame` 与 `_preview_urls` 在 `status in ("uploading", "contact_queued" | "print_queued")` 时保持指向前一渲染代次，`GET /contact` 与 `GET /print` 在队列中强制返回 `Cache-Control: private, no-store`，配合 Level 3 本地 Blob 快照确保多次调节滤镜后无缓存串片且 `A/B` 对比稳定可用。
* **影响**：彻底消除 iPhone 17 左手单持手势冲突与重出样缓存污染，干燥箱与暗房检视在 120Hz 实机下兼具物理器材纵深与确定性触控手感。

## ADR-019：Stage 2D-6C Level 2 ISO 1007 连续 SVG 齿孔轨、分品牌边字库与非空整卷安全删除
* **状态**：Accepted（2026-12-09）
* **背景**：前序版本 Level 2 将齿孔边框切在单帧内部且存在静态写死帧号（`12A`）与全库复用假条码问题，跨帧黑缝处受 Flexbox 亚像素舍入影响易出现齿孔间距不均；同时长期实拍整理需要安全删除含废片的非空测试卷，并严格保障 `modal_usage_ledger` 计费账本不可销毁、活跃任务不可误删。
* **决策**：
  1. **整条连续 ISO 1007 SVG `<mask>` 齿孔轨（`FilmStripModal.tsx`）**：将上下 KS 齿孔由单帧叠加图抽离为整条 `.iso-film-strip` 级别单张 SVG `<mask>` 镂空底带，严格锁定 `38:35` 槽宽比、`36:2 = 18:1` 画幅比与每槽 `8` 枚（满 6 格共 `48` 枚）等步距齿孔（`P = 4.75mm`、孔宽 `1.98mm`），帧间黑缝零额外边距，延续竖拍 90° 横躺保护红线。
  2. **27+1 分品牌真实边字库（`frontend/src/config/rebateStyles.ts`）**：动态绑定不可变 `frame.frame_number`，按 Fujifilm（金琥珀 + `▷` + 半格号）、Kodak 彩负/反转（暖橙金 + `▶` + 极细稀疏局部 DX）、Kodak 电影（冷暗金灰 Keykode）、黑白银盐（浅银灰 `#B8B4A8`，严禁亮橙色）与 CineStill / Harman 五大家族独立排版，统一施加柔和光学潜影光晕（`rgba(var(--rebate-rgb), 0.38)`），严格落于齿孔外侧极窄片基边缘。
  3. **GitHub 式非空整卷安全删除（`DELETE ROLL`）**：仅在卷详情右上角 `···` 菜单最底部暴露复古暗红 `DELETE ROLL`（严禁进入干燥箱长按菜单），前端以 `autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}` 规避 iOS 自动大写干扰，后端强制校验无活跃任务且 `confirm_title === roll.title` 后原子删库（保持 `modal_usage_ledger` 完整）再 `.deleting_<uuid>` 重命名清理磁盘目录。
* **影响**：Level 2 达到真实 35mm 物理几何与胶卷乳剂特征精度，非空整卷删除兼具防误操作安全性与账本审计完整性，全线具备进入 `Stage 2C` 真机 QA Gate 与 `v1.0.0` 发版条件。

## ADR-020：Stage 2D-7 暗房光学融合、PrintFile 35-6B 物理质感、ISO 1007 几何纠偏与 4× 西德观片器
* **状态**：Accepted（2026-12-10） — _Partially Superseded by ADR-036/040/041_
* **背景**：`Stage 2D-6C` 真机验收中发现商业棚拍暗盒在 `#12110F` 暗房柜腔中光比偏亮略显悬浮、Level 1 底片袋缺少物理薄膜质感且微缩齿孔未与 ISO 1007 对齐、Level 2 齿孔存在暗色描边与 Fujifilm 半格号左右顺序倒置、横滑 `rAF` 每帧触发 `setState` 影响 120Hz 纯度，以及卷详情返回干燥箱 FLIP 时偶发其余暗盒空白/目标重影与 `RE-ROLL` 折行。
* **决策**：
  1. **纯前端四层暗房光学融合**：干燥箱与收藏柜商用暗盒统一压光（`unexposed_black` 豁免），干燥箱叠加自遮罩顶亮底暗受光层及全列数最左/最右列柜壁侧暗角；`48px` 拉丝台面叠加前后进深（`#141210` → `#211E1A` → `#141210`）与中央顶灯漫反射，配合接触黑缝、扩散投影与轻量镜像彩影；收藏柜单元格 `::after` 压入木格顶檐阴影。
  2. **PrintFile 35-6B 与 Level 2 ISO 1007 几何/极性/性能修复**：Level 1 改为 `2px` 锐利微倒角、`18px` 丝印顶条、热压封口双细线、条件式有片薄膜隆起（峰值 `0.055`）与同源 SVG `<pattern>` 连续微缩齿孔；Level 2 删除齿孔暗描边恢复 D50 真镂空透光极性、按 E-6(`#0D0C0B`) / C-41(`#1E150F`) / B&W(`#1B1C1E`) 区分片基密度、修正 Fujifilm 边字为 `02 → ▷02A → 03 → ▷03A`，并移除 `.strip-modal-backdrop` `backdrop-filter` 与 120Hz 横滑逐帧 `setState`。
  3. **Level 1 ↔ Level 2「俯身放镜」FLIP 与固定 4× 西德观片器（`WestGermanLoupe4xOverlay.tsx`）**：基于单帧槽位 `DOMRect` 的 WAAPI FLIP 配合观片器 `scale(1.16) → 1.0` 阻尼落焦；观片器透光圆孔 $D = \min(\text{calc}(\text{var(--l2-frame-w)} \times 1.29),\ 94\text{vw},\ 62\text{dvh})$ 确保居中 `36×24` 四角零裁切且 100% 绝对通透，外环哑黑阳极氧化金属与纯 GPU 烟灰径向渐变裙边压暗相邻帧至 ~36%。
  4. **WAAPI 原子 FLIP 与快捷菜单防折行**：`App.tsx` 采用 `ghost.animate().onfinish` 原子恢复目标 `visibility` 并销毁飞行层（配合 `loading="eager"`），彻底清零返回干燥箱重影与空架闪烁；`.canister-quick-btn` 锁定单行 `white-space: nowrap`。
  5. **Stage 2D-7B 真机实测精修（2026-12-11）**：显影缸同心对齐 + 液压/微气泡动效与 `1200ms` 活跃轮询；Level 2 双层 `0.78× / 1.28×` 同步放大与 3D 外扩锥形镜身；PrintFile 35-6B 固定 `100dvh` 零竖滚 + 7 孔装订边距 + `Print File®` 备忘顶栏；干燥箱固定底座/左右内壁/`Kalam` 本地手写体/落地透视修正；移除 `LOADED` 提示条、修复未选卷误显边字，并前后端协同适度提亮潜影可见度。
* **影响**：纯前端闭环（含 `dng_validator.py` 潜影温和提亮）解决所有光学拟真与实机交互瑕疵，详细规格见 [`docs/STAGE_2D7_SPEC.md`](./archive/STAGE_2D7_SPEC.md)。

## ADR-021：Stage 2D-8 / 2D-9 物理防潮柜门锁、统一 120Hz 观片器、物理 `CUT` 空槽与 `PAPER` 光学白边
* **状态**：Accepted（2026-12-12） — _Partially Superseded by ADR-041_
* **背景**：此前 PIN 锁屏与暗房柜体视觉割裂、Level 2 与 Level 3 弹窗割裂带来额外切层、单帧删除后缺少底片袋物理空槽感，且 Print Box 需要与 `FULL` / `35MM` 并列的光学相纸白边交付选项。
* **决策**：
  1. 以 `DryCabinetDoorOverlay` 3D 防潮柜门锁替代独立 PIN 锁屏（4 位 PIN 自动触发 880ms 3D 左开柜门物理动画）。
  2. 将 Level 2 连续底片带与原 Level 3 独立暗房弹窗合并为统一 120Hz 光学观片器（`FilmStripModal` + `DarkroomControls`），集成 `EV` / `BPM` / `WB`、`A/B` 对比、四态主机械键与 `HoldToEnlargeButton`（800ms 长按触发 24MP 放大精冲），切帧调整为 1.7× 恒定步调并自动跳过 `CUT` 空槽。
  3. Level 1 保留可识别物理 `CUT` 剪片空槽；Print Box 升级为 24MP 晾片绳与单帧灯箱（`PrintLightboxModal`），后端 `border.py` / `frames.py` 新增 `PAPER` 光学相纸白边支持。
* **影响**：交互路径大幅收束，暗房工作流从解锁、挑片、光学调参到晾片导出实现完整物理闭环。

## ADR-022：Stage 2E AI 暗房阅卷手记盲测路由与 iPhone 实测 7 项核心修复
* **状态**：Accepted（2026-12-13） — _Partially Superseded by ADR-031/032/041_
* **背景**：全卷 27 款胶卷选卷门槛较高，需要借助多模态 LLM 对整卷联系表与 EXIF 进行客观建议；同时首轮 iPhone 真机联调暴露出并发上传慢、WebKit `<picture>` 换图不重绘、`will-change: transform` 锁死低清纹理、缺失全分辨率 35mm 齿孔合成及旧版暗盒图标问题。
* **决策**：
  1. **整卷盲测 AI 阅卷手记（`backend/app/services/ai_advisor.py` + Alembic `0004_stage2e_ai_advisor`）**：从本地嵌入式 DNG 预览直接拼装最多 4 张 `1260×840` 3×3 联系表（零 Modal 成本，叠加帧号与拍摄时间角标），使用完全中性、无诱导偏置的提示词经 `gemini-4-hydrogen` → `gemini-3.8-flash` → `deepseek-flash` 容灾生成 3 款推荐与长篇手记并落库缓存；前端 PrintFile 底部常驻 `PRINTER'S NOTE` 机械键，呈现三卡横向吸附牌组、自托管 `KingHwaOldSong` 395 分片 `240gsm` 三折痕棉纸手记与三态一键套用配方（`DEV RECIPE` / `RE-ROLL` / `APPLIED`）。
  2. **iPhone 实测关键修复**：`client.ts` + `uploads.py` 升级为每文件 3 分片并发流水线 + 磁盘 `.part` 扫描防竞态；`CanisterCard` / `RollWorkspacePage` 为 `<picture>` 绑定 `key={resolvedWebp}` 修复 iOS WebKit 不重绘；`PrintLightboxModal` 移除 `will-change: transform`，改为手势中 GPU 缩放、停稳后写入真实布局宽高触发 24MP Retina 重采样；`border.py` 新增 Pillow 全分辨率 24MP 35mm ISO 1007 齿孔合成（与前端预览 1:1 一致）；PWA 图标更新为平视视角 35mm 黑铬暗盒（`icon-canister.svg` / `canister-{180,192,512}.png?v=2`）。
* **影响**：Stage 2E 与首轮真机 QA 全部闭环并上线 `mac-server`；同步识别出 `house_calibration.json` 中 `halation` 与 `PUSH` 颗粒基线、Fuji Pro 400H 相纸反差等问题，转入 Stage 2F 专项标定（见 [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./FILM_STOCK_BASELINE_AUDIT.md)）。

## ADR-023：Stage 2F 27 款 35mm 物理胶卷标定基线、Print 专属色噪收敛与 24MP 1:1 灯箱检视
* **状态**：Accepted（2026-12-15） — _Partially Superseded by ADR-034/035/037/038/041_
* **背景**：[`docs/FILM_STOCK_BASELINE_AUDIT.md`](./FILM_STOCK_BASELINE_AUDIT.md) 基线审计与 iPhone 真机实测揭示四项问题：（1）`fujifilm_crystal_archive_typeii` 纸基反差较 `kodak_portra_endura` 陡峭 16%–19%，导致富士 C-41 彩负偏冲；（2）`house_calibration.json` 将 `halation.active` 设为 `false` 会同时关闭真实的 2–9 µm 乳剂散射（MTF），而若全卷直接开启 Pass 2 背反射光晕又会给带 Remjet/强防光晕层的现代专业卷强加假红晕；（3）`negs` 静态 C-41 `grain.toml` 偏细且 `normal` 模式未读取标定颗粒表，加之带 RGB 高频散斑导致 24MP 成片缺少纯正的银盐亮度颗粒；（4）`PrintLightboxModal` 此前双击止于 `2.6×`（在 iPhone 17 的 `402 pt × 3 DPR` 物理屏上仍处于 ~2.1× 降采样），无法在手机上直接看到 24MP 1:1 原生银盐颗粒。
* **决策**：
  1. **统一 C-41 RA-4 相纸基线**：将 `fuji_pro_400h`、`fuji_superia_xtra_400`、`fuji_c200` 与 `brand_default_papers.fuji` 统一切换至柔和反差的 `kodak_portra_endura`，保持全部 C-41 彩色负片风格统一可控；Vision3 保留 `kodak_2383`，黑白 7 卷使用 `ilford_mgrc_deluxe_grade2`，E-6 反转片维持 `SCAN_FILM`（`glare: false`、`white_correction: true`、`black_correction: false`、`black_level: 0.01`）以复刻观片台高对比高饱和质感。
  2. **物理乳剂散射全开 + 背反射光晕 4 卷白名单**：`negative_defaults.halation` 与 `positive_defaults.halation` 锁定 `{"active": true, "scatter_amount": 1.0, "halation_amount": 0.0}`，全系保留 Pass 1 乳剂 MTF 散射；仅对真正无 Remjet 或弱防光晕层胶卷在 `stock_film_render_overrides` 开启 Pass 2 背反射光晕（`cinestill_400d: 1.0`、`cinestill_800t: 1.0`、`harman_phoenix_200: 1.0`、`kodak_aerocolor_iv_2460: 0.5`）。
  3. **27 款 35mm 颗粒阶梯全模式生效（`house_calibration.json` v`0.8.0-stage2f-calibrated`）**：`modal_worker/pipeline.py` 在 `normal`、`push_1`（`1.25×`）、`push_2`（`1.50×`）及正片模式下统一由 `stock_rms_granularity` 注入 3 通道颗粒基准（如 `ektar_100: [5.2,5.2,5.2]` → `portra_160: [5.6]` → `pro_400h: [6.8]` → `c200: [7.2]` → `portra_400: [7.4]` → `gold_200: [8.2]` → `superia_xtra_400: [8.6]` → `portra_800: [9.2]` → `ultramax_400: [10.2]` → `harman_phoenix_200: [11.5]`；Vision3/CineStill 修复 400D `[9.5, 10.5, 15.0]` 与 3 通道电影颗粒；黑白延续 `7.0–19.0`；反转片 `8.0–9.0`）。
  4. **仅 24MP `print` 启用 `scanner.chroma_noise_reduction`，`contact` 强制归零**：`modal_worker/pipeline.py` 在 `output_mode == "print"` 时按工艺应用真实色噪收敛（C-41 & `400d` 设为 `70.0`、`harman_phoenix_200` 设为 `60.0`、Vision3 & `800t` 设为 `65.0`、E-6 设为 `40.0`、黑白设为 `0.0`，半径 `40.0 µm`），剥离彩色颗粒斑点同时 100% 保留暗部偏多亮部偏少的银盐亮度颗粒；`output_mode == "contact"` 强制将 `chroma_noise_reduction` 压为 `0.0`，兼顾 ~2s 接触印相出图速度与 24MP 极致银盐质感。
  5. **保留物理放大机中灰拉回与 24MP 1:1 灯箱放大检视**：维持 `print_exposure_compensation: true` 与 `normalize_print_exposure: true`（单张亮度改由 `EV` 标尺调节）；升级 `PrintLightboxModal.tsx` 支持 `8×` 最大捏合缩放、双击三级循环（`1× → 2.6× → 5.5× ≈ iPhone 1:1 物理像素 → 1×`）与顶栏实时倍率读数，并同步更新 `backend/app/services/ai_advisor.py` 暗房物理提示词。
* **影响**：全部 27 款胶卷完成 Modal T4 横向矩阵（Matrix A–G）实测拍板与本地/云端双端固化，`WORKER_VERSION` 升级为 `0.4.0`。

## ADR-024：Stage 2G Leica M10 `prep.exposure_ev` 入口标定、负片 `print_render.glare` 与纸白修复及过曝清亮透传
* **状态**：Accepted（2026-12-16） — _Partially Superseded by ADR-035/037_
* **背景**：Stage 2F 上线后首轮用户真实 24MP `Portra 400 (+2/3 EV)` 与 `Provia 100F` 成片对比暴露三项真实物理问题：（1）Leica M10 线性 RAW（`BaselineExposure = 0.0`）天然比 `negs` 中灰基准 `0.184` 低约 `-1.0 EV`，直接输入引擎导致负片未进入过曝甜区、反转片观片台暗部死黑；（2）负片路径漏传 `print_render.glare = {"active": false}`（默认开启 `3%` 观看眩光灰雾）且未开启 `scanner.white_correction = true`，压低白场并导致暖砖与肤色低亮度区呈现发脏暗棕红；（3）`print_exposure_compensation: true` 全额拉回导致 `ISO 320 (+2/3)` / `ISO 200 (+1)` 缺乏实拍过曝冲扫的轻盈清亮感。此外通过 61 帧 Modal T4 横向实验（[`docs/references/STAGE2G_DAYLIGHT_CALIBRATION_H1_TO_H4.md`](./references/STAGE2G_DAYLIGHT_CALIBRATION_H1_TO_H4.md)）验证了 7 款日光卷与 `grain.blur` 物理形态。
* **决策**：
  1. **Leica M10 原生入口暴露校准（`prep.exposure_ev`）**：在 `modal_worker/pipeline.py` 接入 `negs` 原生 `prep.exposure_ev`（豁免放大机补偿且单曝光 GPU 零开销），在 `house_calibration.json` v`0.9.0-stage2g-daylight-calibrated` 中锁定负片默认 `+0.85 EV`、E-6 反转片默认 `+0.65 EV`（横向对齐 Portra 400 / Portra 160 / Ektar 100 / Vision3 250D / Vision3 50D / Provia 100F / E100）。
  2. **彻底消除负片灰雾与纸白压暗**：所有负片显式注入 `print_render: {"glare": {"active": false}}` 并开启 `scanner.white_correction: true`、`black_correction: false`，恢复干净白场与通透反差。
  3. **`EI +2/3` / `+1` 温和放印透传（`exposure_rating_print_lift_ev`）**：在保留物理放大机补偿逻辑的前提下，设置 `{"box": 0.0, "over_2_3": 0.15, "over_1": 0.25}`，使过曝负片既呈现柔和肩部滚降与丰盈暗部，又呈现 Frontier/Noritsu 冲扫风格的轻盈清亮观感。
  4. **维持有机 24MP 银盐颗粒物理（保留 `grain.blur = 0.89`）**：实证降 `blur` 至 `0.55` 会破坏 `2px > 1px` 有机染料云团聚，退化为生硬数码锐噪；严格保留 `negs` 原生 `blur = 0.89` 与 Stage 2F 27 卷 RMS 阶梯。
  5. **完整评测资产入库**：将 Stage 2F/2G 三份横向标定报告归档至 `docs/references/`，并记录 CIELAB Chroma 核验基线供后续灯光卷（`5219`/`800T`）与可选 `dir_couplers` 微调复用。
* **影响**：全部日光彩负与日光 E-6 反转片实现 M10 对齐、零灰雾、清透反差与真实过曝层级，`WORKER_VERSION` 升级至 `0.5.0`。

## ADR-025：`mac-server` Immich 只读 External Library、原生 `inotify` 实时监听与 `Film Lab` 自动相册工作流
* **状态**：Accepted（2026-12-16） — _Superseded by ADR-042_
* **背景**：用户希望在 iPhone 提交 24MP 精冲后，能直接在同机运行的 Immich 中自动浏览并集中查阅成片，同时必须严守 `ADR-016` 的只读解耦红线，且不增加老旧 `mac-server`（2C/4T、8GB RAM）的 CPU/IO 负担。
* **决策**：
  1. **只读 External Library 挂载**：在 `mac-server` 的 `~/immich-server/docker-compose.yml` 为 `immich-server` 添加只读卷 `/home/gusisong/film-lab-data/immich-prints:/usr/src/app/external/film_lab_prints:ro`；在 Immich 中新建外部库 `Film Lab Prints`，排除模式包含系统默认项及 `**/.deleting_*`、`**/.deleting_*/**`（规避 `ADR-016` 删卷临时目录）。
  2. **原生 `inotify` 实时监听 + 定时扫描兜底**：因 `immich-prints/` 与 `RawFiles` 均位于本地 `btrfs` 分区且目录数较少，在 Immich 系统配置中开启 `library.watch.enabled = true`（`usePolling: false` + 5 秒写入稳定等待，零轮询极低开销），同时保留 `library.scan.cronExpression = "0 */6 * * *"` 作为兜底（注：监听器采用 `ignoreInitial: true`，既有存量成片需等待下一次定时扫描或手动点击一次 Scan）。
  3. **原生 Workflow 自动归入 `Film Lab` 相册**：在 Immich 中创建 `Film Lab` 相册，并利用 Immich `v3.3.6` 内置 `immich-plugin-core` 工作流引擎配置 `Auto-add Film Lab 24MP Prints`（触发器 `AssetCreate`；步骤 0 `assetFileFilter` 设置 `usePath: true`、`matchType: "startsWith"`、`pattern: "/usr/src/app/external/film_lab_prints/"`、`caseSensitive: true`；步骤 1 `assetAddToAlbums` 指向 `Film Lab` 相册并开启日志）。删帧或 `RE-ROLL` 清理硬链接后，Immich 移除外部资产并自动级联移出相册。
* **影响**：彻底打通「iPhone 暗房精冲 → `mac-server` 落盘 EXIF 与硬链接 → Immich 实时入库并自动归入 `Film Lab` 相册」零手工闭环，全程只读且不违背 `PRD §1.1` 与 `ADR-016` 的解耦红线。

## ADR-026：Stage 2I 暗房提效与试条闭环（单源标定 Prompt、`sha256` DNG 短缓存、整卷曝光复盘、三联试条与 D50 PrintFile 35-6B 联系表导出）
* **状态**：Accepted（2026-12-18） — _Partially Superseded by ADR-041_
* **背景**：Stage 2H 完成后，实际使用与代码评审暴露五项体验与效率断点：（1）`ai_advisor.py` 的系统提示词硬编码 Stage 2G 标定说明，已与 Stage 2H `house_calibration.json` 漂移；（2）同一张 30MB DNG 在 `DEV` → 调参 `PROOF` → `24M` 精冲期间被重复跨国上传至 Modal Volume；（3）单帧 AI 精修参数推荐在实战中与后台直方图/色调微调耦合不足，反而易误导过曝或偏色；（4）整卷显影前缺少真光谱试样对比，试错成本高；（5）PrintFile 35-6B 整卷联系表无法以真实 D50 透射质感导出存相册。
* **决策**：
  1. **单源标定摘要驱动 AI 顾问（`ai_advisor.py` + `Dockerfile`）**：构建期将 `modal_worker/profiles/house_calibration.json` 随镜像打包至 `/app/house_calibration.json`，`build_calibration_prompt_summary()` 动态读取版本、相机 `prep.exposure_ev`、各卷相纸配对、光晕白名单与 `EI`/`PUSH` 规则注入 System Prompt（不改动 `modal_worker/`）。
  2. **`sha256` 内容寻址 Modal Volume v2 短缓存（`render_provider.py`）**：在 `MODAL_STAGING_CACHE_TTL_SECONDS=2700`（45 分钟）内复用 `jobs/dng-{sha256[:24]}/input.DNG`（`keep_staged=true` + 每键 `asyncio.Lock` 防并发重复上传 + HTTP `404` 自动失效重传兜底），输出仍隔离写入 `jobs/{job_id}/output.jpg`，保留 2 小时孤儿目录 GC 确保零云端长期留存。
  3. **舍弃单帧 AI 精修处方，聚焦整卷曝光与测光复盘（`ai_advisor.py` + `PrinterNoteDrawer.tsx`）**：统计全卷 EXIF ISO 档位分布与快门档位分布并注入上下文，将 `PRINTER'S NOTE` 核心模块重构为 `exposure_assessment`（`02 · 整卷曝光与测光复盘`），移除单帧 EV/滤镜参数处方生成与前后端一键预填/跳转（保留可选 `frame_notes` 字段以兼容旧库缓存），同时用底部悬浮自动淡出 `DarkroomToast` 统一替代生硬常驻提示条。
  4. **单帧 3 卷光谱试条（`POST/GET /api/v1/frames/{frame_id}/test-strip` + `TestStripModal.tsx`）**：由 `PrinterNoteDrawer` 显式触发 `TEST STRIP`，选定锚点帧后手动点击执行，利用 `sha256` 单次上传并发渲染至多 3 款推荐配方的 `1200px` 接触小样并落盘缓存、按 `batch_size` 准确记账与触发 80%/90% 熔断；提供 `1×` 切换与 `3-UP` 对比及一键 `DEV RECIPE` / `RE-ROLL`，并按原片纵横比正立满框渲染竖拍帧（移除错误 90° 旋转，修复 iOS Safari `1×` 容器撑满及 `3-UP` 三列竖排）。
  5. **本地零 GPU D50 背光 PrintFile 35-6B 联系表导出（`contact_sheet.py` + `GET /api/v1/rolls/{roll_id}/contact-sheet` + `ContactSheetExportModal.tsx`）**：`mac-server` 仅使用本地 `contact/`（回退 `latent/`）在 `Semaphore(1)` 下合成 `3200×4000`（4:5）`sRGB` ICC JPEG：模拟 D50 灯箱透射暖白底板、磨砂 7 孔装订边距、紧凑丝印头、热压双焊缝、透光 ISO 1007 齿孔与高通透无暗化底片；`CRAYON` 模式仅对废片（`CUT`）保留中国红斜杠 `/`（去除 `24M` 冲孔标与银白四角裁切准星），并按 `_TEMPLATE_VERSION = "v2-d50-crayon"` 缓存。
* **影响**：聚焦可靠的整卷测光与选片决策、修复竖拍试条与轻量提示动效，并让导出的 PrintFile 35-6B 联系表还原真暗房 D50 灯箱观片质感，同时零修改 `modal_worker/` 且严守全部红线。

## ADR-027：Stage 2J 真机 9 项缺陷清零、Portal 视口隔离与 120Hz 拟物手记交互（2026-12-19）
* **状态**：Accepted（2026-12-19） — _Partially Superseded by ADR-041_
* **背景**：iPhone 实机验收暴露多项细节断点：（1）`.workspace-enter` `fill-mode: both` 残留 `transform` 劫持可滚动 24MP 晾片室中的 `position: fixed` 灯箱，导致照片下沉与顶/底栏消失；（2）`PrinterNoteDrawer` 卡组返回同步滑动跳变、左右边卡在 iOS Safari 无法居中、文案偏短、底部 `TEST STRIP`/`RE-ROLL` 尺寸字体不齐、`PRINT LOG` 折叠按钮与展开/收回/卷动缺少物理质感；（3）PrintFile `···` 溢出菜单堆积高频入口，且干燥箱下拉建卷强迫输入 `ROLL LABEL`。
* **决策**：
  1. **全屏/抽屉 Modal 统一 `createPortal(..., document.body)` + 移除残留 `transform`**：`.workspace-enter` / `.cabinet-enter` 改用 `backwards`；`PrintLightboxModal`、`FilmStripModal`、`PrinterNoteDrawer`、`TestStripModal`、`ContactSheetExportModal` 统一挂载至 `document.body`，并在 24MP 灯箱打开时锁定 `body` 滚动。
  2. **`PRINTER'S NOTE` 卡组与文案精修**：移除全局 `scroll-behavior: smooth`，`useLayoutEffect` 绘制前同步居中当前选卡；用 `--deck-card-w` + `::before`/`::after` 弹性占位实现左/中/右三卡在 Safari 严格居中吸附；`printer-note-footer.has-dual-actions` 等宽网格统一 `TEST STRIP` 与 `DEV/RE-ROLL` 尺寸字体；扩充 `ai_advisor.py` 单卡英文 45–65 词 / 中文 90–135 字评注。
  3. **`PRINT LOG` 120Hz 三折信纸物理动效与蚀刻折叠键**：右上角 `← FOLD` 文本替换为 `IconFoldLetter` 拉丝金属按钮；手记拆为三折面板配合 GPU `580ms` 展开 / `500ms` 反向收折；`requestAnimationFrame` 零逐帧 `setState` 实时驱动边缘卷曲暗影（`--paper-top-curl`/`--paper-bot-curl`）、台灯光斑扫移（`--paper-lamp-y`）与惯性折痕微倾（`--paper-crease-tilt`）。
  4. **PrintFile 信息架构解耦与干燥箱一键确认建卷**：PrintFile 顶栏改三列网格并常驻 `IconContactSheet`，米白便签纸拆为上行改名 / 下行换卷双触控区，非满卷下一空槽内嵌 `+` 上传 DNG，`···` 仅留 `PURGE RAW` 与 `DELETE ROLL` / `DISCARD`；干燥箱下拉默认生成 `YYYY.MM.DD NEW ROLL` 并简化为单步确认卡。
  5. **导出联系表 1:1 对齐 PrintFile 35-6B（`contact_sheet.py` `_TEMPLATE_VERSION = "v3-printfile-exact"`）**：补齐全部 6 行 `#090909` 槽tray、凹陷空槽、聚丙烯反光与分牌号 35mm 清晰边码/帧号（`CRAYON` 仍仅保留废片中国红斜杠）。
* **影响**：彻底消除 24MP 灯箱错位与手记切换跳帧，建立统一且符合西德暗房美学的 120Hz 触控节奏；全程零修改 `modal_worker/`。

## ADR-028：Stage 2K 收藏柜镜头与乳剂年鉴 & PrintFile 联系表直通 Immich 相册封面（2026-12-19）
* **状态**：Accepted（2026-12-19） — _Partially Superseded by ADR-041_
* **背景**：M10 双定焦日常拍摄产生的 EXIF 数据已完整沉淀在 SQLite `frames` 表中但未形成统计洞察；同时每卷的 35-6B 联系表只能手工存 iOS 相册，无法作为 Immich 自动相册的卷首目录封面。
* **决策**：
  1. **收藏柜双 Tab 档案年鉴（零库表迁移）**：扩展 `GET /api/v1/stats/archive`（`schemas.py` + `system.py`），在现有乳剂统计中补齐整体与分卷 **Keeper Rate（`24M / TOTAL`）**，并按镜头型号聚合拍摄帧数、出片率、6 档标准光圈直方条（`≤ f/1.4`、`f/2`、`f/2.8`、`f/4`、`f/5.6`、`≥ f/8`）及 Top 3 搭配胶卷；在 `ShadowboxView.tsx` 底部上拉抽屉内通过硬件拨片切换 `EMULSIONS` / `OPTICS`（含 `demoApi.ts` 同步）。
  2. **联系表零空间硬链接同步 Immich 封面（`00_contact_sheet.jpg`）**：缓存生成 35-6B 联系表时顺带调用 `stamp_contact_sheet_exif()` 写入 `DateTimeOriginal`（首帧时间 - 1s，确保在 Immich 卷内排首位）；每次 24MP 成片完成或用户在 `ContactSheetExportModal` 显式点击 `IMMICH`（`POST /api/v1/rolls/{roll_id}/contact-sheet/immich`）时，零空间硬链接至 `immich-prints/<roll_slug>/00_contact_sheet.jpg`；当整卷 `RE-ROLL` 或删空最后一张精冲成片时自动联动清除并剪枝空目录。
* **影响**：零 SQLite 迁移、零额外磁盘空间、零云端 GPU 成本，将收藏柜升级为 3–5 年私密胶片拍摄年鉴，并打通“35-6B 卷首封面 + 24MP 精选”自动归档至 Immich 相册的最后一环。

## ADR-029：Stage 2L 前端模块化拆分、构建卫生与 iPhone 390×844 Playwright 冒烟守卫（`v1.0.0-rc1`）
* **状态**：Accepted（2026-12-19）
* **背景**：进入 `v1.0.0-rc1` 封板前，[darkroom.css](../frontend/src/styles/darkroom.css) 已增长至 7,399 行，[RollWorkspacePage.tsx](../frontend/src/pages/RollWorkspacePage.tsx) 达 2,255 行，且工作区缺少本地无后端依赖的 iPhone 实机尺寸（`390×844`）端到端回归测试，同时构建上下文缺少根目录 `.dockerignore`。
* **决策**：
  1. **零级联漂移的 CSS 按域拆分**：保持 `darkroom.css` 作为严格保序的 `@import` 清单，无损拆分为 9 个领域样式表（`base.css`、`dry-cabinet.css`、`workspace-printfile.css`、`film-stock-drawer.css`、`loupe-level2.css`、`cabinet-door.css`、`shadowbox-archive.css`、`printer-note.css`、`test-strip-and-export.css`），并通过 SHA-256 逐字节拼接校验一致性。
  2. **`RollWorkspacePage` Hook 与子组件解耦**：抽离导出共享工具 `utils/printExport.ts`、水平手势仲裁 Hook `hooks/useWorkspaceSwipeGestures.ts`、晾片绳物理阻尼 Hook `hooks/useDryingLineSway.ts`，以及 `components/workspace/` 下的 `PrintFileSleeveView.tsx`、`DryingRoomPanel.tsx` 与 `RollDangerModals.tsx`；严格保留全部原有 DOM 结构、ARIA 标签、`data-testid` 与 CSS 类名。
  3. **iPhone `390×844` Playwright 冒烟测试与构建卫生**：补充根目录 `.dockerignore` 隔离 `.git`/`node_modules`/本地数据卷与测试产物；新增 `@playwright/test` + Demo Mode (`VITE_DEMO_MODE=true`) `390×844` 端到端测试套件（覆盖干燥箱门与收藏柜年鉴 `EMULSIONS`/`OPTICS`、PrintFile 改名与二级看片器、`24M` 晾片室与 Portal 灯箱视口定位、`PRINTER'S NOTE` 居中与 `PRINT LOG`/`TEST STRIP`、以及 35-6B 联系表 `IMMICH` 封面同步 Toast）。
* **影响**：为合入 `main` 与后续在另一个 worktree 对齐夜光/黑白卷色彩参数奠定可维护的前端结构与自动化守卫；零修改 `modal_worker/` 且零数据库迁移。

## ADR-030：统一权威 `RawFiles` 总库、`_Inbox` 自动按 Lightroom 规范归档、全局 `SHA-256` 1:1 去重与时间轴选片
* **状态**：Accepted（2026-12-19；同日整合修订） — _Note: mobile emergency uploads retired by ADR-041_
* **背景**：独立中转仓 `vault` 与原有 Lightroom 历史库 `~/RawFiles`（已接入 `immich_safeguard.sh` 每日 SanDisk SSD 备份）并存会导致备份范围割裂与重复文件隐患；且手机应急上传若不回写权威总库，易产生“同一张照片不同文件名重复识别”。
* **决策**：
  1. **单一权威总库与自动按 `YYYY/YYYY-MM-DD/` 归档**：废弃独立 `~/film-lab-data/vault/`，将 `~/RawFiles` 以 `/raw_library:rw` 挂载进容器。SFTP 与 SMB 统一投递至 `~/RawFiles/_Inbox/`（Immich `RawFiles` 外部库追加 `**/_Inbox/**` 与 `**/_Inbox` 排除规则）。后台 60s 低功耗巡检与前端刷新时触发 `raw_library.py`：仅处理稳定超过 `15s` 的文件，以纯 Python `seek()` 读 EXIF 机身当地日期，同盘原子移入 `Image/YYYY/YYYY-MM-DD/`（与 Lightroom 规范 100% 一致，全量享 SanDisk 每日冷备）。
  2. **Alembic `0005_raw_library_index` 与全局 `SHA-256` 1:1 去重**：新增持久化索引表 `raw_library_assets`。归档时按内容 `SHA-256` 全局查重（对同字节大小历史文件惰性补算哈希）——重复件自动清理、撞名不同内容自动追加 `_<sha8>` 防覆盖；手机端应急直传完成时自动拷贝归档进 `Image/YYYY/YYYY-MM-DD/` 并入索引。
  3. **前端严格只读与时间轴直达**：移除 `LoadSourceSheet`、`NEW DIR`/`MANAGE`/`DELETE` 写删接口与 UI；点击空卷中央拟物 `+` 机械键 / 空槽 `+` 直达 `RAW LIBRARY`（默认 `TIMELINE` 按拍摄日期倒序零缝隙吸顶、`ALL`/`NEW` 过滤、横向多相机筛选条、`YY.MM.DD` 年月日速跳胶囊精确贴顶、`DAY ALL`/折叠，并保留 `FOLDERS` 目录树与 Portal 1200px 检焦灯箱）。同卷内严格按 `SHA-256` 禁重（`IN ROLL`）；跨卷标 `LOADED`（`NEW` 隐藏、`ALL` 允许重选另一款胶卷冲扫）。
  4. **低调拟物手机上传微键与空卷加载按钮精修**：移除全新空 6×6 底片袋右下角的手机上传按钮，统一收敛在 `RAW LIBRARY` 顶栏保留无文字的黑铬拉丝金属图标微键（`IconDeviceUpload`）；空卷中央加载键升级为无文字的 `62×62px` 阳极氧化暗铬拟物圆键（`+`）。
  5. **多相机 EXIF 零解码对齐与 1200px 检焦灯箱重构**：在 `dng_validator.py` 补齐 Fujifilm `.RAF` 内嵌 JPEG `APP1 Exif` 纯 `seek()` 解析（提取完整 `FUJIFILM X100V`、`DateTimeOriginal`/`DateTimeDigitized`/`DateTime` 与 `Orientation`）；为 `VaultFileEntry` 增加 `camera_label` 归一化短机型名。放大预览灯箱改为两行紧凑顶栏（格式微标上移至文件名旁、修正 `HH:MM` 冒号分隔符、最大化预览面积），支持 `1:1` 横向跟手滑切（`rAF` + `translate3d` + `tanh` 边缘阻尼）、方向滑入动效与相邻帧预加载；底栏统一为三颗 `42px` 等高黑铬拟物按键（`<` / 空心方框 `□` → 香槟金 `☑` / `>`，不可选态居中内凹锁定框/锁图标）配合常驻超薄装卷计数眉栏（`0 SEL` 暗灰、`≥1 SEL` 主色、超卷琥珀 `· +N ROLL(S)`）。跨界面的 `RAW LIBRARY` 视觉语言复用沉淀于 [`docs/ROADMAP_DESIGN_SYSTEM.md`](./ROADMAP.md)。
* **影响**：彻底实现全机唯一权威母带库、零范围差异、1:1 内容级去重与 Lightroom/Immich/SFTP/SMB 无缝协同；零新增常驻容器、零修改 `modal_worker/`。

## ADR-031：AI 阅卷路由升级（Helium → Hydrogen → 3.8 Flash）、彻底移除 DeepSeek、iPhone 首屏免滚动与瞬态重试日志加固
* **状态**：Accepted（2026-12-19） — _Partially Superseded by ADR-032_
* **背景**：实测反馈暴露三项问题：（1）`PRINTER'S NOTE` 推荐卡双语点评在 iPhone 17 上超出首屏高度需上下滑动；（2）线上频繁触发 Gemini 失败并降级 DeepSeek。经排查 `mac-server` 日志、`verge-mihomo` 代理记录与容器内对照探测确认：代理通路本身正常（`GET /models` `0.48s`、`gemini-2.5-flash` `1.05s`），根因在于 Google 新模型高峰期瞬态 `503 UNAVAILABLE`、长思考静默期（~46–65s）经 `AI[台湾 08]` 代理节点触发 `RemoteProtocolError` 断连，以及后端静默吞异常无日志、无瞬态重试且 `mac-server/.env` 使用了未生效的旧变量名 `GEMINI_PRIMARY_MODEL`/`GEMINI_SECONDARY_MODEL`；（3）全仓库虽无前端思维链投射逻辑，但后端未显式传递 `includeThoughts: false` 且未过滤 `thought` 分片。
* **决策**：
  1. **移除 DeepSeek 兜底与清理密钥**：从 `config.py`、`ai_advisor.py`、`scripts/test_ai_advisor.py`、`.env.example` 及本机 / `mac-server` `.env` 彻底移除 DeepSeek 逻辑与 `DEEPSEEK_*` 密钥。
  2. **升级 Gemini 优先级链与统一 `high` 思考**：路由默认链更新为 `gemini-4-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash`，统一 `thinkingLevel="high"`，并修正 `mac-server/.env` 改用 `GEMINI_MODEL`。
  3. **显式禁止思维链输出与分片过滤**：`thinkingConfig` 显式写入 `"includeThoughts": False`；`_call_gemini()` 提取文本时严格过滤 `not p.get("thought")`，防止思维链文本混入 JSON。
  4. **瞬态重试、连接 hygiene 与结构化日志**：`_call_gemini()` 启用分层 `httpx.Timeout` 与 `max_keepalive_connections=0` 防复用半关闭代理连接；对快速（`< 45s`）瞬态故障（`429/500/502/503/504`、`RemoteProtocolError`、`ConnectError`/`ConnectTimeout`）在同模型退避 `2.0s` 重试 1 次，`ReadTimeout` 直接切下一模型；补充 `app.ai_advisor` 结构化日志（严禁打印 API Key）。
  5. **iPhone 17 首屏免滚动卡片收束**：保留 `PRINT LOG` 三折棉纸长文不变，将单卡 `note_en` 收紧至 `25–35 words`、`note_zh` 收紧至 `48–68 字`，同步微调 `printer-note.css` 卡片内距与字号行距，并在 Playwright `390×844` 冒烟测试中增加零纵向溢出断言。
* **影响**：AI 阅卷链路全量收束至 Gemini `high` 思考三模型链、iPhone 17 首屏一屏可读、失败可观测性完整闭环；同步将 `mac-server` Clash `AI`/`Proxies` 切换至美国低延迟节点；零修改 `modal_worker/` 与数据库结构。

## ADR-032：AI 阅卷 `medium` 60s 提速与字符数配额、Modal 异步超时防卡死、返回干燥箱竞态修复
* **状态**：Accepted（2026-12-19）
* **背景**：实机使用暴露四项问题：（1）`25–35 words / 48–68 字` 推荐卡在 iPhone 17 上偏空（底部留白约 `230 pt`）；（2）AI 阅卷总耗时达 `135–210s`（日志定位 `gemini-4-helium` `high` 档过度思考 `7,697 tokens` 且频繁 `503`/`429`/`150s ReadTimeout`，叠加 System Prompt 膨胀至 `6,026 chars / 3,348 tokens`）；（3）多卷并发 `contact` 显影时出现永久卡帧（实查 3 个 `render_jobs` 卡在 `running`，因 `modal.Volume.batch_upload` 无超时在 `ConnectionResetError` 后挂死并永久持有 `staging_key` 锁与并发槽）；（4）触发 AI 阅卷或显影后点击左上角 `<` 屏幕闪回，因 `App.tsx` 的 `1.2s setInterval` 在途响应无校验覆盖 `setActiveRoll(null)`。
* **决策**：
  1. **AI `medium` 档、精简 Prompt 与 55s 快速切路由**：经 `Kyoto Night`（21 帧夜景）实测 Benchmark（`low` 档 `think=0` 误推夜拍 `over_2_3`；`medium` + 精简 Prompt `~30.6s`、零过曝误判、质量持平 `high`）：将 `GEMINI_THINKING_LEVEL` 默认调为 `medium`，System Prompt 减重至 `< 3,500 chars`（单源保留全部物理规则），`AI_ADVISOR_TIMEOUT_SECONDS` 收紧至 `55s`，路由调整为 `gemini-4-hydrogen` → `gemini-4-helium` → `gemini-3.8-flash` → `gemini-3-flash-preview`；`429/503` 与 `ReadTimeout` 立即切换下一模型，仅对 `< 15s` 纯网络断连重试 1 次。
  2. **按总字符数控制推荐卡**：将单卡文案由单词数切换为总字符数（`note_en: 340-390 chars`、`note_zh: 145-170 字`），配 `14px` 排版经 `390×844` 与 iPhone 17 `402×874` 双视口实测铺满并预留舒适呼吸空间、零纵向溢出。
  3. **Modal Volume 异步 `.aio()` 超时与队列外层看门狗**：生产路径切至 `modal 1.7.1` 原生 `.aio()`（保留 `_upload_sync` 等兼容单测），为上传（`60s`、`Semaphore(2)`）、锁等待（`65s`）、下载（`45s`）、清理（`15s`）加硬超时并将孤儿 GC 移出关键路径改为后台限时任务；`RenderQueue` 外层加 `asyncio.wait_for` 看门狗自动回收信号量并触发重试。
  4. **前端串行可取消轮询与返回防回弹**：`client.ts` 全读接口支持 `AbortSignal`；`App.tsx` 改用非重叠 `1.5s setTimeout` 串行轮询，引入 `navigationEpochRef` 与 `activeRollIdRef` 并在 `handleBackFromRoll()` 立即递增 epoch + `abort()`，丢弃一切过期响应。
* **影响**：彻底消除多卷显影永久卡死与返回闪回，AI 阅卷常规延迟收束至 `25–45s`（最坏 `< 90s`），卡片视觉饱满度达标且零纵向滚动；零修改 `modal_worker/` 与数据库结构。

## ADR-033：Stage 3 提前实施——iOS PWA Web Push 全量锁屏推送、批次聚合与全链路后端异步化
* **状态**：Accepted（2026-12-20）
* **背景**：iOS Standalone PWA 在用户熄屏或切换应用 ~15–30s 后会中断前台同步 `fetch` 请求；此前 `PRINTER'S NOTE`（AI 阅卷）、`TEST STRIP`（三联光谱试条）与 `RAW LIBRARY` 批量导入均由前端长连接等待，且整卷 `DEV`/`RE-ROLL`/`PRINT` 缺少完成汇总推送，容易引发误操作断连与反复亮屏守候。
* **决策**：
  1. **标准 Web Push（VAPID ES256 + `pywebpush`）与极简纯推送 Service Worker（`/sw.js`）**：新增 Alembic `0006_ios_pwa_push_and_async_jobs`（`push_subscriptions`、`render_batches`、`background_jobs` 与 `render_jobs.batch_id`）。若 `.env` 未提供 `VAPID_*`，首次启动自动生成 P-256 密钥对并持久化于 `system_state["vapid_keypair"]`。`/sw.js` 严格仅监听 `push` 与 `notificationclick`（**零 `fetch` 缓存拦截**，返回 `Cache-Control: no-cache`），并在每次 `push` 事件必然调用 `showNotification()` 以恪守 Apple `userVisibleOnly` 规则。
  2. **全量推送、批次聚合与 6 项持久化个性化开关**：采用全量推送模式（不引入脆弱的前台心跳抑制）。`RenderQueue` 对整卷 `DEV`/`RE-ROLL`/`PRINT` 通过 `RenderBatch` 原子抢占 `notified: 0 → 1` **严格每批汇总只推 1 条**（单张 `PROOF` 与全 `superseded` 跳过；`401/402/403` 停机及月度 `80%/90%` 预算告警去重至解锁或跨月）。纳入第一/二梯队共 6 项事件（`roll_develop`、`roll_print`、`frame_print`、`ai_note`、`test_strip`、`system_alert`），排除第三梯队 `_Inbox` 自动归档推送；所有开关集中收归「通道与账本」抽屉并持久化至 SQLite。推送文案采用暗房极简英文机械风与 `\n` 主动换行，点击支持深链直达对应卷/晾片室/抽屉（含 PIN 解锁后无缝跳转）。
  3. **统一 `BackgroundJobManager` 全链路后端异步化**：新增 `POST /rolls/{id}/ai-recommend/async`、`POST /frames/{id}/test-strip/async`、`POST /vault/import/async` 及 `GET /jobs/*` 轮询/发现端点（保留原同步端点兼容单测）；实现任务去重、缓存直出不重复推、`visibilitychange` 与重开抽屉自动续接、重启僵尸恢复及 `DELETE ROLL` `409 ACTIVE_JOBS_RUNNING` 保护。其中 `vault_import` 按决议保持静默无推送但支持关闭抽屉后台续跑与进度回显。
* **影响**：彻底打通「发起耗时操作 → 立即熄屏/离网 5G → 收到换行英文机械风锁屏通知 → 点击直达对应暗房界面」闭环；零修改 `modal_worker/`，主暗房界面严格维持零汉字红线。

## ADR-034：Stage 2N 24MP 空间分辨率（MTF）修复与全库 27 卷官方手册颗粒/`CNR` 基线锁定
* **状态**：Accepted（2026-12-20）
* **背景**：实拍对比 `L1000260` Leica M10 直出与 FilmLab 24MP 成片发现远处文字分辨率显著下降（`0.12–0.18 cyc/px` MTF 仅 `0.516`）；复核发现系 Stage 2F/2H 叠加的 `scatter_amount = 1.0`（24MP 下 `~9.4 µm` 尾核涂抹 65%–78% 能量）、11 款 C-41 卷人为上调 RMS（`1.8×–2.65×`）及全系开启 `CNR = 40–50`（抹平彩色染料云且令 GPU 耗时从 `3.9s` 暴涨至 `13.8s`）所致。
* **决策**：
  1. 全局 `negative_defaults.halation` 与 `positive_defaults.halation` 锁定 `scatter_amount = 0.30, scatter_spatial_scale = 1.0`（远字 MTF 提升至 `1.058 / 0.858 / 0.691`），并移除 `stock_film_render_overrides` 中 4 款卷冗余写死的 `scatter_amount: 1.0`（保留各自背反射 `halation_amount` 白名单）。
  2. 保留 `negs` 原生 `grain.blur = 0.89`（维持 `3px/1px ≈ 2.43×` 有机云团凝聚比），全部 27 卷 RMS 严格回归官方技术手册与 `negs` `grain.toml` 标尺（无官方手册的 `cinestill_400d` 对齐物理母体 Vision3 250D `[10.0, 11.0, 18.0]`）。
  3. 仅 6 款非对称颗粒电影卷（`Vision3` 四款 + `CineStill 400D/800T`）保留 24MP `CNR = 65.0`，其余 21 款（C-41 / E-6 / B&W）全部回归 `negs` 原生 `CNR = 0.0`（恢复原生染料云团、`Cr` 锐度，并提速/降本约 `3.5×`）。
* **影响**：`house_calibration.json` 升级至 `0.12.0-stage2n-resolution-datasheet-calibrated`，`WORKER_VERSION = 0.8.0`；云端重新 `modal deploy modal_worker/app.py` 生效，无需重建 `mac-server` 镜像或迁移数据库。

## ADR-035：Stage 2O 染料云团形态（`micro_structure`）、自然扫描锐度（`USM 0.45`）与 E-6 灯箱曝光基线（`+0.95 EV`）定标
* **状态**：Accepted（2026-12-20）
* **背景**：比对真实胶片扫描件（精益 8100 135 `5207`/`5219`、GTX980 6×6 `Gold 200`/`Provia 100F`）及 Round 1/2 共 32 张 24MP 全图渲染（`L1000260` 与人像 `L1000287/290/293`）发现：（1）`v0.8.0` 的 `micro_structure = [0.2, 30.0]` 低于 24MP 激活阈值（`> 301.2 nm`），且默认双层 USM 叠加导致高频负自相关振铃；（2）`E-6` 反转片 `prep_exposure_ev = +0.65 EV` 比 Leica 直出中灰低约 `6.4–6.6 L*`，压暗肤色与高光通透感并掩盖原生暗部蓝紫层次。
* **决策**：
  1. **`modal_worker/pipeline.py` 支持默认 `grain` 字典透传**：在负片与正片分支均将 `negative_defaults.grain` / `positive_defaults.grain` 通过 `_deep_merge` 合并至 `film_render.grain`（仍严格保持 100% 原生 `noahhaasis/negs` 参数映射，零自定义像素后处理）。
  2. **24 款负片统一 `subtle` 染料云团 + 自然锐度**：`negative_defaults.grain = {"micro_structure": [8.0, 350.0], "mult_usm_amount": 1.5}`，`negative_defaults.scanner.unsharp_mask = [0.7, 0.45]`（含 C-41、电影负片与 B&W，消除负振铃且避免 RA-4 放大出彩噪；Round 3 `P1` 实测确认保留 `negs` 原生 `mult_usm_amount = 1.5` 以完整补偿 `grain.blur = 0.89`）。
  3. **3 款 E-6 反转片 `M5` 染料云团 + `+0.95 EV` 灯箱基线**：`positive_defaults.prep_exposure_ev = 0.95`，保留 `scanner.white_correction = true` 与 `as_shot` WB（`ADR-006`），`positive_defaults.grain = {"micro_structure": [8.0, 600.0], "mult_usm_amount": 1.5}`，`positive_defaults.scanner.unsharp_mask = [0.7, 0.45]`；实测街景与 3 帧人像均 `0.0%` 死白溢出，白墙与肤色明快自然。
  4. **同步 AI 顾问提示词默认值**：`backend/app/services/ai_advisor.py` 将 E-6 `prep.exposure_ev` 回退值由 `+0.65 EV` 同步为 `+0.95 EV`。
* **影响**：`house_calibration.json` 升级至 `0.13.1-stage2o-p1-grain-usm-restored`，`WORKER_VERSION = 0.9.1`（含 Round 3 `P1` 恢复原生 `mult_usm_amount = 1.5`）；同步部署 `modal_worker` 与 `mac-server` 统一容器（更新容器内 `/app/house_calibration.json` 与 `ai_advisor.py`）。

## ADR-036：Stage 2P 接触表微调闭环、纵向 7 档 EV 包围试条、持久化 A/B 基准与整卷级 `AUTO METER`（Condition C）
* **状态**：Accepted（2026-12-23）
* **背景**：实机使用暴露了 4 项单帧与曝光痛点：（1）旧版 `ADJ` 弹出抽屉割裂且冗余控件过多（`WB`、粗糙 `BPM` 拨档、重复红蜡笔、`Reset`）；（2）单张手动选 EV 再 `PROOF` 反复等待云端往返，缺少一键多档包围曝光对比；（3）缺少跨刷新持久化的初始/调整态 A/B 对比与 `±` 已微调角标；（4）Leica M10 中央重点测光在室内逆光、大面积白墙与夜景下波动明显，需在初冲阶段自动预修正减少繁琐手动微调。
* **决策**：
  1. **Loupe 嵌入式双行黑铬控制台与纯粹 EV 微调**：移除弹窗抽屉、`WB`、`BPM` 整行、独立 `A/B` 按钮与 `Reset` 按钮；顶部重构为无冗余两行徕卡铭文（`SHORT_NAME · FRAME · YY/MM/DD HH:MM` + `EXIF`，移除 `STRIP X/Y` 与 `C-41`）；Loupe 下方仅保留纯净 EV 状态条（`+0.7 EV · RE-DEV · HOLD A/B`）；控制面板收敛为 2 行（`EV 读数 + KnurledEvWheel + BRK`，以及 `1:2` 双铭牌 `CULL/CULLED (112px) + PROOF (flex)`，点读数窗或双击拨轮归零）；PrintFile 6×6 底片袋与小地图同步增加 `±` 已微调角标。
  2. **持久化 A/B 基准（`Alembic 0007_frame_baseline_contact`）**：`frames` 新增 `baseline_contact_relpath` 与 `baseline_generation`；通过 `os.link` 零拷贝与原子 `tmp->replace` 持久化首张未微调接触图（兼容旧帧首次改动前惰性回填），A/B 对比严格收敛为长按 Loupe 内底片（200ms），`RE-ROLL` 彻底清空单帧 EV/BPM/WB 与旧基准重新锚定。
  3. **纵向 7 档拟物 EV 包围曝光试条（`STRIP | 1×`）**：新增异步任务 `kind="ev_bracket"`（复用 `sha256` DNG 短缓存，磁盘按 `variant_key` 缓存，`POST /ev-bracket/apply` 实现 `$0` 秒级应用）。界面采用从上到下 **`+1.0 → 0.0 BASE → -1.0`** 纵向 120Hz `scroll-snap` 导轨，打开默认居中锁定 **`0.0 EV · BASE`**（`296×197px` 横图 / `209×314px` 竖图，GPU `rAF` 景深缩放 + `detent`/`latch` 分级机械音效 + 右侧 `42px` 垂直游标标尺联动 + `44px` 柔和边缘渐隐）。
  4. **整卷级 `AUTO METER`（Condition C，`Alembic 0008_roll_auto_exposure`）**：基于 4 张真实 M10 DNG（欠曝/过曝/均衡/19:26 夜景）Modal T4 实测（`Condition C: camera.auto_exposure=true + Stage 2O prep_exposure_ev`，夜景 `lo_crush` `61.05% → 22.68%` 且保住 `p05=1.0` 纯黑、零额外 GPU 耗时），在 `rolls` 表新增 `auto_exposure`（新卷默认 **`ON`**、历史旧卷迁移保持 **`OFF`** 防止旧卷补印亮度突变）。`ModalRenderProvider._invoke_endpoint()` 严格从 `payload["params"]` 剔除 `auto_exposure`（保护线上 Worker `extra="forbid"`）并按需注入 `calibration_overrides`——**零 Modal 镜像重建即刻生效**；`test_strip_variant_key` 追加 `__ae1`/`__ae0` 隔离缓存；`FilmStockDrawer` 顶栏右侧新增 `40px` 等高 `◉ AUTO METER` 切换开关，工作区配方栏展示轻量 `AE` 徽章；`is_frame_params_adjusted()` 保持仅反映手动微调。
* **影响**：控制面新增 Alembic `0007`、`0008`；无需重建或重启 `modal_worker/`；后端 `pytest` `69/69`、Playwright iPhone `390×844` `9/9` 通过。
* **真机补记（iOS Standalone PWA `62pt` 底部视口截短修复）**：iPhone 17 实机独立 PWA（`display: standalone` + `viewport-fit=cover` + `black-translucent`）命中 WebKit 经典视口 Bug，`100dvh` 与 `position: fixed; inset: 0` 被错算为 `screenH - safeAreaTop`（`812pt`），导致全站页面底部出现 `62pt` 死边且内容整体偏高。全站已统一迁移至 `--app-vh` Token（普通浏览器 `100dvh`，`standalone/fullscreen` 下 `100vh`，并由 `src/utils/iosViewportFix.ts` 仅在检测到 `10..100pt` 截短且无软键盘聚焦时锁定 `screen.height`），所有全屏 `position: fixed` 弹窗改为 `top: 0; left: 0; right: 0; height: var(--app-vh)`；Loupe 底边距收敛为 `max(12px, var(--safe-bottom))`、`--l2-loupe-d` 舒展至 `min(86vw, calc(var(--app-vh) * 0.46), 360px)`，后续禁止再直接硬编码 `100dvh` 或全屏 `inset: 0`。

## ADR-037：Stage 2Q `AUTO METER` 统一 `+0.45 EV` 入口标定与全局 `EI` 零放印提亮（纯物理暗部/肩部曲线）
* **状态**：Accepted（2026-12-24）
* **背景**：Stage 2P 上线 `Condition C`（`camera.auto_exposure=true` 叠加上一代为 `AE=OFF` 标定的 `prep_exposure_ev +0.85~+1.00 EV` 及 `exposure_rating_print_lift_ev +0.15/+0.25 EV`）后，实拍中叠加保守测光拉升造成高光溢出（如 `L1000173` / `L1000164` `>245` 达 `9.0%–9.2%`、`Pro 400H` `dEV=+0.56`、`Vision3 500T` 夜景 `dEV=+1.33`）。通过从 `mac-server` 精选 5 张真实 Leica M10 DNG（过曝问题帧 `L1000173` / `L1000164`、白墙 `L1000284`、大光比神社 `L1000110` 与夜景双人像 `L1000063`）完成两轮共 58 帧 Modal T4 实测对比：
  * 纯 `AE + prep=0.0 EV` 因 `negs` 默认 `center_weighted` 线性算术均值测光对白墙/天空过于保守，导致日光样片整体偏暗 `-0.38 ~ -0.89 EV`；
  * `AE + prep=+0.45 EV`（清零全部分卷 offset）在 `L1000173` 将 `>245` 从 `9.19%` 压回 `0.22%`（`dEV=-0.06`），`Pro 400H` `dEV=-0.04`，`Provia 100F` 在 `L1000110` 将 `>245` 压回 `0.25%`（`L1000173` `dEV=+0.00`），`Vision3 500T` 夜景保住 `p05=3` 纯黑。
* **决策**：
  1. **全 27 卷 `AE = ON` 统一 `ae_prep_exposure_ev = +0.45 EV` 并清零分卷 offset**：在 `house_calibration.json`（`0.14.0-stage2q-ae-calibrated-zero-lift`、`WORKER_VERSION = 0.10.0`）的 `negative_defaults` 与 `positive_defaults` 新增 `ae_prep_exposure_ev: 0.45`；`modal_worker/pipeline.py` 在 `auto_exposure == True` 时直接使用 `ae_prep_exposure_ev` 并显式跳过 `stock_prep_exposure_offsets_ev`；`AE = OFF` 历史旧卷完整保留 Stage 2O `prep_exposure_ev`（负片 `+0.85` / 富士及 `500T`/`200T` `+1.00` / E-6 `+0.95`）以防旧卷补印变暗。
  2. **全局 `exposure_rating_print_lift_ev` 归零（决策 2A）**：设为 `{"box": 0.0, "over_2_3": 0.0, "over_1": 0.0}`，`+2/3` / `+1` 档位仅通过底片物理曝光与放大机中灰自动拉回模拟暗部趾部提升、肩部高光柔压与通透感，不改变整体曝光水平（实测 `L1000173` `Box → +2/3 → +1.0`：`dEV -0.05 → -0.06 → -0.07`、`>245 6.31% → 0.22% → 0.20%`）。
  3. **控制面协同与缓存隔离**：`ModalRenderProvider._invoke_endpoint()` 按 `AE` 状态显式下发对应 `calibration_overrides`（仍从 `payload["params"]` 剔除 `auto_exposure` 保护 `extra="forbid"`）；`test_strip_variant_key` 的 AE 后缀由 `__ae1` 升为 `__ae2` 以彻底隔离旧 Condition C 试条与包围曝光缓存，同时清除 `frames.py` 中遗漏 `AE` 的重复 `_test_strip_variant_key()`；同步更新 `ai_advisor.py` 标定摘要与 `AUTO METER` 提示词。
* **影响**：`modal_worker` 升级至 `0.10.0`、`house_calibration.json` 升级至 `0.14.0-stage2q-ae-calibrated-zero-lift`；零数据库迁移；需同步执行 `modal deploy modal_worker/app.py` 与 `mac-server` 统一容器滚动更新。

## ADR-038：Stage 2R 灯光电影卷（`800T / 500T / 200T`）纯红光晕、黑位保留、`base_gamma` 与 W1 钨丝白平衡分治
* **状态**：Accepted（2026-12-24，叠加于 `ADR-037` `0.14.0` 之上）
* **背景**：用户实拍对比指出 `CineStill 800T` 与 `Vision3 500T` 缺乏真实灯光片的冷青影调与醒目猩红光晕，并提供 3 张实拍 `Kodak Vision3 500T (5219)` 扫描真图作为标尺。两轮 Modal T4 24MP 专项实测（Stage 2Q 124 帧 + Stage 2Q-R 49 帧 + 上线前 4 帧合体闸门，详见 [`docs/references/STAGE2QR_TUNGSTEN_CALIBRATION.md`](./references/STAGE2QR_TUNGSTEN_CALIBRATION.md)）定位了三大物理根因：（1）`as_shot`（Leica M10 AWB）将 5000K–5600K 冷白街灯中和成中性灰，抹平了 `T` 卷招牌青蓝；（2）此前误调 `boost_ev` 会在 `2850K` 下把冷白 LED 蓝绿通道连带拉爆成牛奶白雾，而 `negs` 原生 `halation_strength` 与 `halation_first_sigma_um` 均支持 RGB 数组并可在 `halation_renormalize=true` 下输出干净全图猩红光晕；（3）`800T` 绑定 `kodak_portra_endura`（`black_correction=false`）使暗部发灰（`p05 = 14–17`），而 `500T / 200T` 绑定 `kodak_2383` 暗部压得偏硬，用户目视偏好三款 `T` 卷统一使用 `Endura + black_correction=true` 保留暗部细节。
* **决策**：
  1. **W1 白平衡分治策略（新增 `stock_raw_wb_overrides`）**：保持全局 `raw_decode.wb_mode = "as_shot"`（保护其余 24 款日光/黑白/反转片，因白天真实光源横跨 `3000K–10000K` 且 `negs` 无逐帧扫描校色，锁 `5500K` 会色温乱跳）；仅将 `cinestill_800t`、`kodak_vision3_500t`、`kodak_vision3_200t` 默认设为 `mode: "tungsten"`（显式滤镜仍优先于默认值）。
  2. **`CineStill 800T` 原生纯红光晕（`red_rich`）**：锁定 `scatter_amount: 0.15`、`halation_amount: 1.0`、`halation_strength: [1.5, 0.12, 0.0]`、`halation_first_sigma_um: [200.0, 120.0, 65.0]`、`halation_renormalize: true`、`boost_ev: 0.0`（`renormalize=false` 会导致整图泛粉红已淘汰）；`500T / 200T` 严守 `halation_amount: 0.0` 忠实于防光晕碳层物理特性。
  3. **三款 `T` 卷统一 `kodak_portra_endura` + `black_correction=true (black_level=0.01)` + 保留 `CNR=65.0`**：`contact` 与 `print` 均生效 `black_correction=true`（保持接触表与成片一致；`contact` 仍归零 `CNR`）；`50D / 250D` 维持 `kodak_2383`。
  4. **`500T / 200T` `AE=OFF` `+0.25 EV` 偏移与乘法 `stock_base_gamma_factors = 1.15`（兼容 `ADR-037`）**：在 `modal_worker/pipeline.py` 新增 `stock_base_gamma_factors` 并与 `process_mode` 的 `gamma_factor` 相乘叠加（`normal=1.15`, `push_1=1.3225`, `push_2=1.495`）；`AE=OFF` 时 `500T/200T` 叠加 `+0.25 EV`（总 `1.10 EV`），`AE=ON` 时严格遵循 `ADR-037` 使用统一 `ae_prep_exposure_ev = +0.45 EV` 并跳过分卷偏移防过曝，同时保留 `tungsten` WB、`black_correction=true` 与 `base_gamma=1.15`；`800T` 维持 `prep=0.85 EV`（`AE=OFF`）与 `base_gamma=1.0`。
  5. **AI 顾问同步提示**：`ai_advisor.py` 的 `build_calibration_prompt_summary()` 从 `house_calibration.json` 动态注入 `Tungsten WB (2850K)` 说明（明确仅限夜景/室内混光，避开含多张傍晚/白天帧的混合卷），并保持 `len(sys_prompt) < 3500`（`ADR-032`）。
* **影响**：`house_calibration.json` 升级至 `0.15.0-stage2r-tungsten-calibrated`，`WORKER_VERSION = 0.11.0`；完整保留 `ADR-037` `AUTO METER` 与零放印提亮规则，其余 24 款胶卷参数零改动；同步部署 `modal_worker` 与 `mac-server` 后端容器。

## ADR-039：分装电影卷回收暗盒开盲盒彩蛋（Peel-to-Reveal）与原壳图鉴收藏
* **状态**：Accepted（2026-12-25） — _Note: peel geometry recalibrated by ADR-040_
* **背景**：散装分装的 35mm 电影卷与航空卷（`Vision3 50D/200T/250D/500T`、`Double-X 5222`、`Aerocolor IV 2460`）现实中常灌装于回收商业暗盒外贴分装标；冲洗后撕除贴纸露出干净原暗盒具有极强的开盲盒收藏感。
* **决策**：
  1. **零渲染计费、零残胶与动态限定壳池**：新增 Alembic `0009_cinema_donor_shells`（`rolls.donor_shell_*` 与无级联外键的永久收藏表 `shell_collection_records`）。预注册 **40 枚原壳图鉴**（复用现有 `19` 枚非分装商业暗盒 + `21` 枚限定绝版/经典暗盒，清单见 `docs/DONOR_SHELL_CATALOG_SPEC.md` 与 `scripts/specs/donor_shells.json`）。`discover_available_shell_ids()` 仅激活磁盘上已存在归一化文件的限定壳，确保未入库前零裂图、入库后零改代码自动激活。
  2. **ISO 精准对应 + `16%` `NON-DX MIX` 混装引擎与防刷卡**：`donor_shells.py` 按分装卷 ISO 加权抽取，保留 `16%` 跨 ISO 混装池（倾向反转片、停产经典与 `Kodachrome 64` 等博物馆级彩蛋）。同卷 `RE-ROLL` 改 EI/Push/AE 保持原壳不变；改换非分装卷清空卷绑定但保留永久图鉴记录；启动时幂等补发历史已显影分装卷。`RollSummary` 在撕标前严禁暴露 `donor_shell.shell_id`。
  3. **120fps 物理撕标台、贴纸翘角与收藏柜默认剥皮视图**：干燥箱保持分装卷外观，未撕标卷右上标签缘呈现微翘贴纸角；`CanisterPeelModal` 采用全站统一的底部抽屉语言（顶部凹槽下拉/点遮罩关闭、零 `DONE`/大字英文提示按钮、纯几何蚀刻滑轨与圆形重播图标），基于 `660×840` 实测 20° 椭圆曲率驱动动态 SVG 曲面纸背卷边与整高无缝裁切（静止零穿帮、无右上违和折角）；档案卡移除 DX 码区域并精简为单屏布局，展示基于 Wikipedia 核验的京华老宋体中文历史小志。Collector Shadowbox 默认以 `"shells"` 模式优先展示剥皮原壳（顶栏可一键切换回 `"labels"`）；Yearbook `EMULSIONS | OPTICS | SHELLS` 升级为全宽独立分段条，`SHELLS` 图鉴去除冗余 DX 行，未解锁槽位改用素面黑曜石轮廓光剪影杜绝剧透。
* **影响**：控制面新增 Alembic `0009`；`scripts/normalize_canisters.py` 新增 `--shells` / `--skip-missing` 模式；零修改 `modal_worker/`。

## ADR-040：全套 38 枚 35mm 暗盒比例重构、白底暗室无损抠图管线、彩蛋撕标曲面重标定与 8 枚绝版盲盒激活
* **状态**：Accepted（2026-12-26）
* **背景**：旧版暗盒素材为 `20°` 偏瘦长比例（`W/H = 0.503`），与真实 135 暗盒观感存在偏差；用户重新整理全套白底棚拍新素材（共 **38 张**：29 款现役胶卷 + 1 枚纯哑黑初始暗盒 `unexposed_black` + 8 枚绝版/限定盲盒原壳）。白底原图自带底部棚拍灰影，且 `HP5 Plus / FP4 / Delta 3200 / Velvia 100 / 业务 100 / Kodachrome 64` 等白标签外壁与纯白底极近，旧版暗底容差 Flood-Fill 会直接抠穿白标签并产生纸片白边与货架悬浮。
* **决策**：
  1. **分辨率自适应白底棚拍无损抠图与暗室融合管线（`scripts/normalize_canisters.py`）**：新增 `_matte_white_studio_canister()`，按宽度等比缩放阈值（兼容 `1790×2240` 与 `818×1024` 原图），基于顶/底黑盖锚定并拟合圆柱右壁直线形成 `[xl_safe, xr_safe]` 实心保护区，杜绝白标签渗漏或横缝；彻底剥离底部烘焙灰影；对轮廓过渡带执行白底 un-premultiply 反解与暖炭暗室边缘包裹（`#12100E`）+ 极轻柱面侧缘暗角衰减消除纸片感；为纯哑黑 `unexposed_black` 追加中高光微提保证深黑货架轮廓立体清晰。全量 38 枚统一对齐 `660×840` 画布、`y_bot = 807 px`（0px 底边差）、`body_h = 714–715 px`、`cx = 339.5–340.0 px`（`center_x_ratio = 0.515`）。
  2. **全端暗室光影、接触影与等比折角容器重校准**：`dry-cabinet.css` 水平光轴与阴影锚点移至 `51.4%`（接触 AO `78%`、投射影 `98%`、货架倒影 `96%` 严密贴底）；`shadowbox-archive.css` 调整 `scale(1.02)` 并新增等比 `shadowbox-thumb-frame`（`aspect-ratio: 660 / 840`），确保任意视口比例下未撕标折角提示严密贴合标签右上角；`film-stock-drawer.css` 底座阴影扩至 `60px` 并居中至 `51.2%`。
  3. **Peel-to-Reveal 彩蛋撕标曲面重标定与 8 枚盲盒壳激活**：基于新版 `Vision3` 四款 + `Double-X 5222` + `Aerocolor IV 2460` 实测重标定 `CanisterPeelModal.tsx`（`CYL_CX=340, CYL_RX=177, X_START=517, X_END=128`, `cylArcYTop: 213 + 32*sqrt(1-u²)`, `cylArcYBot: 717 + 49*sqrt(1-u²)`，匹配 `~13.5°` 新倾角）；`canister-peel.css` 更新 `.peel-corner-cue` / `.shadowbox-peel-cue`（`top: 27.0%–27.2%; right: 22.0%`）与 `.peel-spotlight-ring`（`64%`）。8 枚新原壳写入 `frontend/public/canisters/shells/` 后自动激活，可用原壳池升至 **`28 / 40`**（`12` 待补齐）。
  4. **静态资源缓存破坏（`?v=2`）**：`types/api.ts`、`donorShells.ts`、`donor_shells.py` 与 `.shell-silhouette-mask` 统一追加 `?v=2`，并修复 `CanisterCard.tsx` / `CanisterPeelModal.tsx` 的扩展名替换正则以兼容查询参数。
* **影响**：替换全部 30 枚现役暗盒并新增 8 枚盲盒限定壳（共 38 枚）；零数据库迁移；零修改 `modal_worker/`；须同步更新并重启 `mac-server` 统一容器。

---

### ADR-041：纯暗房处理管线重构、统一观片器 1:1 放大监看、独立冲印形态与 Immich 原生直跳
* **日期**：2026-12-26
* **状态**：已接受（已实现）
* **背景**：SFTP 上传 RAW → 服务器选片入库 → 24MP 成片自动 `inotify` 落入 Immich 相册的外部闭环已经成熟。原有独立 24MP 晾片室（`DryingRoomPanel` / `PrintLightboxModal`）、设备端直传、ZIP 打包下载和联系表导出功能与定位重叠；同时前端视图切换偏硬、状态角标（`24M` / `±` / `RE-DEV`）破坏暗房物理拟真感。
* **决策**：
  1. **纯暗房处理管线与功能精简**：彻底移除前端与后端的设备直传（`/api/v1/uploads/*`）、RAW ZIP 打包下载（`/api/v1/rolls/{id}/raw.zip`）以及用户侧 PrintFile 35-6B 联系表导出/同步（保留数据库历史 `upload_sessions` 表以遵循 ADR-009，保留 `ai_advisor.py::build_roll_color_contact_sheets` 仅供 AI Printer's Note）。
  2. **干燥箱 ↔ 收藏盒连续 Z 轴空间过渡**：以 `.home-spatial-stage` 保持两层同时挂载并通过 `scale` / `opacity` 连续切换；干燥箱独享算力/存储状态灯（顶栏微灯 + 底部可交互除湿底座 `dry-cabinet-plinth`），收藏盒彻底移除状态灯；支持双指缩放、顶栏居中微轨（`topbar-depth-track`）点击/横滑、干燥箱底座上滑及收藏盒顶框下拉。
  3. **统一观片器 1:1 24MP 监看层（`LoupeEnlargerInspectLayer`）**：砍掉独立 24MP 晾片室标签页，在 `FilmStripModal`（4× 光学观片器）内通过双击/双指张开自然下潜至 Z-4 1:1 监看层；完整继承 L0→L1→L2 渐进解码、3 槽轮播、`settledZoom` 布局尺寸重采样（禁用 `will-change: transform`，遵循 ADR-022/023）与 Clean Mode；支持 `FULL | PAPER | 35MM` 实时预览与单张按住放大（`HoldToEnlargeButton`）。
  4. **独立并存的个性化冲印形态与硬链接**：24MP 放大完成后仅自动为无边框主图（`FULL`）建立 `immich-prints/<roll_slug>/` 硬链接，不再自动预合成 `film35`；用户手动拨动 `PAPER` / `35MM` 独立同步开关后，在 `mac-server` 本地低优先级合成（$0 Modal 成本）并创建/移除独立的 `_paper.jpg` / `_35mm.jpg` POSIX 硬链接；`RE-ROLL` 与单张删除同步清理并重置开关。新增迁移 `0010_frame_immich_editions`（`print_paper_relpath`、`immich_paper_enabled`、`immich_35mm_enabled`）。
  5. **iOS Immich 原生应用直跳（Tier 1 + Tier 2）**：规避 iOS Standalone PWA 拦截 Universal Link 的问题，统一采用 `immich://` 自定义协议；后端新增 `ImmichLinkResolver`（Tier 1 `IMMICH_ALBUM_ID` 保底返回 `immich://album?id=...`，Tier 2 可选只读 `IMMICH_API_URL` / `IMMICH_API_KEY` 预解析精确 `immich://asset?id=...`，120s TTL 缓存与超时降级）；前端在 `useEffect` 中预取并在开启形态 6s 后静默复检一次以匹配 `inotify` 防抖，始终渲染零 `await` 同步 `<a href={assetUrl || albumUrl}>`。
  6. **零文字暗房物理状态编码**：移除 `.punch-24m`、`±` 及观片器状态文字；干燥箱暗盒采用 6 态物理层板金属嵌条（空 / 潜影微点 / 进行中无前缀比例条 / 已冲样 / 部分成片银条+脏帧琥珀尖点 / 全完成或已清底）；PrintFile 底片袋保留 4 角裁切准星、左下 3.5px 琥珀蜡点及右下几何形态微标；观片器镜筒 12 点钟位置嵌入微型光学宝石灯，6×6 缩略导航同步区分已成片与待重放大状态。
* **影响**：涉及数据库迁移 `0010_frame_immich_editions`、后端路由/存储/队列/推送与前端视图/样式/E2E 全链路；零修改 `modal_worker/`；部署时需同步执行 Alembic 迁移并在 `.env` 中按需配置 `IMMICH_ALBUM_ID` 等可选只读变量。

---

### ADR-042：Immich v3.3.6 展墙深度联动（防抖扫库与退版清理、多版本自动堆叠、层级标签与受控暗房注记）
* **日期**：2026-12-26
* **状态**：已接受（已实现） — _Note: E-6 process tag bug fixed by ADR-045_
* **背景**：经对 `mac-server` 线上 `immich_server:v3.3.6` 源码与数据库元数据实测，发现三大痛点：（1）新成片/装裱版落盘依赖外部库 `inotify` 或 6h 定时扫描，观片器直跳存在等待，且取消装裱/删帧/删卷后共享相册可能残留离线卡片；（2）同一帧同时开启 `PAPER` / `35MM` 装裱版后，本人时间轴出现 2~3 张并排刷屏；（3）仅靠 `ImageDescription` 无法在 Immich 侧边栏跨卷按胶片/工艺聚合浏览。用户同时明确当前不将 Immich 暴露至公网，因此暂不纳入外部免登录分享链接（原方案 #7）。
* **决策**：
  1. **精确 15 项最小权限模型（零删库/删图风险）**：基于 `v3.3.6` 服务层校验实测，锁定最小权限集合：`asset.read`、`asset.update`、`asset.share`、`album.read`、`albumAsset.create`、`albumAsset.delete`、`library.read`、`library.update`、`stack.create`、`stack.read`、`stack.update`、`stack.delete`、`tag.create`、`tag.read`、`tag.asset`。所有写操作均位于 `ImmichSyncService` 异步后台队列中，遇 `403` 或网络抖动温和降级，绝不阻塞暗房主链路。
  2. **防抖增量扫库与无裂图相册同步**：`1.5s` 合并窗口触发 `POST /api/libraries/{id}/scan`（支持 `IMMICH_LIBRARY_ID` 或按 `IMMICH_EXTERNAL_MOUNT_PREFIX` 自动发现），退避轮询 `[1, 2, 3, 5, 8]s` 反查 `asset_id` 并立即回填 `ImmichLinkResolver` 共享缓存；前端开启装裱版后的静默复查提速为 `1.5s + 4.5s`。成片落盘幂等加入共享相册（`IMMICH_ALBUM_INCLUDE_EDITIONS=true`）；退版、换卷重印清理旧文件、删帧及删卷时先调用 `DELETE /api/albums/{id}/assets` 立即移除，再触发扫库。
  3. **多版本自动堆叠与共享相册边界**：实测 `v3.3.6` `StackAccess.checkOwnerAccess` 仅允许 Stack 拥有者展开堆叠。当同帧存在 `>= 2` 个已索引版本且 `IMMICH_STACK_EDITIONS=true` 时，以全出血母版为 `assetIds[0]`（`primaryAssetId`）自动创建/维护 Stack，保持本人时间轴清爽折叠；而共享相册内家人仍可平铺看到并直接下载手动开启的精选装裱版。退版至单张时自动解散 Stack。
  4. **层级标签体系与非破坏性暗房注记**：自动创建并挂载 `FilmLab/Stock/{胶片全称}`、`FilmLab/Process/{C-41|ECN-2|E-6|B&W}`、`FilmLab/Roll/{胶卷标题}`、`FilmLab/Edition/{Master|Paper|35mm}`；改卷名时自动解绑旧卷标并挂新标。暗房注记固定以 `Film Lab ·` 开头，写入前先读取 `GET /api/assets/{id}`，仅在原描述为空或以 `Film Lab ·` 开头时更新，**绝不覆盖用户手写故事文案**。
  5. **诊断与历史回填接口**：新增 `GET /api/v1/system/immich-status`（实时检测连通性与 15 项权限完备度）及 `POST /api/v1/system/immich-backfill`（幂等回填历史成片），并在 `LabStatusPage` 提供紧凑运维卡片（符合 `ADR-003`）。暗房主界面零额外角标或按钮污染。
  6. **实测补丁（`film_lab_prints` 可写挂载与 `.xmp` 伴随文件生命周期）**：线上实测发现 Immich `v3.3.6` 每次通过 API 修改标签或描述后都会无条件触发 `SidecarWrite` 写入 `<file>.jpg.xmp`，原 `:ro` 挂载会导致写入失败并触发 `unlockProperties` 回滚清空标签与描述（无关闭开关）。因此仅将 `~/immich-server/docker-compose.yml` 中的 `film_lab_prints` 挂载放开为可写（`RawFiles` 仍保持严格 `:ro`），并在 `storage.py` 中对同底片重印保留匹配的 `.jpg.xmp`，对换卷/退版/删帧联动清理对应 `.jpg.xmp` 防止孤儿残留。
* **影响**：无数据库迁移、零修改 `modal_worker/`；`mac-server` 升级 API Key 权限并配置 `IMMICH_LIBRARY_ID` 后即可自动生效并执行历史 156 张成片回填。

---

### ADR-043：`FilmStockDrawer` 3D 暗盒标本托盘重构与新增 `Fujichrome Velvia 100` / `CineStill 50D`
* **日期**：2026-12-26（对应 Commit `3855b12` / `6ecde1e`）
* **状态**：Accepted（Active）
* **背景**：原 2D `film-tabs/` 机背方块标墙无法直观展示新版暗盒质感与物理比例，且用户希望补齐两款高频实拍胶卷：`Fujichrome Velvia 100`（E-6）与 `CineStill 50D`（C-41 去碳层电影日光卷）。
* **决策**：
  1. **`FilmStockDrawer` 重构为 3D 暗盒标本托盘**：直接复用现役 `660×840` / `160×204` 暗盒 RGBA 资产呈现立体陈列托盘，**正式退役 `frontend/public/film-tabs/` 与 `scripts/generate_film_tabs.py`**（由 `ADR-045` 完成文件清理）。
  2. **在编胶卷由 27 款扩充至 29 + 1 款**：新增 `fuji_velvia_100`（E-6 第 4 款，上游 `fujifilm_velvia_100`，并联动成为第 20 枚现役复用原壳）与 `cinestill_50d`（CINE 第 7 款，上游 `kodak_vision3_50d`，配 `kodak_portra_endura` 与红晕白名单）。
  3. **版本推进**：`house_calibration.json` 升至 **`0.16.0-velvia100-cinestill50d`**，`WORKER_VERSION` 升至 **`0.12.0`**。
* **影响**：`modal_worker`、`backend`、`frontend` 与 35mm 边框资产同步扩充至 29 款，选卷台视觉与干燥箱暗盒语言完全统一。

---

### ADR-044：120Hz WAAPI 速度继承弹簧物理引擎、零重排滚动与 24MP 3 槽连续轮播
* **日期**：2026-12-25 – 2026-12-26（对应 Commit `cd55b93` / `f9a1c79` / `0f67882` / `52fd9e7`）
* **状态**：Accepted（Active）
* **背景**：此前手势切层与 24MP 轮播在高速甩动和相邻预览帧挂载时偶发速度断层、闪帧或轻微布局重排。
* **决策**：
  1. **120Hz WAAPI 速度继承弹簧与零重排滚动**：统一由 `frontend/src/utils/motionPhysics.ts` 驱动基于手势末速度的 WAAPI 弹簧动效与光学落焦过渡，严格避免滚动/手势帧内触发 layout thrash 或 React `setState`。
  2. **24MP 3 槽连续轮播与持久 `L0/L1` 底图**：观片器与内嵌 1:1 监看层保持前/中/后 3 槽位连续挂载，`L0/L1` 低清底图在 peek 滑动槽位常驻不卸载，彻底消除滑动切图黑闪与白闪。
* **影响**：iPhone 高刷屏下干燥箱、观片器与 24MP 1:1 监看层实现全程丝滑无闪切换。

---

### ADR-045：顶层设计阶段性对齐——`shared/` SSOT、5 层正交文档、Service 收口与退役残留清理
* **日期**：2026-12-26
* **状态**：Accepted（Active）
* **背景**：多轮高频迭代后全面审查发现：29 款胶卷元数据在全仓手抄 10 处、40 枚盲盒壳双份手抄 1,810 行、同步与异步 `test-strip` 重复实现引发 `auto_exposure` 漂移、`immich_sync.py` 错写 `category == "slide"` 导致 4 款 E-6 反转片被静默错标为 `C-41`、`getStockMeta()` 默认回退下标漂移至 `fuji_velvia_100`；同时 `ADR-041` 退役功能在文档、后端空跑 GC、死 CSS 与历史静态资产中残留严重，多份文档口径冲突。
* **决策**：
  1. **建立 `shared/` 单一事实来源（SSOT）**：新增 `shared/stock_catalog.json`（29 款，含权威 `process_group`、`upstream_name`、`drawer_group`、`is_tungsten`、`is_respooled`）与 `shared/donor_shells_catalog.json`（40 枚原壳），由 `modal_worker`、`backend`（含 `Dockerfile` / `modal_worker/app.py` 打包）、`frontend`（Vite 直接 import）与 `FilmStockDrawer` 统一派生；新增 `scripts/validate_catalog_sync.py` 守卫 8 处一致性。
  2. **修复 3 处 P0 实锤 Bug**：
     * `immich_sync.py::stock_process_label` 改读 `stock_meta.process_group`，并在同步/回填时主动解绑冲突旧 `FilmLab/Process/*` 标签；
     * `frontend/src/types/api.ts::getStockMeta()` 改用显式 `DEFAULT_STOCK_META`（`kodak_portra_160`）替代魔法下标 `STOCK_CATALOG[3]`；
     * 抽离共享 `backend/app/services/test_strip.py`，同步路由与 `BackgroundJobManager` 共用 `plan_test_strip()`（强制透传 `roll.auto_exposure`）。
  3. **后端解耦与死残留清理**：新增 `backend/app/deps.py`、`vault_import.py`（`natural_sort_key`），`RenderQueue` 暴露公开 `render_slot()` / `border_slot()`，统一 `storage.collect_active_immich_filenames()`、`dng_validator` 单套 `BinaryIO` TIFF 解析器 + `estimate_as_shot_kelvin_from_file()` 与 `immich_client.build_external_asset_path()`；保留 `upload_sessions` 历史表（遵 `ADR-009`）但停止启动建 `tmp_uploads/` 与每小时空跑 `cleanup_orphan_uploads`；删除 `frontend/public/film-tabs/`、`generate_film_tabs.py`、8 个未用 `rangefinder`/`loupe` PWA 图标、`LabStatusPage` 历史图标预览与 `base.css` 487 行确认零引用死 CSS，重命名 `test-strip-and-bracket.css`。
  4. **5 层正交文档体系重构**：确立 `agent.md`（手册）→ `docs/PRD.md`（现行唯一规格/契约）→ `docs/DECISIONS.md`（不可变历史账本 + 状态索引）→ 专题活文档（含新建 `docs/ROADMAP.md` 承接 Stage 3A 前端大组件拆解蓝图）→ `docs/archive/`（只读归档 `SESSION_HANDOFF_STAGE2E`、`STAGE_2D7_SPEC`、`NEW_CANISTERS_REF_2020_PLUS`）。
  5. **产品控制口径与 Git 纪律对齐**：顶层文档收敛为「4 项前端物理决策（胶卷 / EI / PUSH / EV）+ 卷级 `AUTO METER`」，将 `BPM`/`WB` 明确为引擎底层保留兼容能力；Git 统一为「验证后本地 Conventional Commits 提交，未经用户明确确认不自动 `git push`」。
* **影响**：彻底消除 SSOT 漂移与静默错标 Bug，`donor_shells.py` 减至 389 行、`donorShells.ts` 减至 151 行、`base.css` 减 487 行，文档体系与现行代码 100% 对齐。

---

### ADR-046：Stage 3A — 前端 5 个暗房拟物 UI 原语统一与 5 大单文件拆解
* **日期**：2026-12-26
* **状态**：Accepted（Active）
* **背景**：经历多轮迭代后，前端抽屉顶栏、分段滑块开关与筛选药丸条在 `RAW LIBRARY`、`FilmStockDrawer`、`base.css` 等处存在 2–3 套平行实现；同时 `FilmStripModal.tsx`、`demoApi.ts`、`RollWorkspacePage.tsx`、`RollsListPage.tsx` 与 `ServerVaultDrawer.tsx` 膨胀至 1,027–2,144 行，维护与回归成本高。
* **决策**：
  1. **以 `RAW LIBRARY` 阳极氧化黑铬拟物语言为唯一基准，建立 `frontend/src/components/ui/` + `styles/ui-primitives.css`**：提炼 `TactileIconButton`、`SegmentedSwitch`（默认 `role="group"`，`ServerVaultDrawer` 显式传 `role="tablist"`）、`ChipStrip`（`data-no-drawer-drag`）、`DrawerHeader`（保留 `.drawer-handle-bar` 20px 胶囊与 `.drawer-head-bar`，零 `h1`）与 `StickySectionHeader`（`frosted` / `cabinet` 双变体），删除 `server-vault.css`、`film-stock-drawer.css`、`base.css` 中被取代的重复 CSS。
  2. **按 `ADR-003` 保持干燥箱克制**：`ChipStrip` 仅收口 `ServerVaultDrawer` 与 `FilmStockDrawer` 现有筛选条，不在 `RollsListPage` 新增顶部年份/机型筛选条。
  3. **分波次拆解 5 个超大单文件**（零改动 `backend/` 与 `modal_worker/`）：`demoApi.ts`（2,055 → 1,175 + `api/demo/*`）、`ServerVaultDrawer.tsx`（1,027 → 561 + `components/vault/*`）、`RollsListPage.tsx`（1,140 → 497 + `useDryCabinetParallax` + `components/cabinet/*`）、`RollWorkspacePage.tsx`（1,281 → 702 + `useRollBackgroundTasks` + `RollWorkspaceHeader` + `RollWorkspaceDrawers`）及 `FilmStripModal.tsx`（2,144 → 769 + `components/loupe/*`）；120Hz rAF 双层同步与远距条带虚拟化（`|sIdx - stripIndex| > 1` 零 `<img>`）100% 保留。
* **影响**：前端重复 CSS 净减 400+ 行（打包 CSS `172.16 → 169.79 kB`），5 个核心大文件职责清晰且全部通过 `typecheck`、`build`、12/12 Playwright E2E 与 `402×874 @ 2×` 视觉回归检查。

---

### ADR-047：SSOT 参数化 35mm 齿孔与边字引擎（全面统一 Level 1 / Loupe / 24MP 预览 / 后端导出）
* **日期**：2026-12-26
* **状态**：Accepted（Active）
* **背景**：此前项目存在 4 套互不联通的 35mm 边框实现（Level 1 极简 SVG、Level 2 Loupe 扁平 KS SVG + HTML 文本、Z-4 24MP 静态 `760×700` `negs` WebP 叠加、以及生产 Rust `film35` / 回退 Pillow 拉伸 8.3× 合成）。全面评审证实 `noahhaasis/negs` 的 35mm 静态边条系克隆自同一张 Konica VX 10 扫描图：全部品牌共用相同 Barlow Condensed 字体、相同 Konica DX 条码与相同灰尘划痕，写死 `12 / ▶12A` 帧号，且 `cinestill_50d` 错误映射到 `kodak_vision3_50d` 导致 BH 电影孔与 `5203` Keykode 穿帮。
* **决策**：
  1. **局部覆写 `ADR-013/014/019/022` 的 35mm 边条层（`negs` 核心光谱渲染引擎与官方胶卷档案 100% 不动）**：建立唯一数据源 `shared/film_rebate_specs.json` 并随仓库/镜像打包 3 款 SIL OFL 开源字体至 `shared/fonts/rebate/` 与 `frontend/public/fonts/rebate/`（`Montserrat-SemiBold.otf`、`LiberationSans-Bold.ttf`、`SourceCodePro-Semibold.otf`）。
  2. **极致物理考据与双标准齿孔**：
     * **KS-1870（静照卷 + 全系 CineStill）**：`1.98 × 2.80 mm` 圆角 `0.50 mm`、步距 `4.75 mm`；
     * **BH-1866（SMPTE 93：Vision3 50D/250D/200T/500T + Eastman Double-X 5222）**：横向片带左右直边、上下外凸圆弧（`1.854 × 2.794 mm`），上沿留空（光学声轨位），仅下沿印 **5×7 LED 圆形点阵 Keykode**（每帧 `+08` 半英尺真实递增）+ 竖条光学条码 + 4-perf 同步圆点；
     * 修复 `cinestill_50d` 为 KS 孔 + 无假条码 `CINESTILL 50D`；`kodak_aerocolor_iv_2460` 按真实航空大片分装保留空白无码片边；E-6 反转片采用 `#09090A` 高密度黑底与清透浅象牙/冷白字；黑白区分 Ilford 无箭头 grotesque、Kodak 带乳剂代号与 Fuji 宽体 `▷`；C-41 依据真实 6 位 DX 产品 ID 与动态帧号算法生成品牌专属双轨 DX 条码。
  3. **三端视觉 1:1 统一与实拍扫描微尘光学质感**：前端新增 `frontend/src/components/film/` 同构 SVG 渲染核，同时驱动 Level 1 `PrintFileSleeveView`（KS/BH 微缩齿孔）、Level 2 `IsoFilmStripSvg`（自然连续长卷间距，零 `<mask>`）与 Z-4 `FilmFrameBorderOverlay`（5.5×–8× 无损锐利）；后端新增纯 Pillow 原生 24MP 合成器 `backend/app/services/border_35mm.py`（仅模糊窄边带保持高性能），叠加 D50 透光微倒角孔壁、片门微圆角、光学潜影高斯晕染与每帧确定性随机微尘。
  4. **彻底退役冗余链路**：删除 `frontend/public/borders/35mm/`、`scripts/sync_negs_borders.py`、`backend/film35_cli/` 及 `backend/Dockerfile` 中的 Rust `film35-builder` 阶段，并在 `scripts/validate_catalog_sync.py` 强制校验 SSOT 与字体同步。
* **影响**：彻底消除 Loupe 与 24MP 割裂及 `negs` Konica 模板失真，实现「Loupe 所看 = 24MP 所预览 = Immich 所导出」，且显著精简 Docker 镜像构建体积与耗时。

### ADR-047 v2 实拍校准升级（2026-12-26）：双层家族模板与 4 卷灯箱实拍锚点

* **背景**：ADR-047 v1 完成后，通过与公开实拍底片扫描图、Kodak © 2026 官方 Keykode 规范 PDF 以及用户提供的 4 卷灯箱实拍锚点（**Fujifilm Provia 100F**、**Kodak UltraMax 400**、**Kodak Vision3 5207 (2024)**、**Kodak Vision3 5219 (2022)**）逐项比对，确认 v1 存在 7 处关键仿真偏差（断开式 DX 码、富士 E-6 误带 DX 码且偏白、柯达 C-41 字宽压扁且缺下置细箭头、电影卷粗点阵与错误前缀、伊尔福顶边误印帧号、字体字重偏肥、齿孔阴影过重）。
* **决策**：
  1. **双层 SSOT Schema v2.0.0（`shared/film_rebate_specs.json`）**：顶层固化 12 套家族 `templates`（封装齿孔型、字族与三级字重/字高比例、DX 码形态、箭头几何、顶字周期/奇偶交替、64 孔电影节律），`stocks`（29 款 + `unexposed_black`）仅声明 `template` + `overrides` + `calibration_tier`（`tier1_user_anchor` / `tier2_public_photo` / `tier3_family_inferred`）+ `calibration_anchor`。
  2. **真实物理规律落地**：
     - 补齐 SIL OFL 轻/中字重（`LiberationSans-Regular.ttf`、`Montserrat-Medium.otf`、`SourceCodePro-Regular.otf` / `Medium.otf`）；
     - 全面改为 ISO 1007 **顶部时钟横梁连体梳状 DX 码**（仅对真实带 DX 的家族启用；富士 E-6、CineStill、Phoenix、Aerocolor 保持无 DX 洁净底边）；
     - 富士 E-6：暖琥珀橙 `#E89E42` on `#070708`、`FUJI  RDPIII` / `RDPIII-003`（ASCII + 矢量/像素上下横线实现无缺字风险的带杠罗马数字 `Ⅲ`）四帧周期交替、右对齐大号整帧号、底边 `₃₆ ▷ 10A` 细线空心长五边形箭头；
     - 柯达 C-41：正常字宽 Regular 无衬线、奇偶帧交替顶字（`KODAK  GC 400` ↔ `GC 400  KODAK`）、半帧号正下方极细水平箭头；
     - 柯达电影卷（Vision3 / 5222）：修正官方前缀（`ER/EN/EQ/EJ/KE`），废弃 `dot_matrix_5x7` 改用光学锐利 `SourceCodePro`，Loupe 与 24MP 单帧严格同源切片 **64 孔（8 格 = 304mm = 1 英尺）连续物理时间轴**（大号 Keykode + 零帧圆点 `•` + 跨槽 USS-128 条码 + `EASTMAN` 批次小字 + 半英尺 `+32` + 4 孔短横线 `—` + Match Check Symbols `▽ # * $ [ ↑`）；
     - 伊尔福黑白：顶边不印帧号，保留 `SAFETY` 与方正数字 + 紧凑梳状 DX 码；
     - 柔化齿孔倒角外阴影与微尘密度。
  3. **可持续升级入口**：`backend/app/services/border.py` 自动比对 `max(master.mtime, film_rebate_specs.mtime)` 触发缓存刷新；新增 `scripts/render_rebate_qc.py` 支持任意新实拍图一键生成“实拍 vs 渲染”1:1 对比板；`scripts/validate_catalog_sync.py` 强化 v2 schema、模板引用、字体同步与关键物理不变量校验。
* **约束**：仍严格保持 `modal_worker/` 核心光谱引擎纯净、前端零 `<mask>` / 零缩放态 `will-change`、后端纯 Pillow 零 NumPy 依赖。

### ADR-047 v2.1 微距校订升级（2026-12-27）：开放零电影字体、SMPTE 93 齿孔散射与按卷动态年份批次

* **背景**：对 4 卷灯箱 3024×4032 原始微距照片与 SMPTE 93 标准进行 3× 复核后，发现三处仿真可显著提升的细节：(1) `SourceCodePro` 属编程等宽体，将数字 `0` 渲染为中心带圆点（真实底片均为纯净开放 `0`），且 15 款开源字体实测表明 `EJ/EN` 主 Keykode 行更接近带 45° 微切角、斜线平滑的 `ChakraPetch`，而小号 `EASTMAN` / `+32` 行呈 `5×7` 实心像素块感；(2) BH-1866 电影齿孔原 `arc_sagitta_mm=0.28` 偏平，且前后端口洞缺少灯箱 D50 向外光散射晕影；(3) `EASTMAN` 批次号与年份此前写死在 JSON（如固定 `2024`），未随不同卷与拍摄时间变化。
* **决策**：
  1. **退场 `SourceCodePro`，引入 `ChakraPetch-{Medium,SemiBold}.ttf`（SIL OFL 1.1）+ `5×7` 实心像素小字表**：双端（`shared/fonts/rebate/` 与 `frontend/public/fonts/rebate/`）精简同步为 **6 枚开放零字体**（`Montserrat` / `LiberationSans` / `ChakraPetch`）；`EJ/EN` 大字主 Keykode 行使用 `ChakraPetch-SemiBold`（开放 `0`、`1` 无底衬线、平滑斜杠 `7/4/N`），Match Check 符号（`▽ # * $ [ ↑`）原生覆盖于 `ChakraPetch-Medium`（零豆腐块）；`EASTMAN` 乳剂信息与 `+32` 半尺号使用 SSOT `shared/film_rebate_specs.json` 中的 `keykode_pixel_glyphs_5x7` 实心融合像素表（后端按行合并矩形，前端单条 `<path>` 渲染，零额外 DOM）。
  2. **严格 SMPTE 93 BH-1866 几何与 D50 齿孔光散射**：`geometry.bh.arc_sagitta_mm` 由 `0.28` 校订为严格理论值 **`0.352`**（$R = 1.397\text{ mm}$），`PrintFileSleeveView.tsx` 移除硬编码统一继承 SSOT；后端 `_build_perforation_stamp` 移除暗色外阴影圈，改为双层暖白 D50 向外散射晕影；前端 `PerforationPatternDefs` 在 `<pattern>` 内使用 3 层低透明同心描边模拟外散射（严守零 `<filter>` / 零 `<mask>` / 零 `<clipPath>` 红线）。
  3. **按卷确定性派生 Keykode 序列号与实拍年份**：前后端同构实现 `resolve_cinema_roll_identity` / `resolveCinemaRollIdentity`——同一 `(stock_id, roll_id)` 经 `FNV-1a + mulberry32` 派生全卷一致且跨卷唯一的批次号、Keykode 前缀、起算尺数、乳剂号、卷段号、分切条号与边字机号；制造年份直接取底片真实拍摄时间 `captured_at` 的年份（缺省回退 `roll.created_at`，Vision3 下限保护 `2008`、Double-X 5222 下限 `1990`）；后端 `frames.py` / `render_queue.py` / `border.py` 与前端 `IsoFilmStripSvg` / `FilmFrameBorderOverlay` / `LoupeEnlargerInspectLayer` 全链路透传。
  4. **开放零防回归护栏**：`scripts/validate_catalog_sync.py` 强制校验 6 字体同步、禁止 `SourceCodePro*` 残留、`bh.arc_sagitta_mm` 区间与 `5×7` `"0"` 内部全空；`backend/tests/test_border_35mm.py` 新增 64px `"0"` 中心 5×5 像素全 `0` 断言、Match Check 符号覆盖断言与跨卷动态序列号/实拍年份单测。

---

### ADR-047 v2.2 富士像素点阵边字与 ISO 1007 排布校准（2026-12-27）

* **背景**：补充高分辨率 **FUJI RDPⅢ（Provia 100F）** 第 6 格（`RDPⅢ-041`）与第 32 格（`FUJI  RDPⅢ`）实拍细节图，按 `4.75 mm` 齿孔节距完成 `22.2 px/mm` 微距比对后确认：富士南足柄 35mm 产线的边字、角标与空心五边形箭头均为工厂 LED 潜影像素点阵（整格号高 `1.62 mm` 粗体双像素、品名高 `0.94 mm` 细宽点阵且含带悬挑衬线的独立 `Ⅲ` 字形、五边形箭头 `2.52×1.14 mm` 斜边呈像素阶梯），且富士与柯达民用卷的连续片条物理读序均为 ISO 1007 左→右 **`N → NA → N+1`**（原代码 `NA` 在左、`N` 在右为倒序）。
* **决策**：
  1. **富士全系 13 款（`fuji_e6` / `fuji_c41_still` / `fuji_bw_still`）升级为纯 SSOT Pixel-LED 引擎**：在 `shared/film_rebate_specs.json` 新增 `fuji_led_thin_7r`（7 行变宽，含独立 `Ⅲ` 字形与开放 `0`）、`fuji_led_bold_10r`（10 行粗体，开放 `0`）与 `fuji_led_arrow_22x11`（11×22 对称阶梯五边形箭头）；`fuji_e6` 文本色微调至 `[242, 162, 54]`；移除前端手工叠加的 `RDPIII` 矩形横杠逻辑。
  2. **退场 `Montserrat`（内置边字字体 6 → 4 枚）**：同步删除 `shared/fonts/rebate/` 与 `frontend/public/fonts/rebate/` 下的 `Montserrat-{Medium,SemiBold}.otf` 及 `tokens.css` 中的 `RebateFuji` `@font-face`，仅保留 `LiberationSans` 与 `ChakraPetch` 4 枚字体；更新 `validate_catalog_sync.py` 强制禁止 `SourceCodePro*` 与 `Montserrat*` 残留。
  3. **富士周期乳剂批号按卷动态派生**：前后端同构升级 `resolve_top_text` / `resolveTopText`，当 `top_alt_text` 命中 `-\d{3}` 结尾且传入 `roll_seed` 时，经 `FNV-1a + mulberry32`（种子 `FUJI_ROLL:{stock_id}:{roll_seed}`）确定性派生 `001..099` 批号；未传时回落 SSOT 锚点默认值 `RDPIII-003`。
  4. **ISO 1007 左→右 `N → NA` 排布校准（富士全系 + 柯达民用卷/CineStill）**：富士整格号居中 `x=8.0 mm`、顶部品名居中 `x=27.0 mm`、底部 `36 ▷ NA` 左起 `x=22.3 mm`，`fuji_dx` 梳齿条码重排至 `x=11.2..20.8 mm` 与跨缝 `31.4..37.6 + 0.4..4.8 mm`；柯达民用卷与 CineStill 整格号居中 `x=7.5 mm`、品名/半格号居中 `x=26.5 mm`（含 `kodak_under_arrow`），`kodak_dx` 梳齿条码重排至 `x=10.6..23.8 mm` 与跨缝 `29.4..37.6 + 0.4..4.8 mm`。

---

### ADR-048：Stage 3C — 胶卷扩容（29 → 39 款）与盲盒原壳扩至 `49 / 50`
* **日期**：2026-12-26
* **状态**：Accepted（Active）
* **背景**：在 `ADR-045/046/047` 落地后，用户提供新版白棚拍全量暗盒原图（59 张），并确认将「可渲染胶卷」筛选口径由 2020+ 在产扩展至 **2010+ 停产的历史热门经典卷**（排除冷门/个性化特殊卷与上游 `approximate: true` 近似模型）。
* **决策**：
  1. **可用胶卷扩充至 39 款（`+10` 款高可信官方手册/原生实测卷）**：
     - Kodak C-41（`+3`）：`kodak_kodacolor_100`、`kodak_portra_400nc`、`kodak_portra_400vc`；
     - Fujifilm C-41（`+3`）：`fuji_reala_ace`（日本官方手册 `013Ai158A`）、`fuji_pro_160ns`、`fuji_superia_1600`；
     - Fujifilm E-6（`+3`）：`fuji_astia_100f`、`fuji_provia_400x`（由原盲盒壳转正）、`fuji_velvia_100f`；
     - Kodak K-14（`+1`）：`kodak_kodachrome_64`（原生实测，由原盲盒壳转正，归入 `E-6` 抽屉并独立标识 `K-14` 工艺徽章与 `K-14 LOCK` 金属锁板，走 `SCAN_FILM` D50 灯箱与 `FilmLab/Process/K-14` 标签）。
     - 排除 `fuji_superia_200`（`approx=True`）、`lomo_color_100/400/800`（近似/无上游 Profile）、`lomo_metropolis`、`lomo_turquoise`、`fuji_eterna_*` 与 `fuji_sensia_*`；`kodak_verita_200d` 待日后提供原图后再入库。
  2. **物理标定基线（`house_calibration.json = 0.17.0-stage3c-39stocks` · `WORKER_VERSION = 0.13.0`）**：
     - 3 款新增富士 C-41 统一配对 `fujifilm_crystal_archive_typeii` + `AE=OFF` 下 `+0.15 EV` 防沉补偿（`AE=ON` 维持全库统一 `+0.45 EV`）；
     - 3 款新增柯达 C-41 配对 `kodak_portra_endura`；
     - 全 10 款沿用 `negs` `grain.toml` 官方手册 RMS（`3.0–11.0`）、全局 `scatter_amount = 0.30` / `halation_amount = 0.0`、`print CNR = 0.0` 与日光 `as_shot` WB。
  3. **35mm 边字 SSOT 同步（`shared/film_rebate_specs.json` v2.0.0）**：全部 10 款按家族模板接入（3 款富士 E-6 严格无 DX 条码；`Kodachrome 64` 复用 `kodak_e6_slide`；6 款 C-41 接入对应品牌梳状 DX 码），标注 `tier3_family_inferred`。
  4. **盲盒回收原壳池扩至 `50` 枚（`49 / 50` 已上线）**：将 `fuji_astia_100f`、`fuji_provia_400x`、`kodak_kodachrome_64` 转为现役复用（`is_bonus_asset: false`），并把其余 7 款新正卷并入现役复用池（共 `30` 枚复用壳）；新增 `lomo_color_100/400/800` 为盲盒限定壳（共 `20` 枚限定壳，现上线 `19 / 20`，仅剩 `konica_centuria_200` 休眠）。
* **影响**：全库物理光谱胶卷达 `39` 款、盲盒回收原壳图鉴达 `49 / 50`，完整通过 SSOT 校验、Backend/Worker 测试与前端 E2E。

---

### ADR-049：Local-First Apple Silicon Darkroom PWA（Milestone 1 基础设施落地）
* **日期**：2026-12-27
* **状态**：Accepted（Active）
* **背景**：`mac-server`（2011 款 Intel i5-2415M、2C/4T、8GB RAM）存在明显本地计算瓶颈，Modal Serverless GPU 存在冷启动与上下行耗时；而用户主力终端为 iPhone 17 Pro / iPad Pro。为在不开发原生 iOS App 的前提下最大化利用本地算力与支持弱网/离线暗房审片，确立 **Local-First PWA** 路线，并先完成 Milestone 0 可行性探针。
* **Milestone 0 验证结论（固定 `NEGS_COMMIT = 91bf26d8`）**：
  1. 既有 pinned commit `91bf26d8` 已内置 `crates/spektrafilm-wasm`（单线程 WASM + WebGPU，**无需** `SharedArrayBuffer` 或 COOP/COEP），无需升级 `NEGS_COMMIT`。
  2. Engine Pack 实测体积约 `21.1 MiB` raw / **`~8.1 MiB` gzipped**（含 `spektrafilm_wasm_bg.wasm` `2.8 MiB` gz、39 胶卷 + 4 相纸 JSON `644 KiB` gz、默认光谱 LUT `4.56 MiB` gz 及 filter 资源）。
  3. 4 款代表卷（`portra_400` / `velvia_50` / `cinestill_800t` / `trix_400`）对齐 `house_calibration.json v0.17.0` 实测：CPU WASM（`grain=off`）`MEAN_DIFF = 0.0000`、`PSNR = 101–107 dB`；WebGPU（`grain=off`）`MEAN_DIFF ≤ 0.1449`、`P99 ≤ 1`、`PSNR = 56.5–94.9 dB`。
  4. **Path A（`mac-server` 后台提取 1200px 16-bit Linear Proxy）** 内存峰值仅 `72–98 MiB` 且连续 36 帧零泄漏（相比 Path B WASM 直解 24MP DNG 的 `635–638 MiB` 低 `8.4×`）。M2 实现时严禁透传 `io.photo_long_side_px`，并由 JS 前置执行 `3×3` CAT02 WB 矩阵。
* **决策（Milestone 1 已落地）**：
  1. **后端零拷贝与同步控制面**：`backend/app/routers/frames.py` 全面切换 `FileResponse`（保留队列态 `Cache-Control: private, no-store` 防脏读）；`main.py` 对 `assets/canisters/fonts/icons/engine` 启用 `immutable` 长缓存，入口壳/SW 保持 `no-cache`；新增 `GET /api/v1/rolls/{roll_id}/offline-manifest` 与 `POST /api/v1/sync/batch`（支持重命名、选片、调参及可选本地渲染 1200px JPEG 回写校验 `<= 4 MiB` + SOI，以及显式确认后的 `queue_24mp_frame_ids` 派发）。
  2. **Push + 分层安全缓存 SW（`frontend/public/sw.js`）**：完整保留 `push` / `notificationclick` / `filmlab-nav-v1`；新增 `filmlab-static-v1`、`filmlab-media-v1`（≤1500）、`filmlab-print-v1`（≤8），严格拦截 `no-store` 响应与动态 API 路径，提供 `MessageChannel` 缓存管理接口。
  3. **IndexedDB + OPFS 本地仓与显式 UI**：新增 `offlineDb.ts`（SWR 快照、装袋记录、幂等折叠 Outbox）、`opfsStore.ts`（能力探测与持久化配额请求）、`offlineManager.ts`；新增全暗房蚀刻 **`CLOUD`**（空心云朵）/ **`LOCAL`**（本地存储）状态徽章（覆盖 `TopBar`、`CanisterCard`、`RollWorkspaceHeader`、`OfflineLabHydrator`），在 `ModalStatusDrawer` 内置 `OfflineLabHydrator` 并开放两个用户开关（联网自动加载基础数据包、联网自动缓存卷图像数据，默认均关闭）；新增 `OfflineSyncDock` 显式分离 `$0` 元数据/本地预览同步与需用户确认的 Modal `24M` 放大派发。
* **约束**：严禁修改 `modal_worker/__init__.py` 中 `NEGS_COMMIT`；严禁缓存 `no-store` 响应；严禁在网络恢复时自动触发付费云端渲染；全屏抽屉继续使用 `--app-vh`。

#### Milestone 2 已落地（2026-12-27）：Path A 线性代理 + 前端 `negs-wasm` 本地暗房
* **ADR-001 窄口径修订**：保持 `backend/app/` 对 `tifffile` / `spektrafilm` 绝对禁用，并禁止在任何主进程模块导入 `rawpy`；仅允许在 `backend/app/services/linear_proxy.py` 函数体内延迟导入 `rawpy`，且严格通过 `os.nice(19)` 独立子进程（`max_concurrent=1`）提取半分辨率 1200px 线性代理，由 `test_backend_redline_ast_audits` AST 守卫强制锁定。
* **后端 `FLP1` 线性代理管线**：
  1. **Schema & 迁移**：`Frame` 新增 `linear_proxy_relpath` 与 `as_shot_kelvin`（`0011_frame_linear_proxy.py`），`rolls/<slug>/proxy/` 存储 gzip 压缩 32B 头 `FLP1`（`uint16 LE` 线性 sRGB + `as_shot_kelvin` + 单色标志）。
  2. **接口与生命周期**：新增 `GET /api/v1/frames/{frame_id}/linear-proxy?v={gen}`（`FileResponse` 零拷贝 + `immutable`）、`POST /api/v1/rolls/{roll_id}/prepare-offline-proxies`；`offline-manifest` 实时统计代理体积与 `has_linear_proxies`；`vault` 导入与服务启动自动低优先级入队补齐；删帧同步清理代理文件。
* **Engine Pack 与本地渲染引擎（零仓库膨胀）**：
  1. **构建脚本**：新增 `scripts/build_wasm_engine_pack.sh` 按 pinned `NEGS_COMMIT = 91bf26d8` 与 SSOT 目录生成 42 份唯一 Profile + 默认光谱 LUT + 滤镜库 + `house_calibration.json` + `engine-manifest.json` 至 `frontend/public/engine/`（产物全部 `.gitignore`）。
  2. **前端引擎（`frontend/src/engine/`）**：新增 `whiteBalance.ts`（精确移植 `CAT02` / `ACES` 线性 sRGB 矩阵与 Mired 偏移）、`flpCodec.ts`（`DecompressionStream("gzip")` + `FLP1` 解码）、`runtimeParams.ts`（精确对齐 `modal_worker/pipeline.py`，**严禁输出 `io.photo_long_side_px`** 并锁定 `chroma_noise_reduction=0.0`）、`darkroomWorker.ts`（Dedicated Module Worker，WebGPU 优先 + CPU WASM 自动回退，单帧线性缓存，`r.free()` 防泄漏）及 `localDarkroomEngine.ts`。
  3. **PWA 闭环接入**：`hydrateBasePack` 缓存 Engine Pack；`packRollOffline` 将 `.flp.gz` 持久化至 OPFS；`reproof` / `EvBracket` / `TestStrip` 在引擎包与代理就绪时优先本地零成本渲染并支持离线编辑，联网时回写 1200px JPEG、离线时入队 Outbox；离线点击 `24M` 放大改为折叠入队 `queue_24mp`，严禁自动唤醒付费 Modal。

#### Milestone 3 已落地（2026-12-27）：客户端 `PAPER`/`35MM`/`FULL` 分享导出边框合成器
* **职责分工**：后端 `border.py` / `border_35mm.py` 继续负责 24MP Immich 归档硬链接版（`SYNC PAPER` / `SYNC 35MM`）；社交分享与相册快导完全下沉至 iPhone 本地 Canvas 合成，零 `mac-server` CPU 消耗、零额外网络往返且支持离线导出。
* **实现（`frontend/src/utils/borderExport.ts`）**：
  1. `PAPER` 严格复刻后端棉纸比例（左右/顶 `6%`、底 `8%`、`#F6F4EE`、`1px #E2DED5` 内折线）；
  2. `35MM` 直接复用页面内 live SSOT `FilmFrameBorderOverlay` `<svg>`（`XMLSerializer` 光栅化合成），支持横/竖画幅精确旋转贴合 `36×24` 片门；
  3. 长边封顶 `3000px` 严守 iOS Safari 16MP Canvas 内存红线；同源/Cookie 媒体经 `credentials: "include"` → Blob URL 规避 Canvas 污染；
  4. 优先调用 Web Share API Level 2（`navigator.share({ files })` 唤起原生共享面板直达微信/隔空投送/存相册），不支持时自动降级 `<a download>`。
* **UI 入口**：在 Z-4 `LoupeEnlargerInspectLayer` 操作行新增蚀刻 **`EXPORT`** 按钮（`data-testid="inspect-local-export-btn"`），与 `SYNC PAPER/35MM`、`IMMICH` 同排零溢出共存于 `390×844`。

---

### ADR-050：Pure Local-First 解耦暗房、IndexedDB 线性代理仓、强制核心包门禁、三段控制台与拟物微标识规范
* **日期**：2026-12-27
* **状态**：Accepted（Active）
* **背景**：iPhone 17 Pro 飞行模式实机验收暴露多项核心断链：
  1. `opfsStore.ts` 使用 iOS Safari WebKit 尚未支持的 `FileSystemFileHandle.createWritable()`，导致静默写失败、本机实际保留 `0` 个 `.flp.gz` 代理却被错误标记为 `LOCAL`；
  2. `getBasePackUrls()` 漏掉 Vite 编译后的 `darkroomWorker-*.js` 与 7 枚边字字体；
  3. 离线 `RE-ROLL` / `DEV` 被硬阻断，临时 `blob:` URL 被写入快照刷新后失效；
  4. Z-4 离线导出强依赖未缓存 `print_url`、未内联 SVG 字体、保留 `feTurbulence` 且异步 `navigator.share` 丢失手势令牌；
  5. `CLOUD` / `LOCAL` / `SYNC` 文字胶囊视觉臃肿且在顶栏挤占 `• 36/36`，配置抽屉内嵌全量卷列表无法随卷数扩展。
* **决策**：
  1. **根因修复与离线持久化底座**：
     - `offlineDb.ts` 升级 `DB_VERSION = 2` 新增 **`flp_blobs`** IndexedDB 仓库（`by_rollId` 索引，完全规避 Safari OPFS `createWritable()`），装袋流程改为 `preparing → downloading` 双阶段并严格校验 `savedProxyCount`；
     - `vite.config.ts` 启用 `worker: { format: "es" }`，`localDarkroomEngine.ts` 通过 `?worker&url` 共享唯一编译后 ES Module Worker URL 供预缓存与 `new Worker` 共用；`darkroomWorker.ts` 优先读 Cache Storage 并内置运行期 WebGPU → CPU 自动回退；
     - 本地即时渲染的 1200px JPEG 持久化写入 `filmlab-media-v1`，彻底告别临时 `blob:` 快照；
     - `sw.js` 对 `/engine/engine-manifest.json` 启用 Network-First + Cache 回退以检测核心包更新；
     - `borderExport.ts` 剥离 `feTurbulence`、将缓存边字字体以 base64 `@font-face` 内联至 `data:image/svg+xml;base64,...`，在 Z-4 离线时自动回退至已缓存接触印相，并对 iOS Standalone PWA 提供零 `await` 同步 `SHARE` 预览面板（`inspect-export-sheet`）。
  2. **强制核心包门禁与 `roll_recipes` 批量同步**：
     - PIN 解锁后经 **`CorePackGateOverlay`** 强制校检并下载最新核心暗房引擎包；
     - 后端 `/api/v1/sync/batch` 新增 **`roll_recipes`**（在 `frame_proofs` 之前执行，归一化配方、同步盲盒壳、清理旧 24MP 成片/硬链接并失效 `immich_resolver`）；联网状态下 `$0` 本地改动 `1.5s` 防抖静默回传，离线时折叠入队 Outbox，付费 24MP 放大始终严禁自动触发。
  3. **纯本地计算解耦与历史控件退役**：
     - 装卷/选片/调参/`RE-ROLL`/1200px 渲染/带边框分享图导出（发出 24MP 指令前的全部操作）100% 依赖本地数据包运行；未装袋卷允许进入 `PrintFile` 只读预览并在底部 Dock 提供 **`DOWNLOAD PACK`**；
     - 正式退役 **`PROOF`** 按钮、**`EvBracketModal`（`BRK`）** 与 **`TestStripModal`（`TEST STRIP`）**；4× 观片器改为加宽 `KnurledEvWheel` 实时拖动即时渲染 + 紧凑 `1:1` 图标按钮 + `200ms` 长按 A/B 基准对比。
  4. **三段控制台与空间化卷数据管理**：
     - `ModalStatusDrawer` / `LabStatusPage` 收口为顶部固定分段 **`LOCAL | CLOUD | PREFS`**；移除抽屉内全量卷列表与基础包自动开关，保留 `联网自动下载新卷数据包`（默认关闭）；
     - 每卷数据包下载/同步/清理回归空间载体：干燥箱暗盒长按快捷条与 PrintFile **`RollDataSheet`**，清理操作强制二次确认。
  5. **全局拟物微标识规范（Skeuomorphic Micro-Signifier System）**：
     - 主界面一律采用无边框 `11px–14px` 蚀刻微图标（顶栏在线且零待同步时默认隐藏），配合统一配色语义（空心云灰 `#9E9586` / 本机黄铜 `#C2A679` / 离线待同步琥珀 `#D98A2B` / 危险红 `#C93B2B`）与 `2px` 细线传输进度条；带文字徽章与指标统一收口于二级抽屉。
* **影响**：彻底打通 iPhone 飞行模式离线暗房全闭环，消除主界面文字噪声与控件拥堵，并在不牺牲付费防烧钱边界的前提下实现零延迟本地暗房交互。

---

### ADR-051：无持久缓存的本地实时计算 PWA（路线 A · 解放算力与彻底去劫持）
* **日期**：2026-12-27
* **状态**：Accepted（Active · Supersedes ADR-050 persistent offline cache/boot-gate/roll-pack layers）
* **背景**：iPhone 17 Pro 联网实机测试发现，`filmlab-media-v1` 在 Service Worker `handleCacheFirst` 64 路并发 `res.clone()` + `trimCache()` 下导致 iOS WebKit Cache Storage 写入损坏，造成多个正常卷缩略图永久全黑；同时 `outbox` 缓存整卷 36 张 base64 JPEG 带来 Jetsam 内存风险，而用户核心诉求是**解放云端 Modal 算力**而非重度离线修图。
* **决策**：
  1. **职责彻底解耦**：`mac-server` 为唯一事实源；iPhone 17 Pro 专职做**无状态实时算力加速器**（EV/滤镜即时 WASM/WebGPU 渲染、`$0` 本地整卷 `DEV`/`RE-ROLL`、客户端 `PAPER`/`35MM` 边框分享图导出），PWA **不保留任何持久化业务/媒体缓存**。
  2. **Push-Only Service Worker 与旧缓存自洁**：`sw.js` 移除全部 `fetch` 拦截与静态/媒体/成片缓存逻辑，图片与 `/engine/*` 交由 Safari 原生 HTTP 缓存（`immutable` + `?v=N`）可靠管理；`activate` 自动清除历史 `filmlab-static-*` / `filmlab-media-*` / `filmlab-print-*`（严格保留 `filmlab-nav-v1` 与 Web Push）；`main.tsx` 启动时静默清理旧 IndexedDB（`filmlab-offline-db`）、OPFS `rolls` 及旧 `localStorage` 键。
  3. **纯内存 3 帧代理 LRU + 4 帧微批流式回写**：
     - 新增 `frontend/src/engine/proxyMemoryCache.ts`（最多 3 帧纯内存 LRU，~2–3 MB 峰值），按需拉取 `.flp.gz` 线性代理；
     - 后端 `/api/v1/sync/batch` 的 `SyncFrameProofItem` 新增 `reset_baseline: bool = False`，整卷本地 `DEV`/`RE-ROLL` 按 `4` 帧微批流式上传并立即释放临时 Blob/Base64（峰值 `< 4 MB`），严防 iOS Jetsam 强杀；
     - 单帧 `EV` 调整松手后即时本地渲染 1200px 并直传回写，保留长按 A/B 基准对比与付费 `24M` 显式确认门禁。
  4. **极简界面与 PrintFile 渲染加固**：
     - 移除 `CorePackGateOverlay`、`RollDataSheet`、`OfflineSyncDock`、`OfflineModeBadge`、`OfflineLabHydrator` 及所有 `CLOUD/LOCAL/SYNC` 角标与 `DOWNLOAD PACK` 阻断门；
     - 保留 3-Tab `LOCAL | CLOUD | PREFS` 控制台，`LOCAL` 页收口为极简 **`LocalEnginePanel`**（`WebGPU / WASM CPU`、`negs_commit`、`calibration_version`、`WASM SIMD` 与预热检测按钮）；
     - `PrintFileSleeveView` 所有缩略图统一 `loading="eager"` + `decoding="async"`，仅在 `isEmerging` 显影动画期间挂载 `sleeve-latent-underlay`（并发请求 `72 → 36`），并增加单格 `onError` 降级自愈（`contact_thumb → contact → latent_thumb`）；
     - 保留已退役的 `PROOF` / `BRK` / `TEST STRIP`、客户端 `PAPER`/`35MM` 导出（iOS 同步 `SHARE` 预览面板）及干燥箱长按菜单视口防遮挡钳位。
* **影响**：从根源消除 iOS WebKit `Cache Storage` 全黑与并发卡死风险，显著降低 PWA 运行时内存峰值，并完整保留 iPhone 17 Pro 零冷启动、零 `$` 预览成本的本地暗房算力体验。

---

### ADR-052：统一阳极氧化铝控制台基准、盲操固定槽位、显影罐流水线、双缓冲零闪 EV 与 Safari Canvas 物理极限预合成导出
* **日期**：2026-12-27
* **状态**：Accepted（Active）
* **背景**：iPhone 17 Pro 实机验收 `501660c` 暴露 7 项视觉/交互问题及 3 项控制台精细化诉求：PrintFile 未放大帧被人为压暗 18%、整卷 4 张微批逐帧闪烁、Loupe 实时 EV 切换闪回 `0.0 EV` 底图、EV 滚轮被误设 `:first-child` 规则挤压且文字重复、Loupe/Inspect 布局混乱且与 PrintFile 重复放置 `ENLARGE 24M`、`1:1 INSPECT` 与双击手势重叠、Immich 图标像分享箭头且会动态跳变破坏盲操、竖拍 35mm 边框左右齿孔互换、以及导出弹窗冗余。
* **决策**：
  1. **PrintFile 真实亮度统一**：移除 `is-contact-tier` (`0.82`) 与 `is-print-dirty` (`0.86`) 的压暗滤镜，全状态保持 `brightness(1)`，仅依赖白色/琥珀四角裁切准星区分放大状态。
  2. **4 张微批后台流水线 + 拟物显影罐覆盖层（`DevelopingTankOverlay`）**：保持 4 帧微批上限（峰值 `< 6 MB`），引入 1-in-flight 并发上传流水线并取消逐帧临时 `blob:` 刷新；整卷 `DEV`/`RE-ROLL` 期间展示居中阳极氧化铝 Paterson 显影罐液面推进与计时器，结束后响铃一次性原子显影揭幕。
  3. **Loupe 零闪烁双缓冲 EV 预览（`DoubleBufferedFrameImage`）**：新预览 `blob:` 或提交后的服务端 `contact_url` 先离屏 `img.decode()`，再以 `140ms` 纯 GPU 透明度叠化替换稳态图，禁止将旧图置 `opacity: 0`；提交期间保持当前预览定格，仅由镜筒 12 点钟宝石灯轻柔脉冲提示。
  4. **以 `FilmStockDrawer`（RE-ROLL）为全站唯一底栏基准**：PrintFile、Loupe、1:1 检阅、Printer's Note、RAW Vault 全部统一为通栏阳极氧化黑铝底座（`#23201c → #141210`、`border-top: var(--border-medium)`、`height: 40px` 按钮、`0.12em` 字距）；修复 `offline.css` 错误挤压规则，将 `KnurledEvWheel` 升级为 `48px` 步距 + `40px` 高度 + 金属扫光并移除重复 EV 读数。
  5. **盲操固定槽位 + 移除冗余按钮 + 真实 5 叶旋涡 Immich 徽标**：
     - 彻底移除 Loupe 与 1:1 检阅中的 `ENLARGE 24M`（`ENLARGE · N` 仅保留在 PrintFile 右下角唯一入口）；移除 `1:1 INSPECT`（双击/双指展开进入）；
     - 仿照 Immich 官方 App Logo 重绘 **5 叶旋转对称旋涡图标**（`IconImmichAlbum`）；
     - Loupe 底栏固定为 `[± 归零键 | 宽幅 EV 拨轮]` + `[CULL/KEEP | 常驻 IMMICH (50/50 亮/灰)]`；
     - 1:1 检阅底栏固定为 `[FULL | PAPER | 35MM]` + 三等分 `[SYNC/BASE | SAVE | IMMICH]`，切换画幅零位移。
  6. **竖拍 35mm 边框修正 & Safari Canvas 物理极限 0ms 预合成导出（方案 B）**：
     - `borderExport.ts` 竖拍旋转由 `+Math.PI / 2` 修正为 `-Math.PI / 2`，与实时预览及后端 Pillow `ROTATE_90` 三端 100% 一致；
     - 含边框总成品按 Safari Canvas 安全物理上限（长边 `≤ 4096px`、面积 `≤ 14.8 MP`）精确缩放，`LoupeEnlargerInspectLayer` 复用已解码 `<img>` 在后台静默预合成 1 份即用 `File`；点击 `SAVE` 时在同步栈内零 `await` 直呼 iOS 原生 Share Sheet（彻底移除 `exportSheet` 丑陋预览弹窗）。
  7. **120Hz GPU 合成器显影罐与 Loupe 12 点钟宝石灯原点修复（补丁）**：
     - `DevelopingTankOverlay` 移除整屏 `backdrop-filter: blur(8px)`，将静态 SVG 外壳（`React.memo`）与纯 HTML 视窗层解耦，液面/波纹/晃动/进度轨全部改用 `translate3d` / `rotate3d` / `scaleX` 纯 GPU 合成器动画，秒表改为 `ref` 直写 DOM 零 React 重渲染，`blobToBase64()` 切换为原生异步 `FileReader.readAsDataURL`；
     - `.l2-loupe-jewel-core` 改用纯透明度呼吸动画 `loupe-jewel-breathe` 并锁死 `transform-box: fill-box; transform-origin: center`（根治 SVG `<circle>` 套用 `scale(0.8)` 时绕画布 `(0, 0)` 左摆出槽的 Bug）；`.inspect-loading-tag` 同步改用纯透明度呼吸消除字形缩放抖动。
* **影响**：全站控件语言高度统一、暗房看片与盲操手感大幅提升；零后端接口破坏、零数据库迁移。

---

### ADR-053：全系 `matrix` 矩阵测光升级、E-6/K-14 去漂白 D50 灯箱 `post` 校准与 PWA 标定 `no-cache`
* **日期**：2026-12-28
* **状态**：Accepted（Active · Partially Supersedes `ADR-035` / `ADR-037`）
* **背景**：实拍反馈 `fuji_provia_100f`（RDP III）与 `kodak_ektachrome_e100` 画面泛白、肤色失血偏黄绿；且 `AUTO METER` 仅在晴天可靠，阴雨天与阴影场景明显飘忽。对 `京都大阪`（`L1000207/211/216`）与多天气样本（`L1000072/150/164/225`）A/B 实测锁定三项根因：
  1. `negs-wasm` 与 `FLP1` 线性代理与原生 CPU 完全一致（`bias_RGB < 0.25/255`，`AE 差 0.0065 EV`），回归源于 `ADR-035` 将 `positive_defaults.prep_exposure_ev` 抬至 `+0.95 EV` 及 `ADR-037` 将正片 `AE=ON` 并入 `+0.45 EV`——反转片无放相补偿，显影前过曝直接漂白染料层并压低 E100 肤色 `a*` 15%–20%；
  2. 默认 `center_weighted`（$\sigma=0.2$ 窄中心高斯）在阴雨天惨白天空/中央暗物体下极易误判，而 `median` 在弱光夜景会爆炸过曝；`5×5` 余弦衰减 **`matrix`** 矩阵测光兼顾晴天、阴雨、平光与弱光；
  3. `/engine/house_calibration.json` 此前命中 `engine/*` 的 `max-age=31536000, immutable` 且客户端拉取无版本参数，导致 iPhone Safari 长期缓存旧标定。
* **决策**：
  1. **全系 39 款升级 `matrix` 测光**：`negative_defaults` 与 `positive_defaults` 均设置 `"auto_exposure_method": "matrix"`，由 `modal_worker/pipeline.py`、`frontend/src/engine/runtimeParams.ts` 与 `render_provider.py` 三端同构透传。负片曝光基线（`prep 0.85` / `ae_prep 0.45`）100% 保留不动。
  2. **E-6/K-14 反转片去漂白曝光 + 原生 `negs` D50 灯箱 `post` 影调（方案 1 `Lightbox Balanced`）**：`positive_defaults.prep_exposure_ev` 回调至 **`0.20`**（`AE=OFF`），`positive_defaults.ae_prep_exposure_ev` 回调至 **`-0.05`**（`AE=ON`）；显影后启用 `negs` 原生 `params.post = {"brightness": 24.0, "contrast": 10.0, "whites": 18.0, "blacks": -2.0, "saturation": 0.0}`，在零色相漂移与零染料漂白前提下还原 D50 灯箱立体通透观感（严格遵守 `ADR-014` 零自定义像素后处理）。
  3. **版本推进与防缓存击穿**：`house_calibration.json` 升至 **`0.18.0-matrix-ae-e6-lightbox`**、`WORKER_VERSION` 升至 **`0.14.0`**；`backend/app/main.py` 将 `engine/house_calibration.json` 改为 `Cache-Control: no-cache`，`localDarkroomEngine.ts` + `darkroomWorker.ts` 携带 `?v=<calibration_version>` 并以 `cache: "no-cache"` 拉取。
* **影响**：反转片黑位扎实、肤色血色自然且保持高亮度灯箱反差，全天候 `AUTO METER` 更稳健；31 款负片发色零变动，零 WASM 二进制重编、零数据库迁移。

---

### ADR-054：`FLP2` 64 字节线性代理矩阵头（精确 `as_shot → daylight`）、常驻 `nice(19)` 优先级工人与异步导入/逐帧流水线
* **日期**：2026-12-29
* **状态**：Accepted（Active · Extends `ADR-049` Path A）
* **背景**：实机验收暴露两项核心缺陷：
  1. 全部灯光卷（`CineStill 800T` / `Vision3 500T` / `Vision3 200T`）在本地 WASM 下严重偏蓝（`R/B = 0.069`）：上游 `negs` 非 `as_shot` 模式先以 D65 日光系数解码 RAW，再乘 `adjustment_matrix(temp, tint)`；而 `FLP1` 代理为 `use_camera_wb=True`（As-Shot），旧 `whiteBalance.ts` 直接叠乘 `adjustmentMatrix(2850K)` 导致双重降温（同时破坏 `daylight` 与 `80A/80B/85/85B` 色温镜方向）。
  2. 新卷点击 `DEV` 时 `PREPARING NEGATIVES` 耗时约 65s/13 帧：异步 Vault 导入 `_run_vault_import` 未入队代理提取、`LinearProxyQueue` 每帧冷启完整 ORM 子进程且采用低效 5D NumPy 缩放与 `gzip level 4`、FIFO 队列被启动回填阻塞、前端 `ensureRollProxiesReady` 等 100% 就绪才渲染第 1 帧。
* **决策**：
  1. **`FLP2` 64 字节格式与单次精确 WB 矩阵**：扩展 `FLP2`（`<4sHHBBHf9f12s`，文件名 `<stem>.flp2.gz`，URL 后缀 `?v={gen}-flp2` 规避 Safari `immutable` 缓存碰撞），内嵌 `M_as_shot_to_daylight = cam2rgb @ diag(w_day_target / w_cam_applied) @ rgb2cam`；前端 `composeWbMatrix` 对 `as_shot` 零开销直通，对其余模式合并为单次 `3×3` 矩阵乘法（兼容旧 `FLP1` `asShotKelvin` 回退）。
  2. **常驻空闲回收 `nice(19)` 工人 + `asyncio.PriorityQueue`**：剥离 `linear_proxy.py` CLI 的 `sqlalchemy`/`pydantic`/`PIL` 顶层导入（严守 `rawpy` 延迟导入与 `os.nice(19)` AST 守卫）；新增 `--worker` 常驻 JSON-line 子进程（每 24 帧回收、空闲 30s 自动退出）；缩放升级为 `uint32` 2×2 切片求和 + 原地分离式 1D 双线性，`gzip` 改 `compresslevel=1`；队列支持 `PRIORITY_INTERACTIVE(0)` 抢占/提权 > `PRIORITY_IMPORT(1)` > `PRIORITY_BACKFILL(2)`（最新卷优先并自动将旧 `.flp.gz` 升级清理）。
  3. **异步导入预热与逐帧流水线**：`BackgroundJobManager._run_vault_import` 入库即入队；打开卷静默预热缺失/旧版代理；前端 `runLocalRollRecipe` 改为逐帧 `400ms` 轮询流水线，第 1 帧就绪即启动 iPhone WebGPU 渲染与 4 帧微批回写。
* **影响**：灯光卷及前置色温转换镜本地渲染与 Modal 24MP 基准精确对齐；导入与选卷期间后台静默完成代理提取，点击 `DEV` 几乎无感等待。

---

### ADR-055：`CineStill 800T` 切换至官方 Kodak 5219 底座与 `boost_highlights` 锐利红晕（方案 `C3`）
* **日期**：2026-12-29
* **状态**：Accepted（Active · Partially Supersedes `ADR-038` `cinestill_800t` profile/halation settings）
* **背景**：`ADR-054` 修复灯光卷白平衡后，实拍样张（京都出租车 `01A / L1000056`）显示 `CineStill 800T` 与 `Vision3 500T` 差异过大：发色偏重暖棕且整图明显发糊（红通道锐度仅 `5219` 的 `11.3%`，中灰 MAE `14.20`）。根因有二：
  1. `shared/stock_catalog.json` 中 `cinestill_800t` 指向 `negs` 内第三方 `Fotufilm`（`manufacturer_data: false`）曲线（绿通道伽马高出 `5219` `+43%`、`Dmax = 2.13`），未像 `cinestill_50d → kodak_vision3_50d` 一样复用 Kodak 官方 Datasheet；
  2. `ADR-038` 的 `halation_strength = [1.5, 0.12, 0.0]` / `200µm` 无高光阈值，导致全图高达 `60%` 的红通道被大半径高斯模糊替换。
* **决策**：
  1. **同源 5219 底座与基线对齐**：`shared/stock_catalog.json` 将 `cinestill_800t.upstream_name` 改为 **`"kodak_vision3_500t"`**；`house_calibration.json` 为 `cinestill_800t` 补齐 `stock_prep_exposure_offsets_ev: 0.25` 与 `stock_base_gamma_factors: 1.15`（与 `500T/200T` 曝光/反差基线及 `push_1`/`push_2` 乘法叠层完全对齐）。
  2. **切换方案 `C3` 锐利高光红晕**：`scatter_amount` 恢复全库统一 `0.30`，光晕参数更新为 `halation_strength: [0.22, 0.015, 0.0]`、`halation_first_sigma_um: [115.0, 75.0, 65.0]`、`halation_renormalize: true`、`boost_ev: 2.6`、`boost_range: 0.35`、`protect_ev: 2.5`（利用 `negs` 原生 `boost_highlights` 保护 `protect_ev` 以下车身/文字/中灰锐度，仅激励点光源产生纯红光晕）。
  3. **版本推进**：`house_calibration.json` 升至 **`0.19.0-800t-5219-crisp-halation`**，`WORKER_VERSION` 升至 **`0.15.0`**，同步更新 Engine Pack 标定元数据并部署 `mac-server` 与 Modal Worker。
* **影响**：样张 `01A` 实测中灰 MAE 由 `14.20 → 3.64`（降幅 `74%`），红通道锐度由 `11.3% → 48.9%`（提升 `4.3×`），仅顶灯/路灯/尾灯呈现干净纯红光晕，零牛奶雾、零自定义像素后处理。

---

### ADR-056：恢复 13 款上游 `weak` 防光晕胶卷 `halation_amount = 1.0`（零主观调色、保留现行相纸与 23 款 `strong` 为 `0.0`）
* **日期**：2026-12-29
* **状态**：Accepted（Active）
* **背景**：在对 `noahhaasis/negs@91bf26d8`（`v3.json`）与现行标定的全量逐项审计中确认，Kodak C-41 胶卷（如 `Gold 200` / `Ultramax 400` 与 `Portra 400`）发色接近属上游原生中性放印滤镜与共享 DIR 矩阵行为，严禁通过主观改配相纸或手调曲线强行拉开差距。唯一被我方无意削弱的上游固有物理差异是 `halation_amount`：上游 39 款均默认 `1.0` 并按 `info.antihalation` 自动分级（`no` / `weak` / `strong`），而现行配置将默认压至 `0.0`，导致 12 款 `weak` 档胶卷（11 款 `0.0` + `kodak_aerocolor_iv_2460` 的 `0.5`）丢失了原生微弱高光柔晕差异（此前实测 $\Delta E \approx 0.40\text{–}0.48$）。
* **决策**：
  1. **完整恢复全部 13 款上游 `antihalation = "weak"` 胶卷为 `halation_amount = 1.0`**：在 `stock_film_render_overrides` 中保持 `harman_phoenix_200`（`1.0`），将 `kodak_aerocolor_iv_2460` 由 `0.5` 恢复为 `1.0`，并新增 `fuji_velvia_50`、`fuji_astia_100f`、`kodak_kodachrome_64`、`kodak_kodacolor_100`、`kodak_gold_200`、`kodak_ultramax_400`、`fuji_pro_160ns`、`fuji_reala_ace`、`fuji_superia_xtra_400`、`fuji_superia_1600`、`fuji_c200` 共 11 款（统一 `{"halation": {"active": true, "halation_amount": 1.0}}`，全库 `scatter_amount = 0.30` 与 `scatter_spatial_scale = 1.0` 保持不变）。
  2. **严格冻结其余配置**：完整保留 `ADR-055` 的 `cinestill_800t` 方案 `C3` 与 `cinestill_50d/400d` 配置（合计 16 款开启背反射光晕）；其余 **23 款上游 `strong` 档胶卷维持 `halation_amount = 0.0`**；`stock_default_papers`、`brand_default_papers`、`dir_couplers`、`enlarger`、`prep`、`grain`、`scanner`、`post` 全部保持不动，零主观调色。
  3. **版本推进**：`house_calibration.json` 升至 **`0.20.0-upstream-weak-halation`**，`WORKER_VERSION` 升至 **`0.16.0`**（线上发布时需同步重建 Engine Pack 并部署 Modal Worker）。
* **影响**：忠实还原上游 13 款弱防光晕胶卷的高光边缘柔晕（$\Delta E \approx 0.40\text{–}0.48$），零相纸变更、零自定义像素后处理、零主观色彩干预。

---

### ADR-057：全面切换 `fotufilm-engine@ad0eec95`（Modal 路径 C）、29 款原生胶卷 SSOT、Alembic `0012` 历史迁移与解耦边框
* **日期**：2026-12-30
* **状态**：Accepted（Active · Supersedes `ADR-014` / `ADR-055` / `ADR-056`；Partially Supersedes `ADR-048`）
* **背景**：M0.1 实测确认 Modal Starter 不支持 T4 硬件 Vulkan（`GPU capability "graphics" isn't supported`），而路径 C（`cpu=8.0` / 16 vCPU + Mesa 25.0.7 `llvmpipe` Vulkan + Vogel，镜像构建仅 `44.6s`、零 Swift/Halide、与前端 WebGPU 100% 同源）在 24MP Leica M10 DNG 上温态 SDR 仅 `1.13–2.86 s` GPU、缓存 HDR 仅 `83–93 ms`、单张成本 `~$0.0005–$0.0009`；M0.2 完成 6 张真实 M10 DNG 多介质 20 组盲测，确认整体观感符合预期。
* **决策**：
  1. **云端渲染引擎锁定路径 C**：固定上游 `dhaliwalx/fotufilm-engine@ad0eec952cb995f9a84bb9b6d573a41b2294b322`（`v2.0-beta.6`）+ `slang 2026.12.1` + `flatbuffers 25.2.10` + `libultrahdr v2.0.2`，沿用 Modal Volume v2 中转与 `scaledown_window=20 / max_containers=4 / timeout=120 / requires_proxy_auth=True` 安全护栏（严禁 RPC 直传 DNG）。
  2. **29 款纯原生 Fotufilm 胶卷 SSOT**：`shared/stock_catalog.json` 收敛为 29 款原生胶卷（28 款重叠 + `verita200d`），`verita200d` 首期使用占位暗盒后续按 `ADR-040` 补齐；新建卷默认 `kodak_portra_400`。
  3. **Alembic `0012` 零丢数据历史迁移**：迁移前强制 `VACUUM INTO` 热备；将退役的 11 款旧 `negs` 胶卷映射至最近原生卷（`kodak_portra_160/800/400nc/400vc → kodak_portra_400`、`kodak_vision3_50d → kodak_vision3_250d`、`kodak_vision3_200t → kodak_vision3_500t`、`cinestill_50d → cinestill_400d`、`fuji_velvia_100/100f → fuji_velvia_50`、`fuji_provia_400x → fuji_provia_100f`、`fuji_superia_1600 → fuji_superia_xtra_400`），同步更新 `rolls.default_stock`、`frames.params_json`、`render_batches.stock_id` 与去重后的 `shell_collection_records.source_stock`，保留既有静态冲扫成品。新增 `rolls.output_medium`、`frames.hdr_gainmap_enabled`、`frames.ai_caption`、`raw_library_assets.linear_proxy_relpath`。
  4. **输出介质与镜前光学滤镜层级**：输出介质（相纸/扫描，受工艺约束）归属**卷级**（`FilmStockDrawer`）；镜前光学滤镜（81 波段色温镜 `80A/80B/85/85B`、黑白反差滤镜 `8/11/15/21/25/29`、Babinet 柔光镜）归属**帧级**（4× `FilmStripModal` 可折叠副栏，严守底部盲操槽位不变）。
  5. **边框层解耦与 M1.1 专项复测**：`border.py` / `border_35mm.py` 复用 Fotufilm 边框资产并保留 `ADR-047` 回退。M1.1 接入时须专项复测 **Vision 2383** 印片与 **`cinestill800t` LabScan 白平衡**（M0.2 中 `09_cinestill800t_labscan` 偏品红），并显式配置黑白 **`vc_passes`** 反差级滤镜（Grade 2/2.5）。
* **影响**：前后端共享唯一 Vogel 物理内核，消除 `negs` / Halide 维护负担；保留完整历史库与回滚基线 tag `v0.20.0-negs-final`。

---

### ADR-058：Vogel WebGPU 零回读预览（Tier 1 EDR + Asyncify）、`FLP3` Rec.2020 自动预热、3D 幻灯片夹与陀螺仪视差
* **日期**：2026-12-30
* **状态**：Accepted（Active · Partially Supersedes `ADR-054`）
* **背景**：M0.3 在 iPhone 17 Pro Standalone PWA（Safari 27.4 / iOS 18_7）完成实机验证：编译后的 Vogel WebGPU 运行时全包仅 `3.18 MiB` gzip（`vogel.wasm` `535.3 KiB`、102/102 Core-Baseline WGSL），`DOM <canvas>` 与 `OffscreenCanvas` 均直接达成 **Tier 1**（`rgba16float + display-p3-linear + toneMapping: "extended"`），真实 `Provia 100F` 输出峰值 `1.502` 线性 P3；冷启动 `1.72 s`、拖拽 EV 稳态 `7–22 ms`（`p50 ≈ 18 ms`）、36 帧异构压力测试 `PASS 36/36`（`p50=22ms`、`p95=31ms`、`0` WebGPU 错误）；同时捕获 Asyncify、负值哨兵与 iOS Safari `60 Hz` `rAF` 限频三项关键约束。
* **决策**：
  1. **Vogel WebGPU 零回读与 Latest-Value Coalescing**：前端以 `vogelRuntime.ts` + `vogelPresenter.ts` 驱动 `vogel.wasm` + `wgsl-bundle.json` + `full_catalog.ffpack` + `rec2020-reflectance-prior.coeff`，直出 GPU 纹理至 `<canvas>` 零 CPU 像素回读，配合 `inFlight + pending` 合并队列。必须通过 **`await mod.ccall("vogel_render_still_gpu", ..., { async: true })`** 调用 Asyncify 导出函数，并在 `vogel_desc_apply_slots` 中显式写入全部负值哨兵默认值（`GATE_RADIUS_PX=-1`、`CARRIER_SHADOW_PX=-1`、`HALATION_RETURN_RATIO=-1`、`GRAIN_MOTTLE_SHARE/RATIO=-1`、`GRAIN_LUMA_CORR=-1`、`PRINT_TONE_BPC_MODE=-1`、`DELIVERY_CODE_LO/HI=-1`、`DELIVERY_FLAGS=7`）。
  2. **`FLP3` Rec.2020 线性代理与 `_Inbox/` 自动预热**：将 `linear_proxy.py` 升级为 `FLP3` Rec.2020 线性浮点格式（内容寻址 `vault_cache/proxies/<sha256[:2]>/<sha256>.flp3.gz`），`_Inbox/` 归档后以 `os.nice(19)`、`PRIORITY_INBOX_PREWARM=3` 自动后台预热，装卷时 `0 ms` 硬链接复用。
  3. **M3 零 Three.js 触感层（门禁已通过）**：实现 WebGPU 3D 背光幻灯片夹（`50×50×1.8 mm`、`D50` vs 日光锥体、Beer-Lambert 透射、Fresnel、`±28°` 拖拽 + `±8°` 陀螺仪）与干燥箱陀螺仪视差（动态低通归零 `±10–12°`，仅在 PIN/PREFS 点击申请权限，离页/后台注销）。因 iOS Safari 默认锁定 **`60 Hz` `rAF`**，所有阻尼与惯性动画强制按实测 `dt` 归一化。
  4. **M4 弱网保护**：新增 `LOW-BANDWIDTH 24M: AUTO | ON | OFF` 控制 1:1 24MP 按需预加载。
* **影响**：前端实时显影与云端 24MP 物理输出 100% 同源，且在 iPhone 17 Pro 实现 `< 25 ms` 真 EDR 零回读预览。

---

### ADR-059：ISO 21496-1 + Ultra HDR XMP 双标准 Gain Map HDR（默认 `+0.8 EV` 后台可调）、安全 `ExifTool` 保段与 `Immich v4.0+` 升级
* **日期**：2026-12-30
* **状态**：Accepted（Active · Partially Supersedes `ADR-004` / `ADR-042`）
* **背景**：M0.2b–M0.2d 在真实 `L1000211.DNG`（`provia100f` DirectView）上实测打通 iPhone 17 Pro 原生相册 HDR 点亮：`DirectView` 必须开启 `adapt_to_midgrey=true, normalize_to_clear_base=false`（在 `vogel_wasm` 对应 `DIGITAL_REF_STYLE=1`）；用户实看对比 `+0.8 / +1.0 / +1.6 / +2.2 EV` 后确认 **`+0.8 EV`** 最舒服克制（`+2.2` 过头、`+1.6` 白衣与斑马线刺眼），并要求将 HDR 增益调节器显式放入后台配置项而非前台每次手动调节。
* **决策**：
  1. **双标准 Gain Map 封装**：`libultrahdr v2.0.2` 强制以 `-DUHDR_WRITE_XMP=ON -DUHDR_WRITE_ISO=ON` 构建，编码锁定 `scale_factor=4`、`gm_quality=85`、`base_quality=92`、`multi_channel=0`（24MP 成品约 `9.9 MB`，其中单通道亮度 Gain Map 约 `0.50 MB`），同时写入 ISO 21496-1 APP2、Ultra HDR `hdrgm` XMP 与 MPF。
  2. **默认甜点与后台可调**：`DirectView` HDR 锁定 `exposure_ev=+0.2`、`sdr_shoulder_knee=0.85`（实测 `sdr_pct_eq_255 = 0.0%`，非 HDR 设备零过曝）、`hdr_headroom=1.75`、`hdr_shoulder=0.5`、默认 **`hdr_specular_expand = 0.8`**（`peak_p99 = 1.981`、`peak_max = 2.356`、`>3.0× = 0.0%`）。将 `hdr_specular_expand`（建议范围 `0.0–1.5`，如可快速调至 `1.0`）显式暴露为**后台配置项**，不在前台放滑块；前台 `PREFS` 仅保留双开关：`SLIDE HDR OUTPUT`（默认 ON）与 `CINE NIGHT HDR`（默认 OFF）。
  3. **ExifTool 安全保段与边框合成**：`exif.py` 收窄参数为 `-EXIF:all --Orientation --ImageWidth --ImageHeight --ExifImageWidth --ExifImageHeight --ICC_Profile --MPF:all --XMP-hdrgm:all --XMP-GContainer:all -Orientation#=1`（已通过 `ultrahdr_app -m 1 -j ... -o 0 -O 4` bit-exact 线性解码验证）；`border.py` / `border_35mm.py` 必须分别合成 SDR 与 Gain Map（边框/齿孔区域 Gain Map 钳位中性 `0.0`）后重新封装，严禁 Pillow 直接保存丢失 Gain Map。
  4. **Immich 升级**：M2.1 将 `mac-server` Immich 由 `v3.3.6` 升级至 `v4.0+` 并复核 15 项权限联动与 Gain Map 透传。
* **影响**：在非 HDR 屏幕上与克制 SDR 完全一致零过曝，在 iPhone 17 Pro / M4 iPad Pro 上呈现自然耐看的反转片灯箱透射感，且支持后台随时无痛微调增益。

---

### ADR-060：AI「老友暗房来信」全面重构（去前置选卷卡片、冲后 3×3 联系表异步队列、帧锚点与 Immich 短评）
* **日期**：2026-12-30
* **状态**：Accepted（Active · Partially Supersedes `ADR-026` / `ADR-032` / `ADR-042`）
* **背景**：现有 AI 模块残留面向早期选卷推荐的 3 张建议卡片与引擎标定口吻，偏离暗房沉浸体验。用户确认采用冲后手动触发 `PRINTER'S NOTE`、异步后台生成并推送通知的平等「老友」视角。
* **决策**：
  1. **做减法**：移除前置 3 张选卷推荐卡片与一切标定/参数调优导向的 Prompt；全文严禁出现 `agent.md` 红线 #9 所禁浮夸称呼，统一使用平等、克制、懂胶片审美的「老友」语态。
  2. **输入与异步韧性**：仅在冲卷完成后由用户通过 `PRINTER'S NOTE` 手动触发，输入冲后 `3×3` `contact_relpath` 联系表；接入 `240s`（2–5 分钟）异步指数退避队列并在完成后发送 Web Push 锁屏通知。
  3. **结构化回填与跳转**：来信内嵌可点击帧锚点，一键直跳 4× Loupe 对应帧；输出 `suggested_roll_title` 支持一键采纳为卷名；每帧生成 `10–15` 字短评写入 `frames.ai_caption`，并同步至 Immich 描述（统一保留 `Film Lab ·` 前缀）。
* **影响**：AI 从打断式的“工具参谋”回归克制有温度的冲后暗房伴读，零阻塞前端主流程。

---

### ADR-061：`FLP4` 紧凑线性代理、单 RTT 启动聚合、SWR 与三层 `CacheStorage`、交互抢占取消、Metal 64B 对齐与冻结 3D 幻灯片夹
* **日期**：2026-12-31
* **状态**：Accepted（Active · Partially Supersedes `ADR-051` / `ADR-058`）
* **背景**：5G 蜂窝实机测试暴露四项核心体验瓶颈：(1) 进卷自动并发拉取整卷 `5.05 MiB` `.flp3.gz`（切卷不取消，最多 4 卷 / 16 路并发），堵塞选卷代表帧与引擎包加载，导致点击胶卷无反应；(2) iPhone 17 Pro Apple Silicon Metal 对 3D LUT `copyBufferToTexture` 未 64B 对齐 `sourceOffset` 截断，造成中灰粉红与高光青色环带；(3) Modal 云端渲染存在 `output_mode == "print"` HDR 漏判与全量管线预热开销；(4) `SlideMount3D` 建模光影与倒角效果未达预期。
* **决策**：
  1. **`FLP4` 紧凑 1200px Rec.2020 线性代理（不降分辨率）**：升级为 `10-bit Log (K=1023) + RCT + JPEG-LS MED 2D 预测 + split-escape + gzip3`，提供 NumPy 矢量化快路径与纯 Python 兜底，向后兼容 `FLP1/2/3`。实测单帧样张 `5.05 MiB → 1.78 MiB`（减少 **64.7%**，`maxEV = 0.0066`）；`mac-server` 生产库全部 `166 / 166` 帧自动完成转码并清理旧 `.flp3.gz`（磁盘总占用 `331.92 MiB`）。
  2. **单 RTT 启动与后端媒体路径 LRU**：新增 `GET /api/v1/bootstrap` 合并原 5 个并行启动请求；`frames.py` 新增 2048 条 `OrderedDict` 不可变路径 LRU（`linear-proxy` 命中 0 SQLite 查询；`contact`/`latent` 命中时执行轻量 `SELECT status` 校验队列态以保护 `private, no-store`）。
  3. **SWR 0ms 跳转、三层 `CacheStorage` 与抢占取消调度**：
     - `swrCache.ts` 在 `localStorage` 持久化 `bootstrap` 快照与最近 16 卷 `RollDetail` LRU；
     - Tier-1 `filmlab-engine-<commit>`（7MB Vogel WASM/LUT 资产按版本永久缓存 + 空闲静默预热）；
     - Tier-2 `filmlab-media-v1` + 180 条内存 `ObjectURL` LRU（暗盒与缩略图缓存）；
     - Tier-3 `filmlab-flp-v2`（260 MiB LRU 配额，自动清理旧 `filmlab-flp-v1`）；
     - 取消进卷自动整卷拉取（删除 `useRollProxyPreparation.ts`），`FilmStockDrawer` 与 `FilmStripModal` 仅以 `priority: "interactive"` + `AbortController` 抢占拉取 1 张代表帧；点击 `DEV / RE-ROLL` 时才手动 3 路并发补齐缺失帧并立即本地冲洗。
  4. **Metal 64B 对齐补丁与 Modal 修复**：在 `frontend/public/engine/vogel/vogel.mjs`（`.gitignore` 资产，部署时需保持同步）与 `localDarkroomEngine.ts` 保留 `copyBufToTexAligned` 补丁；修复 Modal `render_provider.py` 中 `contact` 漏判 `output_mode == "print"` 的隐患并默认跳过全量 `prewarmAllPipelines`。
  5. **冻结 3D 反转片观赏功能**：保留 `SlideMount3DModal.tsx` 与 `slideMount3dRenderer.ts` 源码冻结，从 `FilmStripModal.tsx` 与 `LoupeEnlargerInspectLayer.tsx` 撤除入口并记入 [`ROADMAP.md`](./ROADMAP.md)（Vite 产物已彻底 tree-shake）。
* **影响**：蜂窝网络下启动与选卷实现接近原生 App 响应速度，单卷代理流量下降约 65%，彻底消除 Apple Silicon LUT 偏色；`sw.js` 继续维持 Push-Only 零 `fetch` 拦截。
