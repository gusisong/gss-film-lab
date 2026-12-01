# GSS Personal Film Lab（`Film Lab`）产品需求规格说明书（PRD）

> **文档状态**：定稿（Stage -1 治理基线）
> **基线依据**：`m10_personal_film_lab_v3_4.md` 与已敲定选型决策
> **系统定位**：按 **3–5 年持续演进的个人生产级系统** 标准建设的私人云端胶片冲扫机，服务于旅行当天从徕卡相机导入 DNG 到输出唯一 24MP 仿胶片全尺寸成片的完整暗房工作流。

---

## 1. 产品定位与反功能膨胀红线

本项目**不是**通用在线修图工具或网盘相册，而是一台**极度克制、低干扰、忠于传统暗房三段式节奏的私人云端冲扫机**。

### 1.1 明确裁剪项（Out-of-Scope，严禁在任何版本擅自引入）
* 局部修图工具：涂抹、修复画笔、液化、径向/线性渐变遮罩、AI 抠图或消除。
* 通用参数堆砌：RGB/HSL 曲线编辑器、锐化、清晰度、去朦胧、暗角、色散校正、镜头畸变矫正、任意裁剪/旋转自由构图、边框拼图、水印贴纸。
* 社交与多租户系统：多用户注册、评论点赞、公开分享广场、与本地 Immich 自动双向同步。
* 滑块实时联动渲染：前端拖动曝光或色温滑块时自动触发云端重算（严禁，必须显式点击「重新出样」）。

### 1.2 分期边界（严禁 P2 功能提前塞入 P0/P1）
* **P0（架构地基）**：仓库与治理、SQLite WAL + Alembic、`RenderProvider` 抽象 + `ModalRenderProvider`、Proxy Auth + 二进制直传 + `job_id` 幂等、真 DNG 校验与 SHA-256 去重、磁盘 20GB 水位熔断、僵尸任务重置与 24h 分片 GC、Docker 日志轮转、`ExifTool` 回写与 `recipe.json`、统一 `sRGB` ICC、Modal 四态灯与三层余额防线、前后端解耦 + Design Tokens 层、核心暗房三段式界面。
* **P1（出行实战）**：iOS/iPadOS `standalone` PWA（`Film Lab`）+ 2–3 套定制桌面 Icon 选型与深色 Splash Screen、炭黑暗房视觉与红蜡笔挑片交互、iOS Screen Wake Lock + 严格单分片（4MB）串行低内存读取器 + 指纹断点续传、成片双通道交付（`navigator.share` + 整卷终稿 ZIP）、每日 `VACUUM INTO` 热备脚本、5 张 M10 黄金样张回归集、Tailscale Serve 自动 HTTPS + 90 天 Cookie PIN 鉴权、行前 72h 冻结与 `v1.0.0` Tag 全链路演练。
* **P2（长周期演进，首版仅预留数据结构与接口位，不实现业务逻辑）**：灵感驱动的前端微交互精雕、`archived` 冷热分层归档（清理 `raw/` 保留画廊成片与记录）、Bark/ntfy/Telegram Webhook 主动推送、GitHub Actions 自动单测 CI、按镜头（如 `11879` / `11891`）统计出片率与差异化标定。

---

## 2. 用户画像、器材光学与胶片定标原则

### 2.1 拍摄器材与源文件验证标准
* **当前主力机身**：Leica M10（24MP 无低通滤镜全画幅传感器）。
  * **真 DNG 强制校验**：14-bit 无损压缩 DNG，原始 SubIFD 传感维度 `5984x3992`（裁切有效画面 `5976x3992`，单张约 25–33MB）；机内直出 JPG 分辨率为 `5952x3968`。后端入库必须校验 TIFF/DNG 魔数、`DNGVersion` 标签与像素维度（兼容 `5984x3992` 与 `5976x3992`），坚决拦截误传的预览 JPG 或其他格式文件。
  * **多机身扩展预留**：校验规则以可配置机型规则表实现，数据库记录 `camera_model`、`lens_model`、`lens_code_6bit`，确保仓库与架构（`gss-film-lab`）长期支持未来新增机身。
