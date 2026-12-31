# GSS Personal Film Lab（`Film Lab`）前端光学规范、手势矩阵与 QA Gate

> **文档定位**：本文件定义 `Film Lab` **现行生效的前端视觉体系、交互手势仲裁矩阵、120Hz 物理动效红线与工程验收门禁**（已移除 Stage 2D-1..2G 历史施工流水账与退役界面）。
> **对应决策**：`ADR-003`、`ADR-017`–`ADR-021`、`ADR-030`、`ADR-033`、`ADR-036`、`ADR-039`–`ADR-061`。
> **重构蓝图**：完整的前端模块契约、三层缓存与视图树见 [`FRONTEND_UX_ARCHITECTURE.md`](./FRONTEND_UX_ARCHITECTURE.md)。
> **摄影师真机操作剧本**：请见 [`REAL_DEVICE_TEST_MANUAL.md`](./REAL_DEVICE_TEST_MANUAL.md)。

---

## 一、全局暗房视觉基线

### 1.1 全暗房「零汉字」与极简机械铭文
* **零汉字范围**：除 `LabStatusPage` / `ModalStatusDrawer` 运维页、用户自定义卷名、`CanisterPeelModal` 胶卷历史小志及 `PRINTER'S NOTE` 三折棉纸手记（自托管 `KingHwaOldSong`）外，**所有暗房操作界面严禁出现汉字 UI 文案与教学长句**。
* **蚀刻图标优先**：统一收敛在 `frontend/src/components/icons/EtchedIcons.tsx`（`strokeWidth="1.5"`、`square`/`miter`），搭配极简英文代号与等宽刻度（`C-41`、`E-6`、`CINE`、`B&W`、`AUTO METER`、`EI`、`PUSH`、`EV`、`CULL`、`1:1`、`FULL`、`PAPER`、`35MM`）。
* **功能性字号下限**：暗房 UI 功能字号基线 `≥ 12px`（仅物理载体微标与 `9px` 等宽待同步数字角标豁免）。

### 1.2 全局拟物微标识规范（Skeuomorphic Micro-Signifier System · `ADR-050`）
为避免界面信息泛滥及风格/配色/尺寸撕裂，全局视觉状态标识遵循以下四条硬准则：
1. **图标先行，零冗余铭文**：凡可由标准蚀刻几何符号表达的常驻状态，严禁堆叠 `CLOUD`、`LOCAL`、`SYNC` 等文字胶囊挤占主视线；
2. **三层信息层级**：
   * **Primary Surfaces（主界面：顶栏 / 干燥箱暗盒 / PrintFile 顶栏）**：仅显示无边框 `11px–14px` 纯蚀刻微标识（必要时附微型 `tabular-nums` 角标数字），正常在线且无待同步任务时顶栏默认隐藏以保持绝对克制；
   * **Secondary Surfaces（二级抽屉 / `RollDataSheet` / 3-Tab 控制台）**：承载带文字标签的徽章、配额指标、开关与二次确认操作，空间宽阔且不干扰暗房看片；
   * **Transient Telemetry（瞬态传输进度）**：统一使用 `2px` 细线（Hairline）传输进度条（`topbar-transfer-rail` / `ws-transfer-bar` / 暗盒底座进度轨），严格零布局抖动；
3. **统一徕卡配色语义**：空心云朵 / 未缓存采用低对比暖铅灰 `#9E9586`，本机就绪采用暖香槟黄铜 `#C2A679`，离线 / 待同步采用安全灯琥珀 `#D98A2B`，破坏性清理与告警统一采用中国红 `#C93B2B`；
4. **防泛滥上限**：主画面单区域同时可见的状态微标严格收口，次要管理与详情一律下沉至二级抽屉（如 `LOCAL | CLOUD | PREFS` 三段控制台与 `RollDataSheet`）。

