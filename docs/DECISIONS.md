# Architecture Decision Records (`DECISIONS.md`)

本文档以不可变决策记录（ADR）形式固化 **GSS Personal Film Lab（`Film Lab`）** 的核心架构与审美边界。**硬性规则**：任何后续 AI 会话或人工迭代在重构、扩写或修改关键链路前，必须先通读本文件，防止跨会话“架构漂移”。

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
* **状态**：Accepted（2026-11-30；2026-12-04 阶段 2 前端精雕与真机 QA 基线修订）
* **背景**：用户对暗房视觉与旁轴机械手感品味要求高，需要在真机使用中持续收集灵感并渐进式微调前端细节，同时绝不希望前端改版波及稳定的渲染控制面。
* **决策**：前端采用 React + TypeScript + Vite 构建独立 SPA/PWA，仅通过 RESTful JSON API（`/api/v1/*`）与后端通信；所有颜色、字体、间距、圆角、动效曲线集中抽离至 `frontend/src/tokens/tokens.css`。同时将**平滑交互动效**与**精密光学器材感**确立为一级基线：药丸/分段选项滑动切换（`--ease-detent: cubic-bezier(0.2, 0, 0, 1)`）、页面与视图跳转、10x 放大镜及抽屉/弹窗进出均须具备统一机械阻尼过渡（兼容 `prefers-reduced-motion`）；片库去卡片化齐底站立于干燥箱贯通水平搁板与接触阴影之上，暗盒右上角背面探出牛皮胶带状态贴纸、右下角悬置帧数角标、搁板下方保留两行极简铭文；Level 2 连续 35mm 胶片带（每帧上下 8 枚 ISO 1007 KS 齿孔）片基与齿孔区内严禁放置任何文字或按钮遮挡；Level 3 放大镜衬底锁定 `#161618`（禁止纯黑 `#000000` 以防 OLED 暗部发闷误判）；iOS/iPadOS 桌面图标采用**无自带圆角的纯净直角正方形 PNG**（主视觉收敛于中心 72% 安全区），默认挂载 `rangefinder` 图标内部 Leica M 35mm 亮线框**必须呈 3:2 横向长方形（36×24mm 比例）**，详见 [`docs/PWA_UX_AND_QA_GUIDE.md`](./PWA_UX_AND_QA_GUIDE.md)。
* **影响**：视觉与手势迭代完全局限在前端展示层，开发期无重构波及风险。

## ADR-004：统一输出色彩空间锁定 `sRGB` 并强制大小图内嵌 ICC Profile
* **状态**：Accepted（2026-11-30）
* **背景**：iPhone/iPad 屏幕原生为 Display P3，若输出无 ICC 标记图片或 P3 图片发至不完全支持色彩管理的微信/社交平台，易出现跨端偏色或发灰；同时需保证 1200px 接触印相与 24MP 终稿在浏览器与 iOS 相册内观感完全一致。
* **决策**：接触印相 JPEG 与 24MP 终稿 JPEG 统一转换并强制内嵌标准 `sRGB` ICC Profile。
* **影响**：跨设备、跨浏览器、跨社交平台色彩一致性最高，零预览与存相册色差。

