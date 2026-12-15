# GSS Personal Film Lab（`Film Lab`）PWA 前端体验、交互亮点与真机验收指南（v3.4 基准）

> **文档用途**：本文件为交付 AI 工程助手（Antigravity）的最终 UI/UX 重构、60s 西德图录复古视觉、德系机械物理反馈、35mm 暗盒管线、收藏柜/档案统计与真机/`mac-server` 验收执行基准，配合 `docs/PRD.md`、`docs/DECISIONS.md`（`ADR-003`、`ADR-004`、`ADR-010`、`ADR-013`、`ADR-015`、`ADR-016`）及 `agent.md` 使用。
> **核心目标**：彻底消除“深色网页表单/通用修图 App”感，将 `Film Lab` 塑造成一台装进 iPhone / iPad 里的**1960s 西德精密光学暗房器材**。
> **核心铁律**：全暗房界面**零汉字、零小白教学文案、去调参味**；以 `1.5px` 金属蚀刻图标、暖硫化橡胶炭黑（`#12110F`）与暖香槟黄铜（`#C2A679`）机械刻度构建纯粹的资深徕卡胶片玩家体验。

---

## 一、全局视觉基线与 PWA 桌面图标 / 启动屏规范

### 1.1 全暗房「零汉字」与极简词库红线
* **适用范围**：除「Modal 通道与账本」后台诊断抽屉允许保留中文运维指标外，**所有暗房前端界面**（PIN 锁屏、干燥箱片库、暗盒收藏柜、档案统计铭牌、新建暗盒、选卷台、PrintFile 底片袋、Level 2 胶片带、Level 3 10× 放大镜、Print Box 交付面板）**严禁出现任何汉字 UI 文本与说明性长句**（仅用户自行输入的卷主题名允许包含中文；彻底移除旧版“物理人话注释”与任何中文状态胶带贴纸）。
* **金属蚀刻图标优先**：所有功能入口与参数均以 `1.5px` 极细线条模拟相机机顶金属蚀刻图标，必要时仅配极简英文缩写与物理刻度：
  * 工艺与分组：`C-41 · NEG`、`E-6 · SLIDE`、`CINE · MOTION`、`B&W · SILVER`、`UNEXPOSED`
  * 机械刻度：`EI`（`0` / `+⅔` / `+1`）、`PUSH`（`N` / `+1` / `+2`）、`EV`（`-2.0` .. `+2.0`）、`BPM`（`OFF` / `⅛` / `¼`）、`WB`（`AS` / `80A` / `80B` / `85` / `85B`）、`E-6 LOCK`
  * 动作与状态：`PULL TO LOAD`、`RELEASE TO LOAD`、`LOAD FIRST ROLL`、`LOAD`、`DEV`、`DEV +N`、`RE-ROLL`、`RE-DEV`、`PRINT`、`PROOF`、`SAVE`、`CULL`、`RESTORE`、`REMOVE`、`DISCARD`、`ADD DNG`、`PURGE RAW`、`FULL` / `35MM`、`HOLD A/B`、`24M`

### 1.2 Leica 专用英文字体双层无缝栈
在 `frontend/src/tokens/tokens.css` 与 `frontend/public/fonts/` 中建立双层字体回退体系：
1. **私有官方字体本地插槽（最高优先级）**：预置 `@font-face` 声明 `LeicaSans`（现代菜单）与 `LG1050`（经典机顶/镜头刻字），用户将官方 `.woff2` 文件放入 `frontend/public/fonts/`（加入 `.gitignore`，严禁提交版权字体）即可零改代码生效。
2. **开箱即用默认字体**：内置开源 **`D-DIN` / `DINish`**（德标 DIN 1451 高精度复刻，全等宽 `tabular-nums`），还原 Leica 镜头标尺与机顶刻字的刚硬几何数字质感。

### 1.3 PWA 图标视觉方向（平视 35mm 黑铬暗盒为现行生产方案）与 iOS 硬约束
拒绝“复古小相机”花哨拟物，统一采用 **60s 西德图录平视暗盒** 工业几何抽象：
* **现行生产方案（平视 35mm 黑铬暗盒 `icon-canister.svg`）**：哑光阳极氧化黑铝直角正方形底（`#0D0D0F` 微弱径向提亮），正中央放置一枚 **深邃简约平视视角 35mm 黑铬暗盒**（[`icon-canister.svg`](../frontend/public/icon-canister.svg) 光栅化导出 `canister-{180,192,512}.png?v=2`），兼顾暗黑模式与主屏识别度。
* **历史备选方案（保留于 `frontend/public/`）**：`rangefinder`（3:2 横向亮线取景框）、`canister_frame`（俯视暗盒+切角框）、`loupe`（D50 灯箱放大镜）。
* **iOS / iPadOS 资产硬约束**：
  1. **严禁自带圆角**：输出纯净直角正方形 PNG（`180×180`、`192×192`、`512×512`），由 iOS 系统自动裁切 Squircle 超椭圆蒙版；主视觉（含 4 道切角框）严格收敛在中心 **72% 安全区**内。
  2. **无缝暗色启动屏（Splash Screen）**：`manifest.webmanifest` 与 iOS 启动图背景色严格锁死 `#12110F`（暖硫化橡胶炭黑），杜绝冷启动白屏闪切；中央仅置等宽细字 `FILM LAB` 与极弱琥珀呼吸点。
  3. **深色 / 色调模式可读性**：在 iOS 主屏幕深色与单色调图标模式下，核心几何轮廓保持清晰不糊。
  4. **全局 60s 西德图录质感与黑铬实体键**：`tokens.css` 统一使用 `#12110F`（基底）/ `#1A1816`（面）/ `#1C1A17`（放大镜）/ `#221F1C`（浮层）、典藏象牙白 `#EAE3D2`、暖香槟黄铜 `#C2A679`、复古暗红 `#C93B2B` 与全局 `2.8%` 静态 SVG 微颗粒底纹；所有主操作键统一为「黑铬机身实体机械键 + 左侧 `6px` 凹陷式安全灯琥珀指示点 + `1.5px` 键程按压反馈」。

---

## 二、首页片库：零占位下拉装卷、3 列干燥箱、单页收藏柜与档案统计

所有颜色、间距、圆角与机械阻尼曲线（`--ease-mechanical`、`--ease-detent: cubic-bezier(0.2, 0, 0, 1)`）统一收敛于 `frontend/src/tokens/tokens.css`，并兼容 `prefers-reduced-motion`。

### 2.1 极简单行 48px 顶栏（彻底净化，零新建按钮占位）
* 彻底删除首页副标题、大橙块装卷按钮及顶栏 `+` 按钮；去掉包裹货架的圆角灰边框大卡片，让深色防潮箱内腔铺满全屏。
* **唯一单行 48px 顶栏**：
  * **左侧**：3:2 旁轴取景框微标 + `FILM LAB`（轻点此区域平滑滚回页面最顶部，方便深处翻阅后顺手下拉装卷）；
  * **右侧仅保留 2 枚静态工具图标**：
    1. **双态视图切换图标**：在干燥箱视图显示 **`3×3` 密格方框**（点击切入暗盒收藏柜）；在收藏柜视图原位切换为 **双层横向搁板图标**（点击返回干燥箱）；
    2. **微缩状态灯 `●`**：点击滑出「Modal 通道与账本」后台诊断抽屉。

