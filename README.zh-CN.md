# GSS Personal Film Lab（`Film Lab`）

**[English](./README.md) · [简体中文](./README.zh-CN.md)**

> 面向 **3–5 年持续演进** 设计的私人云端胶片冲扫暗房系统，服务于 **Leica M10**（及未来 M 口与多机身器材）——以**真实光谱物理建模**、**1960s 西德光学图录触控美学**与**零闲置 GPU 成本纪律**为核心原则。

---

## 设计哲学：为什么做 Film Lab

大多数数码仿胶片工具容易走向两个极端：要么是扁平滤镜套壳，要么把摄影师埋进几十个滑块里反复微调，削弱「拍完一卷再进暗房」的确定感。

`Film Lab` 围绕四条物理约束构建：

1. **4 项收敛的前端物理决策 + 卷级 `AUTO METER`**
   严禁叠加 AI 脑补或任意 RGB 曲线。暗房前端仅开放 **4 项核心物理决策** 与 **1 项卷级测光开关**：
   - **胶卷配方（Film Stock）**：39 款实测数字化乳剂 + 未定卷纯黑暗盒（SSOT：`shared/stock_catalog.json`）
   - **曝光定调（EI Rating）**：`Box` / `+2/3` / `+1`（全局零放印提亮，纯物理暗部趾部/高光肩部曲线）
   - **迫冲工艺（Process Mode）**：`Normal` / `Push +1` / `Push +2`
   - **放大曝光补偿（Enlarger / Print EV）**：`-2.0` 至 `+2.0 EV`（`0.1 EV` 机械拨轮 + 纵向 7 档 `BRK` 包围试条）
   - **整卷自动测光（`AUTO METER`）**：新卷默认 `ON`（全 39 卷统一 `+0.45 EV` 入口基线），旧卷保留 `OFF`
   *（反转片物理锁死 `EI`/`PUSH`；镜头前置 `BPM` 黑柔与 `80A/80B/85/85B` 色温滤镜已在 `ADR-036` 中从前端隐藏以保持极简，后端协议与 Worker 渲染能力完整保留。）*

2. **「一室一职」纯净暗房管线（`ADR-041` / `ADR-042`）**
   设备端直传、RAW ZIP 下载、联系表导出及独立 24MP 晾片室已全部退役，统一形成：
   **`SFTP/SMB → ~/RawFiles/_Inbox → RAW LIBRARY → Film Lab → Immich v3.3.6`**。
   干燥箱（独享算力状态灯与除湿底座）与收藏盒采用连续 Z 轴空间过渡；4× 光学观片器双击/双指张开直潜内嵌 Z-4 **1:1 24MP 监看层**，全界面以零文字物理/光学特征编码状态，绝无误触计费或删片风险。

3. **60s 西德图录复古美学与单手暗房手感**
   暖炭黑基底（`#12110F` / `#1A1816` / `#1C1A17`）、暖香槟黄铜刻度（`#C2A679`）、黑铬机械按键、`2.8%` 微颗粒质感、`D-DIN` / `LeicaSans` 双层字体栈、120Hz WAAPI 速度继承弹簧与可选 Web Audio 机械微声。

4. **本地控制面与冷备仓 + 云端瞬时算力**
   家庭主机（`mac-server`）持久化保存原始 DNG、SQLite WAL 状态、EXIF 与 `.recipe.json`，**本地零重型 RAW 渲染**；Modal Serverless 按需拉起 NVIDIA T4 GPU（`scaledown_window=20s`、`requires_proxy_auth=True`），闲置归零计费。

---

## 暗房界面实景（iPhone 17 · `402×874`）

> 直接抓取自本地 `VITE_DEMO_MODE=true` 测试环境，严格匹配 iPhone 17 逻辑视口比例（`402×874 pt` @ `2×` = `804×1748 px`）。

