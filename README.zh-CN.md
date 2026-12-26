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

2. **「一室一职」纯净暗房管线（`ADR-041`）**
   Film Lab 专注于暗房选片、物理渲染与细节监看——设备端直传、RAW ZIP 下载、联系表导出以及独立 24MP 晾片室已全部退役，统一形成 `SFTP → RAW LIBRARY → Film Lab → Immich` 纯粹管线。干燥箱（独享算力状态灯与除湿底座）与收藏盒之间采用连续 Z 轴空间过渡；4× 光学观片器双击/双指张开直潜内嵌 1:1 24MP 监看层，全界面以零文字物理/光学特征传达状态，绝无误触计费或删片风险。

3. **60s 西德图录复古美学与单手暗房手感**
   暖炭黑基底（`#12110F` / `#1A1816` / `#1C1A17`）、暖香槟黄铜刻度（`#C2A679`）、黑铬机械按键、`2.8%` 微颗粒质感、`D-DIN` / `LeicaSans` 双层字体栈与可选 Web Audio 机械微声——专为深夜 iPhone 单手暗房挑片与 iPad 横屏灯箱审片打磨。

4. **本地控制面与冷备仓 + 云端瞬时算力**
   家庭主机（`mac-server`）本地持久化保存全部原始 DNG、SQLite WAL 状态、无损 EXIF 与 `recipe.json` 配方档案，**本地零图像渲染算力**；Modal Serverless 按需拉起 NVIDIA T4 GPU（`scaledown_window=20s`），闲置自动归零计费。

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
      <sub><b>02 · 2.5D 陈列龛干燥箱</b><br />28 枚复古暗盒与 EXIF 年月时间轴</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/03_shadowbox_archive.png" alt="单页零滚动暗盒收藏柜" width="100%" /><br />
      <sub><b>03 · 单页零滚动收藏柜</b><br />动态扩格与底部蚀刻档案光谱铭牌</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/04_stock_drawer.png" alt="三段式选卷台与滚花拨轮" width="100%" /><br />
      <sub><b>04 · 机背标墙与滚花拨轮</b><br />27 款胶卷标墙与 EI / PUSH 滚花拨轮</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/05_contact_sheet.png" alt="PrintFile 35-6B 底片袋" width="100%" /><br />
      <sub><b>05 · PrintFile 35-6B 底片袋</b><br />三阶反差、CUT 剪片空槽与 24M 冲孔</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/06_printers_note_cards.png" alt="AI 暗房阅卷推荐牌组" width="100%" /><br />
      <sub><b>06 · AI 暗房阅卷牌组</b><br />盲测多模型容灾与三态一键套用配方</sub>
    </td>
  </tr>
  <tr>
    <td width="33%" align="center">
      <img src="./docs/screenshots/07_printers_note_log.png" alt="240gsm 棉纸暗房手记" width="100%" /><br />
      <sub><b>07 · 240gsm 棉纸暗房手记</b><br />京华老宋体三折痕手记与单帧处方</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/08_optical_loupe.png" alt="统一 120Hz ISO 1007 观片器" width="100%" /><br />
      <sub><b>08 · 4× ISO 1007 光学观片器</b><br />连续 KS 齿孔带与 EV/BPM/WB 控制台</sub>
    </td>
    <td width="33%" align="center">
      <img src="./docs/screenshots/09_print_box_lightbox.png" alt="Print Box 24MP 单帧灯箱" width="100%" /><br />
      <sub><b>09 · 24MP 晾片灯箱（35MM）</b><br />5.5× 1:1 颗粒检视与三种交付格式</sub>
    </td>
  </tr>
</table>

---

## 核心亮点