### 2.2 零占位「120fps 下拉装卷（Pull-to-Load）」交互规范
彻底消除悬浮按钮与固定首格占位，适配左手/双手无差别操作：
* **静态（0px 占位）**：顶部隐藏装片槽固定 `76px` 以 `position: absolute; top: -76px` 悬置，干燥箱顶栏下方直接紧贴吸顶月份条与 3 列暗盒层板，界面纤尘不染。
* **一段拉动（`0 → 67px`，`96 * tanh(dy / 140)` 渐进阻尼）**：原生 `{ passive: false }` 方向锁仅在 `window.scrollY <= 0` 且纵向向下拉时接管，通过 `useRef` + `rAF` 直写 `translate3d`（拖拽期剥离 `transition`、零帧间 `setState`），中央金属蚀刻 35mm 装片图标随下拉距离渐亮展开，配极简 `D-DIN` 细字 **`↓ PULL TO LOAD`**。
* **二段越阈（`>= 68px`）**：越过阈值瞬间触发一次状态切换、过片锁止微声（`latch`）与触觉反馈，图标与文字切换为安全灯琥珀（`#D98A2B`）**`RELEASE TO LOAD`**；松手以 `360ms` 油压阻尼曲线回弹并弹出极简新建卷名小窗（仅填卷名，默认预填当日日期如 `2026.12.05`，**严禁强制此时选择胶卷**），确认后哑光纯黑未定卷暗盒（`unexposed_black`）原地落入第一排左一格。
* **iOS PWA 防冲突与零卷空态兜底**：
  * 保持 `overscroll-behavior-y: none` 严禁触发 Safari 白底回弹；
  * 当整个片库为 **`0 ROLLS`** 时，干燥箱首屏中央保留一枚细线虚影暗盒 + `LOAD FIRST ROLL` 作为首次引导，建出第 1 卷后即刻退回纯粹的「下拉装卷」模式。

### 2.3 四端响应式网格、年/月吸顶与「方案 A」玻璃显影缸
* **网格密度**：iPhone 竖屏（iPhone 17 `402×874 pt` 基准）**`3 列`**（每格约 `120 pt`，暗盒约 `82×104 pt`，一屏稳放 9–12 卷）；iPhone 横屏 **`5 列`**；iPad 竖屏 **`4–5 列`**；iPad 横屏 **`6 列`**。
* **彻底去冗余铭文与贴纸**：**彻底移除旧版右上角牛皮胶带状态贴纸**，严禁在暗盒上覆盖状态角标，层板下方亦严禁重复印写胶卷型号；仅保留 **2 行单行截断微排版**：
  1. 第 1 行：卷主题（`12px` 暖白）；
  2. 第 2 行：本地时区日期与张数（`10.5px` 等宽暖铅灰，如 `12.04 · 14/36`，后端 UTC `created_at` 明确带 `Z` 后缀并转设备本地时间，EXIF `DateTimeOriginal` 保持机身本地原值；凡 `!roll.stock_locked` 或空卷未封存一律以琥珀字显示 `UNEXPOSED · N/36`）。
* **EXIF 年/月吸顶时间轴**：后端严格按卷内第一张底片的 EXIF `DateTimeOriginal` 归类年/月倒序排列（仅 `0/36` 空卷临时回退本地 `created_at`）；空月份自动隐藏。吸顶条高 `28–30 pt`，半透明磨砂炭黑，左 **`2026 · 12`**、右 **`4 ROLLS`**，轻点滑出「年/月速跳索引浮层」。
* **2.5D 立体陈列龛与「方案 A」真圆柱硼硅玻璃显影缸**：干燥箱采用 `.app-shell.is-viewport-locked` 视口锁死 Flex 滚动容器（`overflow-x: hidden; touch-action: pan-y`），以单 `rAF` 视口裁剪 4 平面 2.5D 空间视差驱动：**平面 0** 为 `0.65×` 慢速颗粒背板；**平面 1** 为严格匹配暗盒 20° 俯视透视的 `48px` 拉丝暗炭铝纵深台面 + `10px` 暖香槟倒角前缘（`perspective(460px) rotateX(56°–69°)` 与 `scaleY(0.84–1.16)` 随滚动轻微呼吸，下方配永久柜顶投影）；**平面 2** 为保持正立锐利、无梯形歪斜的放大暗盒（`96% × 98%` + `±3.5px` 微纵深视差 + 轮廓 `drop-shadow`），落于台面中段并配 3 层接触 AO / 投射影 / 暖金属反光，行间叠加无接缝 `mask-image` 光照衰减；**平面 3** 为视口锁定顶置暖白光锥、左右柜壁暗角及极克制玻璃门斜向微弱反光（配合底部毛毡 `tanh` 阻尼止点）。单页收藏柜同步将暗盒单元格内边距收窄至 `1px` 并对缩略图叠加 `scale(1.06)` 放大。后台执行 `developing` / `printing` 时，`BorosilicateTankOverlay.tsx` 以零 `backdrop-filter` 纯 SVG 绘制约 20° 微俯视真圆柱硼硅玻璃缸（双层口沿、`#EAE3D2` `22%` 外沿高光、左右对称玻璃壁厚折射光柱与椭圆弯月面液位）。
* **长按暗盒快捷操作条（`400ms`）**：静止按住干燥箱暗盒 `400ms` 下沉 `scale(0.96)` 并原位浮出极简操作条（空卷 `RENAME · DISCARD`；有帧未显影 `RENAME · DEV`；已显影 `RENAME · RE-ROLL`；严禁非空 `DELETE ROLL`），点击 `DEV` / `RE-ROLL` 原位弹出选卷台以便直接观察显影缸注液。

### 2.4 35mm 暗盒「AI 视觉锚点生图 + Python 像素归一化」管线（`ADR-015 v4`）与三道门禁
正式废弃旧版 Blender 建模 / UV 烘焙 / Pillow 3D 渲染方案，执行 **`ADR-015 v4`** 管线，同步产出 28 枚（27 款胶卷 + `unexposed_black`）`660×840` 主图（`.png` + `.webp`）与 `160×204` 收藏柜超轻缩略 WebP，以及 27 张 `256×256` `1:1` 机背方块标：
1. **视觉规范与视觉锚点锁定**：
   * 采用 **1960s 西德工业图录喷绘风（Mid-Century Leitz / Agfa Catalog Style）**，严禁卡通黑描边，固定约 **18°–20° 微俯视视角**、纯圆形深炭黑缎面钢盖与暖香槟/古铜金属卷边、中空黑塑料片轴及左切向 C 形哑黑植绒护边；
   * 全套 28 枚（27 款已显影胶卷 + 拉丝素钢初始暗盒 `unexposed_black`）一律无外露片头，统一保持干净的干燥箱搁板轮廓；
   * 正面仅保留 **2–3 块微降饱和复古油墨主题色块 + 极简竖排大号商业品牌名与胶卷型号**（去除条码、DX 码与警示小字）。