### 1.3 Leica 双层字体栈与 60s 西德图录色板
* **字体栈（`frontend/src/tokens/tokens.css`）**：预置私有官方字体 `LeicaSans` / `LG1050` 本地 `.gitignore` 插槽，默认开箱加载开源 `D-DIN` / `DINish`（`tabular-nums`）；暗房手记与卡片采用自托管 `KingHwaOldSong` 与 `@fontsource/kalam`。
* **核心色板**：暖硫化橡胶炭黑 `#12110F`（基底）/ `#1A1816`（面板）/ `#1C1A17`（观片台）/ `#221F1C`（浮层）、典藏象牙白 `#EAE3D2`、暖铅灰 `#B4AA9A` / `#756E63`、暖香槟黄铜 `#C2A679`、安全灯琥珀 `#D98A2B`、复古暗红 `#C93B2B`、`2.8%` 静态微颗粒层。
* **Standalone PWA 规范**：桌面图标仅保留现行生产版平视 35mm 黑铬暗盒（`canister-{180,192,512}.png?v=2`），直角纯正方形 RGB `#0D0D0F`（严禁自带圆角）；`sw.js` 保持 **Push-Only 极简模式**（零 `fetch` 拦截、仅保留 `filmlab-nav-v1` 深链 intent 与 Web Push）；静态资产与代理缓存改由应用层显式三层 `CacheStorage`（`filmlab-engine-<commit>`、`filmlab-media-v1` + 180 条 ObjectURL LRU、`filmlab-flp-v2` 260 MiB LRU）及 `swrCache.ts`（`localStorage` 0ms 启动/进卷快照）精准管理（`ADR-061`）；**全屏 `position: fixed` 容器严禁硬编码 `100dvh` 或 `inset: 0`，统一使用 `--app-vh` Token（`ADR-036`）**。

---

## 二、核心空间与界面架构

### 2.1 物理防潮柜门锁（`DryCabinetDoorOverlay`）
* 4 位数字 PIN 输完第 4 位自动提交解锁，触发 `880ms` 3D 左开柜门动效；输错横向抖动清空。
* 支持 iOS Web Push 深链（`?roll=...&frame=...&inspect=24m`）在解锁后无缝直达目标卷/帧/1:1 监看层。

### 2.2 连续 Z 轴空间舞台（`.home-spatial-stage` · `ADR-041`）
干燥箱与收藏盒保持双层挂载，通过 `scale` / `opacity` 连续 Z 轴过渡（**严禁全屏左右横滑切换**）：
* **切换通道**：双指捏合/张开、顶栏居中微轨（`topbar-depth-track`）点击/横滑、干燥箱底部除湿底座上滑、收藏盒顶框下拉。
* **状态灯归属**：顶栏算力/存储状态灯 `●` 与底部可交互除湿底座（`dry-cabinet-plinth`）**仅归属干燥箱**；收藏盒彻底移除状态灯。
* **干燥箱（Dry Cabinet）**：
  * `Pull-to-Load` 零占位下拉装卷（`96 * tanh(dy / 140)`，越过 `68px` 切换琥珀 `RELEASE TO LOAD`，建卷仅填卷名默认 `unexposed_black`）；
  * 响应式列数：iPhone 竖屏 `3` / 横屏 `5`、iPad 竖屏 `4–5` / 横屏 `6`；
  * `ADR-040` `~13.5°` 白底无损暗盒（`51.4%` 光轴、0px 贴底、3 层接触接地影、自遮罩柱面受光、左右柜壁暗角）；
  * **6 态物理层板金属嵌条（零文字状态编码）**：空 / 潜影微点 / 进行中无前缀比例条 / 已冲样 / 部分成片银条+脏帧琥珀尖点 / 全完成或已清底；
  * 显影/精冲中叠加 20° 纯 SVG 真圆柱硼硅玻璃显影缸（`BorosilicateTankOverlay`）；
  * 分装电影卷未撕标时标签右上缘呈现微翘贴纸角（`Peel-to-Reveal`）；暗盒保持纯粹视觉，**移除一切 `CLOUD/LOCAL/SYNC` 离线角标**；长按 `400ms` 原位浮出视口防遮挡快捷条（仅保留 `RENAME · DEV/RE-ROLL/DISCARD · PEEL/SHELL`）；
  * 陀螺仪视差策略（`ADR-058` / 实机优化）：减弱暗盒自身旋转倾角，重点强化背景、铝板、灯锥、阴影与弧面高光层的视差（消除 2D 暗盒纸片感）；
  * 顶部状态灯 / 底部除湿底座唤起 **3-Tab 实验室控制台（`LOCAL | CLOUD | PREFS`）**：`LOCAL` 收口为极简 **`LocalEnginePanel`**（`WebGPU / WASM`、`fotufilm_commit`、EDR 支持与预热检测）；`CLOUD` 收口 Modal 通道、账本与 Immich 诊断/回填；`PREFS` 收口推送、声效、陀螺仪权限、`SLIDE HDR OUTPUT`、`CINE NIGHT HDR`、`LOW-BANDWIDTH 24M: AUTO|ON|OFF` 与后台 **`hdr_specular_expand` 增益配置**（`GET/PUT /api/v1/system/hdr-config`）。
