# GSS Personal Film Lab (`Film Lab`)

面向 **3–5 年持续演进** 设计的私人云端胶片冲扫系统，服务于 Leica M10（及未来机身）与现代 M 口镜头群的旅行当日全尺寸（24MP）仿胶片成片输出。

## 核心架构

* **前端独立 PWA（`Film Lab`）**：React + TypeScript + Vite，独立 Design Tokens 视觉层与前后端 RESTful JSON 解耦；面向 iPhone 竖屏单手暗房与 iPad 横屏接触印相工作台深度打磨，接入 Tailscale Serve 自动 HTTPS。
* **本地控制面与冷备仓（`mac-server`）**：Fedora 45 老主机上运行轻量 Docker Compose（FastAPI + SQLite WAL + Alembic + ExifTool），**零本地图像算力**，仅负责 4MB 分片断点续传、真 DNG 验真去重、磁盘 20GB 水位熔断、EXIF 无损回写、`recipe.json` 归档及 Modal 通道/预算账本监控。
* **云端无状态算力面（Modal Serverless）**：通过 `RenderProvider` 抽象接口对接，内部集成 `LibRaw` 16-bit 线性解码与 `spektrafilm-rs`（`negs`）物理光谱引擎，Proxy Auth 边缘鉴权、二进制流直传、纯内存渲染并统一输出内嵌 `sRGB` ICC 的 JPEG。

## 治理文档导航

在进行任何代码开发、重构或参数修改前，请务必先阅读以下核心治理文档：

* [`docs/PRD.md`](./docs/PRD.md) — 产品需求规格、严格裁剪边界、API 契约与验收标准
* [`agent.md`](./agent.md) — AI Agent 与工程开发唯一操作手册与不可逾越红线
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — 关键架构决策记录（ADR-001 至 ADR-018）
* [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md) — PWA 零汉字光学器材美学、v3.3 精修交互规格与真机/`mac-server` 验收剧本
* [`docs/REAL_DEVICE_TEST_MANUAL.md`](./docs/REAL_DEVICE_TEST_MANUAL.md) — 摄影师视角 iPhone / iPad 实机暗房验收手册

## 阶段路线图

| 阶段 | 目标 | 状态 |
| :--- | :--- | :--- |
| **阶段 -1** | 仓库初始化、安全 `.gitignore` 与前置三份治理文档定稿 | **已完成** |
| **阶段 0** | Modal 无状态渲染镜像部署（`noahhaasis/negs`）、12 卷与 `as_shot` 白平衡定标封板 | **已完成** |
| **阶段 1** | P0 核心控制面（`backend/`）、`ModalRenderProvider`、账本熔断与暗房 PWA 联调 | **已完成**（离线单测、真实 Modal Volume v2 + M10 DNG 三段式全链路联调与多阶段 Docker 镜像构建全部通过） |
| **阶段 2** | P1 宿主机部署、PWA 器材感精雕（`2A`/`2B`/`2D` v3.4 + `ADR-015 v4` 27+1 胶卷库与暗盒管线）、热备、黄金样张、`2C` 真机 QA Gate 与 `v1.0.0` 发布 | **`2D-1`/`2D-3`/`2D-4`/`2D-5`/`2D-6A`/`2D-6B` 已完成，`2D-2`（`ADR-015 v4`）推进中**：阶段 2A/2B 初版、`mac-server` 部署、Tailscale Serve HTTPS、5/5 黄金样张回归、每日 `VACUUM INTO` 热备、**`2D-1`（后端闭环 + UTC/EXIF 时区校准）**、**`2D-3`（零汉字基线、D-DIN/LeicaSans 字体栈、4 位自动解锁 PIN、48px 单顶栏 + 120fps Pull-to-Load + 3 列干燥箱/玻璃显影缸、单页收藏柜 + 档案铭牌）**、**`2D-4`（三段固定选卷台 + 4 列纯净机背标墙 + `EI`/`PUSH` 滚花拨轮 + `E-6 LOCK`、46px 停泊栏、三阶介质反差 + 默认 `FULL` Print Box、Level 2 `l2-middle-viewport` + `rAF` 缩图联动、Level 3 `#1C1A17` + `REMOVE` + `EV` 标尺 + `HOLD A/B`、FLIP 动效）**、**`2D-5`（60s 西德图录复古视觉、黑铬实体机械键、油压惯性/滚珠落槽物理反馈、Web Audio 微声及实机瑕疵清零）**、**`2D-6A`（顶层按钮减法、三层物理蚀刻图标库 `EtchedIcons`、`12px` 暗房字阶与 `#B4AA9A`/`#756E63` 提亮、Level 3 裁减与四态主机械键、60px 停泊栏、3 列大卡选卷台与 4 工艺吸顶锚点速跳、27 张 `film-tabs/` 重绘及 iOS 输入/`88dvh` 底部抽屉统一修复）**与 **`2D-6B`（全站直觉手势仲裁矩阵、抽屉 `44px` 下拉关闭、`6×6`↔`24M` 横滑与左缘返回双态仲裁、Level 2 双击直入与双向捏合、Level 3 切帧/下拉/`1×` 硬阻尼二段止点/静止长按本地 Blob `A/B` 对比、收藏柜 Zero-Scroll Scrub 掠过查卷、干燥箱 `400ms` 长按快捷条与 120Hz GPU `rAF` 3D 物理引擎、20° 真圆柱纯 SVG 硼硅玻璃显影缸 `BorosilicateTankOverlay` 及重出样缓存防污染修复）**均已就绪；**`2D-2`（`ADR-015 v4`）**已完成 27 + 1 款全栈胶卷接线、27 张 `film-tabs/` 机背标自动生成及 `normalize_canisters.py` 归一化工具链，待完成实拍提炼配色与 28 枚 AI 暗盒三道门禁（并切换 `canister_frame` 图标）后进入 **`2C` 真机 QA Gate** 并发布不可变 `v1.0.0` Tag |
| **阶段 3** | P2 长周期演进（UI 渐进打磨、`archived` 冷热归档、推送通知、CI、多镜头统计标定） | 规划预留 |

## 部署与运维（阶段 2）

* **统一前后端容器部署（`mac-server`）**：开发机本地执行 `docker compose build` 构建包含 Vite 前端（`FRONTEND_DIST_DIR=/app/frontend_dist`）与 FastAPI 单进程（`--workers 1`）的一体化镜像，通过 `docker save ... | gzip -1 | ssh mac-server ... docker load` 零编译流式传输并执行 `docker compose up -d --no-build`；宿主机端口可通过 `.env` 的 `APP_PORT`（如 `8091` 避让同机已占用的 `8090` 端口）独立映射至容器 `8090`，由 Tailscale Serve 对外提供自动 HTTPS。
* **SQLite WAL 在线热备（ADR-009）**：通过 `scripts/backup_db.sh`（严格使用 `VACUUM INTO` 与 `PRAGMA integrity_check`）打包 `lab.sqlite` 与 `profiles/`；可安装 `scripts/systemd/film-lab-backup.{service,timer}` 每日凌晨自动热备。
* **黄金样张回归门禁与宿主机遥测（ADR-010 / ADR-012）**：升级渲染镜像或参数前执行 `.venv/bin/python scripts/run_golden_suite.py --provider modal --strict`（离线验证可用 `--provider mock`）生成 `summary.json` 与 `golden-report.html`；`mac-server` 实机压测前后运行 `python3 scripts/collect_host_telemetry.py --data-root ~/film-lab-data --phase <stage>` 持久化采集 CPU 负载、内存与温度。
