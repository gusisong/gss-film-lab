# `agent.md` — GSS Personal Film Lab AI 工程操作手册

> **强制前置规则**：任何 AI Agent（或人类开发者）在本仓库开展编码、重构、配置或部署前，**必须先完整阅读**：
> 1. 本文件（`agent.md`）
> 2. [`docs/DECISIONS.md`](./docs/DECISIONS.md)（先看顶部 ADR 状态索引，防止跨会话架构漂移）
> 3. [`docs/PRD.md`](./docs/PRD.md)（当前生效范围、29+1 胶卷表与 REST v1 唯一契约）
> 4. [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md)（现行前端光学规范、手势矩阵与验收门禁）
> 5. [`docs/FRONTEND_UX_ARCHITECTURE.md`](./docs/FRONTEND_UX_ARCHITECTURE.md)（前端 UI/UX 重构边界契约、视图树与三层缓存规范）

---

## 1. 项目概览与拓扑边界

* **仓库**：`gusisong/gss-film-lab`（Private，默认分支 `main`）
* **本地开发路径**：`/home/gusisong/Code/gss-film-lab`
* **生产部署主机（`mac-server`）**：
  * 硬件：Fedora 45 / Intel i5-2415M (2C/4T) / 8GB RAM / 无独显 / 千兆有线（实测上行 `> 100 Mbps`）
  * 代码与 Compose 路径：`~/gss-film-lab`
  * 数据目录：`~/film-lab-data`（容器内挂载为 `/data`）
  * 权威原片总库：`~/RawFiles`（容器内挂载为 `/raw_library:rw`，SFTP/SMB 统一投递至 `_Inbox/`）
  * 同机共存服务：Immich `v3.3.6`、Jellyfin、qBittorrent（低内存低 CPU 礼貌运行；Immich 仅开放 `film_lab_prints` 可写挂载以持久化 `.jpg.xmp`，`RawFiles` 严守 `:ro`）
* **PWA 品牌标识**：桌面短名称 **`Film Lab`**，图标为平视 35mm 黑铬暗盒（`canister-{180,192,512}.png?v=2`），输出色彩空间锁定 **`sRGB`**（大小图均内嵌统一 sRGB ICC）。
* **核心版本基准**：`WORKER_VERSION = 1.0.0` · `fotufilm-engine@ad0eec95`（Modal 路径 C `llvmpipe` Vulkan + Vogel + `libultrahdr v2.0.2`）· `Alembic head = 0012_fotufilm_engine_migration` · 在编胶卷 **`29 + 1`** · 输出介质 **`10`** · 盲盒原壳 **`49 / 50` 已激活** · 线性代理 **`FLP4`**（1200px Rec.2020，均帧 `~2.0 MiB`）· HDR Gain Map 默认 **`+0.8 EV`**（后台可调）。

---

## 2. 标准架构与目录结构