* **收藏盒（Collector's Shadowbox）**：
  * 单页零滚动动态扩格（$C_{\min}=5, R(C)=\operatorname{round}(C/0.78)$，横屏转置），加载 `160×204` WebP；
  * 默认 **`shells`** 剥皮原壳视图（`49 / 50` 已激活），顶栏一键切回 **`labels`**；
  * Zero-Scroll Scrub 指尖掠过实时刷新底部蚀刻档案铭牌（双指立即中断交还 Pinch）；
  * 上拉抽屉内含全宽独立分段条 **`EMULSIONS | OPTICS | SHELLS`**（`SHELLS` 未解锁槽位为黑曜石轮廓光剪影防剧透）。

### 2.3 3D 暗盒标本托盘选卷台（`FilmStockDrawer` · `ADR-043` / `ADR-057` / `ADR-061`）
* 三段固定 Flex（顶栏吸顶 + 中部 3D 暗盒托盘独立滚动 + 底部滚花 `EI`/`PUSH` 拨轮与击发键永久吸底可见）。
* 工艺锚点速跳：`C-41`（12）· `E-6`（5，含 `K-14`）· `CINE`（5）· `B&W`（7）；支持卷级 **`output_medium`** 介质选择；顶栏右侧等高 `40px` **`◉ AUTO METER`** 开关（新卷默认 `ON`）。
* **单帧实时 WebGPU EDR 预览与非阻塞手动冲洗**：打开/切换胶卷仅高优（`priority: "interactive"` + `AbortController`）拉取 1 张代表帧实时出图；底部显示非阻塞本地已缓存帧数条，`DEV / RE-ROLL` 始终可点击并手动 3 路并发补齐缺失 `.flp4.gz` 后本地冲洗。
* 滚花拨轮：`pointer` 捕获、`0.90` 油压惯性衰减、`1.8px` 滚珠落槽回吸、动态香槟斜向高光；反转片滑下 `E-6 LOCK` 机械锁片。
* *已退役*：原 `film-tabs/` 2D 机背纸盒标墙已正式下线。

### 2.4 PrintFile 35-6B 零文字光学态与 `PRINTER'S NOTE`
* **Level 1（6×6 无酸底片袋）**：废除 `24M` / `±` 文字角标，统一以光学与几何编码传达状态：
  * 红蜡笔划除：`opacity: 0.35` + `180ms` 中国红斜杠；
  * 已显影小样 / 待补放 / 已精冲 24MP：统一保持真实 **`brightness(1)`**（`ADR-052`），避免 RE-ROLL 后整页偏暗干扰曝光判断；
  * 已精冲 24MP：四角白色裁切准星 + 左下 `3.5px` 琥珀蜡点（调参待补放区分）+ 右下几何形态微标；
  * 底部栏统一采用 `FilmStockDrawer` 同款通栏阳极氧化铝底座（`40px` 等高按钮），且**全站唯一 `ENLARGE · N` 放大入口固定于 PrintFile 右下角**；
  * 硬删除中间帧保留物理 **`CUT` 剪片空槽**（帧号永久冻结不重排）。