## ADR-005：反功能膨胀与引擎纯净红线——物理拍摄/送冲决策收敛与零自创算法
* **状态**：Accepted（2026-11-30；2026-12-02 赛博胶片体验升级修订）
* **背景**：工具若滑向全功能修图软件，或保留数码调色/自定义后处理滤镜，会毁掉与 Leica M 旁轴配合的专注胶片节奏，并破坏 `spektrafilm-rs` 物理光谱与银盐化学模拟的真实性。
* **决策**：
  1. **严格锁死 12 款常用胶卷库（6 款主力 + 6 款电影/黑白备选）**：
     * **主力 6 卷**：`Fuji Provia 100F`、`Kodak Ektachrome E100`、`Fuji Velvia 50`（直接采用 `noahhaasis/negs` 社区数字化 AF3-0221E2 官方 Datasheet，CC BY-SA 4.0，禁止脚本手工改写曲线）、`Kodak Portra 160`、`Kodak Portra 400`、`Kodak Ektar 100`；
     * **常用备选 6 卷**：`CineStill 800T`、`Kodak Vision3 250D (5207)`、`Kodak Vision3 500T (5219)`、`Kodak Vision3 50D (5203)`、`Ilford HP5 Plus 400`、`Kodak Tri-X 400 (TX400)`（均直接复用 `noahhaasis/negs` 官方档案）。
  2. **前端控制项严格收敛为 5 项纯粹物理决策（严格区分“整卷化学定调”与“单张光学微调”，配合 12 款卷能力位矩阵）**：
     * **整卷级化学决策（入罐显影 / 整卷重冲，一卷一味）**：
       * `stock`：胶卷型号；
       * `exposure_rating`：曝光定调（`box` | `over_2_3` | `over_1`，彩色负片/电影负片/黑白负片开放，彩色反转片隐藏并锁定 `box`）；
       * `process_mode`：冲洗工艺（`normal` | `push_1` | `push_2`，彩色负片/电影负片/黑白负片开放，反转片锁定 `E-6`）。
     * **单张级光学微调（Level 3 放大镜：仅调整拍摄前置镜与放大机曝光）**：
       * `lens_filter`：镜头前置滤镜（柔光镜 `none | bpm_1_8 | bpm_1_4` + 色温转换镜 `none | 80a | 80b | 85 | 85b`，彩色卷开放、黑白负片 v1.0 先关闭）；
       * `exposure_ev`：成片曝光补偿（`-2.0..+2.0 EV`）。
  3. **明确移除 4 类数码化配置**：彻底移除前端独立的颗粒开关/档位（`grain`）、光晕开关/档位（`halation`）、前端相纸选择器（`paper`，后端按品牌与片种自动匹配专属相纸：柯达彩负/CineStill 配 `kodak_portra_endura`、富士彩负配 `fujifilm_crystal_archive_typeii`、Vision3 电影卷配 `kodak_2383`、黑白负片配 `ilford_mgrc_deluxe_grade2`，反转片强制走正片透射路径）、扫描校色（`temp_shift` / `tint_shift`）及任何通用修图/花哨装饰边框或水印贴纸功能（*注：解耦的 ISO 1007 物理 135 齿孔边条合成 `negs/film35` 按 `ADR-013` 执行，不在禁止之列*）。
  4. **底座纯净红线（Engine Purity）**：严禁在 `spektrafilm-rs` 与 `LibRaw` 原生参数体系之外自行编写像素级颗粒、暗部偏色或滤色后处理函数；所有底层基调参数经阶段 0 对比评测定稿后固化进 `profiles/house_calibration.json`。
  5. **显式触发原则**：调整参数绝不自动发请求，必须显式点击「重新出样」。
* **影响**：界面极度克制，完全对齐真实暗房与拍摄/送冲心流，同时确保物理光谱与银盐模拟 100% 源自官方 Datasheet 与原生底座。

