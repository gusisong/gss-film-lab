# GSS Personal Film Lab（`Film Lab`）前端光学规范、手势矩阵与 QA Gate

> **文档定位**：本文件定义 `Film Lab` **现行生效的前端视觉体系、交互手势仲裁矩阵、120Hz 物理动效红线与工程验收门禁**（已移除 Stage 2D-1..2G 历史施工流水账与退役界面）。
> **对应决策**：`ADR-003`、`ADR-017`–`ADR-021`、`ADR-030`、`ADR-033`、`ADR-036`、`ADR-039`–`ADR-045`。
> **摄影师真机操作剧本**：请见 [`REAL_DEVICE_TEST_MANUAL.md`](./REAL_DEVICE_TEST_MANUAL.md)。

---

## 一、全局暗房视觉基线

### 1.1 全暗房「零汉字」与极简机械铭文
* **零汉字范围**：除 `LabStatusPage` / `ModalStatusDrawer` 运维页、用户自定义卷名、`CanisterPeelModal` 胶卷历史小志及 `PRINTER'S NOTE` 三折棉纸手记（自托管 `KingHwaOldSong`）外，**所有暗房操作界面严禁出现汉字 UI 文案与教学长句**。
* **蚀刻图标优先**：统一收敛在 `frontend/src/components/icons/EtchedIcons.tsx`（`strokeWidth="1.5"`、`square`/`miter`），搭配极简英文代号与等宽刻度（`C-41`、`E-6`、`CINE`、`B&W`、`AUTO METER`、`EI`、`PUSH`、`EV`、`BRK`、`CULL`、`PROOF`、`FULL`、`PAPER`、`35MM`）。
* **功能性字号下限**：暗房 UI 功能字号基线 `≥ 12px`（仅物理载体微标豁免）。

### 1.2 Leica 双层字体栈与 60s 西德图录色板
* **字体栈（`frontend/src/tokens/tokens.css`）**：预置私有官方字体 `LeicaSans` / `LG1050` 本地 `.gitignore` 插槽，默认开箱加载开源 `D-DIN` / `DINish`（`tabular-nums`）；暗房手记与卡片采用自托管 `KingHwaOldSong` 与 `@fontsource/kalam`。
* **核心色板**：暖硫化橡胶炭黑 `#12110F`（基底）/ `#1A1816`（面板）/ `#1C1A17`（观片台）/ `#221F1C`（浮层）、典藏象牙白 `#EAE3D2`、暖铅灰 `#B4AA9A` / `#756E63`、暖香槟黄铜 `#C2A679`、安全灯琥珀 `#D98A2B`、复古暗红 `#C93B2B`、`2.8%` 静态微颗粒层。
* **Standalone PWA 规范**：桌面图标仅保留现行生产版平视 35mm 黑铬暗盒（`canister-{180,192,512}.png?v=2`），直角纯正方形 RGB `#0D0D0F`（严禁自带圆角）；`Push-Only /sw.js`（零 `fetch` 拦截 + `Cache-Control: no-cache`）；**全屏 `position: fixed` 容器严禁硬编码 `100dvh` 或 `inset: 0`，统一使用 `--app-vh` Token（`ADR-036`）**。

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
  * 分装电影卷未撕标时标签右上缘呈现微翘贴纸角（`Peel-to-Reveal`）；长按 `400ms` 原位浮出快捷条（空卷 `RENAME · DISCARD`，有帧未显影 `RENAME · DEV`，已显影 `RENAME · RE-ROLL`）。
* **收藏盒（Collector's Shadowbox）**：
  * 单页零滚动动态扩格（$C_{\min}=5, R(C)=\operatorname{round}(C/0.78)$，横屏转置），加载 `160×204` WebP；
  * 默认 **`shells`** 剥皮原壳视图（`49 / 50` 已激活），顶栏一键切回 **`labels`**；
  * Zero-Scroll Scrub 指尖掠过实时刷新底部蚀刻档案铭牌（双指立即中断交还 Pinch）；
  * 上拉抽屉内含全宽独立分段条 **`EMULSIONS | OPTICS | SHELLS`**（`SHELLS` 未解锁槽位为黑曜石轮廓光剪影防剧透）。