### 物理光谱引擎（`noahhaasis/negs`）—— 29 + 1 款真实胶卷（`v0.15.0-stage2r` / `WORKER 0.11.0`）
基于 [`noahhaasis/negs`](https://github.com/noahhaasis/negs)（`spektrafilm-rs`）实现 16-bit LibRaw 线性解码与实测胶卷/相纸特性曲线拟合，并完成 78 帧 Leica M10 Matrix A–G 全库横向定标：
- **E-6 · 反转片（3 款）**：Fujifilm Provia 100F、Fujifilm Velvia 50、Kodak Ektachrome E100（透射正片 `SCAN_FILM` D50 灯箱质感）
- **C-41 · 彩负（11 款）**：Kodak Portra 160 / 400 / 800、Ektar 100、Gold 200、Ultramax 400、Aerocolor 2460、Fujifilm Pro 400H、Superia X-Tra 400、Fuji C200、Harman Phoenix 200（全系 C-41 彩负统一配对柔和反差 `kodak_portra_endura` 相纸）
- **CINE · 电影卷（6 款）**：CineStill 400D / 800T（配 `kodak_portra_endura`）、Kodak Vision3 50D (5203) / 250D (5207) / 200T (5213) / 500T (5219)（ECN-2 配 `kodak_2383`）
- **B&W · 黑白银盐（7 款）**：Ilford FP4 Plus / HP5 Plus / Delta 3200、Kodak T-MAX 100 / Tri-X 400 / Double-X 5222、Fujifilm Acros 100 II（配 `ilford_mgrc_deluxe_grade2`）
- **Stage 2R 钨丝灯电影卷标定（`ADR-038`）**：仅对 `CineStill 800T`、`Vision3 500T`、`Vision3 200T` 默认采用 `2850K` 钨丝白平衡（其余 26 款维持 `as_shot`）；`800T` 开启纯红光晕（保留碳层的 `500T`/`200T` 维持零光晕）；`500T`/`200T` 统一 `kodak_portra_endura` + `black_correction=true` 与 `base_gamma=1.15`。

### AI 暗房阅卷手记（`PRINTER'S NOTE` · Stage 2E）
- **零 GPU 成本整卷视觉巡检**：直接由本地嵌入式 DNG 预览拼接最多 4 张 `1260×840` 3×3 彩色联系表（叠加帧号与 `MM-DD HH:MM` 拍摄时间角标），零 Modal 算力消耗。
- **中性盲测多模型容灾与落库缓存**：采用精简无诱导偏置的客观暗房提示词，通过 Gemini 快速容灾链（`gemini-4-hydrogen` → `gemini-4-helium` → `gemini-3.8-flash` → `gemini-3-flash-preview`，统一 `medium` 思考强度、`includeThoughts=false`、单模型 `55s` 超时且 `429/503` 秒切）并缓存于 SQLite（`Alembic 0004_stage2e_ai_advisor`）。
- **三卡牌组与三折痕棉纸手记**：PrintFile 底部常驻 `PRINTER'S NOTE` 机械键，呈现三张横向吸附推荐卡（`CHARACTER` | `★ BEST MATCH` | `CONTRAST`）、可展开 `240gsm` 温润棉纸 `DARKROOM PRINT LOG`（自托管 395 分片 `KingHwaOldSong` 宋体 + 三折痕顶灯光影与单帧精修建议）及三态一键套用配方（`DEV RECIPE` / `RE-ROLL` / `APPLIED`）。

### PrintFile 35-6B 渐进式暗房工作流、Z 轴空间舞台与内嵌 24MP 监看（`ADR-041`）
- **物理防潮柜门锁（`DryCabinetDoorOverlay`）**：4 位数字 PIN 自动解锁后触发 880ms 3D 柜门左开物理动画，进入 2.5D 陈列龛干燥箱。
- **干燥箱 ↔ 收藏盒连续 Z 轴过渡（`.home-spatial-stage`）**：支持双指缩放、顶栏居中微轨横滑/点击、干燥箱底部除湿底座上滑与收藏盒顶框下拉平滑切换；状态灯与除湿底座仅归属干燥箱，收藏盒彻底移除状态灯。全界面采用零文字物理/光学状态编码（废除 `24M` / `±` 文字角标）：干燥箱 6 态层板金属嵌条、PrintFile 底片袋四角裁切准星 + `3.5px` 琥珀蜡点 + 右下几何形态微标，以及观片器镜筒 12 点钟光学宝石灯。
- **统一 4× 光学观片器 → 内嵌 Z-4 1:1 24MP 监看层（`LoupeEnlargerInspectLayer`）**：砍掉独立 24MP 晾片室与 `PrintLightboxModal`，在 4× ISO 1007 观片器内双击或双指张开直潜 1:1 24MP 颗粒检视（保留 `L0→L1→L2` 渐进解码、3 槽轮播、`settledZoom` 重采样与 Clean Mode，禁用 `will-change: transform`）。集成 `FULL | PAPER | 35MM` 实时预览、独立同步锁存开关、单张按住放大 `HoldToEnlargeButton`，以及零 `await` 同步 `<a href="immich://asset?id=...">` 直跳 iOS Immich 应用（开启装裱后 `1.5s + 4.5s` 快速复检）。

### Immich `v3.3.6` 展墙深度联动与零空间硬链接（`ADR-042`）
- **独立并存硬链接**：24MP 放大完成后仅自动为全出血母版（`FULL`）建立 `~/film-lab-data/immich-prints/<roll_slug>/` 零空间硬链接；`PAPER` / `35MM` 装裱版仅在观片器手动拨动开关后按需生成独立 `_paper.jpg` / `_35mm.jpg` 硬链接（`$0` Modal 消耗）。
- **15 项最小权限自动同步（`ImmichSyncService`）**：纯异步非阻塞队列（零删除权限、不暴露公网分享链接）：
  1. **防抖增量扫库与无裂图共享相册**：`1.5s` 合并窗口触发 `POST /api/libraries/{id}/scan` 实现秒级索引并幂等加入家人共享 `Film Lab` 相册；关闭装裱版、删帧或删卷前先从共享相册移除再重扫，避免家人端出现离线裂图。
  2. **多版本自动堆叠（Stacks）**：自动将 `[Master, Paper, 35mm]` 堆叠（母版为主封面），本人时间轴清爽折叠，家人共享相册仍平铺展示精选装裱版供下载；退版至单张时自动解散。
  3. **层级标签、受控暗房注记与 `.jpg.xmp` 持久化**：自动挂载 `FilmLab/Stock/*`、`FilmLab/Process/*`、`FilmLab/Roll/*`、`FilmLab/Edition/*`（改卷名同步解绑旧卷标挂新标），写入 `Film Lab · ...` 冲印配方且**绝不覆盖手写故事**；`film_lab_prints` 挂载为可写（`RawFiles` 仍保持严格 `:ro`）确保 Immich `SidecarWrite` 持久落盘 `.jpg.xmp`，`storage.py` 联动保留/清理对应 `.jpg.xmp`。
  4. **运维卡片与历史回填**：`LabStatusPage` 提供连通性与 15 项权限诊断（`GET /api/v1/system/immich-status`）及一键回填（`POST /api/v1/system/immich-backfill`）；线上 **153 / 153** 张历史成片已全部回填落盘且旧版联系表遗留已清空。

### 120Hz 触控物理引擎与真圆柱硼硅玻璃显影缸
- **120Hz GPU 2.5D 立体陈列龛干燥箱与零滚动收藏柜**：`Pull-to-Load` 下拉装卷（`tanh` 阻尼）、4 平面 2.5D 视差（`0.65×` 颗粒背板、20° 匹配 `48px` 拉丝暗炭铝纵深台面 `perspective(460px)` 呼吸、正立放大暗盒与 3 层接地影/轮廓阴影、视口锁定顶置暖白光锥及微弱玻璃门反光）、暗盒到 `60px` 停泊栏的 `360ms` FLIP 飞入动效、干燥箱长按 `400ms` 原位快捷条，以及收藏柜零滚动指尖掠过查卷与底部蚀刻档案铭牌。
- **20° 真圆柱硼硅玻璃显影缸（`BorosilicateTankOverlay`）**：纯 SVG 绘制双层玻璃口沿、对称壁厚折射光柱与随进度上升的椭圆弯月面液位。
- **可拖拽 `EI` / `PUSH` 滚花拨轮**：`0.90` 油压惯性衰减、滚珠落槽回吸、动态香槟斜向高光与反转片 `E-6 LOCK` 机械锁片。

### 移动端 Standalone PWA 与无损溯源
- **iPhone / iPad 独立 PWA**：平视视角 35mm 黑铬暗盒桌面图标（`canister-{180,192,512}.png?v=2`）、4 位数字自动解锁 PIN（90 天 `HttpOnly` Cookie）、Tailscale Serve 自动 HTTPS，以及零 `await` 同步 `immich://` 原生直跳 iOS Immich 应用。
- **EXIF 与 `recipe.json` 完整溯源**：24MP `sRGB` ICC 终稿经 `ExifTool` 完整继承机身/镜头 EXIF，并落盘伴生 `.recipe.json`（含 `engine_commit` 与 `profile_hash`）。

### 统一 `RawFiles` 总库与旅行 SD 卡零流量入库（`ADR-030`）
- **单一权威母带库（`~/RawFiles`）**：旅行途中通过 Tailscale SFTP / SMB 传回的原片统一落地 `~/RawFiles/_Inbox/`（Immich 外部库已配置 `**/_Inbox` / `**/_Inbox/**` 排除规则）。后台 60s 低功耗巡检与刷新同步（`raw_library.py`）将传输稳定文件原子归档至符合 Lightroom 规范的 `Image/YYYY/YYYY-MM-DD/` 目录，并执行全局 `SHA-256` 1:1 内容级去重与撞名 `_<sha8>` 防覆盖；手机端应急直传自动归档至同一目录体系。
- **零解码 Seek EXIF 索引与多相机对齐**：基于 SQLite 持久化索引（`Alembic 0005_raw_library_index`），`dng_validator.py` 仅通过纯 `seek()` 提取 Leica M10 `.DNG`、Sony `.ARW` 与 Fujifilm `.RAF`（`APP1 Exif`，如 `FUJIFILM X100V`）的机型、拍摄时间、方向及内嵌彩色预览，宿主机零重型 RAW 解码。
- **严格只读时间轴与 1200px 滑动检焦灯箱**：`RAW LIBRARY` 默认打开 `TIMELINE`（零缝隙吸顶日期条、`YY.MM.DD` 年月日精准速跳胶囊、横向多相机筛选条、`ALL`/`NEW` 过滤、`IN ROLL`/`LOADED` 区分态，并保留 `FOLDERS` 目录视图）；点击放大进入 Portal 1200px 检焦灯箱，支持 `1:1` 横向跟手滑切与方向动效、相邻帧预加载、紧凑两行元数据顶栏、常驻超薄 `N SEL · +N ROLL(S)` 装卷眉栏以及等高 `42px` 黑铬拟物按键（空心框 `□` → 香槟金 `☑`）。

### iOS PWA 锁屏推送与全链路后端异步化（`ADR-033`）
- **零配置标准 Web Push**：基于 VAPID ES256（`pywebpush` + `cryptography`），未配置 `.env` 密钥时自动生成 P-256 密钥对并持久化至 SQLite（`Alembic 0006_ios_pwa_push_and_async_jobs`），默认使用符合 Apple APNs 校验的公网顶级域 `mailto:` subject。
- **Push-Only Service Worker（`/sw.js`）**：零 `fetch` 缓存拦截，后端以 `Cache-Control: no-cache` 下发，严格遵循 Apple `userVisibleOnly` 必弹规范，支持熄屏与 5G 后台稳定触达。
- **整卷聚合与 6 项持久化开关**：通过 `RenderBatch` 将整卷 `DEV`、`RE-ROLL` 与 `PRINT` 聚合为**每批 1 条汇总推送**（跳过单帧 `PROOF` 与全量 `superseded`），对 80%/90% 预算与 `401/402/403` 熔断告警做去重保护，并在状态抽屉内置 6 项持久化事件开关（`roll_develop`、`roll_print`、`frame_print`、`ai_note`、`test_strip`、`system_alert`）。
- **简洁排版与深链直达**：采用简洁 Title/Sentence Case 主动换行文案（去除重复 `FILM LAB` 前缀，适配 iOS 系统自带的 `from Film Lab` 标注），点击通知可直达对应卷或单帧（兼容锁屏 PIN 解锁后自动跳转）。
- **全链路后端异步化（`BackgroundJobManager`）**：将 `PRINTER'S NOTE` AI 阅卷推荐、6 卷 `TEST STRIP` 试条与 `RAW LIBRARY` 批量导入（静默轮询进度，不发推送）全部迁至 `background_jobs` 后台异步队列，支持启动自检僵尸任务重置与 `DELETE ROLL` 的 `409 ACTIVE_JOBS_RUNNING` 安全拦截。

### 成本账本熔断与安全删卷闭环
- **Modal 账本与 80%/90% 熔断**：精确核算计算耗时、冷启动与缩容窗口摊销费用，支持官方账单对齐校准与 `90%` 自动熔断停机保护。
- **GitHub 式非空整卷安全删除（`DELETE ROLL`）**：仅限卷详情右上角 `···` 菜单底部入口，拦截活跃任务（`409 ACTIVE_JOBS_RUNNING`）并要求严格输入完整卷名确认，单事务原子删库（完整保留 `modal_usage_ledger` 计费账本）后通过 `.deleting_<uuid>` 原子重命名清理磁盘目录。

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
│  FilmLab/* 层级标签       │                          │  29 款官方 Profile + sRGB ICC  │  │ 外部库 (可写 XMP)   │
└───────────────────────────┘                          └───────────────────────────────┘  └────────────────────┘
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
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — 关键架构决策记录（`ADR-001` 至 `ADR-042`）
* [`docs/ROADMAP_DESIGN_SYSTEM.md`](./docs/ROADMAP_DESIGN_SYSTEM.md) — Stage 3 待办：将 `RAW LIBRARY` 拟物设计语言与交互原语复用到全站界面
* [`docs/PWA_UX_AND_QA_GUIDE.md`](./docs/PWA_UX_AND_QA_GUIDE.md) — PWA 零汉字光学器材美学、手势交互规范与 QA Gate 清单
* [`docs/STAGE_2D7_SPEC.md`](./docs/STAGE_2D7_SPEC.md) — Stage 2D-7 暗房光学融合、PrintFile 35-6B、ISO 1007 纠偏与 4× 观片器规格说明书
* [`docs/FILM_STOCK_BASELINE_AUDIT.md`](./docs/FILM_STOCK_BASELINE_AUDIT.md) — 27 款胶卷 `noahhaasis/negs` 基线审计、官方手册交叉检验与 Stage 2F–2O 标定报告归档（`docs/references/`）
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
| **阶段 2G（日光卷与 M10 曝光对齐）** | 完成 Matrix H1–H4 61 帧日光卷横向标定并固化 `v0.9.0-stage2g-daylight-calibrated`（`WORKER_VERSION 0.5.0`）：Leica M10 `prep.exposure_ev` 对齐（负片 `+0.85` / 反转片 `+0.65`）、关闭负片 `print_render.glare` 灰雾并开启 `scanner.white_correction`、温和过曝透传（`+0.15/+0.25 EV`）、保留 `grain.blur=0.89` 有机颗粒并将全部评测文档归档至 `docs/references/` | **已完成** |
| **阶段 2H–2M（暗房提效、年鉴与夜光标定）** | 实装原生 `film35-cli`、单帧三联 `Test Strip`、D50 PrintFile 35-6B 联系表导出与 Immich `00_contact_sheet.jpg` 封面同步、收藏柜 `OPTICS` 与出片率年鉴、Portal 灯箱与 120Hz `PRINT LOG`、CSS/组件模块化拆分与 iPhone `390×844` Playwright 冒烟守卫（`v1.0.0-rc1`）以及 Vision3 `500T`/`200T` 夜光定标 | **已完成** |
| **阶段 2N–2O（分辨率、染料云与 E-6 定标）** | 固化 `v0.13.1-stage2o-p1-grain-usm-restored`（`WORKER_VERSION 0.9.1`）：24MP MTF 修复（`scatter=0.30`）、官方 35mm 手册 RMS、原生 `CNR=0`（21 卷 / 6 款电影卷 `65`）、`micro_structure` 染料云团（负片 `[8,350]` / E-6 `[8,600]`、原生 `mult_usm_amount=1.5`）、自然锐度 `USM [0.7, 0.45]` 与 E-6 `+0.95 EV` 灯箱基线（`white_correction=true`） | **已完成** |
| **阶段 2P（Loupe 双行控制台、纵向包围试条与 `AUTO METER`）** | 嵌入式双行黑铬 Loupe 控制台（`KnurledEvWheel` + `1:2` `CULL / PROOF`、两行徕卡顶栏、`±` 底片袋角标）、持久化 A/B 基准（`Alembic 0007`）、纵向 7 档 EV 包围试条（`STRIP \| 1×`、默认居中 `0.0 EV · BASE`、右侧游标标尺与 `$0` 秒级应用），以及整卷级 `AUTO METER`（`Alembic 0008`，零重建透传 Condition C `calibration_overrides`） | **已完成** |
| **阶段 2Q（AE 统一标定与纯物理 EI 曲线）** | 固化 `v0.14.0-stage2q-ae-calibrated-zero-lift`（`WORKER_VERSION 0.10.0`、`ADR-037`）：基于 5 张 M10 DNG 共 58 帧 Modal T4 实测；`AE = ON` 全 27 卷统一 `ae_prep_exposure_ev = +0.45 EV` 并清零分卷 offset（`AE = OFF` 保留 Stage 2O 基准），全局归零 `exposure_rating_print_lift_ev = 0.0`（纯暗部/肩部曲线模拟），试条/包围缓存后缀升至 `__ae2` 并同步更新 `ai_advisor.py` | **已完成** |
| **统一 `RAW LIBRARY`（`ADR-030`）** | 打通 Tailscale SFTP/SMB `~/RawFiles/_Inbox/` 自动归档（`Image/YYYY/YYYY-MM-DD/`）、`Alembic 0005` `SHA-256` 1:1 去重索引、DNG/ARW/RAF（`APP1 Exif`）纯 Seek EXIF 解析、多相机时间轴与 1200px 滑切检焦灯箱，并配置 Immich `_Inbox` 排除规则 | **已完成（已上线）** |
| **阶段 2R（钨丝灯电影卷标定）** | 固化 `v0.15.0-stage2r-tungsten-calibrated`（`WORKER_VERSION 0.11.0`、`ADR-038`）：`800T`/`500T`/`200T` 默认 `2850K` 钨丝 WB、`800T` 纯红光晕、`500T`/`200T` 统一 `Endura + black_correction=true` 与 `base_gamma=1.15` | **已完成** |
| **开盲盒撕标与 38 枚新暗盒** | `ADR-039` / `ADR-040`（`Alembic 0009`）：白底无损抠图 38 枚新版暗盒（`?v=2`、`51.4%` 光轴）、分装电影卷撕标揭壳动效与 `28/40` 已激活限定壳 | **已完成（已上线）** |
| **纯暗房管线重构（`ADR-041`）** | `Alembic 0010`：退役设备直传、ZIP 下载、联系表导出与独立晾片室；干燥箱 ↔ 收藏盒连续 Z 轴过渡、零文字光学状态编码、观片器内嵌 Z-4 1:1 24MP 监看（`FULL\|PAPER\|35MM` 独立共存硬链接）与同步 `immich://` 原生直跳 | **已完成（已上线）** |
| **Immich `v3.3.6` 深度联动（`ADR-042`）** | 15 项最小权限自动同步（防抖扫库、无裂图家人共享相册、多版本 Stack、`FilmLab/*` 层级标签、非破坏性 `Film Lab ·` 暗房注记、可写 `film_lab_prints` `.jpg.xmp` 持久化与清理）、`LabStatusPage` 诊断卡、153/153 历史回填与旧联系表清理 | **已完成（已上线）** |
| **阶段 2C** | `mac-server` 已部署并实测 `healthy`；待最终 iPhone / iPad 真机验收 → 发布 **`v1.0.0`** Tag | **进行中（待真机 QA）** |
| **阶段 3** | 全站拟物设计语言统一（[`docs/ROADMAP_DESIGN_SYSTEM.md`](./docs/ROADMAP_DESIGN_SYSTEM.md)）、多机身 RAW 适应性标定（`Sony A7R3 / A7M2 / Fujifilm X100V`）、长周期冷热归档、推送通知与多镜头标定 | 规划预留 |
