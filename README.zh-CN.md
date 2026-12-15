# GSS Personal Film Lab（`Film Lab`）

**[English](./README.md) · [简体中文](./README.zh-CN.md)**

> 面向 **3–5 年持续演进** 设计的私人云端胶片冲扫暗房系统，服务于 **Leica M10**（及未来 M 口机身）与现代镜头群的旅行当日全尺寸（24MP）成片输出——以**真实光谱物理建模**、**1960s 西德光学图录触控美学**与**零闲置 GPU 成本纪律**为核心原则。

---

## 设计哲学：为什么做 Film Lab

大多数数码仿胶片工具容易走向两个极端：要么是扁平的滤镜套壳，要么把摄影师埋进几十个调节滑块里反复微调，反而削弱了「拍完一卷再进暗房」的确定感与节奏感。

`Film Lab` 围绕四条核心工程与暗房原则设计：

1. **严格收敛的 5 项物理暗房决策（无滑块泛滥）**
   严禁在物理底座之外叠加 AI 脑补或主观曲线。每卷与每帧底片仅开放 5 项真实摄影与暗房控制：
   - **胶卷配方（Film Stock）**：27 款实测数字化乳剂 + 未定卷纯黑暗盒
   - **曝光定调（EI Rating）**：`Box` / `+2/3` / `+1`
   - **迫冲工艺（Process Mode）**：`Normal` / `Push +1` / `Push +2`
   - **镜头物理滤镜（Lens Filter）**：黑柔 `1/8` / `1/4`、`80A` / `80B` / `85` / `85B` 相对 Mired 色温转换
   - **放大曝光补偿（Enlarger / Print EV）**：`-2.0` 至 `+2.0 EV`（`0.1 EV` 机械步进）
   *（反转片物理锁死 `EI`/`PUSH`，黑白银盐负片自动关闭色温滤镜。）*

2. **「一室一职」光学极简秩序**
   每个暗房空间只承担单一职责——干燥箱搁板负责浏览与装卷、收藏柜负责零滚动统计、6×6 无酸底片袋负责全局览片与划片、Level 2 35mm 胶片带负责逐格审片、Level 3 10× 放大镜专注光学调参出样、Print Box 负责 `24M` 交付存入相册。任何计费或破坏性操作绝不直接绑定滑动手势。

3. **60s 西德图录复古美学与单手暗房手感**
   暖炭黑基底（`#12110F` / `#1A1816` / `#1C1A17`）、暖香槟黄铜刻度（`#C2A679`）、黑铬机械按键、`2.8%` 微颗粒质感、`D-DIN` / `LeicaSans` 双层字体栈与可选 Web Audio 机械微声——专为深夜 iPhone 单手暗房挑片与 iPad 横屏灯箱审片打磨。

4. **本地控制面与冷备仓 + 云端瞬时算力**
   家庭主机（`mac-server`）本地持久化保存全部原始 DNG、SQLite WAL 状态、无损 EXIF 与 `recipe.json` 配方档案，**本地零图像渲染算力**；Modal Serverless 按需拉起 NVIDIA T4 GPU（`scaledown_window=20s`），闲置自动归零计费。

---

## 核心亮点

