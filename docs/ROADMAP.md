# GSS Personal Film Lab — 后续路线图（ROADMAP）

> **文档定位**：统一收口 Stage 3 及长周期演进待办（合并原 `ROADMAP_DESIGN_SYSTEM.md`、多机身 RAW 标定 Backlog 与 2020+ 缺失在产卷 / 盲盒限定壳收集计划）。
> **范围红线**：本文件所列事项均不属于当前已封板基线；未获明确指令前不得在无关迭代中提前混入。

---

## Stage 3A — 设计系统统一与前端大组件模块化拆解（Batch 3 · 已完成）

> **完成状态（`ADR-046`，分支 `refactor/stage-3a-ui-primitives`）**：已在零后端 / 零 Worker 改动前提下完成全部 5 个暗房拟物 UI 原语统一与 5 个 1,000–2,144 行超大单文件拆解，并通过全量 `typecheck`、`build`、12/12 Playwright E2E 与 `402×874 @ 2×` 视觉核验。`ChipStrip` 已统一服务于 `ServerVaultDrawer` 与 `FilmStockDrawer`；干燥箱（`RollsListPage`）按 `ADR-003` 保持纯净陈列，未新增顶部筛选条。

### 1. 已提取 UI 原语（`frontend/src/components/ui/` + `styles/ui-primitives.css`）

| 原语组件 | 提炼来源（`RAW LIBRARY`） | 已接入页面 |
| :--- | :--- | :--- |
| `TactileIconButton` | `.vault-device-hardware-btn` / `.hw-icon-btn` | `ServerVaultDrawer`、`PrinterNoteDrawer`（保留通用导出） |
| `SegmentedSwitch` | 凹陷 `#12110F` 底槽 + GPU `translate3d` 滑块拨片 | `ServerVaultDrawer`、`FilmStockDrawer`、`DarkroomControls`、`LoupeEnlargerInspectLayer`、`ShadowboxView` Yearbook |
| `ChipStrip` | 无滚动条横向药丸/矩形筛选条（`data-no-drawer-drag`） | `ServerVaultDrawer`（相机/日期）、`FilmStockDrawer`（品牌） |
| `DrawerHeader` | 统一 `20px` 拉条 + `.drawer-head-bar`（零 `h1`） | `ModalStatusDrawer`、`FilmStockDrawer`、`PrinterNoteDrawer`、`ServerVaultDrawer`、`ShadowboxView` Yearbook、`TimelineJumpDrawer` |
| `StickySectionHeader` | 毛玻璃吸顶标题栏（`frosted` / `cabinet` 双变体） | `VaultTimelineView`、`RollsListPage` |

### 2. 已完成前端超大单文件拆解

| 目标文件 | 拆解前 → 拆解后 | 新增模块 |
| :--- | :-: | :--- |
| `frontend/src/components/FilmStripModal.tsx` | 2,144 → 769 | `loupe/loupeStripGeometry.ts`、`IsoFilmStripSvg.tsx`、`LoupeMinimap.tsx`、`LoupeControlDeck.tsx`、`useLoupeStripPhysics.ts` |
| `frontend/src/api/demoApi.ts` | 2,055 → 1,175 | `demo/demoTypes.ts`、`demoFixtures.ts`、`demoVault.ts`、`demoImmich.ts`、`demoJobs.ts` |
| `frontend/src/pages/RollWorkspacePage.tsx` | 1,281 → 702 | `hooks/useRollBackgroundTasks.ts`、`workspace/RollWorkspaceHeader.tsx`、`workspace/RollWorkspaceDrawers.tsx` |
| `frontend/src/pages/RollsListPage.tsx` | 1,140 → 497 | `hooks/useDryCabinetParallax.ts`、`cabinet/RollCreateModal.tsx`、`CanisterQuickActions.tsx`、`TimelineJumpDrawer.tsx` |
| `frontend/src/components/ServerVaultDrawer.tsx` | 1,027 → 561 | `vault/vaultFormatters.ts`、`VaultFileTile.tsx`、`VaultTimelineView.tsx`、`VaultFolderView.tsx`、`VaultFocusLightbox.tsx` |

---

## Stage 3B — 多机身 RAW 适应性标定