* **镜头光学配合哲学（现代高反差 ASPH 路线）**：
  * **现役主力**：Leica Summicron-M 35mm f/2 ASPH 一代（6-bit 编码 `11879`）。
  * **规划镜头**：Leica Summilux-M 50mm f/1.4 ASPH 一代（`11891`）。
  * **配合原则**：现代 ASPH 镜头提供通透锐利的“骨”，物理光谱引擎提供柔顺的高光滚落与醇厚染料密度的“皮”。因此出厂默认**关闭光晕（`halation = off`）**，**默认颗粒设为极细（`grain = fine`）**，保留轻微物理银盐肌理同时绝不让厚重复古特效淹没 M 镜头的通透感（阶段 0 目视确认最终默认值）。

### 2.2 移动端导卡链路（使用约定）
* 少量应急单张可通过机身 Wi-Fi（Leica FOTOS 导出纯 DNG）；
* 旅行整卷优先通过外接 SD 读卡器直连 iPhone/iPad，使用 iOS「文件（Files）」App 批量选图上传，规避 iOS「照片」App 将 `DNG+JPG` 合并导致误传 JPG 的问题。

### 2.3 首批 6 款主力胶卷（严格锁定）
| 分类 | 胶卷代号（ID） | 展示名称 | 暗盒微标色点 | 物理建模路径 |
| :--- | :--- | :--- | :--- | :--- |
| **彩色反转片** | `fuji_provia_100f` | Fuji Provia 100F | 富士绿蓝 | 正片染料透射光谱 + D50 观片灯箱 |
| **彩色反转片** | `kodak_ektachrome_e100` | Kodak Ektachrome E100 | 柯达蓝 | 正片染料透射光谱 + D50 观片灯箱 |
| **彩色反转片** | `fuji_velvia_50` | Fuji Velvia 50 | 富士品红 | 基于 RVP 50 官方 Datasheet 曲线构建，随实拍迭代微调 |
| **彩色负片** | `kodak_portra_160` | Kodak Portra 160 | 暖金（主力日常） | 虚拟负片 + 放大机光源/滤色 + RA-4 相纸 |
| **彩色负片** | `kodak_portra_400` | Kodak Portra 400 | 琥珀金 | 虚拟负片 + 放大机光源/滤色 + RA-4 相纸 |
| **彩色负片** | `kodak_ektar_100` | Kodak Ektar 100 | 红金 | 虚拟负片 + 放大机光源/滤色 + RA-4 相纸 |

### 2.4 单张「极简暗房」微调参数（严格限定 5 项）
1. **更换胶卷（`stock`）**：上述 6 选 1。
2. **曝光补偿（`exposure_ev`）**：`-2.0` 至 `+2.0 EV`（步进 `0.1 EV`，默认依「私人暗房定标」）。
3. **色温 / 暗房校色（`temp_shift`, `tint_shift`）**：黄-蓝（冷暖）与绿-品红（对应放大机 Y/M 滤色片校色）。
4. **物理风味（`halation`, `grain`）**：
   * `halation`: `off` | `light` | `standard`（**默认 `off`**）
   * `grain`: `off` | `fine` | `standard`（**默认 `fine`**）
5. **负片相纸 / 输出风格（`paper`）**：`kodak_endura` | `fuji_crystal_archive` | `direct_scan`（**当选用 3 款反转片时，前端自动隐藏且后端忽略该字段**）。

> **显式触发原则**：任何参数改动仅停留在本地待提交态，只有用户点击**「重新出样」**才发起一次 1200px 接触印相小样渲染请求；已出 24MP 终稿的底片若重新出样，状态标记为 `print_dirty = true` 提示用户单独重冲覆盖 24MP 终稿。

---

## 3. 核心业务流程与状态机

### 3.1 三段式暗房工作流
1. **装卷上传（Create Roll & Upload）**：新建一卷（如 `2026-12-01_Kyoto-Day1`），选定整卷默认胶卷与默认相纸；通过 iOS/iPadOS 选取 M10 DNG 批量串行分片（4MB）上传。每传完并验真一张，立即入队生成 1200px 接触印相小样。
2. **接触印相审片（Contact Sheet & Loupe）**：
   * 仅生成 1200px 小样缓存在服务端供网页极速翻阅，**永不污染手机相册**；
   * 支持整卷一键尝试换卷（批量重出接触印相），或双击单张打开 10x 观片放大镜对焦审视并用 5 项暗房参数试条微调；
   * **红蜡笔挑片**：底片默认 `selected_for_print = true`，点击角标/边缘取消勾选时呈现暗化低饱和与手绘红蜡笔斜杠，跳过废片不送入精冲。