* **缩略图稳健加载与顶栏精简（`ADR-051`）**：全部 36 格缩略图使用 `loading="eager"` + `decoding="async"`（消除 CSS `transform` 动画容器内的 WebKit 懒加载黑图），仅在 `isEmerging` 显影动画期间挂载 `sleeve-latent-underlay`（并发请求 `72 → 36`），并支持单格 `onError` 降级自愈；无 `DOWNLOAD PACK` 阻断门与离线角标，顶栏居中仅保留 `• N/M`，本地整卷 `DEV`/`RE-ROLL` 期间显示 `2px` 细线进度条。
* **底部 `PRINTER'S NOTE`（AI「老友暗房来信」· `ADR-060`）**：已移除前置 3 张选卷推荐卡片与 `TEST STRIP` 试条弹窗，改为冲后手动触发、异步后台生成并推送通知，以 120Hz 三折痕 `240gsm` 棉纸手记（`KingHwaOldSong`）呈现，内含可点击帧锚点直跳 Loupe 与一键采纳推荐卷名。

### 2.5 统一 4× ISO 1007 观片器 → 内嵌 Z-4 1:1 24MP 监看层（`ADR-036/041/044/050/057/061`）
* **4× 光学观片器（`FilmStripModal`）**：
  * 整条零 `<mask>` 连续 ISO 1007 / SMPTE 93（KS/BH，`0.352mm` 拱高 + D50 外散射晕影）SSOT SVG 齿孔轨（`38:35` 槽宽比、每槽 `8` 孔、跨帧零缝错位、双层 SSOT `shared/film_rebate_specs.json` 12 家族模板与实拍校准边字、连体梳状 ISO 1007 DX 码、ISO 1007 `N → NA` 排布、富士全系 Pixel-LED 点阵与阶梯五边形箭头、64 孔连续 Keykode 开放零 `ChakraPetch` + `5×7` 实心像素小字与按卷动态序列号/实拍年份，与 Z-4 24MP 监看及后端导出 100% 同源）；**竖拍照片在片门内维持 `is-portrait-ccw` 90° 横躺**；
  * 两行无冗余徕卡顶栏 + 镜筒 12 点钟光学宝石灯 + 6×6 小地图 + **可折叠帧级光学滤镜副栏**（色温镜/黑白反差镜/柔光镜）；**3D 幻灯片夹入口已冻结撤出**（`ADR-061`）；
  * **统一阳极氧化铝盲操控制台（`ADR-052`）**：加宽 `KnurledEvWheel`（`48px` 步距 / `40px` 高 / 金属扫光）为唯一 EV 读数源，左侧 `36px` `±` 归零键；底行固定 50/50 双键 **`CULL / KEEP` | 常驻 `IMMICH`**（5 叶旋转旋涡官方同款图标，亮起/置灰双态）；彻底移除 `PROOF`、`BRK`、`1:1 INSPECT` 与 `ENLARGE 24M`；调 EV 采用离屏 `img.decode()` + 双缓冲 `140ms` 柔滑叠化零闪烁；镜筒 12 点钟光学宝石灯采用纯透明度呼吸动画（`loupe-jewel-breathe` + `transform-box: fill-box; transform-origin: center`），绝不绕 SVG 原点摆动；整卷 `DEV`/`RE-ROLL` 由 4 帧微批异步流水线驱动并包裹 120Hz 纯 GPU 合成器 `DevelopingTankOverlay`（零 `backdrop-filter`、`translate3d/rotate3d/scaleX` 液面与波纹、`ref` 直写秒表、异步 `FileReader` Base64）。