<table>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/01_door_lock.png" alt="物理防潮柜门锁" width="100%" /><br />
      <sub><b>01 · 物理防潮柜门锁</b><br />4 位自动解锁 PIN 机械键盘</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/02_dry_cabinet.png" alt="2.5D 立体陈列龛干燥箱" width="100%" /><br />
      <sub><b>02 · 2.5D 陈列龛干燥箱</b><br />40 枚 ~13.5° 暗盒与 6 态金属嵌条</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/03_shadowbox_archive.png" alt="单页零滚动暗盒收藏柜" width="100%" /><br />
      <sub><b>03 · 单页零滚动收藏柜</b><br />剥皮原壳视图与蚀刻档案铭牌</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/04_stock_drawer.png" alt="3D 暗盒标本托盘与滚花拨轮" width="100%" /><br />
      <sub><b>04 · 3D 暗盒标本托盘</b><br />39 款胶卷、AUTO METER 与滚花拨轮</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/05_contact_sheet.png" alt="PrintFile 35-6B 底片袋" width="100%" /><br />
      <sub><b>05 · PrintFile 35-6B 底片袋</b><br />零文字准星、琥珀蜡点与 CUT 空槽</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/06_printers_note_cards.png" alt="AI 暗房阅卷推荐牌组" width="100%" /><br />
      <sub><b>06 · AI 暗房阅卷牌组</b><br />Gemini 多模型容灾推荐卡组</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/07_printers_note_log.png" alt="240gsm 棉纸暗房手记" width="100%" /><br />
      <sub><b>07 · 240gsm 棉纸暗房手记</b><br />京华老宋体三折痕棉纸手记</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/08_optical_loupe.png" alt="统一 4× ISO 1007 观片器" width="100%" /><br />
      <sub><b>08 · 4× ISO 1007 光学观片器</b><br />12 点钟宝石灯、EV 拨轮与 BRK</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/09_loupe_24mp_inspect.png" alt="内嵌 Z-4 1:1 24MP 监看层" width="100%" /><br />
      <sub><b>09 · Z-4 1:1 24MP 监看层</b><br />FULL/PAPER/35MM 与 immich:// 直跳</sub>
    </td>
  </tr>
</table>

---

## 核心亮点

