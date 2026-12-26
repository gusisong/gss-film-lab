> **[ARCHIVED / 历史归档 · 只读]** 其中 **`fuji_velvia_100` 已上线**（见 `ADR-043`）；其余待补 2020+ 在产胶卷已统一收拢至 [`../ROADMAP.md`](../ROADMAP.md)。
> **注意**：新暗盒生图规范已由本文件早期的 `20° / #0D0D0F 深底` 升级为 `ADR-040` 的 **`~13.5° 比例 / 纯白棚拍底 + 无损抠图`**。

---

# 2020+ 在产缺失胶卷暗盒参考图与 Gemini 生图清单

> **用途**：补齐 `noahhaasis/negs`（锁定 commit `91bf26d8`）中 **2020 年后仍在产、且本库尚未收录**的胶卷暗盒参考图与 `ADR-015 v4` 风格 Gemini 生图 Prompt。  
> **使用方式**：将每条对应的**参考图**（`scratch/ref_photos/<stock_id>.jpg`）连同**风格锚点图**（`frontend/public/canisters/kodak_gold_200.png` 或 `kodak_vision3_250d.png`）一起发给 Gemini，并复制下方对应 Prompt 生图。生图完成后按指定的 `scratch/ai_canisters_raw/<stock_id>.png` 命名交给我，我会统一跑抠底、0px 底边齐平归一化，并同步更新前后端 `STOCK_CATALOG`、`house_calibration.json`、35mm 边框与 AI 阅卷 Prompt。

---

## 一、待补全胶卷总表（6 款主力在产 + 1 款可选）

| 优先级 | `stock_id`（生图文件名） | `negs` 上游 Profile | 工艺 | 品牌 | 产销状态（截至 2026） | 联动盲盒 |
| :-: | :--- | :--- | :-: | :--- | :--- | :-: |
| 核心 | `kodak_kodacolor_100` | `kodak_kodacolor_100` | C-41 | Kodak | **在产**（2025 年秋伊士曼柯达重新直发上市） | — |
| 核心 | `kodak_verita_200d` | `kodak_verita_200d` | ECN-2 | Kodak | **在产**（2026 年 4 月新发布电影卷 `5206`，大盘分装） | — |
| 核心 | `fuji_velvia_100` | `fujifilm_velvia_100` | E-6 | Fujifilm | **在产**（2021 年后仅美区禁售，日本等海外持续供应） | 🎁 解锁盲盒壳 |
| 核心 | `lomo_color_100` | `lomography_color_100` | C-41 | Lomography | **在产**（常售 35mm 3 卷装） | — |
| 核心 | `lomo_metropolis` | `lomography_lomochrome_metropolis` | C-41 | Lomography | **在产**（2021 配方持续生产） | — |
| 核心 | `lomo_turquoise` | `lomography_lomochrome_turquoise` | C-41 | Lomography | **在产**（2021/2022 复刻配方持续生产） | — |
| 可选 | `fuji_pro_160ns` | `fujifilm_pro_160ns` | C-41 | Fujifilm | **2021 年 10 月停产 / 2022 年初断货**（仅 120 中画幅） | — |

### 为什么不包含其余 `negs` 缺失胶卷？
* **约 37 款 2020 年前已停产胶卷**：如 `Kodachrome 25/64/200`、`Fujifilm Eterna` 电影全系、`Pro 160S/160C/800Z`、`Superia 200/1600`、`Astia 100F`、`Provia 400F/400X`、`Sensia 100/200/400`、`Agfachrome`、`Portra 400NC/400VC`、`Konica Pro 160`、`Kodak EXR 100T` 等，按你的筛选标准排除。
* **`kodak_trix`（Kodak Tri-X Reversal 7266）**：虽仍在产，但仅生产 16mm / Super 8 电影黑白反转片，无 135 商业暗盒且 `negs` 无 35mm 齿孔边框，故排除。
* **`kodak_portra_800_push1 / push2`**：并非独立胶卷，后续可直接在 `modal_worker/pipeline.py` 里让 `Portra 800` + `PUSH +1/+2` 自动路由到官方迫冲曲线。
* **`fotufilm_infrared_color`**：纯虚构创意红外滤镜，无实体胶卷与暗盒，排除。