3. **正式放大精冲与交付（Print & Delivery）**：
   * 点击「正式冲洗（已选 N 张）」，后端调度 Modal 将选中底片逐张渲染为唯一 **24MP 全尺寸 sRGB JPEG**；
   * 回传后在 `mac-server` 本地通过 `ExifTool` 无损拷贝完整原始元数据并写入胶片名称注释，同时落盘伴生 `recipe.json`；
   * 交付给手机提供双通道：单张/小批量系统原生分享（`navigator.share` 直接存入相册）+ 整卷终稿 ZIP 一键下载。

### 3.2 底片状态机
```text
uploading ──(分片合并 + 真DNG校验 + SHA-256去重)──► contact_queued
contact_queued ──(Modal 1200px 渲染完成)──────────► contact_ready
contact_ready ──(整卷换卷 / 单张「重新出样」)───────► contact_queued
contact_ready ──(红蜡笔已选 + 点击「正式冲洗」)──────► print_queued
print_queued ──(Modal 24MP + ExifTool + recipe)───► print_ready
print_ready ──(修改参数并「重新出样」)──────────────► print_dirty (显示最新小样，提示重冲覆盖24MP)
print_dirty ──(点击「重冲此张 24MP」)──────────────► print_queued
任意渲染阶段 ──(重试3次仍失败 或 401/402熔断)───────► failed / halted (保留任务可一键恢复重试)
```

---

## 4. 前端美学与 iOS / iPadOS PWA 规格

### 4.1 架构原则（先立品位基调、渐进式打磨）
* **技术栈**：React + TypeScript + Vite。
* **绝对解耦**：仅通过 `/api/v1/*` RESTful JSON 与后端通信；视觉层全部由独立 `frontend/src/tokens/tokens.css`（CSS Custom Properties）驱动，不引入厚重后台管理组件库，便于未来数年随时更换排版、微交互与图标而不动后端。

### 4.2 Standalone 桌面应用化（`Film Lab`）
* `manifest.webmanifest`：`name: "GSS Film Lab"`、`short_name: "Film Lab"`、`display: "standalone"`、`orientation: "any"`、`background_color: "#0D0D0F"`、`theme_color: "#0D0D0F"`。
* Apple Meta：`apple-mobile-web-app-capable="yes"`、`apple-mobile-web-app-status-bar-style="black-translucent"`、`viewport-fit=cover` + 全局 `env(safe-area-inset-*)` 贴合刘海/灵动岛与底部指示条。
* **定制图标与启动屏（阶段 2 提供 2–3 套 SVG 方案选型）**：高分辨率 `apple-touch-icon`（180×180 及 iPad 规格）+ 炭黑主题 Splash Screen，图标融合 135 胶卷暗盒、观片放大镜（Loupe）或旁轴取景框框线元素，哑光炭黑底配琥珀/红蜡笔点缀。
* **防误触与手势**：非图片区域禁用 `user-select: none` 与整页橡皮筋回弹；放大镜支持双指捏合与双击缩放。

### 4.3 视觉语言与双端布局
* **色彩**：炭黑磨砂基底（`#0D0D0F` / `#141416` / `#1C1C20`）、安全灯琥珀（`#D98A2B`）、中国红蜡笔（`#E03C31`）与 6 款胶卷暗盒点缀色。
* **字体**：正文干净无衬线体；帧号（`01A`）、镜头参数（`35mm f/2 · 1/500s`）、EV、余额、耗时统一使用 `tabular-nums` 等宽机械数字风格。
* **iPad 横屏**：经典黑底接触印相纸多列大网格，极细齿孔/帧号隐喻边框；双击进 10x 观片放大镜 + 右侧磨砂玻璃 5 项暗房抽屉。
* **iPhone 竖屏**：单手拇指热区集中在下半屏（换卷、红蜡笔挑片、重新出样、存相册），支持左右滑切底片与上滑暗房抽屉。
* **动效与平滑过渡（交互刚性要求）**：所有前端交互必须具备克制、沉稳且跟手的平滑过渡动画，杜绝生硬闪切：
  * 顶栏导航、分段/药丸选项（如光晕/颗粒档位、相纸/作用域切换）须采用滑动指示器或柔和态变过渡；
  * 视图/页面跳转（胶卷架 ↔ 接触印相工作台 ↔ 通道与账本）、10x 观片放大镜与抽屉/弹窗进出、红蜡笔斜杠挑片均须有统一时序的进退场过渡；
  * 全部动效时长与机械阻尼曲线统一收敛于 `frontend/src/tokens/tokens.css`，呈现 Leica 机械手感的顺滑阻尼（非夸张弹跳），同时尊重系统 `prefers-reduced-motion`。