## ADR-006：原生 `as_shot` 白平衡基线、全画幅 35mm（36.0mm）锁定与本地 `ExifTool` 闭环
* **状态**：Accepted（2026-11-30；2026-12-03 阶段 0 实测修订）
* **背景**：阶段 0 实测对比显示，强行关闭 `as_shot` 锁定 `daylight` 白平衡会在室内外复杂光源下导致严重的冷暖偏色及反转片整体偏黄，而 `noahhaasis/negs` 默认采用 `io.raw_white_balance.mode = "as_shot"` 以保障稳定成片率；同时若小样与终稿不锁死 135 物理画幅，或允许切换 120/Super 8 尺寸，会导致颗粒与光学散射尺度失真；且需完整保留徕卡 EXIF 元数据。
* **决策**：
  1. **对齐 `negs` 默认 `as_shot` 白平衡基线**：解码 M10 DNG 时默认使用 `io.raw_white_balance.mode = "as_shot"` 以还原现场真实白平衡并确保高成片率；当用户显式挂载前置色温转换滤镜（`80A/80B`、`85/85B`）时，基于原图 `as_shot` 估算色温施加相对 Mired 偏移（`80A/80B` 必定变冷、`85/85B` 必定变暖），仅通过原生 `io.raw_white_balance`（`custom` 色温）传参，不引入自创 RGB 后处理。
  2. **严格锁定 35mm（`36.0mm`）物理画幅**：1200px 接触印相与 24MP 终稿均硬性锁死 `film_format_mm = 36.0` 传入引擎，绝不提供人为切换 120 中画幅或更小画幅的选项。
  3. **本地 `ExifTool` 与 `recipe.json` 闭环**：Modal 仅回传纯净 sRGB ICC JPEG，`mac-server` 本地调用 `ExifTool` 从原始 DNG 无损拷贝完整 EXIF 并追加胶片说明，同步落盘 `prints/<stem>_<stock>.recipe.json`。
* **影响**：真实还原每款胶卷对现场光源的物理色温响应与 135 旁轴的光学/银盐尺度，成片具备完整可追溯性与多年后的精确复现能力。

## ADR-007：两段式零 GPU 空转云端暂存（Volume Staging）+ 原始二进制流直传 + 4MB 前端串行分片
* **状态**：Accepted（2026-11-30；2026-12-01 阶段 0 实测修订）
* **背景**：Base64 编码会使 30MB DNG 膨胀约 33% 并浪费服务端内存；iOS Safari 一次性把多张 30MB DNG 读入内存会触发标签页 OOM；海外弱网切后台极易断传。且阶段 0 实测显示，若直接通过 `@modal.fastapi_endpoint` 向 GPU 容器 `POST` 上传 25–33MB DNG，在跨境链路较慢时会触发 120s/150s HTTP 超时并在收包期间白白消耗 GPU 空转算力。
* **决策**：
  1. 前端调用 Wake Lock 并严格按文件名自然递增排序，一张接一张串行读取单个 `4 MiB` 切片（内存同时只持有一块）；**严禁在前端计算整张 DNG 的 SHA-256**，`uploads/init` 阶段仅传 `filename` + `total_size` 做快速去重与断点续传匹配，分片合并落盘 `mac-server` 后由后端在磁盘流式计算真实 SHA-256 完成最终去重。
  2. `mac-server` 向 Modal 发送 DNG 采用**两段式零 GPU 空转传输**（上限 `60 MiB`，严禁 Base64）：
     * **阶段 A（上传暂存）**：通过 **Modal Volume v2** `modal.Volume.batch_upload` 将原始二进制 DNG 写入 `gss-film-lab-staging` 隔离单任务路径 `jobs/{job_id}/input.DNG`（并在启动/发新任务时搭便车清理 `mtime > 2 小时` 的残留孤儿目录，上传期间零容器唤醒、`$0` GPU/CPU 计费、不受 150s HTTP 单次超时限制）。
     * **阶段 B（边缘鉴权触发与成片取回）**：携带 `Modal-Key` / `Modal-Secret`（`requires_proxy_auth=True`）发送极轻 JSON 触发请求（`{job_id, staging_key, output_key, params}`）；容器内 `reload` 读取并在渲染后将内嵌 `sRGB` ICC 的 JPEG 写回 `gss-film-lab-staging`、同时删除输入 DNG 并 `commit()`，仅通过 HTTP 回传轻量 JSON 与遥测头；`mac-server` 经 `modal.Volume.read_file_into_fileobj` 高速拉取成片后立即删除临时输出对象，确保云端零持久化与零 GPU 空转损耗。
* **影响**：彻底消除 Safari OOM、重复存储与跨国慢速上传导致的 GPU 空转计费及超时风险，同时保留 `ADR-002` 边缘 `401` 防盗刷能力。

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

