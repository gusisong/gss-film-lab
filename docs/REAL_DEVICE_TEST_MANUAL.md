# GSS Personal Film Lab（`Film Lab`）iPhone / iPad 实机暗房验收手册

> **使用方式**：本手册面向摄影师视角撰写，覆盖现行纯暗房管线（`ADR-036`–`ADR-045`、`29 + 1` 款胶卷、`WORKER 0.12.0`、`house_calibration.json v0.16.0`、Immich `v3.3.6` 深度联动）。
> **访问地址**：`https://mac-server.tail1f0fb4.ts.net`（确保 iPhone / iPad 已接入 Tailscale）

---

## 一、冷启动、主屏图标与防潮柜门锁

1. 用 Safari 打开并「添加到主屏幕」，确认图标为**平视 35mm 黑铬暗盒**（`canister-{180,192,512}.png?v=2`），无白边与自带圆角。
2. 从主屏启动：全程 `#12110F` 暖炭黑启动屏（无白闪），底部无 iOS Standalone `62pt` 黑死边。
3. **物理防潮柜门锁（`DryCabinetDoorOverlay`）**：输完 4 位 PIN 自动提交，伴随 `880ms` 3D 柜门左开动效；故意输错应横向抖动并清空。
4. 确认 48px 单顶栏：左侧 `FILM LAB`，居中微轨（干燥箱 ↔ 收藏盒），右侧**状态灯 `●` 仅在干燥箱出现**；暗房主界面零汉字 UI 文案。

---

## 二、干燥箱、连续 Z 轴收藏盒与盲盒图鉴

1. **干燥箱（Dry Cabinet）**：
   - iPhone 竖屏 3 列（横屏 5 列；iPad 4–5 / 6 列）；新版 `~13.5°` 暗盒底边严密落于搁板（`51.4%` 光轴、3 层接触接地影、无悬浮白边）。
   - 检查 **6 态物理层板金属嵌条**（无文字角标，一眼区分空/潜影/显影中/已冲样/部分成片与脏帧/全完成）。
   - 顶部下拉触发 `Pull-to-Load`（越过 `68px` 切换琥珀 `RELEASE TO LOAD`），松手仅填卷名建出纯黑 `unexposed_black` 新卷。
   - 长按任意暗盒 `400ms` 浮出快捷条（`RENAME · DISCARD / DEV / RE-ROLL`）；轻点年份吸顶条可跳转月份索引。
2. **连续 Z 轴切换 ↔ 收藏盒（Collector's Shadowbox）**：
   - 通过双指捏合、顶栏居中微轨、干燥箱底部除湿底座上滑、收藏盒顶框下拉平滑切换，确认**收藏盒顶部无状态灯**。
   - 默认显示 **`shells`** 剥皮原壳视图（`28 / 40` 已激活），可一键切回 `labels`；单指掠过（Zero-Scroll Scrub）实时更新底部铭牌。
   - 上拉底部铭牌切换 **`EMULSIONS | OPTICS | SHELLS`** 年鉴，确认 `SHELLS` 未解锁槽位为黑曜石剪影无剧透。

---

## 三、`RAW LIBRARY` 选片入库与 3D 暗盒选卷台

1. 点进空卷中央拟物 `+` 圆键直达只读 **`RAW LIBRARY`**：
   - 核查默认 `TIMELINE` 吸顶日期条、多相机筛选（M10 / ARW / RAF）、`ALL / NEW` 切换及 `IN ROLL / LOADED` 状态。
   - 点开任意帧进入 1200px 滑动检焦灯箱，验证 1:1 跟手滑切、底部 `□/☑` 按键与超薄 `N SEL · +N ROLL(S)` 眉栏。
   - 批量导入后切后台/锁屏等待完成，回到前台确认潜影帧落盘且无重复（SHA-256 去重）。
2. **AI 暗房阅卷手记（`PRINTER'S NOTE`）**：
   - 点击底部 `PRINTER'S NOTE`，确认 ~25–45s 内异步完成（可熄屏收 iOS 锁屏通知直达），三张推荐卡居中吸附、一屏完整显示无纵向滚动。
   - 展开 `PRINT LOG` 验证 `KingHwaOldSong` 宋体与三折痕棉纸光影；点 `TEST STRIP` 异步对比 3 卷光谱小样。