* **等待反馈**：显影等待展示安全灯呼吸微光 + 真实阶段文案（如 *“正在送入显影罐 · 模拟 Provia 100F 染料层...”*）。

### 4.4 iOS Safari 实战上传与交付防坑
* **Wake Lock**：批量上传期间调用 `navigator.wakeLock.request('screen')`，并在界面提示保持屏幕常亮及切后台断点续传说明。
* **严格单分片串行读取**：任意时刻内存仅持有当前 1 个 `file.slice(offset, offset + 4MB)`，绝不并发读取多张 30MB DNG 防止 Safari 标签页 OOM 崩溃。
* **指纹与 SHA-256 断点续传**：服务端按 SHA-256 去重，中断后重新选同一批文件可秒跳已传或从缺失分片继续。
* **双交付入口**：单张/小批量走 `navigator.share({ files })`；整卷终稿提供流式 `GET /api/v1/rolls/{id}/prints.zip` 一键下载。

---

## 5. 云端算力、通道健康与三层预算防线

### 5.1 `RenderProvider` 与物理渲染一致性
* 后端只依赖 `RenderProvider` 接口，`ModalRenderProvider` 为生产实现，`MockRenderProvider` 用于本地单测与离线开发。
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
* `GET /api/v1/rolls`：列出所有卷（含张数、接触印相/精冲完成数、创建时间、默认胶卷）。
* `POST /api/v1/rolls`：`{ "title": "Kyoto Day 1", "default_stock": "kodak_portra_160", "default_paper": "kodak_endura" }` -> 生成规范 `slug` 目录（如 `2026-12-01_Kyoto-Day1`）及 `raw/`、`contact/`、`prints/` 子目录。
* `GET /api/v1/rolls/{roll_id}`：返回卷详情与所属全部 `frames` 列表（含 `params_json`、`selected_for_print`、当前渲染阶段与遥测）。
* `POST /api/v1/rolls/{roll_id}/apply-stock`：`{ "stock": "...", "paper": "...", "scope": "all|unprinted" }` -> 整卷批量重新出接触印相。
* `POST /api/v1/rolls/{roll_id}/print`：将本卷所有 `selected_for_print=true` 且尚未出最新 24MP 终稿的底片送入正式冲洗队列。
* `GET /api/v1/rolls/{roll_id}/prints.zip`：流式打包下载该卷全部已完成 24MP 终稿（不占大量内存）。
* `GET /api/v1/rolls/{roll_id}/raw.zip`：打包下载该卷原始 DNG（供归档冷备）。
* `DELETE /api/v1/rolls/{roll_id}/raw`：清理该卷 `raw/` 原始 DNG 释放空间（需二次确认参数；保留 `contact/` 与 `prints/` 终稿及数据库记录）。

### 6.3 分片上传与磁盘熔断（Uploads）
* `POST /api/v1/uploads/init`：`{ "roll_id", "filename", "total_size", "sha256" }`
  * 先检查磁盘剩余空间 `< 20 GiB` -> 直接拒绝返回 **`507 Insufficient Storage`**；
  * 若 `total_size > 60 MiB` -> 返回 **`413 Payload Too Large`**；
  * 若同卷已有相同 `sha256` -> 返回 `{ "status": "duplicate", "frame_id": ... }` 跳过重传；
  * 若存在未过期同 `sha256` 会话 -> 返回已有 `uploaded_chunks` 列表实现秒级断点续传。
* `PUT /api/v1/uploads/{session_id}/chunks/{chunk_index}`：接收 `application/octet-stream`（`<= 4 MiB`）。
* `POST /api/v1/uploads/{session_id}/complete`：合并分片 -> 执行 `dng_validator`（校验真 DNG 与 M10 `5976x3992` 维度，拦截误传 JPG 返回 **`422 Unprocessable Entity`**）-> 解析写入基础 EXIF 字段 -> 落盘 `raw/` 并入队生成 1200px 接触印相。