---

## 二、统一生图规范（对齐现役 28 枚 `ADR-015 v4` 暗盒）

* **建议随图附带的风格锚点**：
  * 零售卷参考：`frontend/public/canisters/kodak_gold_200.png`
  * 电影分装卷参考：`frontend/public/canisters/kodak_vision3_250d.png`
* **保存目录与文件名**：`scratch/ai_canisters_raw/<stock_id>.png`
* **核心一致性要求**：
  * 严格 **20° 微俯视视角**、纯圆深炭黑缎面钢盖、暖香槟古铜卷边、左侧哑黑植绒 C 型护边。
  * **无外露片头**（`NO exposed film leader`），方便干燥箱与标本架 0px 齐平。
  * **纯平 `#0D0D0F` 深炭黑底**（无地面投影、无支架、无水印）。

---

## 三、逐卷参考图与 Gemini Prompt

### 1. `kodak_kodacolor_100` — Kodak Kodacolor 100（C-41 · 核心）

* **本地参考图**：[`scratch/ref_photos/kodak_kodacolor_100.jpg`](../scratch/ref_photos/kodak_kodacolor_100.jpg)（官方 2025 零售纸盒正图；注：官方未单独发布裸暗盒棚拍渲染，以下 Prompt 已按纸盒黄/黑/红/白视觉基因精确映射至 35mm 暗盒）
* **原始来源**：<https://www.kodak.com/en/still-film/product/consumer/kodacolor-100-film/>
* **输出文件名**：`scratch/ai_canisters_raw/kodak_kodacolor_100.png`

![Kodak Kodacolor 100 reference](../scratch/ref_photos/kodak_kodacolor_100.jpg)

```text
Mid-century 1960s West German industrial product catalog airbrush illustration (Leitz / Agfa catalog style) of a single standalone 35mm film canister for "Kodak Kodacolor 100", strictly matching the exact 20-degree slight top-down camera angle, proportions, satin-black circular steel end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, and compact left tangent C-wrap matte black velvet light-trap lip of the style anchor canister. NO cartoon black outlines, NO harsh digital glare, soft left-front studio airbrush shading with subtle vintage lithographic paper grain.
Canister label design inspired directly by the attached Kodacolor 100 box: warm Kodak amber-yellow top band (#F0B11A) featuring the classic small red Kodak K square mark (#C92A2A), a bold matte charcoal-black center-lower band (#1B1B1D) with crisp white industrial sans-serif typography reading "KODACOLOR", "COLOR NEGATIVE FILM", and bold "100", plus a sharp crimson-red horizontal pinstripe accent bar with subtle vertical tick marks along the lower edge. Vertical side strip near the velvet lip reading "135-36 · C-41 · ISO 100". Clean, minimal layout with NO barcodes and NO cluttered tiny print.
Strictly NO exposed film leader protruding from the canister.
Isolated centered on a solid flat pure dark background (#0D0D0F), NO shelf, NO ground cast shadow, NO text watermarks.
```

---

### 2. `kodak_verita_200d` — Kodak Verita 200D / 5206（ECN-2 · 核心）

* **本地参考图**：[`scratch/ref_photos/kodak_verita_200d.jpg`](../scratch/ref_photos/kodak_verita_200d.jpg)（官方 2026 电影胶片大盘圆铁盒正图，清晰可见 `KODAK VERITA / 200D/5206` 黑金红配色）
* **原始来源**：<https://www.kodak.com/en/motion/product/camera-films/verita-200d-5206-7206/>
* **输出文件名**：`scratch/ai_canisters_raw/kodak_verita_200d.png`
* **风格建议**：建议同时附上现役 `frontend/public/canisters/kodak_vision3_250d.png` 作为 35mm 分装电影卷排版锚点。