| 层级 | 技术栈 | 核心职责 |
| :--- | :--- | :--- |
| **`shared/`** | JSON Schema SSOT | **单一事实来源**：`stock_catalog.json`（29 款原生 Fotufilm 胶卷、`upstream_name`、`process_group`、`drawer_group`、`default_output_medium`、`is_tungsten`、`is_respooled`、能力位）、`output_media_catalog.json`（10 款输出介质与工艺约束）、`optical_filters_catalog.json`（`color_temp` / `bw_contrast` / `diffusion`）、`donor_shells_catalog.json`（50 枚原壳元数据）、`film_rebate_specs.json`（v2.2 双层 12 家族模板 + 实拍校准边字 + `5×7` 电影小字与富士 Pixel-LED 点阵表）及 `fonts/rebate/`（4 枚 SIL OFL 开放零边字字体）。由 `modal_worker`、`backend`、`frontend` 统一加载，严禁再在多处手抄目录。 |
| **`modal_worker/`** | Modal App + Python + `LibRaw`/`rawpy` + `fotufilm-engine` (`ad0eec95`) + `libultrahdr v2.0.2` | 无状态云端路径 C（`cpu=8.0` / Mesa `llvmpipe` Vulkan + Vogel，默认跳过全量 `prewarmAllPipelines`）渲染 Worker（`WORKER_VERSION 1.0.0`），支持 ISO 21496-1 + Ultra HDR XMP 双标准 Gain Map HDR，`requires_proxy_auth=True`，通过 `add_local_file` 打包 `shared/*.json`。 |
| **`backend/`** | Python 3.12+ / FastAPI（`--workers 1`）+ SQLAlchemy + Alembic (`0012`) + SQLite WAL + `httpx` + `pywebpush` + `exiftool` | 纯暗房控制面（**已退役**设备直传 `/uploads/*`、`raw.zip`、`prints.zip`、用户侧联系表导出；保留历史 `upload_sessions` 表以遵循 `ADR-009`）。提供单 RTT `GET /api/v1/bootstrap`、2048 条媒体路径 LRU（`linear-proxy` 0 DB 查询）、`GET/PUT /api/v1/system/hdr-config`（后台 HDR 增益调节）、`linear_proxy.py`（`FLP4` 10-bit Log + RCT + MED 2D + gzip3，向后兼容 `FLP1/2/3`，NumPy 矢量化 + 纯 Python 兜底，`_Inbox` 后台预热）、`gainmap_jpeg.py` 安全保段与边框双层合成、`offline_sync.py` `/api/v1/sync/batch`、`RAW LIBRARY` `_Inbox` 归档与 SHA-256 1:1 去重、`ai_advisor.py`（AI「老友暗房来信」冲后 3×3 联系表异步退避队列，帧锚点 + `ai_caption`）、`BackgroundJobManager`、`PushService`（VAPID ES256）及 Immich（`v4.0+`）15 项最小权限联动。生产容器经 `FRONTEND_DIST_DIR=/app/frontend_dist` 托管 SPA，`/sw.js` 显式 `Cache-Control: no-cache`。 |
| **`frontend/`** | React 19 + TypeScript + Vite 6 + Vogel WebGPU/WASM + Playwright (`390×844` E2E) | 蜂窝原生体验的 Local-First 暗房 PWA（`ADR-057`–`ADR-061`）：Push-Only `/sw.js`（零 `fetch` 拦截）+ SWR `localStorage`（0ms 进卷/启动）+ 三层持久化 `CacheStorage`（`filmlab-engine-<commit>` / `filmlab-media-v1` / `filmlab-flp-v2` 260 MiB LRU）+ 全局 `interactive` 抢占与跨卷 `AbortController`。**注意**：`frontend/public/engine/vogel/` 在 `.gitignore` 中，其中 `vogel.mjs` 含 Apple Silicon Metal 64B 对齐 `copyBufToTexAligned` 补丁，部署时须保持同步。包含 `DryCabinetDoorOverlay`、干燥箱（减弱暗盒倾角、强化环境/铝板/灯锥/高光视差）↔ 收藏盒连续 Z 轴舞台、3-Tab 控制台（`LOCAL` \| `CLOUD` \| `PREFS` 含后台 HDR 增益与 `LOW-BANDWIDTH 24M`）、29 卷 `FilmStockDrawer`（仅高优拉取 1 张代表帧实时 Vogel WebGPU EDR 预览 + 卷级 `output_medium` + 非阻塞本地缓存计数，点击 `DEV / RE-ROLL` 手动 3 路并发准备并冲洗）、`PrinterNoteDrawer`（老友暗房来信）、统一 4× ISO 1007 观片器（可折叠镜前光学滤镜副栏 + 宽幅 `KnurledEvWheel` + `CULL \| IMMICH`；**3D 幻灯片夹入口已冻结撤出**）→ **双击/捏开下潜 Z-4 1:1 24MP 监看层**。 |
| **`scripts/`** | Python + Bash + systemd | `validate_catalog_sync.py`（12 处 SSOT 校验）、`validate_canister_palettes.py`、`normalize_canisters.py`（`ADR-040` `~13.5°` 白底无损抠图 + `--shells`）、`render_rebate_qc.py`（实拍 vs 渲染 1:1 边字对比质检板）、`generate_pwa_icons.py`（仅生产 `canister` 图标）、`backup_db.sh` + `systemd/film-lab-backup.{service,timer}`。 |

