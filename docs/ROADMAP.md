# GSS Personal Film Lab — 后续路线图（ROADMAP）

> **文档定位**：统一收口 Stage 3 及长周期演进待办（合并原 `ROADMAP_DESIGN_SYSTEM.md`、多机身 RAW 标定 Backlog 与 2020+ 缺失在产卷 / 盲盒限定壳收集计划）。
> **范围红线**：本文件所列事项均不属于当前已封板基线；未获明确指令前不得在无关迭代中提前混入。

---

## Stage 3A — 设计系统统一与前端大组件模块化拆解（Batch 3）

> 触发背景：真机反馈 `RAW LIBRARY`（`ServerVaultDrawer.tsx` + `server-vault.css`）的阳极氧化黑铬拟物按钮、凹陷分段开关与毛玻璃吸顶日期条视觉凝聚力最强；同时前端经历了多轮快速迭代，若干核心页面已膨胀为 1,000–2,100+ 行的多职责单文件。建议在独立前端迭代中**一次性合并推进**，避免重复重构同一批页面。

### 1. 可复用 UI 原语提取（`frontend/src/components/ui/`）

| 原语组件 | 提炼来源（`RAW LIBRARY`） | 目标复用页面 |
| :--- | :--- | :--- |
| `TactileIconButton` | `.vault-device-hardware-btn`（`#2d2925 → #1a1815`、香槟细边、`1px` 顶部高光、`1.5px` 键程） | `FilmStockDrawer`、`PrinterNoteDrawer`、`LoupeControlDeck`、`RollsListPage` |
| `SegmentedSwitch` | 凹陷 `#12110F` 底槽 + 平滑滑块拨片（`ALL \| NEW`, `TIMELINE \| FOLDERS`） | `FilmStockDrawer`、`ShadowboxView` Yearbook |
| `ChipStrip` | 无滚动条横向药丸筛选条（`.vault-camera-strip`, `.vault-day-pills`） | `RollsListPage`（年份/机型快筛） |
| `DrawerHeader` | 统一底部抽屉顶栏（`16px` 宽松字距 + 顶部拉条 + 遮罩关闭） | `ModalStatusDrawer`、`PrinterNoteDrawer`、`FilmStockDrawer` |
| `StickySectionHeader` | 毛玻璃吸顶标题栏（`backdrop-filter: blur(10px)` + 折叠箭头 + 计数） | `RollsListPage`、`ServerVaultDrawer` |

### 2. 前端超大单文件拆解蓝图（Batch 3）

| 目标文件 | 现行数 | 建议拆解模块 |
| :--- | :-: | :--- |
| `frontend/src/components/FilmStripModal.tsx` | 2,144 | `LoupeMinimap.tsx`（6×6 缩图）、`IsoFilmStripSvg.tsx`（ISO 1007 齿孔与边字）、`LoupeControlDeck.tsx`（双行控制台 & 滚轮）、`useLoupeStripPhysics.ts`（120Hz rAF 双层同步）、`FilmStripModal.tsx`（容器编排） |
| `frontend/src/api/demoApi.ts` | ~2,055 | `demoFixtures.ts`（种子卷/帧）、`demoVault.ts`（模拟 RAW Library）、`demoImmich.ts`（模拟链接与 sync）、`demoApi.ts`（主门面） |
| `frontend/src/pages/RollWorkspacePage.tsx` | 1,281 | 抽离轮询/任务协调 Hook 与抽屉状态机，减少 30 个 `useState` 平铺 |
| `frontend/src/pages/RollsListPage.tsx` | 1,140 | 抽离 `useDryCabinetParallax.ts`、`RollCreateModal.tsx` 与 `CabinetQuickBar.tsx` |
| `frontend/src/components/ServerVaultDrawer.tsx` | 1,027 | 抽离 `VaultFocusLightbox.tsx`（1200px 检焦灯箱）与 `VaultTimelineView.tsx` |