2. **确定性自动化工具链**：
   * `scripts/specs/canister_palettes.json` + `scripts/validate_canister_palettes.py`：由实拍图提炼核心主题色与构图模板，固化 28 枚配色表并生成标准化 AI Prompt 与 **门禁 1** 色卡拼图；
   * **门禁 2（原稿质检）**：人工核查 `scratch/ai_canisters_raw/<stock_id>.png` 的品牌/型号拼写、20° 俯角与无多余片头；
   * `scripts/normalize_canisters.py`：自动高精度 `#0D0D0F` / 中灰棚拍背景边界连通域抠底与边缘色彩去污、对中灰棚拍外缘 `2–3px` 自动执行暖暗室环境色收边（`_apply_darkroom_edge_wrap`）、忽略右伸片头的主筒身中心轴与 `85%`（`--body-height-ratio 0.85`）高度归一化、底部 `0 px` 齐平校准，导出 `660×840`（`.png`/`.webp`）与 `160×204`（`thumbs/*.webp`），并生成 **门禁 3** 验收拼图 `scratch/canisters_28_review.png`；
   * `scripts/generate_film_tabs.py`：基于 `canister_palettes.json` 自动矢量绘制 27 张 `256×256` `1:1` 机背方块标至 `frontend/public/film-tabs/<stock_id>.webp`。

### 2.5 单页「暗盒收藏柜（Collector's Shadowbox）」与全局档案统计铭牌
点击首页顶栏双态图标平滑切入，将「实体陈列赏玩」与「全局统计」合二为一：
* **严格单页零滚动（Zero-Scroll Fit）**：外框呈 `11px` 厚深胡桃炭黑立体画框（45° 斜切微高光 + `1px` 暖香槟铜内镶边 + 内腔凹陷阴影），内部以 `1.5px` 深黑隔板切分格位，空槽配内凹深绒阴影（`inset 0 2px 6px rgba(0, 0, 0, 0.72)`）。容器锁死 `height: 100%; overflow: hidden`，绝不出现上下滚动条。
* **通用动态扩格算法（精准命中 `30 / 48 / 63 / 80 / 108` 及以上）**：
  * 设有效卷总数为 $N$，竖屏目标列行比系数 $k = 0.78$，最小起步列数 $C_{\min} = 5$；
  * 从 $C = 5$ 开始递增，对应行数 $R(C) = \operatorname{round}(C / 0.78)$，取满足 $C \cdot R(C) \ge N$ 的最小整数 $C$：$N \le 30 \Rightarrow 5 \times 6 = 30$；$31 \le N \le 48 \Rightarrow 6 \times 8 = 48$；$49 \le N \le 63 \Rightarrow 7 \times 9 = 63$；$64 \le N \le 80 \Rightarrow 8 \times 10 = 80$；$81 \le N \le 108 \Rightarrow 9 \times 12 = 108$；$N > 108$ 按同一公式继续扩展（如 $10 \times 13 = 130$）；
  * **横屏自适应**：当视口宽大于高（$W > H$）时，保持同容量档位并将行列互换为 $R \times C$。
* **排序、指尖掠过查卷（Zero-Scroll Scrub）与性能铁律**：严格按拍摄时间**正序（最早 → 最新）**从左上角第 1 格逐行往右下角填满，强制加载 `160×204` 超轻缩略 WebP（共 28 个文件复用于全部格位），保证 108 格满载在 iPhone 上保持 120fps 零卡顿。格栅容器锁定 `touch-action: none; user-select: none;` 并取消旧中间 `OPEN` 浮条：轻点（`< 180ms` & `< 8px`）直接进入该卷；按住 `>= 180ms` 或移动 `>= 8px` 进入 Scrub 模式，命中木格亮暖香槟边框、底部铭牌实时切为单卷详情并触发轻 `detent` 脉冲，松手恢复全局档案统计（不跳转）；检测到双指（`touches.length >= 2`）立即中止 Scrub 交由 Pinch 处理器张开切回干燥箱。
* **底部「蚀刻档案铭牌（Archive Plaque）」与全局统计（`GET /api/v1/stats/archive`）**：
  * **严格数据口径**：仅统计**有效卷**（`frame_count > 0` 且已完成显影锁定胶卷型号，排除空盒与未定卷纯黑潜影）；底片数量统计**总导入帧数（含红蜡笔划除帧）**，**不显示 24MP 精冲数**；时间跨度取全部有效卷内最早与最晚 EXIF `DateTimeOriginal`。
  * **常态铭牌**：嵌于收藏柜黑框正下方，单行左显时间跨度（如 `2026.01 — 2027.01`）、右显总卷数与总帧数（如 `42 ROLLS · 1,428 FRAMES`），紧贴其下为一条 **`6px` 高的乳剂光谱比例色带（Emulsion Spectrum Strip）**（按各卷底片占比切分品牌色段）。
  * **点击 / 上拉铭牌展开分卷明细抽屉**：默认仅展示 `roll_count > 0` 的已拍胶卷降序明细（`14×14px` 迷你色块 + `PORTRA 160` + 右侧等宽 `12R · 418F` + 底部 `2px` 比例细线），底栏极简注记 `X / 27 EMULSIONS`（零重型图表库）。

---

## 三、装卷解耦、工艺聚合选卷台与可拖拽 Leica 滚花拨轮

### 3.1 新建卷解耦与纯黑潜影态铁律
* 通过下拉装卷建卷时，极简弹窗**只填卷名**（默认预填日期如 `2026.12.05`），**严禁强制此时选择胶卷**。
* 凡尚未执行「入罐显影」的新卷（含 `0/36` 空卷与潜影卷），干燥箱与停泊栏中**一律渲染无标拉丝素钢初始暗盒（`unexposed_black`）**；显影完成后正式换装商业贴纸（同时通过约 `650ms` 化学浮现交叉淡入让底片从安全灯单色潜影浮现色彩）。

### 3.2 抽屉三段式固定结构（机顶拨轮与击发键永久可见）
选卷抽屉（`height: 88%`）必须采用严格的 `display: flex; flex-direction: column; overflow: hidden` 三段布局：
1. 顶部吸顶头（`flex-shrink: 0`）；
2. 中部独立滚动纸盒标墙（`flex: 1; min-height: 0; overflow-y: auto`）；
3. 底部永久吸底阳极氧化黑铝机顶控制区（`flex-shrink: 0`）。
**严禁需要向下滚动才能看到拨轮或击发按钮（`DEV` / `RE-ROLL`）**。