### 物理光谱引擎（`noahhaasis/negs`）—— 27 + 1 款真实胶卷
基于 [`noahhaasis/negs`](https://github.com/noahhaasis/negs)（`spektrafilm-rs`）实现 16-bit LibRaw 线性解码与实测胶卷/相纸特性曲线拟合，按品牌与片种自动配对相纸：
- **E-6 · 反转片（3 款）**：Fujifilm Provia 100F、Fujifilm Velvia 50、Kodak Ektachrome E100（透射正片 `--scan-film` D50 灯箱质感）
- **C-41 · 彩负（11 款）**：Kodak Portra 160 / 400 / 800、Ektar 100、Gold 200、Ultramax 400、Aerocolor 2460、Fujifilm Pro 400H、Superia X-Tra 400、Fuji C200、Harman Phoenix 200
- **CINE · 电影卷（6 款）**：CineStill 400D / 800T、Kodak Vision3 50D (5203) / 250D (5207) / 200T (5213) / 500T (5219)（ECN-2 配 `kodak_2383`）
- **B&W · 黑白银盐（7 款）**：Ilford FP4 Plus / HP5 Plus / Delta 3200、Kodak T-MAX 100 / Tri-X 400 / Double-X 5222、Fujifilm Acros 100 II（配 `ilford_mgrc_deluxe_grade2`）

### PrintFile 35-6B 渐进式暗房工作流与物理门锁
- **物理防潮柜门锁（`DryCabinetDoorOverlay`）**：4 位数字 PIN 自动解锁后触发 880ms 3D 柜门左开物理动画，进入 2.5D 陈列龛干燥箱。
- **Level 1（6×6 无酸底片袋 + 24MP 晾片绳）**：物理 36 格槽位（`01A`–`36A`），`REMOVE` 硬删除绝不重排存留帧号（中间保留可交互物理 `CUT` 剪片空槽）。以三阶介质视觉反差取代冗余角标：红蜡笔划除（`0.35` 透明度 + `180ms` 中国红斜杠）→ `82%` 接触小样 → `100%` D50 全亮 24MP 终稿 + 银色四角裁切准星与 `24M` 冲孔标；长按底部 `HoldToEnlargeButton` 触发 24MP 放大精冲。Print Box 呈现 24MP 晾片绳与单帧灯箱（`PrintLightboxModal`），支持 `FULL` / `35MM` / `PAPER` 相纸白边三种光学交付格式。
- **统一 120Hz 光学观片器（ISO 1007 连续 35mm 底片带 + `DarkroomControls`）**：整条底片带采用单张连续 SVG `<mask>` KS 齿孔轨道（`38:35` 槽步距、`36:2 = 18:1` 画幅比、每槽 `8` 孔 / 满 6 格 `48` 孔在帧间黑缝零亚像素漂移），支持 1.7× 恒定步调切帧、`rAF` 联动 `6×6` 缩图琥珀点，以及 `rebateStyles.ts` 驱动的 **5 大品牌边字模板**（动态绑定 `frame_number` 并叠加柔和光学潜影微光晕；竖拍保持 90° 横躺）。底部一体集成 `EV` 惯性游标（`-2.0` 至 `+2.0`）、`BPM` / `WB` 档位、静止长按 `300ms` 原样 `A/B` 对比与上下文感知四态主机械键。

### 120Hz 触控物理引擎与真圆柱硼硅玻璃显影缸
- **120Hz GPU 2.5D 立体陈列龛干燥箱与零滚动收藏柜**：`Pull-to-Load` 下拉装卷（`tanh` 阻尼）、4 平面 2.5D 视差（`0.65×` 颗粒背板、20° 匹配 `48px` 拉丝暗炭铝纵深台面 `perspective(460px)` 呼吸、正立放大暗盒与 3 层接地影/轮廓阴影、视口锁定顶置暖白光锥及微弱玻璃门反光）、暗盒到 `60px` 停泊栏的 `360ms` FLIP 飞入动效、干燥箱长按 `400ms` 原位快捷条，以及收藏柜零滚动指尖掠过查卷与底部蚀刻档案铭牌。
- **20° 真圆柱硼硅玻璃显影缸（`BorosilicateTankOverlay`）**：纯 SVG 绘制双层玻璃口沿、对称壁厚折射光柱与随进度上升的椭圆弯月面液位。
- **可拖拽 `EI` / `PUSH` 滚花拨轮**：`0.90` 油压惯性衰减、滚珠落槽回吸、动态香槟斜向高光与反转片 `E-6 LOCK` 机械锁片。

### 移动端 Standalone PWA、无损溯源与 Immich 零空间硬链接
- **iPhone / iPad 独立 PWA**：4 位数字自动解锁 PIN（90 天 `HttpOnly` Cookie）、零前端 SHA-256 的 4 MiB 串行断点续传（含 Screen Wake Lock 与满 36 张自动拆卷），结合 Tailscale Serve 自动 HTTPS。
- **EXIF 与 `recipe.json` 完整溯源**：24MP `sRGB` ICC 终稿经 `ExifTool` 完整继承机身/镜头 EXIF，并落盘伴生 `.recipe.json`（含 `engine_commit` 与 `profile_hash`）。
- **按需 `35MM` / `PAPER` 交付与 Immich 零空间导出**：Print Box 默认直存 `FULL` 无齿孔纯净母版至 Apple 相册，支持单张按需切换后台低优先级预合成的 `35MM` 齿孔版与 `PAPER` 相纸白边版；`~/film-lab-data/immich-prints/<roll_slug>/` 通过同盘 POSIX 硬链接单向对接 Immich External Library。

### 成本账本熔断与安全删卷闭环
- **Modal 账本与 80%/90% 熔断**：精确核算计算耗时、冷启动与缩容窗口摊销费用，支持官方账单对齐校准与 `90%` 自动熔断停机保护。
- **GitHub 式非空整卷安全删除（`DELETE ROLL`）**：仅限卷详情右上角 `···` 菜单底部入口，拦截活跃任务（`409 ACTIVE_JOBS_RUNNING`）并要求严格输入完整卷名确认，单事务原子删库（完整保留 `modal_usage_ledger` 计费账本）后通过 `.deleting_<uuid>` 原子重命名清理磁盘目录。

---

## 系统架构

```text
┌───────────────────────────┐      HTTPS (Tailscale Serve)      ┌──────────────────────────────────────┐
│  iPhone / iPad PWA        │ ◄───────────────────────────────► │  mac-server (Docker Compose)         │
│  React + TypeScript       │     4 MiB 串行分片 & REST JSON     │  FastAPI (--workers 1) + SQLite WAL  │
│  PrintFile 35-6B / Loupe  │                                   │  ExifTool · 潜影缩图 · 硬链接导出       │
└───────────────────────────┘                                   └──────────────┬───────────────────────┘
                                                                               │ Volume v2 两段式传输
                                                                               │ + Proxy Auth + Inline JPEG
                                                                               ▼
                                                                ┌──────────────────────────────────────┐
                                                                │  Modal Serverless (T4 GPU / 20s 缩容) │
                                                                │  LibRaw 16-bit + spektrafilm-rs      │
                                                                │  27 款官方 Profile + sRGB ICC         │
                                                                └──────────────────────────────────────┘
```

* **`frontend/`**：React + TypeScript + Vite SPA、独立 `tokens.css` 视觉令牌、`EtchedIcons` 三层物理蚀刻图标、ISO 1007 SVG 胶片带（`rebateStyles.ts`）与离线交互演示模式（`VITE_DEMO_MODE=true`）。
* **`backend/`**：FastAPI + SQLAlchemy 2.0 + Alembic + SQLite (WAL) + ExifTool + `RenderQueue`，负责断点续传、真 DNG 校验、20 GiB 磁盘水位熔断、`immich-prints/` 硬链接与 Modal 账本监控。
* **`modal_worker/`**：无状态 Modal 算力应用（`app.py`、`pipeline.py`、`schema.py`、`house_calibration.json`），编译 `noahhaasis/negs` 并强制 `requires_proxy_auth=True`。
* **`scripts/`**：SQLite `VACUUM INTO` 热备（`backup_db.sh` + systemd timer）与暗盒/机背标/PWA 图标资产管线。

---

## 部署与运维

### 本地测试与前端构建

```bash
# 后端与 Modal Worker 单元测试
PYTHONPATH=. .venv/bin/pytest modal_worker/tests/ -q
(cd backend && ../.venv/bin/pytest tests/ -q)

# 前端类型检查与生产构建
(cd frontend && npx tsc --noEmit && npm run build)
```

### 生产部署（`mac-server` + Modal）

* **云端渲染 Worker（`Modal`）**：
  ```bash
  .venv/bin/modal deploy modal_worker/app.py
  ```
* **统一前后端容器（`mac-server`）**：开发机本地执行 `docker compose build` 构建一体化镜像，通过 `docker save ... | gzip -1 | ssh mac-server ... docker load` 零编译流式部署，并执行 `docker compose up -d --no-build`，由 Tailscale Serve 提供自动 HTTPS。
* **SQLite WAL 在线热备（`ADR-009`）**：通过 `scripts/backup_db.sh`（严格使用 `VACUUM INTO` 与 `PRAGMA integrity_check`）配合 `scripts/systemd/film-lab-backup.{service,timer}` 每日自动热备。

---

## 治理文档导航

* [`docs/PRD.md`](./docs/PRD.md) — 产品需求规格、严格裁剪边界、REST v1 契约与验收标准
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — 关键架构决策记录（`ADR-001` 至 `ADR-023`）
* [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md) — PWA 零汉字光学器材美学、手势交互规范与 QA Gate 清单
* [`docs/STAGE_2D7_SPEC.md`](./docs/STAGE_2D7_SPEC.md) — Stage 2D-7 暗房光学融合、PrintFile 35-6B、ISO 1007 纠偏与 4× 观片器规格说明书
* [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./docs/FILM_STOCK_BASELINE_AUDIT.md) — 27 款胶卷 `noahhaasis/negs` 基线审计、官方手册交叉检验与 Stage 2F 标定基准
* [`docs/REAL_DEVICE_TEST_MANUAL.md`](./docs/REAL_DEVICE_TEST_MANUAL.md) — 摄影师视角 iPhone / iPad 实机暗房验收手册
* [`agent.md`](./agent.md) — AI Agent 与工程开发操作手册及不可逾越红线

## 阶段路线图

| 阶段 | 目标 | 状态 |
| :--- | :--- | :--- |
| **阶段 -1 – 1** | 仓库治理、`noahhaasis/negs` 光谱定标、本地控制面、Modal Volume v2 与账本熔断 | **已完成** |
| **阶段 2D（`2D-1`–`2D-9`）** | 完整卷/帧生命周期、27+1 款胶卷、60s 西德图录 UI、物理防潮柜门锁、统一 120Hz ISO 1007 观片器与 `DarkroomControls`、物理 `CUT` 空槽、24MP 晾片绳与 `PAPER` 相纸白边 | **已完成** |
| **阶段 2D-2（暗盒资产）** | 28 枚 AI 定制商业暗盒（**全量 27 款复古胶卷 + 拉丝素钢 `unexposed_black` 初始暗盒已实装**，`--body-height-ratio 0.85 --tone-normalize` + 垂直腰线校准） | **已完成（28/28 全量上线）** |
| **阶段 2E（AI 阅卷手记与实测 QA）** | 整卷 `1260×840` 彩色联系表 + 中性盲测多模型容灾推荐（`PRINTER'S NOTE` + 自托管 `KingHwaOldSong` 棉纸手记）、3 分片并发上传、24MP Retina 灯箱重采样、Pillow 全分辨率 35mm 齿孔合成与平视暗盒 PWA 图标 | **已完成** |
| **阶段 2F（全库 27 卷横向标定）** | 完成 Matrix A–G 78 帧实拍标定并锁定 `house_calibration.json` v`0.8.0-stage2f-calibrated`：Fuji C-41 统一 `kodak_portra_endura`、散射全开 + 4 卷光晕白名单、27 卷 35mm 颗粒阶梯、`print` 专属色噪收敛（`contact` 强制归零）、E-6 灯箱高反差基线、24MP `8×`/`5.5×` 1:1 放大灯箱与 AI 顾问提示词同步 | **已完成** |
| **阶段 2C** | `mac-server` 部署、`immich-prints/` 硬链接验证与 iPhone / iPad 真机验收 → 发布 **`v1.0.0`** Tag | **就绪待检** |
| **阶段 3** | 长周期冷热归档、推送通知与多镜头标定 | 规划预留 |