### 2.3 3D 暗盒标本托盘选卷台（`FilmStockDrawer` · `ADR-043`）
* 三段固定 Flex（顶栏吸顶 + 中部 3D 暗盒托盘独立滚动 + 底部滚花 `EI`/`PUSH` 拨轮与击发键永久吸底可见）。
* 工艺锚点速跳：`C-41`（17）· `E-6`（8，含 `K-14`）· `CINE`（7）· `B&W`（7）；顶栏右侧等高 `40px` **`◉ AUTO METER`** 开关（新卷默认 `ON`）。
* 滚花拨轮：`pointer` 捕获、`0.90` 油压惯性衰减、`1.8px` 滚珠落槽回吸、动态香槟斜向高光；反转片滑下 `E-6 LOCK` 机械锁片。
* *已退役*：原 `film-tabs/` 2D 机背纸盒标墙已正式下线。

### 2.4 PrintFile 35-6B 零文字光学态与 `PRINTER'S NOTE`
* **Level 1（6×6 无酸底片袋）**：废除 `24M` / `±` 文字角标，统一以光学与几何编码传达状态：
  * 红蜡笔划除：`opacity: 0.35` + `180ms` 中国红斜杠；
  * 已显影小样：内敛明度；
  * 已精冲 24MP：全亮 + **四角裁切准星** + **左下 `3.5px` 琥珀蜡点**（重改待重放大区分）+ **右下几何形态微标**；
  * 硬删除中间帧保留物理 **`CUT` 剪片空槽**（帧号永久冻结不重排）。
* **底部 `PRINTER'S NOTE`**：三张横向吸附推荐卡（`CHARACTER | ★ BEST MATCH | CONTRAST`，严格适配 iPhone 17 首屏零纵向溢出）+ 120Hz 三折痕 `240gsm` 棉纸 `PRINT LOG`（`KingHwaOldSong`）+ 异步 `TEST STRIP` 三卷光谱对比。

### 2.5 统一 4× ISO 1007 观片器 → 内嵌 Z-4 1:1 24MP 监看层（`ADR-036/041/044`）
* **4× 光学观片器（`FilmStripModal`）**：
  * 整条零 `<mask>` 连续 ISO 1007 / SMPTE 93（KS/BH，`0.352mm` 拱高 + D50 外散射晕影）SSOT SVG 齿孔轨（`38:35` 槽宽比、每槽 `8` 孔、跨帧零缝错位、双层 SSOT `shared/film_rebate_specs.json` 12 家族模板与实拍校准边字、连体梳状 ISO 1007 DX 码、ISO 1007 `N → NA` 排布、富士全系 Pixel-LED 点阵与阶梯五边形箭头、64 孔连续 Keykode 开放零 `ChakraPetch` + `5×7` 实心像素小字与按卷动态序列号/实拍年份，与 Z-4 24MP 监看及后端导出 100% 同源）；**竖拍照片在片门内维持 `is-portrait-ccw` 90° 横躺**；
  * 两行无冗余徕卡顶栏 + 镜筒 12 点钟光学宝石灯 + 6×6 小地图；
  * **嵌入式双行黑铬控制台**：`EV` 读数 + `KnurledEvWheel` + **`BRK`**（纵向 7 档包围曝光试条 `+1.0 → 0.0 BASE → -1.0`，`$0` 秒级应用）+ `1:2` `CULL / PROOF`；静止长按底片 `200ms` 触发持久化 A/B 基准对比。
* **内嵌 Z-4 1:1 24MP 监看层（`LoupeEnlargerInspectLayer`）**：
  * 在观片器内 **双击或双指张开** 直潜 Z-4（已彻底取消独立 24MP 晾片室与 `PrintLightboxModal`）；
  * 3 槽连续轮播、`L0→L1→L2` 持久底图（peek 槽位零黑闪）、`settledZoom` 重采样（**严禁 `will-change: transform`**）、Clean Mode 与最高 `8×` 缩放（`5.5×` ≈ iPhone 1:1 原生像素）；
  * 集成 **`FULL | PAPER | 35MM`** 实时预览、独立同步锁存开关、单张按住放大 `HoldToEnlargeButton` 与**零 `await` 同步 `<a href="immich://...">`** 原生直跳（开启装裱后 `1.5s + 4.5s` 快速复检）。

---

## 三、全站手势仲裁矩阵与 120Hz 物理红线

1. **三项不可逾越手势红线**：
   * 一切计费或破坏性动作（`DEV` / `RE-ROLL` / `PROOF` / `24M` / `REMOVE` / `DISCARD` / `DELETE ROLL`）严禁直接绑定手势；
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