### 3.3 按工艺聚合 + 品牌排序的「机背纸盒方块标墙」（4 列纯净卡面）
27 款 `1:1` 纸盒底标（资产路径 `frontend/public/film-tabs/<stock_id>.webp`，由 `scripts/generate_film_tabs.py` 基于 `canister_palettes.json` 生成）采用 **4 列紧凑网格**、纯净呈现原图（彻底移除底部渐变遮罩与重复文字浮层，仅保留 `onError` 纯文字降级兜底；选中态为 `1.5px` 暖香槟黄铜高光边框 `#C2A679`），按 4 大工艺聚合、组内按品牌排序：
* **`C-41 · NEG`（11 款）**：Kodak（`PORTRA 160`、`PORTRA 400`、`PORTRA 800`、`EKTAR 100`、`GOLD 200`、`ULTRAMAX 400`、`AEROCOLOR 100`）｜ Fujifilm（`PRO 400H`、`SUPERIA 400`、`FUJI C200`）｜ Harman（`PHOENIX 200`）
* **`E-6 · SLIDE`（3 款）**：Fujifilm（`PROVIA 100F`、`VELVIA 50`）｜ Kodak（`E100`）
* **`CINE · MOTION`（6 款）**：Kodak（`VISION3 50D / 5203`、`VISION3 250D / 5207`、`VISION3 200T / 5213`、`VISION3 500T / 5219`）｜ CineStill（`400D`、`800T`）
* **`B&W · SILVER`（7 款）**：Ilford（`FP4 PLUS`、`HP5 PLUS`、`DELTA 3200`）｜ Kodak（`T-MAX 100`、`TRI-X 400`、`DOUBLE-X 5222`）｜ Fujifilm（`ACROS 100 II`）

### 3.4 真实可拨动：阳极氧化黑铝「滚花金属拨轮（Knurled Drum Dial）」
* 内凹倒角金属窗框 + 纵向细密滚花纹理 + 左右柱面暗角渐变 + 顶部正中**徕卡红三角基准刻痕（`▼`）**；左侧仅刻 `14px` 蚀刻图标（`[±]` `EI`、`[⚗]` `PUSH`），滚筒仅印白/红漆档位 **`0` · `+⅔` · `+1`** 与 **`N` · `+1` · `+2`**。
* 绑定 `pointerdown / pointermove / pointerup` + `setPointerCapture` 与 `touch-action: none`，支持 **1:1 连续横向拖拽**、首尾端 $\tanh$ 非线性阻力、`rAF` 0.90 油压惯性衰减、`~150ms` `1.8px` 滚珠落槽回吸、动态香槟斜向高光视差（`0.35×`）与跨档机械微声反馈；选中 `E-6` 反转片时上方滑下 **`E-6 LOCK`** 金属锁片。

---

## 四、卷详情顶层架构、PrintFile 35-6B 三级检视、PIN 锁屏与物理光影动效

### 4.1 唯一 48px 单顶栏 + 46px「灯箱旁微缩暗盒停泊信息栏」
* **单行 48px 顶栏**：进入卷详情隐藏全局顶栏，保留唯一单行导航栏：左 `<` 返回；中置双图标机械切换拨片——**三横条胶片带（Contact Sheet `6×6`）** ↔ **双层装裱框（Print Box `24M`）**；右仅留 `···` 图标（提供 `ADD DNG`、`PURGE RAW`、空卷时 `DISCARD` 等极简菜单）。
* **46px 灯箱旁微缩暗盒停泊栏**：紧接 48px 顶栏下方设置常驻暗房台面停泊条，左侧停泊一枚 **`22×28px` 真实微缩暗盒**，紧邻右侧 3 行极简低调铭文：
  1. 自定义卷名（`11.5px` 暖白，单行截断）；
  2. 拍摄日期与帧数进度（`9.5px` 等宽银灰，如 `2026.12.04 · 24/36`）；
  3. 当前胶卷工艺铭文（`9.5px` 金属灰，如 `PROVIA 100F · E-6 ▾`，轻点直达 `RE-ROLL`；显影/精冲中无缝切为呼吸态遥测，如 `C-41 · 38.0°C` / `E-6 · 38.0°C`）。

### 4.2 空卷单入口、「接触印相 vs 24MP 终稿」视觉阶梯与默认 `FULL` 交付
* **空卷单入口**：直接平铺空白 6×6 无酸底片袋，正中央悬浮唯一细线圆环 `+`（`LOAD`）。
* **三阶介质视觉反差（废除旧版绿色圆点）**：
  * 红蜡笔划除：`opacity: 0.35` + `saturate(0.2)` + `180ms` 中国红 SVG 斜杠（`#E03C31`）；
  * 已显影小样（`contact_ready`）：`82%` 内敛明度；
  * 已精冲终稿（`print_ready`）：放大机白光扫过后跃升 **100% D50 全亮通透 + 银色四角裁切准星 `⌜ ⌝ ⌞ ⌟` + 右下角蚀刻 `24M` 冲孔标**（若 `print_dirty = true`，准星与冲孔转琥珀虚线提示 `RE-DEV`）。
* **Print Box 24MP 交付默认值**：在 Film Lab 的 Print Box 交付面板中，**默认选中并保存 `FULL`（无齿孔 24MP 纯净全画幅母版）**，仅当用户对个别照片有分享/赏玩需求时按需单张切换 **`35MM`**（读取后端预合成带 ISO 1007 齿孔边条版本）并通过 `navigator.share` 直存 Apple 相册。
* **任意阶段 `ADD DNG` 与 `DEV +N`**：任意活跃阶段均可在 `···` 中追加 DNG（落本地潜影、自动继承整卷配方），底部显式出现 **`DEV +N`** 补冲入口，绝不自动发起云端渲染计费。

### 4.3 Level 2 连续 35mm 胶片带、Level 3 光学放大镜与 4 位 PIN 锁屏
* **Level 1（6×6 无酸底片袋总览）**：去杂框与去水印，以无酸底片袋热压封口纹分隔 6 条微缩 35mm 胶片带，区分反转片 D50 透光白微光与负片深炭暗房背板情绪，图上零文字角标遮挡；硬删除留下的中间空槽显示暗灰剪片空槽。
* **Level 2（单条 6 帧聚光灯）**：`backdrop-filter: blur(14px)` 压暗背景，采用 `l2-middle-viewport`（`flex: 1; min-height: 0; overflow: hidden`）+ `height: 100%` 垂直轨道 `translate3d(0, calc(-activeStripIdx * 100% + dragPx), 0)` 杜绝停在两带之间；方向手势锁支持上下滑切条（越界 $\tanh$ 阻力）、左右滑帧（每帧上下各 8 枚竖长 KS 齿孔，片基与齿孔区零文字/按钮遮挡，横拍/竖拍外缘均附 `1px` 暗房片门裁切细线 `rgba(194, 166, 121, 0.14)`）；`rAF` 像素级横向滚动实时联动右上角 `6×6` 蚀刻缩图琥珀点，底部 EXIF 铭文使用 `.filter(Boolean).join(' · ')` 杜绝空分隔点；三通道退出（双指捏合 / 点缩图 / 点空区）。
* **Level 3（10× 观片放大镜与单张光学暗房台）**：画布衬底锁定中性暖暗灰 **`#1C1A17`**（严禁纯黑 `#000000`）；顶部只读整卷铭文 + 右上角 `···`（包含硬删除单帧 **`REMOVE`**，删帧后存留帧号永久不变）；底部支持惯性微滑与落槽回吸的横向机械游标 `EV` 刻度尺（`0.1 EV` 刻线 + 零位琥珀三角 + 双击归零）与 `--ease-detent` `BPM`（`OFF`/`⅛`/`¼`）/ `WB`（`AS`/`80A`/`80B`/`85`/`85B`）分段档位（**严禁中文长句说明**）；单击纯净观片、双击 2× 检焦、`PROOF` 改参亮琥珀、出样后角落浮现 **`HOLD A/B`**（按住对比上一版小样）。
* **PIN 锁屏**：纯暖炭黑底 + **4 枚等宽圆点** + 居中黑铬机械数字键盘，输完第 4 位**自动提交解锁**（无多余确认按钮与中文说明）。

