# `agent.md` — GSS Personal Film Lab AI 工程操作手册

> **强制前置规则**：任何 AI Agent（或人类开发者）在本仓库开展编码、重构、配置或部署前，**必须先完整阅读**：
> 1. 本文件（`agent.md`）
> 2. [`docs/DECISIONS.md`](./docs/DECISIONS.md)（防止跨会话架构漂移）
> 3. [`docs/PRD.md`](./docs/PRD.md)（核对范围与 API 契约）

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

* **云端算力面（`modal_worker/`）**：Python Modal App + `LibRaw`/`rawpy`（16-bit 线性解码，默认 `as_shot` 白平衡基线与 `80A/80B/85/85B` 物理滤镜覆盖）+ 优先复用 `noahhaasis/negs` 优化渲染基座与官方数字化胶卷库（现行阶段 0 兼容 `turbasvin/spektrafilm-rs` CLI 与 `andreavolpato/spektrafilm` 协议）+ `sRGB.icc` + 12 款官方物理胶卷 Profile（6 款主力 + CineStill 800T、Vision3 5207/5219/5203、Ilford HP5 Plus、Kodak Tri-X 400）+ 阶段 0 参数对比评测脚本（`benchmark.py --mode calibrate`）。
* **本地控制面（`backend/`）**：Python 3.12+ / FastAPI / SQLAlchemy + Alembic / SQLite (WAL) / `httpx` / `exiftool` / `pytest` / `ruff`；阶段 1/2 负责 36 张自动拆卷、本地 DNG 内嵌预览提取（方案 B 安全灯单色潜影）以及通过 `noahhaasis/negs` `film35` 本地毫秒级合成 ISO 1007 齿孔边条（仅处理已出图的纯净 sRGB 24MP 母版，不触碰 RAW 解码渲染）。
* **前端应用（`frontend/`）**：React + TypeScript + Vite（PWA）；纯 CSS Variables 独立维护于 `frontend/src/tokens/tokens.css`；严格通过 `/api/v1/*` RESTful JSON 通信；所有交互切换（药丸/分段选项滑动、页面跳转、PrintFile 35-6B 底片袋与潜影渐显、放大镜与抽屉/弹窗进出、红蜡笔状态变化）必须统一使用 `tokens.css` 的平滑过渡变量，避免生硬闪切。
* **运维脚本（`scripts/`）**：每日热备脚本、黄金样张回归脚本、部署脚本。

```text
gss-film-lab/
├── agent.md
├── README.md
├── .gitignore
├── .env.example
├── docker-compose.yml               # 已创建（阶段 1）：mac-server 本地控制面编排
├── docs/
│   ├── PRD.md
│   └── DECISIONS.md
├── modal_worker/                    # 已封板（阶段 0）：Modal 无状态渲染镜像与实测脚本
├── backend/                         # 已创建（阶段 1）：mac-server 控制面、Alembic、Tests
├── frontend/                        # 进行中（阶段 1）：React + TS + Vite 暗房 PWA
│   └── src/tokens/tokens.css        # 独立 Design Tokens 视觉层
└── scripts/                         # 阶段 2 创建：热备、黄金样张回归、Tag 部署脚本
```

---

## 3. 十条不可逾越的工程红线