![Kodak Verita 200D 5206 reference](../scratch/ref_photos/kodak_verita_200d.jpg)

```text
Mid-century 1960s West German industrial product catalog airbrush illustration (Leitz / Agfa catalog style) of a single standalone respooled 35mm motion-picture film canister for "Kodak Verita 200D 5206", strictly matching the exact 20-degree slight top-down camera angle, proportions, satin-black circular steel end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, and compact left tangent C-wrap matte black velvet light-trap lip of the attached Vision3 250D reference canister. NO cartoon black outlines, soft left-front studio airbrush shading with subtle vintage lithographic paper grain.
Canister label design translated faithfully from the attached Kodak Verita 200D/5206 metal film can label: matte black upper curved band (#1B1A19) with the red Kodak K square mark (#C92A2A) and crisp ivory text "KODAK VERITA / COLOR NEGATIVE FILM", above a wide warm golden-yellow lower body (#EBB220) with bold black industrial sans-serif headline "200D" and smaller "5206" beside it, clean bottom specs reading "DAYLIGHT 5500K · EI 200/24° / PROCESS ECN-2 / 35mm · 36 EXPOSURES". Thin dark vertical band near the velvet lip reading "36 EXP · 5206 · ISO 200". NO barcodes, NO cluttered fine print.
Strictly NO exposed film leader protruding from the canister.
Isolated centered on a solid flat pure dark background (#0D0D0F), NO shelf, NO ground cast shadow, NO text watermarks.
```

---

### 3. `fuji_velvia_100` — Fujichrome Velvia 100（E-6 · 核心 · 🎁 兼解锁盲盒壳）

* **本地参考图**：[`scratch/ref_photos/fuji_velvia_100.jpg`](../scratch/ref_photos/fuji_velvia_100.jpg)（Wikimedia Commons 超清正面 35mm 暗盒实拍）
* **原始来源**：<https://commons.wikimedia.org/wiki/File:Fuji_film_Velvia.jpg>
* **输出文件名**：`scratch/ai_canisters_raw/fuji_velvia_100.png`
* **备注**：入库后可一并解锁 [`DONOR_SHELL_CATALOG_SPEC.md`](./DONOR_SHELL_CATALOG_SPEC.md) 中的 `fuji_velvia_100` 盲盒限定原壳！

![Fujichrome Velvia 100 reference](../scratch/ref_photos/fuji_velvia_100.jpg)

```text
Mid-century 1960s West German industrial product catalog airbrush illustration (Leitz / Agfa catalog style) of a single standalone 35mm film canister for "Fujichrome Velvia 100", strictly matching the exact 20-degree slight top-down camera angle, proportions, satin-black circular steel end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, and compact left tangent C-wrap matte black velvet light-trap lip of the style anchor canister. NO cartoon black outlines, NO harsh digital glare, soft left-front studio airbrush shading with subtle vintage lithographic paper grain.
Canister label design faithfully following the attached Velvia 100 35mm canister photo: rich classic Fujifilm forest green body (#0E7C41) with a crisp cool-white horizontal center stripe (#ECECE6) and slim deep royal-indigo accent strip (#2D3E96) underneath. Clean vertical left white margin showing "36 / Velvia 100". On the front green/white bands render sharp industrial sans-serif typography reading white "Velvia" at top, bold royal-blue "100" inside the white band, small white "DAYLIGHT" on the indigo strip, and "FUJICHROME / COLOR REVERSAL FILM / PROCESS CR-56/E-6 / Professional / FUJIFILM" below. NO barcodes, NO cluttered micro text.
Strictly NO exposed film leader protruding from the canister.
Isolated centered on a solid flat pure dark background (#0D0D0F), NO shelf, NO ground cast shadow, NO text watermarks.
```

