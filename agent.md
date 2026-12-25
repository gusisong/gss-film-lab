# `agent.md` — GSS Personal Film Lab AI 工程操作手册

> **强制前置规则**：任何 AI Agent（或人类开发者）在本仓库开展编码、重构、配置或部署前，**必须先完整阅读**：
> 1. 本文件（`agent.md`）
> 2. [`docs/DECISIONS.md`](./docs/DECISIONS.md)（防止跨会话架构漂移）
> 3. [`docs/PRD.md`](./docs/PRD.md)（核对范围与 API 契约）
> 4. [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md)（阶段 2 前端精雕与真机/`mac-server` 验收门禁）

---

## 1. 项目概览与拓扑边界

* **仓库**：`gusisong/gss-film-lab`（Private，默认分支 `main`）
* **本地开发路径**：`/home/gusisong/Code/gss-film-lab`
* **生产部署主机（`mac-server`）**：
  * 硬件：Fedora 45 / Intel i5-2415M (2C/4T) / 8GB RAM / 无独显 / 千兆有线（实测上行 `> 100 Mbps`）
  * 代码与 Compose 路径：`~/gss-film-lab`
  * 冷备与数据目录：`~/film-lab-data`（容器内挂载为 `/data`）
  * 同机共存服务：Immich、Jellyfin、qBittorrent（本服务必须与之完全解耦，低内存低 CPU 礼貌运行）
* **PWA 品牌标识**：桌面短名称锁定 **`Film Lab`**，输出色彩空间锁定 **`sRGB`**（大小图均内嵌统一 sRGB ICC）。

---

## 2. 标准技术栈与代码目录结构