1. **零本地图像渲染红线**：严禁在 `mac-server` 控制面或本地 Docker 容器内运行 `spektrafilm-rs` / `rawpy` 重负载图像渲染（轻量 DNG 头/维度检验与 `ExifTool` 元数据拷贝除外）。所有渲染必须通过 `RenderProvider` 抽象接口发往云端（生产用 `ModalRenderProvider`，测试用 `MockRenderProvider`）。
2. **Modal 防烧钱硬参数**：`scaledown_window` 严格锁定 `15–30` 秒（默认 `20`），`max_containers` 严格限制 `3–5` 路（默认 `4`），单次请求硬限 `<= 60MB`、超时 `120s`；**严禁开启** Region Pinning 与 Non-preemptible 实例。
3. **Proxy Auth 与对称 Volume 零空转传图**：Modal 渲染端点必须启用 `requires_proxy_auth=True` 边缘鉴权；`mac-server` 必须采用**对称中转卷数据面**（先通过 `modal.Volume.batch_upload` 将 `<= 60MB` DNG 写入 `gss-film-lab-staging`，再携带 `job_id` 幂等键发送轻量 JSON 触发渲染；容器删输入写输出后 `commit()`，客户端经 `modal.Volume.read_file_into_fileobj` 拉取成片后立即删除临时输出，确保云端零持久化与零 GPU 空转），**严禁将 DNG 转 Base64 塞入 JSON**。
4. **禁止定时心跳探活**：严禁写任何后台定时任务去 ping 或唤醒 Modal 容器（会白烧免费额度）。健康状态只能根据配置与最近真实任务推断，或由用户手动点击「测试通道」触发一次无 GPU 极轻探活。
5. **严禁自动触发重算、引擎外魔改与重复造轮子（`ADR-014`）**：前端参数调整**绝不**自动发起渲染请求，必须由用户显式点击「重新出样」；严禁在底层引擎原生参数之外自创颗粒、暗部偏色、滤色等像素级后处理函数或手工篡改胶卷 Profile 曲线；**所有涉及光谱渲染、RAW 解码、胶卷档案、物理滤镜与齿孔边条的开发，必须优先在 `noahhaasis/negs`、`andreavolpato/spektrafilm`、`turbasvin/spektrafilm-rs` 项目库中寻找已有解决方案并直接复用，严禁从头造轮子**。
6. **严禁范围膨胀（Scope Creep）**：严格遵守 P0 -> P1 -> P2 顺序。未获用户明确指令，不得实现 P2 功能（如 AI 暗房技师、放大镜 6 卷试条、`archived` 清理流程、Bark/ntfy/Telegram 推送、GitHub Actions CI、多镜头统计）或任何 `Out-of-Scope` 通用修图功能（包括花哨装饰边框/贴纸；仅允许按 `ADR-013` 在本地解耦合成 `negs/film35` ISO 1007 真实 135 齿孔边条），亦不得重新引入已移除的颗粒/光晕/相纸/扫描校色开关或非 `36.0mm` 画幅切换。
7. **数据库演进与热备铁律**：所有 SQLite 表结构变更必须通过 **Alembic Migration** 完成，严禁删库重建；WAL 模式下备份必须使用 `sqlite3 ... "VACUUM INTO '...'"` 或 `.backup`，**严禁直接 `cp` 数据库文件**。
8. **宿主机保护红线**：入库前必须检查可用磁盘 `>= 20 GiB`（否则返回 `507`）；Docker Compose 必须配置日志轮转（`max-size: 10m`, `max-file: 3`）；启动时必须自动重置僵尸任务并按 24 小时周期清理孤儿分片。
9. **Safari 低内存上传铁律**：前端分片上传必须严格串行读取文件切片（任意时刻内存仅持有一个 `4 MiB` 分片），严禁一次性并发读入多张完整 DNG。
10. **零泄密与即时同步红线**：严禁向 Git 提交 `.env`、Modal Token/Proxy Secret、登录 PIN 哈希、Tailscale 密钥、任何 `.DNG`/成片或 `.sqlite` 文件。每次完成独立模块或文档更新，须使用 Conventional Commits 提交并立即 `git push`。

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
```

### 4.3 Modal 部署与阶段 0 定标评测（阶段 0 起）
```bash
modal deploy modal_worker/app.py
python modal_worker/benchmark.py --mode hardware --dng /path/to/sample.DNG
python modal_worker/benchmark.py --mode stocks --dng /path/to/sample.DNG
# 阶段 0 四组参数对比评测（白平衡与滤镜 / 反转片灯箱质感 / 彩负 RA-4 相纸 / 过曝定调·迫冲·黑柔）
python modal_worker/benchmark.py --mode calibrate --suite all --dng /path/to/sample.DNG
```

### 4.4 生产发布与黄金样张（阶段 2 起）
```bash
# 黄金样张回归（每次升级渲染镜像或修改曲线前必跑）
python scripts/run_golden_suite.py

# 宿主机热备
./scripts/backup_db.sh

# 不可变 Git Tag 发布（行前 72 小时冻结变更）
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