## ADR-010：宿主机 `< 20GB` 磁盘水位熔断、僵尸恢复、24h 分片 GC、日志轮转与实时负载/温度遥测
* **状态**：Accepted（2026-11-30；2026-12-04 阶段 2 宿主机遥测持久化修订）
* **背景**：`mac-server` 为 2011 款 i5-2415M / 8GB RAM，当前仅剩约 171GB 空间且与 Immich、Jellyfin、qBittorrent 共用，一旦磁盘写满或本地高并发预处理导致 CPU 过热/内存吃紧，会拖垮整台服务器及同机相册媒体库。
* **决策**：每次初始化上传前强检可用磁盘 `>= 20 GiB`（不足即 `507` 拒绝）；启动自动重置中断的 `uploading`/`developing` 任务；后台定期清理超 24h 废弃分片；Docker Compose 强制 `json-file` 日志轮转（`10m` × `3`）。**同时确立 `mac-server` 实机负载监控与基准持久化规则**：凡在 `mac-server` 上执行实机测试、部署或批量处理，必须同步观测 **CPU 负载（loadavg / CPU%）、内存与 Swap 占用、CPU 温度（°C）**，并将采样记录持久化追加至 `~/film-lab-data/benchmarks/mac-server-telemetry.jsonl`；若发现持续高负载、温度异常或内存压力过大，必须**立即向用户报告**并暂停压测以共同讨论优化策略。
* **影响**：保障同机全部核心服务的存储与热设计安全，为后续并发度（如 `film35` / `ExifTool` / 潜影提取）调优提供可追溯的持久化 Benchmark 数据。

## ADR-011：去单一机型命名（`gss-film-lab` / `Film Lab`）与多器材前瞻 Schema
* **状态**：Accepted（2026-11-30）
* **背景**：用户除现役 M10 与 `11879` 外，规划购入 `11891` 且未来可能新增机身，项目定位为 3–5 年私人暗房平台。
* **决策**：GitHub 仓库与部署目录定名为 `gss-film-lab`，PWA 桌面短名称定为 `Film Lab`；首版数据库即解析记录 `camera_model`、`lens_model`、`lens_code_6bit`，DNG 校验器采用按机型规则表扩展的设计（首版激活 Leica M10 `5976x3992` 规则）。
* **影响**：无需推倒重来即可在未来平滑接纳新机身与新镜头。

## ADR-012：黄金样张回归门禁、行前 72h 冻结与不可变 Git Tag 发布
* **状态**：Accepted（2026-11-30）
* **背景**：旅行途中无精力排查线上回归 Bug，且胶片曲线或底层库升级容易引入隐蔽的色彩或方向退化。
* **决策**：固定保留 5 张典型 M10 黄金样张集，任何曲线或 Modal 镜像升级前必须全量跑通核验；每次出国旅行前 72 小时冻结新功能合入；生产环境严格部署语义化 Git Tag（如 `v1.0.0`），确保异常时可秒级回滚。
* **影响**：最大化旅行期间系统确定性与可回滚能力。