### 物理光谱引擎（`noahhaasis/negs`）—— **39 + 1 款真实胶卷**（`v0.18.0` / `WORKER 0.14.0`）
基于 [`noahhaasis/negs`](https://github.com/noahhaasis/negs)（`91bf26d8`）16-bit LibRaw 线性解码与实测特性曲线（SSOT：[`shared/stock_catalog.json`](./shared/stock_catalog.json)）：
- **E-6 · 反转片（8 款，含 `K-14`）**：Fujifilm Provia 100F、Velvia 50、**Velvia 100**（`ADR-043`）、**Astia 100F / Provia 400X / Velvia 100F**（`ADR-048`）、Kodak Ektachrome E100、**Kodak Kodachrome 64**（`K-14`，`ADR-048`）（透射正片 `SCAN_FILM` D50 灯箱质感）
- **C-41 · 彩负（17 款）**：Kodak Portra 160 / 400 / 800、**Portra 400NC / 400VC / Kodacolor 100**（`ADR-048`）、Ektar 100、Gold 200、Ultramax 400、Aerocolor 2460、Harman Phoenix 200（配 `kodak_portra_endura`）；Fujifilm Pro 400H、**Pro 160NS / Reala Ace 100 / Superia 1600**（`ADR-048`，`AE=OFF +0.15 EV`）、Superia X-Tra 400、Fuji C200（Stage 2H 恢复原生 `fujifilm_crystal_archive_typeii`）
- **CINE · 电影卷（7 款）**：**CineStill 50D**（`ADR-043`）、400D、800T（C-41 工艺，配 `kodak_portra_endura`）；Kodak Vision3 50D (5203) / 250D (5207)（ECN-2，配 `kodak_2383`）；Kodak Vision3 200T (5213) / 500T (5219)（ECN-2，配 `kodak_portra_endura` + `black_correction=true` + `base_gamma=1.15`）
- **B&W · 黑白银盐（7 款）**：Ilford FP4 Plus / HP5 Plus / Delta 3200、Kodak T-MAX 100 / Tri-X 400 / Double-X 5222、Fujifilm Acros 100 II（配 `ilford_mgrc_deluxe_grade2`）
- **Stage 2Q / 2R / ADR-053 标定**：全 39 款升级 **`matrix`（5×5 余弦矩阵）** 测光（`AE=ON`：负片 `+0.45 EV`、E-6/K-14 `-0.05 EV`；`AE=OFF`：E-6/K-14 `+0.20 EV` + 原生 `negs` D50 灯箱 `post` 影调），全局 `EI` 零放印提亮；仅 `800T / 500T / 200T` 默认 `2850K` 钨丝 WB。

### AI 暗房阅卷手记（`PRINTER'S NOTE` · Stage 2E）
- **零 GPU 整卷视觉巡检**：本地提取嵌入式 DNG 预览拼装最多 4 张 `1260×840` 3×3 彩色联系表（附帧号与时间角标）。
- **快速多模型容灾**：Gemini 容灾链（`gemini-4-hydrogen` → `gemini-4-helium` → `gemini-3.8-flash` → `gemini-3-flash-preview`，`thinkingLevel=medium`、`includeThoughts=false`、`55s` 超时），落库 SQLite 缓存。
- **三卡牌组、棉纸手记与三联试条**：`CHARACTER | ★ BEST MATCH | CONTRAST` 横向吸附卡组、`240gsm` 三折痕棉纸手记（自托管 `KingHwaOldSong`）与异步 3 卷光谱 `TEST STRIP`。

### 纯暗房管线、Z 轴空间舞台、盲盒撕标与 Z-4 1:1 监看（`ADR-039`–`ADR-044`）
- **物理防潮柜门锁与连续 Z 轴过渡**：4 位 PIN 自动触发 3D 开门；支持双指缩放、顶栏微轨、干燥箱底座上滑与收藏盒顶框下拉平滑切换（状态灯仅归属干燥箱）。
- **3D 暗盒托盘与 59 枚新比例暗盒（`ADR-040` / `ADR-043` / `ADR-048`）**：全套 40 枚现役 + 19 枚盲盒限定壳升级为 `~13.5°` 白底无损抠图（`?v=2`、`51.4%` 光轴）；6 款分装卷支持曲面 Peel-to-Reveal 开盲盒（`49 / 50` 已激活）。
- **零文字光学编码与观片器内嵌 1:1 监看**：废除 `24M` / `±` 文字角标，改用 6 态层板金属嵌条、四角裁切准星 + `3.5px` 琥珀蜡点 + 右下几何微标与 12 点钟光学宝石灯；双击/双指张开直潜 3 槽 24MP 连续轮播（`L0→L1→L2` 持久底图、`settledZoom` 重采样、`FULL | PAPER | 35MM` 独立开关、`HoldToEnlargeButton` 与同步 `immich://` 直跳）。

### Immich `v3.3.6` 展墙联动与零空间硬链接（`ADR-042` / `ADR-045`）
- **15 项最小权限自动同步（`ImmichSyncService`）**：纯异步队列（零删除权、零公网分享），支持 `1.5s` 防抖扫库、无裂图家人共享相册、多版本自动堆叠（母版为主封面）、`FilmLab/*` 四维层级标签（自动解绑冲突旧工艺标签）、非破坏性 `Film Lab ·` 受控暗房注记与可写 `film_lab_prints` `.jpg.xmp` 持久化（`RawFiles` 仍严守 `:ro`）。

### 统一 `RawFiles` 总库（`ADR-030`）与 iOS Web Push（`ADR-033`）
- **单一权威母带库（`~/RawFiles`）**：旅行 SFTP/SMB 落入 `_Inbox/`（Immich 排除），每 60s 自动归档至 `Image/YYYY/YYYY-MM-DD/` 并执行全局 `SHA-256` 1:1 去重与 DNG/ARW/RAF 纯 `seek()` EXIF 索引。
- **零配置锁屏推送与异步任务**：VAPID ES256 自动生成并持久化、Push-Only `/sw.js`、`RenderBatch` 整卷单条聚合、6 项事件持久化开关及 `BackgroundJobManager`（`ai_recommend`、`test_strip`、`ev_bracket`、`vault_import`）。

---

## 系统架构

```text
┌───────────────────────────┐      HTTPS (Tailscale Serve)      ┌──────────────────────────────────────┐
│  iPhone / iPad PWA        │ ◄───────────────────────────────► │  mac-server (Docker Compose)         │
│  干燥箱 · 收藏盒            │      REST JSON · immich:// 直跳   │  FastAPI (--workers 1) + SQLite WAL  │
│  底片袋 · 4×/1:1 观片器     │                                   │  RawFiles/_Inbox · ExifTool · 硬链接  │
└─────────────┬─────────────┘                                   └───────┬──────────────────────┬───────┘
              │ immich://asset?id=...                                   │ Volume v2 两段式传输  │ 硬链接 +
              ▼                                                         ▼                      │ 15 权限 API
┌───────────────────────────┐                          ┌───────────────────────────────┐       ▼
│  Immich iOS 应用（家人共享）│ ◄─────────────────────── │  Modal Serverless (T4 GPU)    │  ┌────────────────────┐
│  共享相册 · 多版本堆叠      │   秒级扫库 + XMP 持久化    │  LibRaw 16-bit + negs         │  │ Immich v3.3.6      │
│  FilmLab/* 层级标签       │                          │  39 款官方 Profile + sRGB ICC  │  │ 外部库 (可写 XMP)   │
└───────────────────────────┘                          └───────────────────────────────┘  └────────────────────┘
```

* **`shared/`**：胶卷、盲盒原壳与 35mm 边字单一事实来源（`stock_catalog.json`、`donor_shells_catalog.json`、`film_rebate_specs.json` v2.0.0 + `5×7` 电影实心像素小字表）及 6 枚 SIL OFL 开放零边字字体（`fonts/rebate/`）。
* **`frontend/`**：React 19 + TypeScript + Vite 6 SPA、`tokens.css`、`EtchedIcons`、零 `<mask>` KS/BH SSOT SVG 齿孔轨（`components/film/` + `shared/film_rebate_specs.json`）、`VITE_DEMO_MODE=true` 与 12 项 Playwright `390×844` E2E 测试。
* **`backend/`**：FastAPI + SQLAlchemy 2.0 + Alembic (`0011`) + SQLite WAL + `ExifTool` + `RenderQueue` + `ImmichSyncService` + 纯 Pillow SSOT 35mm 边框合成器（`border_35mm.py`）。
* **`modal_worker/`**：无状态 Modal 算力应用（`WORKER 0.14.0`、`house_calibration.json v0.18.0`），编译 `noahhaasis/negs` 并强制 `requires_proxy_auth=True`。
* **`scripts/`**：`validate_catalog_sync.py`、`normalize_canisters.py`（`ADR-040`）、`render_rebate_qc.py`（`ADR-047`）、`generate_pwa_icons.py` 与 `backup_db.sh`（`VACUUM INTO`）。

---

## 本地校验与部署

```bash
# SSOT 目录与资产一致性校验
.venv/bin/python scripts/validate_catalog_sync.py

# Worker 与后端检查（零云端费用）
PYTHONPATH=. .venv/bin/pytest modal_worker/tests/ -q
(cd backend && ../.venv/bin/ruff check app tests && ../.venv/bin/pytest tests/ -q)

# 前端类型检查、构建与 iPhone 390×844 Playwright E2E
(cd frontend && npm run typecheck && npm run build && npm run test:e2e)

# 部署 Modal Worker 与 mac-server 统一容器
.venv/bin/modal deploy modal_worker/app.py
docker compose build
```

---

## 治理文档导航

* [`agent.md`](./agent.md) — AI Agent 与工程操作手册及十条红线
* [`docs/PRD.md`](./docs/PRD.md) — 当前生效产品规格、39+1 胶卷表与 REST v1 契约
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — 不可变架构决策记录（`ADR-001` 至 `ADR-049` + 顶部状态索引）
* [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md) — 现行暗房光学设计、手势仲裁矩阵与工程 QA Gate
* [`docs/REAL_DEVICE_TEST_MANUAL.md`](./docs/REAL_DEVICE_TEST_MANUAL.md) — 摄影师视角 iPhone / iPad 实机验收手册
* [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./docs/FILM_STOCK_BASELINE_AUDIT.md) — 现行 39 款胶卷速查与 Stage 2F–2S 标定归档
* [`docs/DONOR_SHELL_CATALOG_SPEC.md`](./docs/DONOR_SHELL_CATALOG_SPEC.md) — 50 枚盲盒原壳清单与 `ADR-040` 白底归一化规范
* [`docs/ROADMAP.md`](./docs/ROADMAP.md) — Stage 3A（设计系统 + 前端拆解）、3B（多机身标定）、3C（扩卷与冷归档）

## 阶段路线图

| 阶段 | 目标 | 状态 |
| :--- | :--- | :--- |
| **阶段 -1 – 1** | 仓库治理、`negs` 光谱定标、本地控制面、Modal Volume v2 与账本熔断 | **已完成** |
| **阶段 2D–2G** | 核心暗房生命周期、60s 西德图录 UI、物理柜门锁、统一 ISO 1007 观片器、AI `PRINTER'S NOTE` 与 Matrix A–H 标定 | **已完成** |
| **阶段 2H–2R** | `film35-cli`、`Test Strip`、`RAW LIBRARY`（`ADR-030`）、iOS 推送与异步化（`ADR-033`）、MTF/颗粒/E-6（`ADR-034`/`035`）、`AUTO METER` 与 7 档 `BRK`（`ADR-036`/`037`）、钨丝 WB 与 `800T` 纯红光晕（`ADR-038`） | **已完成** |
| **ADR-039 – 044** | 分装卷盲盒撕标（`28/40`）、38 枚 `~13.5°` 白底暗盒、3D 托盘与 `Velvia 100` / `CineStill 50D`（`v0.16.0`）、纯暗房 Z-4 1:1 监看、Immich `v3.3.6` 15 权限联动与 120Hz WAAPI 弹簧 | **已完成（已上线）** |
| **ADR-045** | 顶层设计对齐：`shared/` SSOT、5 层正交文档、Service 解耦去重、3 处 P0 Bug 修复（E-6 标签/回退下标/AE 试条）与退役残留清理 | **已完成** |
| **ADR-046** | Stage 3A：统一 5 个暗房拟物 UI 原语并拆解 5 个前端超大单文件 | **已完成** |
| **ADR-047** | 双层 SSOT 35mm 齿孔与实拍校准边字引擎 v2.1（12 家族模板、4 卷灯箱锚点、连体梳状 ISO 1007 DX、严格 SMPTE 93 BH-1866 `0.352mm` + D50 齿孔散射、开放零 `ChakraPetch` + `5×7` Keykode、按卷动态批次与实拍年份） | **已完成** |
| **ADR-048** | Stage 3C 扩容：29 → **39 + 1 款胶卷**（含 `K-14` Kodachrome 64）与 **`49 / 50`** 盲盒原壳（`v0.17.0` / `WORKER 0.13.0`） | **已完成** |
| **ADR-049** | Local-First Apple Silicon 暗房 PWA M1–M3（`Alembic 0011` 线性代理、分层安全 SW、OPFS/IDB 离线仓、`negs-wasm` 引擎与客户端 `PAPER`/`35MM` 分享导出） | **已完成** |
| **阶段 2C** | 最终 iPhone / iPad 真机 QA 与 Immich 历史回填 → 发布 **`v1.0.0`** Tag | **待真机 QA** |
| **阶段 3B–3C** | 多机身 RAW 标定（`A7R3/A7M2/X100V`）、其余 2020+ 胶卷与冷归档（[`docs/ROADMAP.md`](./docs/ROADMAP.md)） | 规划预留 |