目标：在现行 Leica M10（24MP `.DNG`）基线上，平滑接入 **Sony A7R3（`42MP .ARW`）**、**Sony A7M2（`24MP .ARW`）** 与 **Fujifilm X100V（`26MP APS-C .RAF`）**，达成一致影调与颗粒观感：

1. **按机身标定 `prep_exposure_ev` 偏移**：补偿不同传感器测光保守度与高光余量差异。
2. **像素间距与 `film_format_mm` / `micro_structure` 校准**：对齐 A7R3（`~4.5 µm/px`）、M10/A7M2（`~6.0 µm/px`）及 X100V（APS-C `1.5×` 等效颗粒尺度）。
3. **Worker 端 `.ARW` / `.RAF` 解码兼容性**：扩展 `modal_worker/pipeline.py` 的输入校验（现仅放行 TIFF/DNG 文件头），验证 X-Trans CFA 解码链路。
4. **分机身色彩矩阵与肤色核验**：以 Leica M10 基线成片为锚点交叉比对。

---

## Stage 3C — 胶卷/盲盒资产扩充与长周期运维能力

### 1. 胶卷库扩容（`29 → 39` 款高可信手册卷 · 已完成，`ADR-048`）
> **完成状态（`ADR-048`，分支 `feat/stage-3c-stocks-and-shells`）**：已按用户确认口径将可渲染胶卷库扩展至 **39 款**（含 `2010+` 停产热门经典与 `Kodachrome 64`，全数采用官方手册/原生实测数据、`house_calibration.json = 0.17.0-stage3c-39stocks`、`WORKER_VERSION = 0.13.0`），并同步接入 `shared/film_rebate_specs.json` v2.0.0。

* **已新增 10 款可用胶卷**：
  - Kodak C-41：`kodak_kodacolor_100`、`kodak_portra_400nc`、`kodak_portra_400vc`
  - Fujifilm C-41：`fuji_reala_ace`、`fuji_pro_160ns`、`fuji_superia_1600`
  - Fujifilm E-6：`fuji_astia_100f`、`fuji_provia_400x`、`fuji_velvia_100f`
  - Kodak K-14：`kodak_kodachrome_64`（归入 `E-6` 抽屉显示 `K-14` 徽章与 `K-14 LOCK`）
* **后续可选待补（暂未提供原图）**：`kodak_verita_200d`（ECN-2 · 2026 `5206`）。
* 历史参考图与早期 Prompt 留存见 [`archive/NEW_CANISTERS_REF_2020_PLUS.md`](./archive/NEW_CANISTERS_REF_2020_PLUS.md)。

### 2. 盲盒回收原壳图鉴扩充（`28/40 → 49/50` · 已基本完成）
* 现行可用原壳池：**`49 / 50`**（`30` 枚现役复用 + `19` 枚已上线盲盒限定壳，含新增 `lomo_color_100/400/800`）；仅剩 `konica_centuria_200` 1 枚休眠待补，明细见 [`DONOR_SHELL_CATALOG_SPEC.md`](./DONOR_SHELL_CATALOG_SPEC.md)。

### 3. 长周期演进（P2 预留）
* **`archived` 冷热分层归档**：清理旧卷 `raw/` 保留画廊 `contact/`、`prints/` 与配方记录（当前已有单卷 `DELETE /raw` 熔断基础）。
* **多镜头统计与差异化标定**：配合未来新增 50mm f/1.4 ASPH（`11891`）等镜头做光学出片率统计与微反差核验。
* **反转片 3D 幻灯片夹观赏（已冻结暂缓）**：原 `SlideMount3DModal.tsx` 与 `slideMount3dRenderer.ts` 已从前端入口撤出并冻结保留源码，待后续重新设计高精度 3D 夹具建模、倒角法线与光影质感后再重新接入。
* ~~**CI 自动化门禁**~~（已落地）：已于 `.github/workflows/ci.yml` 接入 GitHub Actions，自动执行 `validate_catalog_sync.py`、`validate_canister_palettes.py`、`ruff`、`pytest`（`modal_worker` + `backend`）、前端 `typecheck + build + e2e` 与 `docs-guard` 文档断链/违禁词校验。