### 4.4 实体物理动效、动态光影与 Web Audio 微声红线（60/120fps）
1. **干燥箱 ↔ 底片袋（FLIP 暗盒飞入停泊 / 归位）**：点击暗盒后平滑缩小并沿自然弧线（`360ms` 带质量阻尼弹簧）飞入顶部 46px 停泊栏左侧 `22×28px` 位置，点亮 D50 径向背光灯箱；返回时灯箱熄灭、微缩暗盒放大精准落回干燥箱层板接触影。
2. **Level 1 ↔ Level 2 / Level 3**：FLIP 真实坐标缩放 + 光学对焦落位；仅动画 GPU 合成属性（`transform`、`opacity`、`backdrop-filter`），抽屉/切条统一 `340–420ms` 带质量阻尼弹簧与 `1.5px` 机械键程按压反馈，严格兼容 `prefers-reduced-motion`。
3. **听觉代偿触觉（Web Audio 物理微声）**：在首次手势后懒加载 `AudioContext`，针对滚珠跨档（`detent`）、下拉越阈（`latch`）与按键击发（`switch`）合成 `4–8ms`（`gain <= 0.05`）低频脉冲，并在「Modal 通道与账本」抽屉提供持久化开关（默认开启，遵循硬件静音拨片；生产构建收起桌面图标调试预览）。

---

## 五、iPhone / iPad 真机 PWA 与 `mac-server` 验收测试剧本（QA Gate · 阶段 2C）

部署至 `mac-server` 并通过 Tailscale Serve HTTPS 安装到 iPhone 与 iPad 桌面后，必须逐项通过以下 5 组实测：

### 1. 暗室低光视觉体检与零汉字红线（关灯、屏幕 50% 亮度）
- [x] **暗盒边缘洁净度**：全量 27 款商业复古暗盒及 `unexposed_black` 兜底暗盒（统一约 20° 微俯视、暖香槟卷边、左侧 C 形黑绒，仅 `unexposed_black` 带片头，且底边严格 `0 px` 齐平、`--body-height-ratio 0.85` 放大输出并经暗室收边）在 `#12110F` 深底上无灰白抠图边、锯齿或透明通道杂色，3 层接触阴影自然落地于 2.5D 拉丝暗炭铝纵深台面中段。
- [ ] **全暗房零汉字**：核查 PIN 锁屏、3 列干燥箱、收藏柜、档案铭牌、选卷台、Contact Sheet、Level 2、Level 3 与 Print Box 全程零汉字 UI 文案（除用户卷名与后台「Modal 通道与账本」抽屉）。
- [ ] **6×6 总览与三阶反差**：红蜡笔 `0.35`/斜杠、小样 `82%`、24MP `100%` 银色四角准星 + `24M` 冲孔与 `print_dirty` 琥珀虚线扫一眼可辨。

### 2. “伪原生”边界、Pull-to-Load 与 120fps 收藏柜验收
- [ ] **无橡皮筋露白与 120fps 下拉装卷**：各页面上下猛划不触发 Safari 露白；干燥箱顶部 `Pull-to-Load` 在 `0→67px` 全程 120fps 纯 GPU 展开、`>=68px` 切换琥珀 `RELEASE TO LOAD` 与锁止微声，建卷仅填卷名且落入纯黑 `unexposed_black`。
- [ ] **单页零滚动收藏柜**：竖屏 `5×6`→`9×12` 与横屏转置严格一屏零滚动，120fps 零卡顿；底部档案铭牌与上拉抽屉数据口径精确（总导入帧数含红蜡笔、不含 24M）。
- [ ] **FLIP 过渡与三段选卷抽屉**：干燥箱暗盒 FLIP 飞入 46px 停泊栏顺滑；选卷抽屉无须滚动即可拖拽 `EI`/`PUSH` 滚花拨轮；`E-6` 胶卷滑下 `E-6 LOCK` 锁片。
- [ ] **安全区与防长按**：适配 `env(safe-area-inset-*)`，禁用长按菜单与文本选中；`index.html` / `manifest.webmanifest` 返回 `Cache-Control: no-cache`。

### 3. iPhone 竖屏单手大拇指极限测试
- [ ] 单手握持 iPhone 完成完整链路：**4 位 PIN 自动解锁 → 下拉装卷 → 选暗盒 FLIP 进入 → 点开 Level 2 垂直切条与横向缩图联动 → 划红蜡笔 → Level 3 拖拽 EV 标尺与 BPM/WB 分段 → 点击 `PROOF` → `HOLD A/B` 对比**。

### 4. 真机抗中断、成片 EXIF、`FULL`/`35MM` 交付与 Immich 硬链接闭环
- [ ] **锁屏抗中断**：通过 iOS「文件」App 批量上传 5–10 张真实 M10 DNG，中途锁屏 15 秒再解锁，验证 Wake Lock、断点续传与 `visibilitychange` 立刻刷新后台冲扫进度。
- [ ] **默认 `FULL` 与按需 `35MM`/`PAPER` 存入相册核验**：验证 Print Box 24MP 晾片绳与单帧灯箱（`PrintLightboxModal`）默认保存 `FULL` 无齿孔 24MP 纯净全画幅母版，并可按需切换单张 `35MM` 齿孔版或 `PAPER` 相纸白边版通过 `navigator.share` 存入 Apple 相册；确认原始快门时间、`Leica M10` + 镜头 EXIF 与 `sRGB` ICC 完整一致。
- [ ] **`RE-ROLL` / 增删帧 / `DELETE ROLL` / `immich-prints/` 联调核验**：验证任意阶段 `ADD DNG` + `DEV +N`、统一观片器 `REMOVE`（存留帧号不重排、保留物理 `CUT` 空槽）、空盒 `DISCARD`、非空测试卷在 `···` 底部通过精确输入卷名触发 `DELETE ROLL`（验证 iOS 无首字母大写干扰、平滑退回干燥箱且历史账本保留）及 `~/film-lab-data/immich-prints/<roll_slug>/` 零空间 POSIX 硬链接（`IMMICH_EXPORT_BORDER=none` 默认同步纯净母版）。
- [ ] **统一观片器 ISO 1007 连续底片带与 5 家族边字核验**：横滑任意 6 格条验证 48 枚齿孔在帧间黑缝处 100% 等距无错位，逐帧核对边字帧号与 EXIF 帧号完全一致；切换 `Provia 100F` / `Portra 400` / `Vision3 5207` / `HP5 Plus` 验证 5 大品牌边字色彩（黑白为浅银灰 `#B8B4A8`）与柔和光学微光晕、零穿孔叠字且竖拍维持 90° 横躺。

---

## 六、Antigravity 分阶段施工与自检 Checklist（阶段 2D → 2C）