---

### 4. `lomo_color_100` — Lomography Color Negative 100（C-41 · 核心）

* **本地参考图**：[`scratch/ref_photos/lomo_color_100.jpg`](../scratch/ref_photos/lomo_color_100.jpg)（官方商城正图，左侧 3 卷装纸盒 + 右侧清晰黑底白字 35mm 暗盒）
* **原始来源**：<https://shop.lomography.com/jp_en/lomography-color-negative-35-mm-iso-100>
* **输出文件名**：`scratch/ai_canisters_raw/lomo_color_100.png`

![Lomography Color Negative 100 reference](../scratch/ref_photos/lomo_color_100.jpg)

```text
Mid-century 1960s West German industrial product catalog airbrush illustration (Leitz / Agfa catalog style) of a single standalone 35mm film canister for "Lomography Color Negative 100", strictly matching the exact 20-degree slight top-down camera angle, proportions, satin-black circular steel end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, and compact left tangent C-wrap matte black velvet light-trap lip of the style anchor canister. NO cartoon black outlines, NO harsh digital glare, soft left-front studio airbrush shading with subtle vintage lithographic paper grain.
Canister label design faithfully following the attached Lomography 100 35mm canister: sleek satin charcoal-black cylinder (#191A1C) with clean off-white vertical industrial typography (#F0ECE2) featuring a thin framed "lomography" badge along the right edge, giant bold vertical "100" in the center, and "COLOR PRINT FILM / 135" stacked neatly beside it. Ultra-minimal high-contrast monochrome label aesthetic matching the real canister. NO barcodes, NO cluttered tiny print.
Strictly NO exposed film leader protruding from the canister.
Isolated centered on a solid flat pure dark background (#0D0D0F), NO shelf, NO ground cast shadow, NO text watermarks.
```

---

### 5. `lomo_metropolis` — LomoChrome Metropolis（C-41 · 核心）

* **本地参考图**：[`scratch/ref_photos/lomo_metropolis.jpg`](../scratch/ref_photos/lomo_metropolis.jpg)（官方商城正图，注意：**原图暗盒左护边小字是 Lomography 官方渲染乌龙误印成了 `LOMOCHROME Purple`，生图时务必让 Gemini 写成 `LOMOCHROME Metropolis` 或保持干净纯黑**）
* **原始来源**：<https://shop.lomography.com/jp/2021-lomochrome-metropolis-35-mm-iso-100-400>
* **输出文件名**：`scratch/ai_canisters_raw/lomo_metropolis.png`

![LomoChrome Metropolis reference](../scratch/ref_photos/lomo_metropolis.jpg)

```text
Mid-century 1960s West German industrial product catalog airbrush illustration (Leitz / Agfa catalog style) of a single standalone 35mm film canister for "LomoChrome Metropolis", strictly matching the exact 20-degree slight top-down camera angle, proportions, satin-black circular steel end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, and compact left tangent C-wrap matte black velvet light-trap lip of the style anchor canister. NO cartoon black outlines, NO harsh digital glare, soft left-front studio airbrush shading with subtle vintage lithographic paper grain.
Canister label design faithfully following the attached LomoChrome Metropolis 35mm canister: muted retro chartreuse acid-yellow body (#C7D23E) with a small classic crimson-red rectangular "lomography" logo tag (#C62B2B) at upper left, dark charcoal-black clean sans-serif typography reading "LOMOCHROME", bold condensed "METROPOLIS" across the center, and small "COLOR NEGATIVE FILM · 35MM · XR 100-400" below. Keep the left black velvet edge clean (do NOT copy the misprinted word "Purple" from the reference photo). NO barcodes, NO cluttered fine print.
Strictly NO exposed film leader protruding from the canister.
Isolated centered on a solid flat pure dark background (#0D0D0F), NO shelf, NO ground cast shadow, NO text watermarks.
```