*推进纪律*：纯前端视觉与结构重构，零改动后端与 `modal_worker/`；每迁完一个抽屉/页面，必须通过 iPhone `390×844` / `402×874` 真机与全套 Playwright E2E 回归。

---

## Stage 3B — 多机身 RAW 适应性标定

目标：在现行 Leica M10（24MP `.DNG`）基线上，平滑接入 **Sony A7R3（`42MP .ARW`）**、**Sony A7M2（`24MP .ARW`）** 与 **Fujifilm X100V（`26MP APS-C .RAF`）**，达成一致影调与颗粒观感：

1. **按机身标定 `prep_exposure_ev` 偏移**：补偿不同传感器测光保守度与高光余量差异。
2. **像素间距与 `film_format_mm` / `micro_structure` 校准**：对齐 A7R3（`~4.5 µm/px`）、M10/A7M2（`~6.0 µm/px`）及 X100V（APS-C `1.5×` 等效颗粒尺度）。
3. **Worker 端 `.ARW` / `.RAF` 解码兼容性**：扩展 `modal_worker/pipeline.py` 的输入校验（现仅放行 TIFF/DNG 文件头），验证 X-Trans CFA 解码链路。
4. **分机身色彩矩阵与肤色核验**：以 Leica M10 基线成片为锚点交叉比对。

---

## Stage 3C — 胶卷/盲盒资产扩充与长周期运维能力

### 1. 2020+ 在产缺失胶卷扩充（基于 `noahhaasis/negs` `91bf26d8`）
> **素材规范**：所有新增暗盒均须遵循 **`ADR-040`**——**`~13.5°` 比例、纯白棚拍背景、无外露片头**，入库后通过 `scripts/normalize_canisters.py` 归一化并同步登记至 **`shared/stock_catalog.json`**、`house_calibration.json`、`scripts/specs/canister_palettes.json`、`rebateStyles.ts`、`demoRenderer.ts`，最后运行 `scripts/validate_catalog_sync.py` 守卫一致性。

* **待补主力在产卷（5 款 + 1 可选）**（`fuji_velvia_100` 已于 `ADR-043` 上线）：
  - `kodak_kodacolor_100`（C-41 · 2025 柯达复产直发）
  - `kodak_verita_200d`（ECN-2 · 2026 `5206`）
  - `lomo_color_100`（C-41）
  - `lomo_metropolis`（C-41）
  - `lomo_turquoise`（C-41）
  - *可选*：`fuji_pro_160ns`（2021 年底停产，仅 120）
* 历史参考图与早期 Prompt 留存见 [`archive/NEW_CANISTERS_REF_2020_PLUS.md`](./archive/NEW_CANISTERS_REF_2020_PLUS.md)。

### 2. 剩余 12 枚盲盒限定原壳收集
* 现行可用原壳池：**`28 / 40`**（20 现役复用 + 8 枚已上线盲盒限定壳）；剩余 12 枚明细与入库命令见 [`DONOR_SHELL_CATALOG_SPEC.md`](./DONOR_SHELL_CATALOG_SPEC.md)。

### 3. 长周期演进（P2 预留）
* **`archived` 冷热分层归档**：清理旧卷 `raw/` 保留画廊 `contact/`、`prints/` 与配方记录（当前已有单卷 `DELETE /raw` 熔断基础）。
* **多镜头统计与差异化标定**：配合未来新增 50mm f/1.4 ASPH（`11891`）等镜头做光学出片率统计与微反差核验。
* ~~**CI 自动化门禁**~~（已落地）：已于 `.github/workflows/ci.yml` 接入 GitHub Actions，自动执行 `validate_catalog_sync.py`、`validate_canister_palettes.py`、`ruff`、`pytest`（`modal_worker` + `backend`）、前端 `typecheck + build + e2e` 与 `docs-guard` 文档断链/违禁词校验。