### 阶段 2D-1：后端与 API 闭环（已完成，`f1ea0a9`）
- [x] 建卷解耦：`POST /api/v1/rolls` 支持不传 `default_stock`（`stock_locked=false` 未定卷状态）；`GET /api/v1/rolls` 返回按首帧 EXIF `DateTimeOriginal` 归类的年/月、待补冲 `latent_count` 与 `stock_locked`。
- [x] 生命周期闭环：`RE-ROLL`（`POST /api/v1/rolls/{id}/apply-stock` 强制 `scope="all"` + 清空旧 24MP/35mm/recipe/`immich-prints/` 并重置 `print_dirty=false` + 能力位清洗不支持滤镜 + `render_generation` 递增，`raw_purged=true` 返回 `409`）；任意阶段 `ADD DNG` 与 `DEV +N`；`DELETE /api/v1/frames/{id}` 硬删除单帧（不重排存留帧号、新帧 `MAX+1`、清理衍生文件与硬链接）；`DELETE /api/v1/rolls/{id}` 支持空盒 `DISCARD` 与非空卷精确 `confirm_title` 安全删除及 24h/7d GC。
- [x] 全局档案统计与零空间硬链接：`GET /api/v1/stats/archive`（有效卷总导入帧数含红蜡笔、不含 24M、EXIF 时间跨度与分卷明细）；`~/film-lab-data/immich-prints/<roll_slug>/` 同盘 POSIX 硬链接（`IMMICH_EXPORT_BORDER=none|35mm`，**默认 `none`**）。

### 阶段 2D-2：暗盒与机背标 `ADR-015 v4` 管线重构（已完成，28/28 全量实装）
- [x] 清理/归档旧版 Blender 建模与 UV 烘焙脚本，完成 `scripts/specs/canister_palettes.json`、`scripts/validate_canister_palettes.py`、`scripts/normalize_canisters.py` 与 `scripts/generate_film_tabs.py` 工具链建设，并批量生成 27 张 `256×256` `1:1` 机背方块标至 `frontend/public/film-tabs/`。
- [x] 全量 28 枚复古定稿暗盒（27 款经典胶卷 + `unexposed_black`）经 `--body-height-ratio 0.85 --tone-normalize` 与 `_apply_darkroom_edge_wrap` 正式实装至 `frontend/public/canisters/`（`a55e932` 完成 28/28 收口）。
- [x] 桌面 PWA 图标更新为平视视角 35mm 黑铬暗盒（`icon-canister.svg` 光栅化 `canister-{180,192,512}.png?v=2`）。

### 阶段 2D-3：全局基线、4 位 PIN、3 列干燥箱与单页收藏柜（已完成）
- [x] 全暗房 UI 零汉字重构；`tokens.css` 预置 `LeicaSans` / `LG1050` 本地 `.gitignore` 插槽并默认加载 `D-DIN`（`tabular-nums`）。
- [x] 4 位固定长度 PIN 锁屏（输完第 4 位自动解锁）。
- [x] 首页 48px 单顶栏（右侧仅双态视图切换 + 状态灯 `●`）、零占位 `Pull-to-Load` 下拉装卷与 `0 ROLLS` 空态兜底；3/5/4-5/6 列干燥箱（彻底移除牛皮胶带贴纸、20px 俯视拉丝暗铝层板、2 行铭文、EXIF 年/月吸顶与速跳浮层、方案 A 硼硅玻璃显影缸）。
- [x] 单页零滚动「暗盒收藏柜」（$R(C)=\operatorname{round}(C/0.78)$ 动态扩格、时间正序、横屏转置、`160×204` WebP）与底部「蚀刻档案铭牌」（`6px` 光谱色带 + 上拉分卷明细抽屉）。

### 阶段 2D-4：选卷台滚花拨轮、停泊栏、Level 2/3 与 FLIP 物理动效（已完成）
- [x] 选卷抽屉三段 Flex 固定布局（4 大工艺聚合 + 品牌排序机背标墙 + 真拖拽 `EI`/`PUSH` 滚花拨轮 + `E-6 LOCK` 锁片）。
- [x] 卷详情 48px 顶栏 + 46px 微缩暗盒停泊栏 + 空卷 `+`（`LOAD`）+ 三阶介质视觉反差（废除绿点）+ Print Box 默认 `FULL` 无齿孔交付（按需单张切换 `35MM`）。
- [x] Level 2 `l2-middle-viewport` 垂直切条与 `rAF` 联动右上角 `6×6` 缩图琥珀点；Level 3 `#1C1A17` + `REMOVE` + 可拖拽 `EV` 标尺 + `BPM`/`WB` 分段 + `HOLD A/B`；干燥箱 ↔ 停泊栏及 Level 1/2/3 60/120fps FLIP 物理动效。

### 阶段 2D-5：60s 西德图录复古视觉、120fps 下拉重构、机械物理反馈与实机瑕疵清零（已完成）
- [x] 120fps `Pull-to-Load` 重构（`position: absolute` 零重排装片槽 + `useRef`/`rAF` 直写 `translate3d` + `{ passive: false }` 原生方向锁 + $\tanh$ 渐进阻尼）。
- [x] 实机 5 项缺陷修复：4 列纯净 `film-tabs/` 选卷墙、Level 2 EXIF 空分隔点修复 + 竖拍 `1px` 暗房片门细线、未定卷 `UNEXPOSED` 状态口径统一、UTC `Z` 后端序列化与本地时区对齐、收藏柜/空底片袋内凹深绒阴影、档案抽屉过滤零卷与收起生产环境图标预览。
- [x] 60s 西德图录复古视觉迁移（`#12110F` / `#1A1816` / `#1C1A17` / `#EAE3D2` / `#C2A679` / `#C93B2B`、`2.8%` 静态 SVG 微颗粒层、黑铬机身实体机械键、拉丝暗炭铝层板与深胡桃炭黑画框）。
- [x] 德系机械物理反馈体系（`EI`/`PUSH`/`EV` 0.90 油压惯性滑行 + 滚珠落槽回吸 + 动态香槟高光、`340–420ms` 带质量阻尼曲线、`1.5px` 键程按压与 Web Audio 物理微声开关）。