```text
gss-film-lab/
├── agent.md
├── README.md / README.zh-CN.md
├── .env.example / .dockerignore / docker-compose.yml
├── shared/                          # SSOT：stock_catalog.json (29), output_media_catalog.json (10), optical_filters_catalog.json, donor_shells_catalog.json (50), film_rebate_specs.json (v2.2), fonts/rebate/ (4)
├── docs/
│   ├── PRD.md                       # 当前生效产品规格与 REST v1 唯一契约
│   ├── FRONTEND_UX_ARCHITECTURE.md  # Google AI Studio 前端重构蓝图与架构边界契约
│   ├── DECISIONS.md                 # 不可变 ADR 历史账本（含 ADR-001–061 状态索引表）
│   ├── PWA_UX_AND_QA_GUIDE.md       # 现行前端光学设计、手势矩阵与工程 QA Gate
│   ├── REAL_DEVICE_TEST_MANUAL.md   # 摄影师视角 iPhone / iPad 实机验收手册
│   ├── FILM_STOCK_BASELINE_AUDIT.md # 胶卷标定基线历史与参考档案
│   ├── DONOR_SHELL_CATALOG_SPEC.md  # 50 枚盲盒原壳清单与 ADR-040 白底归一化规范
│   ├── ROADMAP.md                   # Stage 3A/3B/3C 与冻结远期项（含 3D 幻灯片夹）
│   ├── references/                  # 阶段标定矩阵报告
│   └── archive/                     # 只读历史归档（Stage 2E 交接、2D-7 规格、早期生图清单）
├── modal_worker/                    # 云端无状态渲染 Worker (WORKER_VERSION 1.0.0 · fotufilm-engine)
├── backend/                         # FastAPI 控制面、Alembic (0012)、Tests、多阶段 Dockerfile
├── frontend/                        # React + TS + Vite PWA、e2e/ Playwright 套件
└── scripts/                         # SSOT 校验、暗盒归一化、图标管线、SQLite 热备
```

---

## 3. 十条不可逾越的工程红线

1. **零本地图像渲染红线**：严禁在 `mac-server` 控制面或本地 Docker 容器内运行 `spektrafilm-rs` / `rawpy` 重负载渲染（轻量 DNG 头检验、Pillow 边框合成与 `ExifTool` 拷贝除外）。全部光谱渲染经 `RenderProvider` 发往云端。
2. **Modal 防烧钱硬参数**：`scaledown_window` 严格锁定 `15–30s`（默认 `20`），`max_containers` 严格限制 `3–5` 路（默认 `4`），单次硬限 `<= 60MB`、超时 `120s`；**严禁开启** Region Pinning 与 Non-preemptible。
3. **Proxy Auth 与对称 Volume v2 传图**：Modal 端点强制 `requires_proxy_auth=True`；采用 **Modal Volume v2** 中转卷 `gss-film-lab-staging`（`jobs/{job_id}/input.DNG` + `sha256` 45min 短缓存），**严禁将 DNG 转 Base64 塞入 JSON**。
4. **禁止定时心跳探活**：严禁后台定时 ping/唤醒 Modal 容器。健康状态仅由配置与近期任务推断，或由用户手动点击「测试通道」触发无 GPU 探活。
5. **严禁自动触发付费云端渲染、引擎外魔改与重复造轮子（`ADR-057` / `ADR-058` / `ADR-061`）**：`$0` 本地实时渲染（选卷抽屉单帧预览、观片器 `EV` 滚花拨轮、本地 `DEV`/`RE-ROLL`）仅在客户端 **Vogel WebGPU/WASM** 内零云端费用执行并经 4 帧微批流式回写 `mac-server`；`sw.js` 严守 Push-Only（零 `fetch` 拦截），缓存分层由应用层 `CacheStorage`（`filmlab-engine-*` / `filmlab-media-v1` / `filmlab-flp-v2`）与 `swrCache.ts` 精确管理；**付费云端 24MP 放大（`ENLARGE 24M` / `queue_24mp_frame_ids`）严禁在调参或刷新时自动触发**，必须经用户显式确认发起。严禁在 `fotufilm-engine` 原生参数外自创像素级后处理；35mm 齿孔与边字层由双层 SSOT 引擎（`shared/film_rebate_specs.json`，`ADR-047`）统一驱动。
6. **严禁范围膨胀、后台全卷偷跑与重复目录（`ADR-045` / `ADR-061`）**：严格遵守 [`docs/PRD.md`](./docs/PRD.md)、[`docs/FRONTEND_UX_ARCHITECTURE.md`](./docs/FRONTEND_UX_ARCHITECTURE.md) 与 [`docs/ROADMAP.md`](./docs/ROADMAP.md) 边界，不擅自重新引入已退役功能或冻结中的 3D 幻灯片夹入口；**浏览干燥箱/PrintFile/Loupe 时严禁自动触发整卷 `.flp` 下载**。**新增或修改胶卷/介质/滤镜/盲盒壳必须先改 `shared/*.json` 并通过 `validate_catalog_sync.py`**。
7. **数据库演进与热备铁律**：所有 SQLite 表结构变更必须经 **Alembic Migration** 完成，严禁删库重建（保留历史 `upload_sessions` 表以遵循 `ADR-009`）；WAL 模式热备强制使用 `VACUUM INTO` 或 `.backup`，**严禁直接 `cp` 数据库文件**。
8. **宿主机保护红线（`ADR-010` / `ADR-042`）**：入库前强检可用磁盘 `>= 20 GiB`（否则返回 `507`）；Docker Compose 强制日志轮转（`10m` × `3`）；启动自动重置僵尸任务并周期清理空暗盒与过期 `vault_cache`；Immich 联动严守 **15 项最小权限**（零删除权、零公网分享），仅放开 `film_lab_prints` 可写挂载以持久化 `.jpg.xmp`，`RawFiles` 严守 `:ro`。
9. **图片缓存防脏读、iOS 视口与文案红线**：图片统一附带 `?v={render_generation}` 配合 `immutable` 头；24MP 放大容器严禁 `will-change: transform`（`ADR-022`/`023`）；全屏弹窗禁止硬编码 `100dvh` 或 `inset: 0`，统一使用 **`--app-vh`** Token（`ADR-036`）。暗房中文文案（手记/日志）中**绝对禁止出现“主理人”**三字，统一使用“暗房手记 / 暗房技师 / Darkroom Printer's Desk”。
10. **零泄密、版权字体隔离与 Git 提交纪律**：严禁向 Git 提交 `.env`、Modal Token/Proxy Secret、PIN 哈希、Tailscale 密钥、私有版权字体（`LeicaSans`/`LG1050` `.woff2`）、任何 `.DNG`/成片或 `.sqlite` 文件。**完成独立阶段并验证通过后，按 Conventional Commits 在本地提交；未获用户明确确认前，不自动执行 `git push`。**