* **内嵌 Z-4 1:1 24MP 监看层（`LoupeEnlargerInspectLayer`）**：
  * 在观片器内 **双击或双指张开** 直潜 Z-4（已彻底取消独立 24MP 晾片室与 `PrintLightboxModal`）；
  * 3 槽连续轮播、`L0→L1→L2` 持久底图（peek 槽位零黑闪）、`settledZoom` 重采样（**严禁 `will-change: transform`**）、Clean Mode 与最高 `8×` 缩放（`5.5×` ≈ iPhone 1:1 原生像素）；
  * 统一通栏阳极氧化铝固定三槽位底栏：**`FULL | PAPER | 35MM`** + 等宽三键 **`SYNC/BASE` | `SAVE` | `IMMICH`**（切换画幅零位移、无 `ENLARGE 24M`）；`SAVE` 按 Safari Canvas 物理极限（长边 `≤ 4096px`、面积 `≤ 14.8 MP`）后台静默预合成，点击同步栈零 `await` 直呼 iOS 原生 Share Sheet（无丑陋预览弹框）；竖拍 35mm 边框统一逆时针 `-90°` 对齐三端。

---

## 三、全站手势仲裁矩阵与 120Hz 物理红线

1. **三项不可逾越手势红线**：
   * 一切计费或破坏性动作（`ENLARGE 24M` / `REMOVE` / `DISCARD` / `DELETE ROLL` / `CLEAR PACK`）严禁直接绑定手势；本地 `$0` 实时预览（EV 滚花拨轮 / 本地 `RE-ROLL`）与付费云端 `24M` 放大严格分离，后者始终需显式确认触发；
   * 干燥箱 ↔ 收藏盒严禁全屏左右横滑；
   * 滚动与手势全程走 `useRef` + 单 `rAF` / WAAPI 速度继承弹簧（`motionPhysics.ts`），**严禁在 `touchmove` / `scroll` 内触发 React `setState` 或重型 `backdrop-filter`**。
2. **手势分配表**：
   * **底部抽屉下拉关闭**：`useBottomDrawerDrag` 接管顶部 `44px` 拉条与 `scrollTop <= 0`（`> 88px` 或 `vy > 0.55 px/ms` 关闭）；所有底部抽屉统一居中拉条、移除右上角 `×`、支持遮罩关闭、打开前 `blurActiveElement()`。
   * **干燥箱 ↔ 收藏盒**：双指捏合/张开、居中微轨横滑、底座上滑、顶框下拉。
   * **观片器（4× Loupe）**：水平轴专属连续滑帧（自动跳过 `CUT` 空槽）、双击/双指张开下潜 Z-4 1:1 监看层、静止长按 `200ms` A/B 对比、下拉退回底片袋。
   * **Z-4 1:1 监看层**：`scale === 1` 水平切帧（3 槽连续轮播）/ 下拉返回观片器 / 单击切 Clean Mode；`scale > 1` 单指平移；双指捏合先硬停在 `1.0×` 防穿透。
   * **Web Audio 物理微声**：首次手势后懒加载 `AudioContext`（`detent` / `latch` / `switch`），支持 `LabStatusPage` 持久化静音开关。

---

## 四、工程 QA Gate（上线前强制通过）

- [ ] **SSOT 校验**：`validate_catalog_sync.py` 与 `validate_canister_palettes.py` 0 错误；
- [ ] **后端与 Worker 测试**：`modal_worker/tests/` 全绿，`backend` `ruff check` 0 错误、`pytest` 全绿；
- [ ] **前端构建与 E2E**：`npm run typecheck && npm run build && npm run test:e2e`（`frontend/e2e/` 共 **12 项** `390×844` Playwright 冒烟全绿）；
- [ ] **视觉与视口红线**：iOS Standalone PWA 底部无 `62pt` 死边（`--app-vh`）、无白底橡皮筋回弹、无 `will-change: transform` 锁死低清图；
- [ ] **真机验收**：按 [`REAL_DEVICE_TEST_MANUAL.md`](./REAL_DEVICE_TEST_MANUAL.md) 走通完整拍摄→暗房→Immich `v3.3.6` 链路。
