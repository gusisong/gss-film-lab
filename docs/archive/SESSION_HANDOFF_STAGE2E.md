> **[ARCHIVED / 历史归档 · 只读]** 本文件为 2026-12-13 Stage 2E 阶段交接记录，文中 DeepSeek 路由、分片直传、Git 不提交规则及 `film-tabs/` 等描述均已被后续版本覆写。
> 当前生效规格与操作手册请查阅 [`../../agent.md`](../../agent.md)、[`../PRD.md`](../PRD.md) 与 [`../DECISIONS.md`](../DECISIONS.md)。

---

# GSS Film Lab — Stage 2E 完成总结与新对话交接文档

**更新日期**：2026-12-13  
**代码基线**：`main` 分支（最新提交 `a55e932` + 本轮 iPhone 实测 QA 修复与平视暗盒 PWA 图标，当前处于工作区未提交状态）  
**线上生产环境**：`https://mac-server.tail1f0fb4.ts.net`（Tailscale Serve 反代至 `mac-server` `127.0.0.1:8091`）

---

## 1. 项目定位与当前线上架构

`gss-film-lab` 是面向 Leica M10 RAW (DNG) 的私人胶片暗房 PWA，目前以统一 SPA + FastAPI 容器部署在 `mac-server`，重图像渲染全部下发至 Modal T4 GPU Worker：

| 模块 | 部署位置 / 路径 | 说明 |
|---|---|---|
| 前端 PWA | 内置打包在容器 `/app/frontend_dist` | React + Vite + TypeScript，支持 iPhone 17 Standalone 主屏模式 |
| 后端服务 | `mac-server` 容器 `gss-film-lab-backend` (`8091 -> 8090`) | FastAPI + SQLite WAL + Alembic 迁移 |
| 数据库 | `mac-server:/home/gusisong/film-lab-data/db/lab.sqlite` | 当前 Alembic 版本：`0004_stage2e_ai_advisor` |
| 渲染引擎 | `modal_worker/pipeline.py` + `house_calibration.json` | 基于 `negs` 的 27 款胶片物理光谱模型，Modal T4 GPU 执行 |
| AI 阅卷路由 | `backend/app/services/ai_advisor.py` | `gemini-4-hydrogen` → `gemini-3.8-flash` → `deepseek-flash`（`high` 思考强度，`150s` 超时） |
| 代理网络 | `GEMINI_HTTP_PROXY=http://host.docker.internal:7897` | `mac-server` 直连 Gemini 超时，需经宿主机 `7897` 代理；DeepSeek 直连可达 |
| 远程运维注意 | `ssh mac-server` 默认 shell 为 `fish` | 执行多命令或含环境变量语法时必须包裹在 `ssh mac-server sh -c "'...'"` 中 |

---

## 2. 本阶段已完成成果（Stage 2E：AI 暗房阅卷手记 + 实测 QA 修复）

### 2.1 AI 阅卷后端与多模型路由
- **整卷完整传入**：从本地嵌入式 DNG 预览直接生成最多 4 张 `1260×840` 3×3 彩色联系表拼图（零 Modal GPU 成本），每帧叠加编号与拍摄日期时间角标（如 `01A · 07-26 10:40`），确保 LLM 准确还原跨日旅行时间轴与光影变化。
- **盲测与客观提示词**：仅提供 27 款合法 `stock_id`、名称与冲洗工艺及实验室物理调参说明（卷级 `exposure_rating` / `process_mode` + 单帧 `exposure_ev` / `diffusion` / `color_temp`），**无任何正负面诱导偏置**，完全由 LLM 依靠自身摄影知识与世界知识自主判断。
- **自动容灾**：按 `gemini-4-hydrogen` → `gemini-3.8-flash` → `deepseek-flash` 自动降级（关闭 `includeThoughts`）。
- **数据库缓存**：Alembic `0004_stage2e_ai_advisor` 为 `rolls` 增加 `ai_recommendation_json`，支持 `POST /api/v1/rolls/{id}/ai-recommend` 缓存与手动强制刷新。

### 2.2 暗房手记拟物交互 UI
- **PrintFile 底部常驻按键**：在未冲洗（`DEV · N`）与已冲洗（`ENLARGE · N`）状态下均永久保留 `PRINTER'S NOTE` 机械按键，统一 `44px` `.btn-primary` 黑铬按键质感，并带每卷独立的状态记忆（切出调整单帧参数后再次进入可恢复之前查看的卡片、手记展开状态及滚动位置）。
- **三张实体推荐卡（横向吸附牌组）**：`CHARACTER` | `★ BEST MATCH` | `CONTRAST`，默认居中于 `★ BEST MATCH`，卡片融合手写体中英文评语、高亮胶卷名、以及 `— Darkroom Printer's Desk` 与模型名称署名；右上角配置独立图标化刷新按钮。
- **底部折叠暗房手记入口（`PRINT LOG`）**：固定在卡片区与底部执行栏之间，首屏直达无需滑动；点击 `UNFOLD →` 展开为 `240gsm` 温润棉纸手记（自托管 **京华老宋体 `KingHwaOldSong`**，共 395 个本地 `.woff2` 分片，两道真实三折痕按完整篇幅 `33.3% / 66.6%` 分布，随滚动产生顶灯明暗变化）。
- **三态一键套用配方**：底部全宽按钮根据卷状态自动呈现 `DEV RECIPE`（未冲洗）、`RE-ROLL`（配方有变化）或 `APPLIED`（当前卷胶卷 + EI + PUSH 与推荐完全一致时锁定为豆沙绿指示灯状态），并完整下发 `exposure_rating` 与 `process_mode`。
- **阅卷加载动效**：35mm 胶片条滑动 + 琥珀放大镜巡检动画（`01/04`–`04/04` 阶段反馈 + `MM:SS` 计时器）。