### 阶段 2D-6A：顶层按钮减法、三层物理蚀刻图标、暗房字阶与选卷台重构（已完成）
- [x] 全局暗房字阶提亮（`--text-secondary: #B4AA9A`、`--text-muted: #756E63`、`--bg-input: #12110F`）与全站功能性 UI `≥12px` 最小字号红线（仅 `.punch-24m` 等物理载体微标豁免）；同步保持 Level 1 / Level 2 竖拍底片 `is-portrait-ccw` 90° 横躺物理规制不变。
- [x] `frontend/src/components/icons/EtchedIcons.tsx` 三层物理蚀刻图标组件库（`strokeWidth="1.5"`、`strokeLinecap="square"`、`strokeLinejoin="miter"` + 黑铬键双层蚀刻投影）：第一层纯图标、第二层硬件代号键、第三层红色危险动作（`#C93B2B`）。
- [x] Level 3「一室一职」裁减：顶栏严格 3 段（左 `<` ｜ 中单行不截断 EXIF ｜ 右 `···` 收纳 `REMOVE`）；彻底移除 Level 3 `EXPORT`/`SAVE`（统一交由 Print Box `24M` 负责导出）；`BPM` 改用 `1/8`、`1/4`（`13px`），`EV` 刻度标签升至 `12px`，移动端画幅扩至 `58dvh`；移除左下角悬浮 `HOLD A/B` 胶囊（在配方行右侧预留静默 `A/B` 状态位待 2D-6B 接线）；底栏合并为红蜡笔键 + 4 态上下文感知黑铬主机械键（改参亮琥珀点 `PROOF` → 未印未划 `24M` → 已印只读 `24M ✓` (`opacity: 0.38`) → 划除禁用 `24M` (`opacity: 0.28`)）。
- [x] Level 2 去胶囊铭文（`STRIP n/m` 纯蚀刻文本 `12px`）+ 底栏对称双键（红蜡笔蚀刻键 + `10×` 放大镜蚀刻键，移除 `SAVE`）；Level 1 顶栏 `6×6`/`24M` 切换键纯图标化，微缩暗盒停泊栏高度由 `46px` 升至 `60px`（`28×36px` 暗盒、只读 `15px` 卷名、`12px` `#B4AA9A` 日期帧数、`12px` `#C2A679` 工艺热区直达 `RE-ROLL`/`DEV`，`RENAME` 统一归入 `···` 菜单），Print Box 单帧导出按钮纯图标化。
- [x] 选卷抽屉改回 3 列大卡，顶栏下方增设 `34px` 吸顶工艺速跳锚点条（`C-41` · `E-6` · `CINE` · `B&W` + `IntersectionObserver` 滚动高亮），`EI`/`PUSH` 表头改为纯蚀刻图标；修改 `scripts/generate_film_tabs.py` 移除卡内冗余工艺小字、将型号主字号放大约 30% 并重新生成全部 27 张 `frontend/public/film-tabs/*.webp`。
- [x] 弹窗减法与 iOS 实机修复：`RENAME ROLL` 统一复用 `.text-input`（`appearance: none; background: var(--bg-input); font-size: 16px; outline: none;`）消除获焦白底蓝框；新增 `blurActiveElement()` 在打开任何底部抽屉/浮层前清除 iOS 键盘 `^ v ✓` 辅助条；移除弹窗与底部抽屉右上角 `×`，将「Modal 通道与账本」改为 `88dvh` 底部抽屉，并在所有底部抽屉顶部居中刻设 `36×3.5px` 暖香槟微凹拉条（保留点击遮罩关闭）。

### 阶段 2D-6B：全站直觉手势仲裁矩阵、3D 干燥箱物理引擎与真圆柱硼硅玻璃显影缸（已完成）
- [x] 全站手势仲裁落地（严格遵守计费/破坏键不绑手势、干燥箱↔收藏柜禁横滑、全 `useRef` + 单 `rAF` 零帧间 `setState` 红线）：4 处底部抽屉顶部 `44px` 拉条 & `scrollTop <= 0` 下拉关闭；卷详情 `10px` 死区 `6×6` ↔ `24M` 双态横滑/左缘返回仲裁（`24M` 右滑先回 `6×6`、`6×6` 左缘 `<=28px` 右滑 FLIP 回干燥箱）与 Level 1 双指缩放；Level 2 居中画幅双击直入 Level 3 与双向双指缩放；Level 3 禁用 28px 左缘返回（水平轴 100% 切帧）、`scale===1` 下拉退回/双击 `1×↔2×`/静止长按 `300ms` 本地 Blob 原样 `A/B` 对比（琥珀 `BEFORE`）、`scale>1` 仅平移及 `1.0×` 硬阻尼二段止点防穿透；收藏柜 Zero-Scroll Scrub 掠过查卷（取消 `OPEN` 浮条、双指立即中断切回干燥箱）；干燥箱长按暗盒 `400ms` 原位快捷条（`RENAME` / `DISCARD` / `DEV` / `RE-ROLL`，原位弹选卷台）。
- [x] 干燥箱 120Hz GPU `rAF` 2.5D 立体陈列龛物理引擎：视口锁定 Flex 容器（`.app-shell.is-viewport-locked`）+ 4 平面视差（`0.65×` 颗粒背板、20° 匹配 `48px` 拉丝暗炭铝纵深台面 `perspective(460px) rotateX(56°–69°)` + `10px` 倒角前缘、正立无梯形畸变 `96% × 98%` 放大暗盒 + `±3.5px` 纵深视差 + 3 层接地影与 `drop-shadow`、顶部暖白光锥与玻璃门斜向微弱反光）、`mask-image` 无接缝行间光影衰减、未畸变 `offsetWidth/offsetHeight` FLIP 起飞矩形保真及底部毛毡 `tanh` 阻尼止点。
- [x] `BorosilicateTankOverlay.tsx` 20° 微俯视真圆柱硼硅玻璃显影缸（零 `backdrop-filter` 纯 SVG、双层口沿、对称壁厚折射柱、平滑液柱与椭圆弯月面），同步修复后端 `serialize_frame` / `frames.py` 在 `contact_queued` / `print_queued` 期间提前暴露 `?v=next_gen` 导致浏览器不可变缓存污染及 `A/B` 失效的问题。

### 阶段 2D-6C：Level 2 ISO 1007 真实 35mm 底片带、非空整卷安全删除与发版收口对齐（已完成）
- [x] Level 2 连续 ISO 1007 底片带（`FilmStripModal.tsx`）：抽离为整条连续 SVG `<mask>` KS 齿孔轨道（`38:35` 步距、单槽 `8` 孔、满 6 格 `48` 孔、帧间黑缝零额外边距与 `36:2 = 18:1` 精确画幅比例），彻底移除写死静态 `12A` 字符串并动态绑定 `frame.frame_number`。
- [x] 27 + 1 款分品牌/乳剂真实边字库（`frontend/src/config/rebateStyles.ts`）：按 Fujifilm（`▷` + 半格号、`#D8A648`）、Kodak 专业/消费卷（`▶` + 极细稀疏局部 DX 光学短码、`#D48832`）、Kodak 电影卷（Keykode 英尺码 + 同步点、`#A9A489`）、黑白银盐（浅银灰 `#B8B4A8`，严禁亮橙色）与 CineStill / Harman 五大家族独立渲染并叠加强度克制的光学潜影光晕（`rgba(var(--rebate-rgb), 0.38)`），维持竖拍 90° 横躺红线。
- [x] 非空整卷安全删除（`DELETE ROLL`）：`DELETE /api/v1/rolls/{roll_id}` 兼容空卷无体请求，非空卷（含红蜡笔划除帧）拦截活跃任务（`409 ACTIVE_JOBS_RUNNING`）并要求 `confirm_title == roll.title`（`409 CONFIRM_TITLE_MISMATCH`），原子事务删库（不触碰 `modal_usage_ledger`）后将 `rolls/<slug>` 与 `immich-prints/<slug>` 原子重命名为 `.deleting_<uuid>` 再清理；前端仅在卷详情右上角 `···` 最底部提供复古暗红 `DELETE ROLL` 及 GitHub 式精确确认弹窗（禁用 iOS 自动大写/纠正/智能拼写）。
- [x] 全仓文档口径统一（清除 `#161618` 与 `RE-ROLL` + `print_dirty` 旧描述）并核验云端 27 份 `noahhaasis/negs` Profile 打包就绪。