---

## 4. 常用开发、校验、测试与部署命令

### 4.1 SSOT 与资产校验
```bash
.venv/bin/python scripts/validate_catalog_sync.py
.venv/bin/python scripts/validate_canister_palettes.py --swatch-sheet scratch/palette_swatches_review.png
# ADR-040：~13.5° 白底无损抠图与暗室融合（现役暗盒或 --shells 盲盒限定壳）
.venv/bin/python scripts/normalize_canisters.py --shells --body-height-ratio 0.85 --tone-normalize --review-out scratch/donor_shells_review.png
.venv/bin/python scripts/generate_pwa_icons.py
```

### 4.2 Worker、后端与前端验证
```bash
# Modal Worker 单测（零云端费用）
PYTHONPATH=. .venv/bin/pytest modal_worker/tests/ -q

# 后端静态检查、单测与迁移
cd backend
../.venv/bin/ruff check app tests
../.venv/bin/pytest -v tests/
../.venv/bin/alembic upgrade head

# 前端类型检查、构建与 iPhone 390×844 Playwright E2E 冒烟回归
cd ../frontend
npm run typecheck
npm run build
npm run test:e2e
```

### 4.3 Modal 部署与 `mac-server` 生产发布
```bash
# 云端 Worker
.venv/bin/modal deploy modal_worker/app.py

# 统一镜像本地构建并流式部署（mac-server 默认 shell 为 fish，SSH 须包裹 bash）
docker compose build
docker save gss-film-lab-film-lab-backend:latest | gzip -1 | ssh mac-server 'bash -c "set -euo pipefail; gunzip | docker load"'
ssh mac-server 'bash -s' <<'EOF'
cd ~/gss-film-lab && docker compose up -d --no-build
EOF

# 宿主机热备
./scripts/backup_db.sh

# 语义化 Git Tag（需用户确认后 push）
git tag -a v1.0.0 -m "release: v1.0.0"
```

---

## 5. Git 提交规范

严格采用 Conventional Commits：
* `docs:` 文档与治理规范（PRD / ADR / README / agent.md）
* `feat:` 新功能模块
* `fix:` 缺陷修复
* `refactor:` 不改变外部行为的重构
* `test:` 测试用例补充
* `chore:` 构建、依赖、脚本与容器配置