* **云端算力面（`modal_worker/`）**：Python Modal App + `LibRaw`/`rawpy`（16-bit 线性解码，默认 `as_shot` 白平衡基线与 `80A/80B/85/85B` 物理滤镜覆盖）+ 优先复用 `noahhaasis/negs` 优化渲染基座与官方数字化胶卷库（现行阶段 0 兼容 `turbasvin/spektrafilm-rs` CLI 与 `andreavolpato/spektrafilm` 协议）+ `sRGB.icc` + 27 款官方物理胶卷 Profile（`C-41 · NEG` 11 款、`E-6 · SLIDE` 3 款、`CINE · MOTION` 6 款、`B&W · SILVER` 7 款，全部复用 `noahhaasis/negs`）+ 阶段 0 参数对比评测脚本（`benchmark.py --mode calibrate`）。
* **本地控制面（`backend/`）**：Python 3.12+ / FastAPI（强制 `uvicorn --workers 1` 单进程，阻塞 I/O 与子进程统一走 `asyncio.to_thread`；生产容器通过 `FRONTEND_DIST_DIR=/app/frontend_dist` 统一托管编译后前端 SPA 与 `/api/v1/*`，并对 `/sw.js` 显式下发 `Cache-Control: no-cache`） / SQLAlchemy + Alembic（最新 `0009_cinema_donor_shells`，含 `0007_frame_baseline_contact` 持久化 A/B 基准、`0008` 整卷级 `AUTO METER` 与 `0009` 分装电影卷回收暗盒开盲盒与永久图鉴 `shell_collection_records`） / SQLite (WAL) / `httpx` / `pywebpush` + `cryptography` / `exiftool` / `pytest` / `ruff`；负责文件名排序入库、36 张自动拆卷与 `MAX+1` 帧号冻结（`REMOVE` 硬删除不重排）、建卷解耦与任意阶段 `ADD DNG`/`DEV +N`、`RE-ROLL` 整卷换卷与能力位滤镜清洗、`ModalRenderProvider` 按 AE 开关透传 Stage 2Q 自动测光覆写（`AE=ON` 统一 `+0.45 EV` 且清零分卷 offset、全局 `EI` 零放印提亮，剥离 `params.auto_exposure` 兼容 Worker，试条/包围缓存后缀 `__ae2`）、空盒 `DISCARD` 与非空卷精确核验 `DELETE ROLL`（活跃任务 `409` 拦截、原子删库保账本与 `.deleting_<uuid>` 磁盘清理）及 24h/7d GC、每文件 3 分片并发上传（磁盘 `.part` 扫描防竞态）与服务端流式 SHA-256 去重、EXIF 物理旋正 800px 安全灯潜影 + 320px 缩略图提取、本地嵌入式预览 4×`1260×840` 联系表生成与 AI 暗房阅卷手记多模型容灾路由（`ai_advisor.py`）、`BackgroundJobManager` 后台异步任务调度（`ai_recommend` / `test_strip` / `ev_bracket` / `vault_import`，启动自检自动重置僵尸任务）、`PushService` 原生 Web Push 推送（VAPID ES256 密钥自动生成并持久化至 `system_state`、`RenderBatch` 整卷单条聚合推送、6 项事件开关持久化与预算/熔断去重告警）、`render_generation` 乐观锁防旧图覆盖、`GET /api/v1/stats/archive` 全局档案统计、60s 一次性 ZIP Ticket、`DELETE /raw` 熔断（`409`）、`~/film-lab-data/immich-prints/<roll_slug>/` 零空间 POSIX 硬链接（`IMMICH_EXPORT_BORDER=none|35mm`，默认 `none`），以及精冲后后台 `nice -n 15` + `Semaphore(1)` 预合成 Pillow 24MP `35MM` ISO 1007 齿孔版（`border.py`）与 `PAPER` 光学相纸边框（均经 `ExifTool` 继承母版 EXIF 与 `sRGB` ICC）。
* **前端应用（`frontend/`）**：React + TypeScript + Vite（独立 PWA 路线，平视 35mm 黑铬暗盒桌面图标 `canister-{180,192,512}.png?v=2` + Push-Only `/sw.js` 零 `fetch` 缓存拦截、`userVisibleOnly` 合规与 `notificationclick` 深度链接路由）；全暗房前端严格执行**零汉字与 Leica 字体双层栈**（`tokens.css` 预置 `LeicaSans`/`LG1050` 本地插槽并默认加载 `D-DIN`，仅「Modal 通道与账本」后台抽屉、卷主题名与 `PRINTER'S NOTE` 自托管 `KingHwaOldSong` 暗房手记允许中文）；严格通过 `/api/v1/*` RESTful JSON 通信；采用物理防潮柜门锁 4 位 PIN 自动解锁（`DryCabinetDoorOverlay`，支持推送深链解锁后直达目标卷/帧）、48px 单顶栏 + 零占位 `Pull-to-Load`、3/5/4-5/6 列 35mm 商业暗盒干燥箱（29+1 枚 `~13.5°` 新版白底无损暗盒 `?v=2`、`51.4%` 光轴与 0px 贴底阴影、120Hz 3D 物理引擎、EXIF 年/月吸顶、20° 真圆柱硼硅玻璃显影缸 `BorosilicateTankOverlay`）、单页零滚动暗盒收藏柜（等比 `shadowbox-thumb-frame` 防折角漂移 + Zero-Scroll Scrub + 底部蚀刻档案铭牌，默认剥皮原壳视图含 `28 / 40` 已激活盲盒）、三段固定选卷台（3D 暗盒标本托盘 + 顶栏 `◉ AUTO METER` 开关 + 真拖拽 `EI`/`PUSH` 滚花拨轮）、60px 微缩暗盒停泊栏 + FLIP 物理过渡、PrintFile 35-6B 渐进式暗房工作流（Level 1 6×6 底片袋三阶视觉反差、`±` 已微调角标、`CUT` 物理剪片空槽与底部常驻 `PRINTER'S NOTE` 推荐牌组/棉纸手记 + 24MP 晾片绳 `PrintLightboxModal` 布局重采样灯箱 → 统一 120Hz 连续 ISO 1007 观片器 `FilmStripModal` 两行徕卡顶栏 + 嵌入式双行黑铬控制台 `KnurledEvWheel` / `CULL` / `PROOF` / 长按底片 A/B 对比 + `EvBracketModal` 纵向 7 档 `STRIP | 1×` 包围曝光试条）、Print Box 默认 `FULL` 无齿孔保存（按需单张切换 `35MM` 或 `PAPER` 相纸白边）直存 iOS 相册、`ModalStatusDrawer` iOS Web Push 推送开关卡片（6 项事件持久化配置与通道实测），以及 3 分片并发流式上传队列与 `2.5s` 条件轮询。
* **资产与运维脚本（`scripts/`）**：暗盒与机背标工具链（`scripts/specs/canister_palettes.json` 29+1 款配色模板、`scripts/specs/donor_shells.json` 21 枚盲盒限定壳规格、`validate_canister_palettes.py` 校验器与 AI Prompt/色卡生成器、`normalize_canisters.py` 支持暗底与分辨率自适应纯白棚拍无损抠图 + 右壁几何防漏屏障 + 灰影剥离 + 暗室暖炭边缘包裹 + `--import-dir` / `--shells` 一键分流导出 `660×840` / `160×204` 并生成验收拼图与 300% 边缘放大巡检图、`generate_film_tabs.py`）、iOS/iPadOS PWA PNG 图标生成管线（`generate_pwa_icons.py`），以及每日 SQLite 热备（`backup_db.sh` + `systemd/film-lab-backup.{service,timer}`）。