### 阶段 2D-7：暗房光学融合、PrintFile 35-6B 物理质感、ISO 1007 几何纠偏与 4× 西德观片器（已完成，详见 [`docs/STAGE_2D7_SPEC.md`](./STAGE_2D7_SPEC.md)）
- [x] 暗盒暗房光学融合：干燥箱与收藏柜商业暗盒压光（`unexposed_black` 豁免）、干燥箱自遮罩柱面受光与最左/最右列柜壁侧暗角、`48px` 拉丝台面进深抬亮与真落地三件套（接触黑缝 / 扩散投影 / 低反光彩影），以及收藏柜木格顶檐压影。
- [x] PrintFile 35-6B 物理精修：`2px` 锐利微倒角、`18px` 丝印顶条、热压封口双细线、有片通道轻微隆起反光与空槽贴平对比、同源连续 SVG `<pattern>` 微缩齿孔与 1:1 槽位对齐。
- [x] Level 2 ISO 1007 几何/极性/性能修复：单一连续 `38×35` 坐标系（`1.98×2.80` 齿孔、`rx=0.50`、跨帧净距 `2.77`）、移除齿孔暗描边恢复 D50 镂空透光极性、区分 E-6 / C-41 / B&W 片基密度、修正 Fujifilm 边字递增顺序为 `02 → ▷02A → 03 → ▷03A`，并取消 120Hz 横滑逐帧 `setState` 与重型 `backdrop-filter`。
- [x] Level 1 ↔ Level 2 单帧 WAAPI「俯身放镜」FLIP 动效与固定 4× 西德光学观片器（`WestGermanLoupe4xOverlay.tsx`）：居中画幅零裁切零暗角，哑黑阳极氧化金属内环与纯 GPU 烟灰亚克力裙边压暗相邻帧至 ~36%，进入 Level 3 彻底消失。
- [x] 清零返回干燥箱 WAAPI 原子 FLIP 重影/空架闪烁与长按快捷菜单 `RE-ROLL` 折行瑕疵。

### 阶段 2D-8：物理防潮柜门锁、统一 120Hz 光学观片器与长按放大键（已完成，`3fc177c`）
- [x] 以 `DryCabinetDoorOverlay` 物理防潮柜门锁替代独立 PIN 锁屏（4 位 PIN 自动提交触发 880ms 3D 柜门左开物理动画），并保留索引卡对齐。
- [x] 将原 Level 2 连续底片带与原 Level 3 独立暗房弹窗合并为统一 120Hz 光学观片器（`FilmStripModal` + `DarkroomControls`），单屏集成 `EV` / `BPM` / `WB` 光学调参、`A/B` 对比与四态主机械键，新增 `HoldToEnlargeButton`（800ms 长按进度条 + 三段滚珠微声触发 24MP 放大精冲）。

### 阶段 2D-9：物理剪片空槽、24MP 晾片绳、`PAPER` 边框与 1.7× 步调（已完成，`0fe7319`）
- [x] Level 1 保留可识别物理 `CUT` 剪片空槽；统一观片器切帧调整为 1.7× 恒定步调并自动跳过 `CUT` 空槽。
- [x] Print Box 升级为 24MP 晾片绳与单帧灯箱（`PrintLightboxModal`）；后端 `border.py` / `frames.py` 新增 `PAPER` 光学相纸白边支持，与 `FULL` / `35MM` 并列按需导出。

### 阶段 2E：AI 暗房阅卷手记与实测 QA 修复（已完成）
- [x] 整卷本地嵌入式 DNG 预览拼接最多 4 张 `1260×840` 3×3 彩色联系表（含帧号时间角标），通过中性盲测提示词 + 多模型容灾路由（`gemini-4-hydrogen` → `gemini-3.8-flash` → `deepseek-flash`）与 Alembic `0004_stage2e_ai_advisor` 缓存输出 **1 款最佳推荐 + 2 款备选推荐**。
- [x] PrintFile 底部常驻 `PRINTER'S NOTE` 机械按键，展开 3 张横向吸附推荐卡（`CHARACTER` | `★ BEST MATCH` | `CONTRAST`）、可折叠 `240gsm` 温润棉纸 `PRINT LOG`（自托管 **京华老宋体 `KingHwaOldSong`** + 三折痕光影）与三态一键套用配方（`DEV RECIPE` / `RE-ROLL` / `APPLIED`）。
- [x] 完成 iPhone 实测 7 项 QA 修复：每文件 3 分片并发流水线 + 磁盘 `.part` 扫描、`<picture key>` 修复第 2 卷暗盒不重绘、`PrintLightboxModal` 停稳写入布局宽高触发 24MP Retina 重采样、前端真实 `borders/35mm/*.webp` 叠加 + 后端 Pillow 全分辨率 35mm 齿孔合成、中性 Prompt 清洗及平视暗盒 PWA 图标（`?v=2`）。

### 阶段 2F：全库 27 款胶卷横向物理标定与 24MP 1:1 灯箱升级（已完成）
- [x] 依据 [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./FILM_STOCK_BASELINE_AUDIT.md) 完成 Matrix A–G 78 帧 Leica M10 实拍横向标定并固化 `house_calibration.json` v`0.8.0-stage2f-calibrated`（`WORKER_VERSION = 0.4.0`）：Fuji C-41 统一 `kodak_portra_endura`、散射全开 + 4 卷红光晕白名单、全库 27 卷 35mm 颗粒阶梯全模式生效、`print` 专属色噪收敛（`contact` 强制 `0.0` 维持 ~2s）与 E-6 D50 观片台高反差基线，同步升级 `ai_advisor.py` 暗房物理说明。
- [x] Print Box `PrintLightboxModal.tsx` 升级：支持最高 `8×` 双指捏合缩放、双击三级循环（`1× → 2.6× → 5.5× ≈ iPhone 1:1 原生像素颗粒检视 → 1×`）以及顶栏实时倍率读数（`24MP · W×H · 5.5×`）。

### 阶段 2G：日光卷曝光对齐、去灰雾修复与评测文档归档（已完成）
- [x] 完成 Matrix H1–H4 61 帧日光卷横向标定并固化 `house_calibration.json` v`0.9.0-stage2g-daylight-calibrated`（`WORKER_VERSION = 0.5.0`）：接入 `prep.exposure_ev`（负片 `+0.85 EV` / 反转片 `+0.65 EV`）、关闭负片 `print_render.glare` 并开启 `scanner.white_correction`、配置 `exposure_rating_print_lift_ev`（`+0.15 / +0.25 EV`）及保留 `grain.blur = 0.89` 有机颗粒形态，同步更新 `ai_advisor.py` 并将全部评测报告归档至 `docs/references/`。

### 阶段 2C：`mac-server` 部署、真机 QA Gate 与 `v1.0.0` 发布
- [ ] 完成 `mac-server` 最新容器部署与 `immich-prints/` 硬链接验证。
- [ ] 完成第 5 节 iPhone / iPad 真机实测（配合 [`docs/REAL_DEVICE_TEST_MANUAL.md`](./REAL_DEVICE_TEST_MANUAL.md)），打下 `v1.0.0` Git Tag。