### 6.4 底片操作与资产获取（Frames）
* `PATCH /api/v1/frames/{frame_id}/selection`：`{ "selected_for_print": false }`（红蜡笔挑片状态切换）。
* `POST /api/v1/frames/{frame_id}/preview`：`{ "stock", "exposure_ev", "temp_shift", "tint_shift", "halation", "grain", "paper" }` -> 显式「重新出样」（仅更新接触印相，若已有 24MP 终稿则置 `print_dirty = true`）。
* `POST /api/v1/frames/{frame_id}/print`：单独将本张提交/重冲 24MP 终稿（覆盖旧终稿与 `recipe.json`）。
* `GET /api/v1/frames/{frame_id}/contact`：返回 1200px 接触印相 JPEG（带缓存头）。
* `GET /api/v1/frames/{frame_id}/print`：返回唯一 24MP 全尺寸终稿 JPEG（`Content-Disposition` 保留有意义的文件名）。

### 6.5 Modal 通道、账本与系统状态（Modal & System）
* `GET /api/v1/modal/status`：返回四态状态灯、当前并发数、本月账本汇总（估算已用/校准后已用/剩余额度、小样数、终稿数、均价、是否 80% 预警或 90% 熔断）、最近一次任务遥测。
* `POST /api/v1/modal/probe`：用户手动点击「测试通道」时调用一次轻量无 GPU 探活路由。
* `POST /api/v1/modal/ledger/calibrate`：`{ "official_used_usd": 1.25 }`（手动对齐官方 Dashboard 账单）。
* `POST /api/v1/modal/circuit-breaker/unlock`：在 90% 软件熔断或队列停机排查后手动恢复队列。
* `GET /api/v1/system/storage`：返回宿主机 `DATA_ROOT` 总量、可用空间（GiB）及是否触发 `< 20 GiB` 熔断。

---

## 7. 存储目录规范与长周期运维要求

### 7.1 `mac-server` 人类可读目录布局（`~/film-lab-data`）
```text
film-lab-data/
├── db/
│   ├── lab.sqlite                         # SQLite (WAL) 核心数据库
│   └── backups/                           # 每日 VACUUM INTO 在线热备包
├── profiles/                              # 6 款主力胶卷物理配置文件与 house_calibration.json
├── golden-suite/                          # 5 张固定基准 M10 DNG（升级回归验收用）
├── tmp_uploads/                           # 4MB 临时分片目录（超过 24h 自动 GC）
└── rolls/
    └── 2026-12-01_Kyoto-Day1/
        ├── raw/                           # 原始 M10 DNG
        │   └── L1001024.DNG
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
* **行前 72 小时冻结与 Tag 发布**：出国旅行前 72 小时冻结功能变更与引擎升级，生产环境严格运行语义化 Git Tag（如 `v1.0.0`），确保异常时可秒级回滚。

---

## 8. 阶段验收标准（Acceptance Criteria）

* **阶段 -1**：私有仓库 `gusisong/gss-film-lab` 建立，`.gitignore`、`README.md`、`docs/PRD.md`、`agent.md`、`docs/DECISIONS.md` 已提交推送并获用户确认。
* **阶段 0**：Modal 无状态镜像（`LibRaw` + `spektrafilm-rs` CLI）跑通真实 M10 + 11879 DNG；产出 8 vCPU CPU vs T4/L4 GPU 实测耗时与单张成本报告；用户目视确认 6 款主力胶卷（含 Velvia 50、Portra 160、Provia 100F）默认输出与 `grain = fine` / `halation = off` 定标参数。
* **阶段 1**：基于 `MockRenderProvider` 的后端静态检查与单元测试全绿；前端类型检查与构建通过；接入真实 Modal Endpoint 完成上传、接触印相、红蜡笔挑片、显式重新出样、24MP 精冲、EXIF 回写、`recipe.json`、四态灯与账本熔断闭环验证。
* **阶段 2**：iPhone/iPad 通过 Tailscale Serve HTTPS 安装为桌面独立应用 `Film Lab`，定制 Icon 与深色启动屏生效；完成 5 张黄金样张回归测试、热备脚本验证、Dashboard 硬上限验证与真实 M10 实拍全链路演练，发布 `v1.0.0` Tag。