## ADR-013：36 张物理卷上限、安全灯潜影、PrintFile 无酸底片袋与解耦 `negs/film35` 齿孔边字合成
* **状态**：Accepted（2026-12-02）
* **背景**：旅行单天拍摄常超过 36 张，若全塞入单卷会丧失 135 胶卷的物理节律；导入 DNG 后直接展示数码预览会剧透原色并破坏暗房等待感；用户期望在接触印相阶段看到 **PrintFile 35-6B** 式的 6×6 无酸底片袋，并在 24MP 交付时默认附带真实 135 齿孔、动态帧号、胶卷型号边字与片基底纹（且支持一键切换无齿孔纯净版），同时不能产生重复边框的虚假感或额外的云端 GPU 费用。
* **决策**：
  1. **单卷严格 `<= 36` 帧物理上限与帧号冻结**：多选文件按文件名自然递增排序逐张串行上传，服务端按接收顺序分配 `01A`–`36A`，满 36 张自动顺延生成下一卷（如 `Kyoto-Day1 #2`）；物理帧号一旦入库永久不可更改，红蜡笔划除废片绝不释放格数。
  2. **导入后未显影前呈现方案 B「安全灯微弱单色潜影」**：`mac-server` 本地从 DNG 提取内嵌缩略图执行 EXIF 物理旋正（`Orientation = 1`）并对齐 `3:2` 生成 800px 低反差单色潜影与 320px 缩略图（零 Modal 消耗），确保横/竖拍底片渐显为 `contact` 图时零 90° 旋转或构图跳动。
  3. **PrintFile 35-6B 三级渐进式检视（取代整页捏合缩放）**：Level 1 为无外框、无水印的 D50 背光灯箱 6×6 微缩 `320px` 概览；Level 2 为点击单条居中放大的 6 帧连续 ISO 1007 1200px 胶片带（每帧上下 8 枚竖长 KS 齿孔，片基与齿孔内零文字/按钮遮挡，`scroll-snap-type: x mandatory` + `▲/▼ STRIP` 切条）；Level 3 为 10× 放大镜与单张光学暗房台（只读整卷配方铭文 + 镜头前置滤镜与 EV 游标微调）。
  4. **精冲后后台低优先级预合成 `negs/film35`（零现场合成峰值）**：Modal 永远只渲染并回传无边框纯净全画幅母版（`5976×3992` sRGB），`mac-server` 完成 `ExifTool` 归档与 `recipe.json`（含 `engine_commit`）后，后台以 `nice -n 15` + 全局 `Semaphore(1)` 串行预合成 `border=35mm` 版并紧接调用 `ExifTool` 完整继承母版 EXIF 与 `sRGB` ICC（不覆盖新画布宽高）。移动端 PWA 前台交付统一采用单张或批量勾选切换 `35mm 齿孔版 / 纯净全画幅` 后调用 `navigator.share({ files })` 直存 iOS 相册（纯静态读取零峰值等待；后端保留 60s 一次性 Ticket `/prints.zip` 接口作冷归档能力）。
  5. **P1 后期/P2 演进预留（单解码试条与双硬件路由、AI 暗房技师）**：整卷默认统一 1 款胶卷保持仪式感；关键单张可在 10x 放大镜按需触发「6 卷试条」单次 DNG 解码批处理（1200px 接触印相与试条优先路由至 8 vCPU CPU 约 `$0.00063/张`，24MP 终稿保留 T4 GPU）；可选 AI 视觉模型仅读取本地内嵌预览拼图总结并推荐 1 款胶卷（零 Modal 算力）。
  6. **分期推进纪律**：阶段 0 仍严格保持纯无边框样张完成色彩与曲线定标；`negs/film35` 边条合成、36 张底片袋与方案 B 潜影在阶段 1/2 接入。
* **影响**：在零额外云端 GPU 费用与零污染母版的前提下，完整还原“装卷→潜影→无酸底片袋审片→带/无齿孔翻拍扫描”的极致赛博胶片体验。