```text
gss-film-lab/
├── agent.md
├── README.md
├── .gitignore
├── .env.example
├── docker-compose.yml               # mac-server 本地控制面编排（多阶段统一 SPA+API 容器）
├── docs/
│   ├── PRD.md
│   ├── DECISIONS.md
│   ├── PWA_UX_AND_QA_GUIDE.md       # PWA 图标/启动屏、去卡片化暗房美学、四大交互与真机 QA Gate
│   ├── FILM_STOCK_BASELINE_AUDIT.md # 27 款胶卷 negs 基线审计、官方手册交叉检验与 Stage 2F 标定基准
│   └── REAL_DEVICE_TEST_MANUAL.md   # 摄影师视角 iPhone / iPad 实机暗房验收手册
├── modal_worker/                    # 已封板（阶段 0）：Modal 无状态渲染镜像与实测脚本
├── backend/                         # 控制面、Alembic、Tests、多阶段 Dockerfile
├── frontend/                        # React + TS + Vite 暗房 PWA
│   └── src/tokens/tokens.css        # 独立 Design Tokens 视觉层
└── scripts/                         # 暗盒与 PWA 图标管线、SQLite 热备 + systemd 定时器
```

---

## 3. 十条不可逾越的工程红线

1. **零本地图像渲染红线**：严禁在 `mac-server` 控制面或本地 Docker 容器内运行 `spektrafilm-rs` / `rawpy` 重负载图像渲染（轻量 DNG 头/维度检验与 `ExifTool` 元数据拷贝除外）。所有渲染必须通过 `RenderProvider` 抽象接口发往云端（生产用 `ModalRenderProvider`，测试用 `MockRenderProvider`）。
2. **Modal 防烧钱硬参数**：`scaledown_window` 严格锁定 `15–30` 秒（默认 `20`），`max_containers` 严格限制 `3–5` 路（默认 `4`），单次请求硬限 `<= 60MB`、超时 `120s`；**严禁开启** Region Pinning 与 Non-preemptible 实例。
3. **Proxy Auth 与对称 Volume v2 零空转传图**：Modal 渲染端点必须启用 `requires_proxy_auth=True` 边缘鉴权；`mac-server` 必须采用**对称中转卷数据面**（使用 **Modal Volume v2** 将 `<= 60MB` DNG 写入 `gss-film-lab-staging` 隔离路径 `jobs/{job_id}/input.DNG`，再携带 `job_id` 幂等键发送轻量 JSON 触发渲染；容器删输入写输出后 `commit()`，客户端拉取成片后立即清理 `/jobs/{job_id}` 并搭便车清理 `mtime > 2h` 残留孤儿目录），**严禁将 DNG 转 Base64 塞入 JSON**。
4. **禁止定时心跳探活**：严禁写任何后台定时任务去 ping 或唤醒 Modal 容器（会白烧免费额度）。健康状态只能根据配置与最近真实任务推断，或由用户手动点击「测试通道」触发一次无 GPU 极轻探活。
5. **严禁自动触发重算、引擎外魔改与重复造轮子（`ADR-014`）**：前端参数调整**绝不**自动发起渲染请求，必须由用户显式点击「重新出样」；严禁在底层引擎原生参数之外自创颗粒、暗部偏色、滤色等像素级后处理函数或手工篡改胶卷 Profile 曲线；**所有涉及光谱渲染、RAW 解码、胶卷档案、物理滤镜与齿孔边条的开发，必须优先在 `noahhaasis/negs`、`andreavolpato/spektrafilm`、`turbasvin/spektrafilm-rs` 项目库中寻找已有解决方案并直接复用，严禁从头造轮子**。
6. **严禁范围膨胀（Scope Creep）**：严格遵守阶段边界。除已落地的**阶段 2E（AI 阅卷选卷）**与已提前完成并合入 `main` 的**阶段 3（`ADR-033`：原生 iOS PWA Web Push 锁屏推送与全链路后端异步化）**外，未获用户明确指令，不得实现其他 P2 功能（如放大镜 6 卷试条、`archived` 清理流程、第三方 Bark/ntfy/Telegram Webhook 推送、GitHub Actions CI、多镜头统计）或任何 `Out-of-Scope` 通用修图功能（包括花哨装饰边框/贴纸；仅允许按 `ADR-013` / Stage 2D-9 在本地解耦合成 `negs/film35` ISO 1007 真实 135 齿孔边条与 `PAPER` 光学相纸边框），亦不得重新引入已移除的颗粒/光晕/相纸/扫描校色开关或非 `36.0mm` 画幅切换。
7. **数据库演进与热备铁律**：所有 SQLite 表结构变更必须通过 **Alembic Migration** 完成，严禁删库重建；WAL 模式下备份必须使用 `sqlite3 ... "VACUUM INTO '...'"` 或 `.backup`，**严禁直接 `cp` 数据库文件**。
8. **宿主机保护红线（`ADR-010`）**：入库前必须检查可用磁盘 `>= 20 GiB`（否则返回 `507`）；Docker Compose 必须配置日志轮转（`max-size: 10m`, `max-file: 3`）；启动时必须自动重置僵尸任务并按 24 小时周期清理孤儿分片（`mac-server` 仅作轻量控制面与存储，注意礼貌运行避免干扰同机 Immich/Jellyfin/qBittorrent）。
9. **Safari 低内存上传与防脏读铁律**：前端按文件名排序后严格串行读取单个 `4 MiB` 文件切片（零前端 SHA-256 计算、任意时刻内存仅持有一个 `4 MiB` 分片），图片请求统一附带 `?v={render_generation}` 配合 `immutable` 缓存头杜绝旧缓存图。
10. **零泄密、版权字体隔离与即时同步红线**：严禁向 Git 提交 `.env`、Modal Token/Proxy Secret、登录 PIN 哈希、Tailscale 密钥、`frontend/public/fonts/` 中的私有版权字体（`LeicaSans` / `LG1050` `.woff2`）、任何 `.DNG`/成片或 `.sqlite` 文件。每次完成独立模块或文档更新，须使用 Conventional Commits 提交并立即 `git push`。