---

### 6. `lomo_turquoise` — LomoChrome Turquoise（C-41 · 核心）

* **本地参考图**：[`scratch/ref_photos/lomo_turquoise.jpg`](../scratch/ref_photos/lomo_turquoise.jpg)（官方商城正图，青蓝金属暗盒非常清晰）
* **原始来源**：<https://shop.lomography.com/us/2021-lomochrome-turquoise-35-mm-iso-100-400>
* **输出文件名**：`scratch/ai_canisters_raw/lomo_turquoise.png`

![LomoChrome Turquoise reference](../scratch/ref_photos/lomo_turquoise.jpg)

```text
Mid-century 1960s West German industrial product catalog airbrush illustration (Leitz / Agfa catalog style) of a single standalone 35mm film canister for "LomoChrome Turquoise", strictly matching the exact 20-degree slight top-down camera angle, proportions, satin-black circular steel end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, and compact left tangent C-wrap matte black velvet light-trap lip of the style anchor canister. NO cartoon black outlines, NO harsh digital glare, soft left-front studio airbrush shading with subtle vintage lithographic paper grain.
Canister label design faithfully following the attached LomoChrome Turquoise 35mm canister: rich matte turquoise-cyan body (#159FB8) with a small classic crimson-red rectangular "lomography" logo tag (#C62B2B) at upper left, crisp archival off-white sans-serif typography reading "LOMOCHROME", "Turquoise XR 100-400" across the center, and small "COLOR NEGATIVE FILM · 35MM" below. Clean black left edge without tiny cluttered text. NO barcodes.
Strictly NO exposed film leader protruding from the canister.
Isolated centered on a solid flat pure dark background (#0D0D0F), NO shelf, NO ground cast shadow, NO text watermarks.
```

---

### 7. `fuji_pro_160ns` — Fujifilm Pro 160NS（C-41 · 可选，2021 年底停产）

* **本地参考图**：[`scratch/ref_photos/fuji_pro_160ns.jpg`](../scratch/ref_photos/fuji_pro_160ns.jpg)（Analogue Wonderland 120 铝箔袋产品图；因 Pro 160NS 在 2021 年停产前仅售 120 中画幅，现实中无现代 35mm 暗盒，以下 Prompt 已按其经典紫红/白包装基因转译为 35mm 暗盒）
* **原始来源**：<https://analoguewonderland.co.uk/products/fujifilm-pro-160-ns-120-film>
* **输出文件名**：`scratch/ai_canisters_raw/fuji_pro_160ns.png`

![Fujifilm Pro 160NS reference](../scratch/ref_photos/fuji_pro_160ns.jpg)

```text
Mid-century 1960s West German industrial product catalog airbrush illustration (Leitz / Agfa catalog style) of a single standalone 35mm film canister for "Fujicolor Pro 160NS", strictly matching the exact 20-degree slight top-down camera angle, proportions, satin-black circular steel end caps with warm champagne-bronze metallic rim highlights, hollow matte black top spool core, and compact left tangent C-wrap matte black velvet light-trap lip of the style anchor canister. NO cartoon black outlines, NO harsh digital glare, soft left-front studio airbrush shading with subtle vintage lithographic paper grain.
Canister label design translated cleanly from the attached Fujicolor Pro 160NS 120 foil wrapper: deep vintage burgundy-plum top and bottom bands (#6D264A) framing a wide archival off-white center band (#ECE9E2). Clean white typography "FUJICOLOR" on the top plum band, sharp dark charcoal industrial sans-serif typography on the center white band reading "PRO / 160NS" with small "ISO 160 · C-41 · Professional", and a slim "FUJIFILM" mark along the lower band. NO barcodes, NO cluttered micro text.
Strictly NO exposed film leader protruding from the canister.
Isolated centered on a solid flat pure dark background (#0D0D0F), NO shelf, NO ground cast shadow, NO text watermarks.
```