## ADR-014：上游生态复用优先原则——以 `noahhaasis/negs` 为核心底座并严禁重复造轮子
* **状态**：Accepted（2026-12-02）
* **背景**：`noahhaasis/negs` 基于 `andreavolpato/spektrafilm` 与 `turbasvin/spektrafilm-rs` 深度优化，已原生提供更快且显存占用更低的 GPU 渲染引擎、70+ 官方数字化胶卷档案（含 `Velvia 50`、`CineStill 800T`、`Vision3 500T` 等）以及 ISO 1007 `film35` 齿孔边条引擎。`gss-film-lab` 的差异化价值在于旅行移动端赛博胶片体验、36 张虚拟无酸底片袋与家用长期归档，而非底层光谱/图像引擎自研。
* **决策**：
  1. **统一复用 `noahhaasis/negs` 三大基座能力**：
     * **渲染引擎基座**：以 `noahhaasis/negs` 优化后的渲染内核/CLI 为核心目标底座（兼容并参考 `turbasvin/spektrafilm-rs` 与 `andreavolpato/spektrafilm`），降低 Modal GPU 显存占用与单张渲染耗时；
     * **官方数字化胶卷资料库**：直接复用 `noahhaasis/negs` 的 `data/profiles/*.json`（CC BY-SA 4.0）作为当前 12 款常用胶卷库（6 款主力 + 6 款电影/黑白备选）及后续扩充卷的权威档案来源；
     * **ISO 1007 齿孔边条引擎**：直接复用 `noahhaasis/negs` 的 `film35` 引擎及实拍扫描片基底纹（`data/borders/35mm/`），按 `ADR-013` 在本地解耦合成。
  2. **上游优先检索铁律（禁止从头造轮子）**：后续所有涉及光谱渲染、RAW 解码、胶卷档案、物理光学滤镜（如色温滤镜、黑柔）或齿孔边条的开发任务，**必须优先**在 `noahhaasis/negs`、`andreavolpato/spektrafilm`、`turbasvin/spektrafilm-rs` 三个上游项目库中检索已有成熟解决方案并直接复用，严禁擅自手写重复实现。
  3. **许可合规说明**：`gss-film-lab` 为纯个人私有自托管项目，复用 GPL-3.0 / CC BY-SA 4.0 上游组件完全合规，同时须在仓库与元数据中完整保留上游原始版权与许可署名。
* **影响**：将工程精力 100% 聚焦于个人赛博胶片工作流与移动暗房体验，彻底杜绝底层重复造轮子与多上游碎片化维护。

## ADR-015：35mm 暗盒资产采用 1:1 实拍参考矢量标签 + 3D 圆柱微俯视渲染管线（禁止 AI 绘制）
* **状态**：Accepted（2026-12-04）
* **背景**：AI 绘制或低分辨率网络拼接的暗盒素材容易出现排版文字畸变、透视与光影不统一的问题；经检索，`noahhaasis/negs` 上游仓库仅包含 `data/borders/35mm/` 齿孔边条与胶卷参数档案，不含暗盒包装资产。
* **决策**：
  1. **1:1 实拍参考矢量标签库（`scripts/canister_labels/`）**：由 `scripts/emit_canister_labels.py` 代码化生成并维护 12 套自包含 `viewBox="0 0 1000 560"` 展开包装 SVG（基于真实商业暗盒多角度实拍参考图，内嵌官方品牌矢量 Logo 存放于 `scripts/canister_labels/logos/`）；针对无官方 135 商业暗盒的 Kodak Vision3（`5203/5207/5219`）采用柯达电影片盘黄黑工业美学样式，并配合 1 张纯黑哑光未定卷暗盒（`unexposed_black.png`）。
  2. **确定性 3D 圆柱渲染管线（`scripts/generate_canisters.py`）**：通过系统 `/usr/bin/magick`（内置 `Librsvg` `RSVG:`）栅格化 SVG 后，由 `.venv` Pillow 在 2× 超采样（`1320×1680`）下执行柱面 UV 映射（Lanczos 下采样输出 `660×840` RGBA）：统一微俯视三维透视（`PERSP_TOP = 0.112`、`PERSP_BOT = 0.155`）、逆时针旋转以突出正面核心视觉并把右侧 ISO 1007 DX 码藏于背面、左侧保留朝向背面的防光植绒出片口边缘、在总高度不变前提下将上下压接封边厚度增加 50%、并按 ISO 1007 实拍比例加粗中心卷片轴。
  3. **零前端契约破坏与禁止回退 AI 绘制**：严格锁定输出为 `frontend/public/canisters/` 下的 13 个既定 `.png` 文件名（`660×840` RGBA），同时允许渲染管线同步产出同名高质量 `.webp` 伴生文件供前端 `<picture>` 渐进加载以压缩移动端首屏流量；严禁将暗盒资产替换为 AI 生成位图，亦不为此管线引入额外重型系统依赖。
* **影响**：所有 13 张暗盒拥有完全一致的摄影棚光影、俯视透视与零件比例；后续微调单卷排版或几何参数可低成本确定性重算复现。