---

## 4. 常用开发、测试与部署命令（按阶段启用）

### 4.1 后端验证（阶段 1 起）
```bash
cd backend
ruff check app tests
pytest -v tests/                     # 必须使用 MockRenderProvider，零云端费用
alembic upgrade head
```

### 4.2 前端验证（阶段 1 起）
```bash
cd frontend
npm run typecheck
npm run build

# 校验 27+1 配色表、生成色卡与 AI 生图 Prompt；对 scratch/ai_canisters_raw/ 执行归一化并导出 660x840 / 160x204 暗盒与 256x256 机背标（依赖 .venv Pillow / Pydantic 与系统 /usr/bin/magick）
.venv/bin/python scripts/validate_canister_palettes.py --swatch-sheet scratch/palette_swatches_review.png
.venv/bin/python scripts/normalize_canisters.py --body-height-ratio 0.85 --tone-normalize --review-out scratch/canisters_28_review.png
.venv/bin/python scripts/generate_film_tabs.py --review-out scratch/film_tabs_27_review.png
.venv/bin/python scripts/generate_pwa_icons.py
```

### 4.3 Modal 部署与阶段 0 定标评测（阶段 0 起）
```bash
modal deploy modal_worker/app.py
python modal_worker/benchmark.py --mode hardware --dng /path/to/sample.DNG
python modal_worker/benchmark.py --mode stocks --dng /path/to/sample.DNG
# 阶段 0 四组参数对比评测（白平衡与滤镜 / 反转片灯箱质感 / 彩负 RA-4 相纸 / 过曝定调·迫冲·黑柔）
python modal_worker/benchmark.py --mode calibrate --suite all --dng /path/to/sample.DNG
```

### 4.4 生产发布与备份（阶段 2 起）
```bash
# 本地构建统一镜像并流式零编译部署至 mac-server（注：mac-server 默认登录 shell 为 fish，SSH 须包裹 bash）
docker compose build
docker save gss-film-lab-film-lab-backend:latest | gzip -1 | ssh mac-server 'bash -c "set -euo pipefail; gunzip | docker load"'
# 若 mac-server 直连 GitHub TLS 抖动，可用 git bundle create + scp 后本地 git pull --ff-only 同步代码
ssh mac-server 'bash -s' <<'EOF'
cd ~/gss-film-lab && docker compose up -d --no-build
EOF

# 宿主机热备
./scripts/backup_db.sh

# 语义化 Git Tag 发布
git tag -a v1.0.0 -m "release: v1.0.0"
git push origin v1.0.0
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