3. **3D 暗盒标本托盘（`FilmStockDrawer`）**：
   - 确认 29 款暗盒按 `C-41 / E-6 / CINE / B&W` 立体陈列（含新版 `Velvia 100` 与 `CineStill 50D`），顶栏 **`◉ AUTO METER`** 开关可切换（新卷默认 `ON`）。
   - 拖拽滚花 `EI` / `PUSH` 拨轮体验惯性落槽与机械微声；切选 E-6 反转片确认滑下 `E-6 LOCK` 锁片。
   - 点 `DEV` 观察干燥箱 20° 真圆柱硼硅玻璃显影缸液位上升，完成后收锁屏汇总推送。

---

## 四、PrintFile 35-6B、4× 光学观片器与 Z-4 1:1 24MP 监看

1. **PrintFile 35-6B（Level 1）**：
   - 确认**已彻底移除 `24M` / `±` 文字角标**，改为四角裁切准星、左下 `3.5px` 琥珀蜡点、右下几何形态微标与物理 `CUT` 剪片空槽。
   - 若为已显影分装卷（`Vision3` / `Double-X 5222` / `Aerocolor 2460`），干燥箱右上贴纸应有微翘提示，轻点进入 **`CanisterPeelModal`** 体验曲面撕标开盲盒。
2. **4× ISO 1007 光学观片器（`FilmStripModal`）**：
   - 点击任意帧俯身放镜进入连续底片带，左右 120Hz 滑帧（齿孔等距镂空透光、自动跳过 `CUT` 空槽、竖拍保持 90° 横躺），确认两行徕卡顶栏与镜筒 **12 点钟光学宝石灯**。
   - 验证嵌入式双行黑铬控制台：拖拽 `EV` 滚花拨轮、`PROOF` 显式出样、长按底片 `200ms` 对比持久化 A/B 基准；打开 **`BRK`** 纵向 7 档包围曝光试条（默认居中 `0.0 EV · BASE`），选中任意档 `$0` 秒级应用。
   - 在 `···` 中执行 `REMOVE` 验证删帧后帧号不重排、返回显示 `CUT` 空槽。
3. **内嵌 Z-4 1:1 24MP 监看层（`LoupeEnlargerInspectLayer`）**：
   - 在 4× 观片器内**双击或双指张开**直接下潜至 1:1 24MP 监看层（无独立晾片室）。
   - 横滑测试 3 槽连续轮播（peek 槽位零黑闪）；双击/捏合放大至 `5.5×`（1:1 原生像素）验证 Retina 重采样清晰锐利、颗粒自然；轻点进入 Clean Mode。
   - 单张长按 `HoldToEnlargeButton` 触发 24MP 放大精冲；完成后切换 **`FULL | PAPER | 35MM`** 实时预览并独立拨动 `PAPER` / `35MM` 同步开关（确认零 Modal 消耗）。
   - 点击 Immich 直跳按钮（零等待同步 `<a href="immich://...">`），验证直接唤起 iOS Immich App 并定位至对应照片或 `Film Lab` 相册。

---

## 五、Immich `v3.3.6` 联动、安全删卷与 Web Push 运维

1. 打开右上状态灯 `●`（`LabStatusPage`）：
   - 确认 **Immich 联动健康卡片**显示连通及 **15 项最小权限**完备；如刚升级含 `ADR-045` 的版本，点击一次 **历史回填（Backfill）** 核实 E-6 反转片标签已由 `C-41` 自动修正为 `E-6`。
   - 核查 **iOS Web Push 开关**（6 项事件持久化）与点击「测试推送」在锁屏收到清晰换行通知。
   - 核查月度账本、磁盘水位与「机械微声反馈」开关。
2. 在 Immich App 中核验：
   - 同帧开启 `FULL` + `PAPER` / `35MM` 后本人时间轴自动折叠为 Stack（母版为主封面），共享相册 `Film Lab` 内家人可平铺查看下载；
   - `FilmLab/Stock/*`、`FilmLab/Process/*`（E-6 正确！）、`FilmLab/Roll/*`、`FilmLab/Edition/*` 四维标签齐全；
   - 手写描述不会被 `Film Lab ·` 暗房注记覆盖；关闭装裱版或删帧后共享相册无离线裂图，对应 `.jpg.xmp` 同步清理。
3. 在测试卷右上 `···` 底部执行 `DELETE ROLL`（严格输入卷名，验证无 iOS 自动大写干扰），确认退回干燥箱且历史计费账本保留。