### 2.3 本轮 iPhone 实测 7 项问题定位与修复状态

| # | 实测问题 | 根因定位 | 处理与当前状态 |
|---|---|---|---|
| 1 | 添加第 2 卷上传异常慢 | 前端 `uploadFilesSerial` 单分片严格串行等待 + Tailscale 若切换至 DERP 中转会放大 RTT 延迟 | **已修复**：[client.ts](file:///home/gusisong/Code/gss-film-lab/frontend/src/api/client.ts) 改为每文件 3 分片并发流水线 + 失败自动重试 + 实时 `MB/s` 网速显示；[uploads.py](file:///home/gusisong/Code/gss-film-lab/backend/app/routers/uploads.py) 改为扫描磁盘 `.part` 生成已传分片列表，消除并发竞态 |
| 2 | 第 2 卷冲洗后仍显示空暗盒 | 数据库与 `.webp/.png` 资产正常，属 iOS WebKit 原地修改 `<picture><source srcSet>` 不触发重绘的渲染 Bug | **已修复**：在 [CanisterCard.tsx](file:///home/gusisong/Code/gss-film-lab/frontend/src/components/CanisterCard.tsx) 与 [RollWorkspacePage.tsx](file:///home/gusisong/Code/gss-film-lab/frontend/src/pages/RollWorkspacePage.tsx) 为 `<picture>` 绑定 `key={resolvedWebp}` / `key={resolvedDockWebp}` |
| 3 | 24MP 成片点击放大仍糊如缩略图 | 后端确为 `5976×3984` 原图，但 `.print-lb-sheet` 的 `will-change: transform` + `scale()` 导致 iOS Safari 锁死 1× 低清 GPU 纹理拉伸 | **已修复**：[PrintLightboxModal.tsx](file:///home/gusisong/Code/gss-film-lab/frontend/src/components/PrintLightboxModal.tsx) + [darkroom.css](file:///home/gusisong/Code/gss-film-lab/frontend/src/styles/darkroom.css) 移除 `will-change: transform`，改为手势中 GPU 缩放、停稳后写入实际布局宽高 (`baseW * scale`) 触发 Retina 级重采样，并增加 `contact_url` 秒开占位与 `24MP · LOADING` -> `24MP · 5976×3984` 提示 |
| 4 | 35MM 边框无齿孔、样式错误 | 前端用了 `3px dashed` 占位边框，后端未配置 `film35` CLI 导致保存也回退无边框 | **已修复**：前端直接叠加 `public/borders/35mm/{stock_id}.webp` ISO 1007 真实齿孔边框（支持横图与竖图 `-90°` 旋转）；后端 [border.py](file:///home/gusisong/Code/gss-film-lab/backend/app/services/border.py) 新增基于 Pillow 的全分辨率 24MP 35mm 齿孔合成与缓存，保证预览与 `SAVE`/ZIP 下载完全一致 |
| 5 | LLM 推荐罕见 Portra / Provia 100F | 虽未禁用，但提示词含 `"beyond obvious defaults"`、`"破圈"` 等隐性回避经典卷引导 | **已修复**：[ai_advisor.py](file:///home/gusisong/Code/gss-film-lab/backend/app/services/ai_advisor.py) 已清洗全部诱导性措辞，改为完全中性的自主判断提示 |
| 6 | FUJI Pro 400H 口味偏重、+2/3 EV 仍偏暗 | `house_calibration.json` 中 Pro 400H 绑定反差较重的 `fujifilm_crystal_archive_typeii` 相纸，且 `negative_defaults` 开启了 `print_exposure_compensation: true` 与 `normalize_print_exposure: true`，把 `+2/3 EV` 过曝补偿又拉回相同中灰亮度 | **已定位原因，留待下一阶段标定**（详见第 4 节） |
| 7 | PWA 图标需换为平视抽象暗盒 | 此前为俯视圆盘暗盒且 manifest/index.html 仍指向旧 `rangefinder-*` | **已更新**：重绘深邃简约**平视视角** 35mm 黑铬暗盒 SVG（[icon-canister.svg](file:///home/gusisong/Code/gss-film-lab/frontend/public/icon-canister.svg)）并光栅化 `canister-{180,192,512}.png`，更新 [index.html](file:///home/gusisong/Code/gss-film-lab/frontend/index.html) 与 [manifest.webmanifest](file:///home/gusisong/Code/gss-film-lab/frontend/public/manifest.webmanifest)（`?v=2`） |

### 2.4 本轮验证与部署记录
- 后端单测：`.venv/bin/pytest -q backend/tests` → **41 passed**。
- 前端检查：`cd frontend && npm run typecheck && npm run build` → **通过（0 错误）**。
- `mac-server` 部署：镜像已重新构建并推送重建容器 `gss-film-lab-backend`（`healthy`），`/api/v1/system/ping`、`/manifest.webmanifest`、`/icons/canister-180.png`、`/borders/35mm/kodak_vision3_250d.webp` 及容器内 `/app/frontend_dist/borders/35mm` 均验证正常。
- **iPhone 实测提醒**：更新主屏图标时，需先从 iPhone 主屏幕删除旧的 Film Lab 图标，再用 Safari 重新“添加到主屏幕”以清除 iOS 图标缓存。

---

## 3. 项目关键约束与开发红线（请新对话继续严格遵守）

1. **文案红线**：项目中**绝对禁止**出现“主理人”三个字，暗房文稿与署名单纯使用“暗房手记 / 暗房技师 / Darkroom Printer's Desk”。
2. **暗房界面审美**：机械按键与硬件交互控件保持简洁的英文大写等宽风格，避免中英文同义啰嗦重复。
3. **算力红线**：严禁在 `mac-server` 本地运行重型 RAW 渲染计算，所有胶片光谱/颗粒/冲印渲染仅通过 Modal GPU Worker 执行（本地仅允许轻量联系表裁剪或 Pillow 边框合成）。
4. **文档同步约束**：每当 `modal_worker/pipeline.py` 或 `house_calibration.json` 调整任何显影参数范围/语义时，必须同步更新 `backend/app/services/ai_advisor.py` 中的暗房调参说明 prompt。
5. **Git 操作纪律**：未获用户明确要求前，不自动执行 `git commit` 或 `git push`；注意 `frontend/public/fonts/kinghwa/` 约 `21MB`（395 个 `.woff2` 分片）。
6. **密钥保密**：严禁在终端日志或输出中打印 `GEMINI_API_KEY`、`DEEPSEEK_API_KEY`、`MODAL_*`、`LAB_PIN_HASH` 等敏感凭据。

---

## 4. 下一阶段工作规划（Stage 2F：核心胶卷渲染质感横向标定）

用户计划在验证完本轮 7 项修复后，开启新对话重点攻克 **常用胶卷真实冲印观感调校**（以 **FUJI Pro 400H** 为切入点）：

### 4.1 已知 `negs` 物理瓶颈（来自 `modal_worker/profiles/house_calibration.json` 与 `pipeline.py`）
1. **相纸曲线耦合**：目前 Fuji C-41 负片（含 `fuji_pro_400h`）默认匹配 `fujifilm_crystal_archive_typeii` 相纸，导致色彩饱和度与反差明显高于清透日系扫片（常见真实扫片多使用 Frontier / Noritsu 中性或柔和反差曲线，或更低对比度相纸如 `kodak_portra_endura` / 自定义覆盖）。
2. **`+2/3 EV` 未能提亮欠曝片的原因**：`negative_defaults` 中 `print_exposure_compensation: true` 且 `normalize_print_exposure: true`，放大机自动测光会把过曝补偿重新抵消回固定中灰密度，因此 DNG 原图欠曝时调整 `exposure_rating` 无法明显提亮画面；真正决定单帧亮部/暗部的是单帧放大机曝光 `exposure_ev`（对应 `print_exposure = 2 ** (-exposure_ev)`，或调整 `stock_exposure_offsets_ev` / `stock_film_render_overrides` / 默认关闭或分级调节 `normalize_print_exposure`）。

### 4.2 建议新对话第一步动作
1. 确认 iPhone 实测本轮 7 项修复的验收反馈（上传 `MB/s` 速度、第 2 卷暗盒刷新、24MP 原图捏合清晰度、35MM 齿孔预览与保存、新平视暗盒桌面图标）。
2. 让用户挑出 **3–5 张最具代表性的 Leica M10 测试 DNG**（如欠曝室内/阴影、强光正午、自然肤色、高反差街景）。
3. 选定首批横向标定卷清单（例如：`fuji_pro_400h`、`kodak_portra_400`、`fuji_provia_100f`、`kodak_vision3_250d`、`ilford_hp5_plus` 等），利用 Modal Worker 跑轻量级参数对比矩阵（对比相纸选择、`print_exposure_compensation`、`stock_film_render_overrides` 曲线/白平衡/反差调节），由用户肉眼对照真实样张拍板后再固化进 `house_calibration.json` 并同步 `ai_advisor.py` 提示词。
