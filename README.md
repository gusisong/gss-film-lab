# GSS Personal Film Lab (`Film Lab`)

面向 **3–5 年持续演进** 设计的私人云端胶片冲扫系统，服务于 Leica M10（及未来机身）与现代 M 口镜头群的旅行当日全尺寸（24MP）仿胶片成片输出。

## 核心架构

* **前端独立 PWA（`Film Lab`）**：React + TypeScript + Vite，独立 Design Tokens 视觉层与前后端 RESTful JSON 解耦；面向 iPhone 竖屏单手暗房与 iPad 横屏接触印相工作台深度打磨，接入 Tailscale Serve 自动 HTTPS。
* **本地控制面与冷备仓（`mac-server`）**：Fedora 45 老主机上运行轻量 Docker Compose（FastAPI + SQLite WAL + Alembic + ExifTool），**零本地图像算力**，仅负责 4MB 分片断点续传、真 DNG 验真去重、磁盘 20GB 水位熔断、EXIF 无损回写、`recipe.json` 归档及 Modal 通道/预算账本监控。
* **云端无状态算力面（Modal Serverless）**：通过 `RenderProvider` 抽象接口对接，内部集成 `LibRaw` 16-bit 线性解码与 `spektrafilm-rs`（`negs`）物理光谱引擎，Proxy Auth 边缘鉴权、二进制流直传、纯内存渲染并统一输出内嵌 `sRGB` ICC 的 JPEG。

## 治理文档导航

在进行任何代码开发、重构或参数修改前，请务必先阅读以下三份核心文档：

* [`docs/PRD.md`](./docs/PRD.md) — 产品需求规格、严格裁剪边界、API 契约与验收标准
* [`agent.md`](./agent.md) — AI Agent 与工程开发唯一操作手册与不可逾越红线
* [`docs/DECISIONS.md`](./docs/DECISIONS.md) — 关键架构决策记录（ADR-001 至 ADR-015）

## 阶段路线图

| 阶段 | 目标 | 状态 |
| :--- | :--- | :--- |
| **阶段 -1** | 仓库初始化、安全 `.gitignore` 与前置三份治理文档定稿 | **已完成** |
| **阶段 0** | Modal 无状态渲染镜像部署（`noahhaasis/negs`）、12 卷与 `as_shot` 白平衡定标封板 | **已完成** |
| **阶段 1** | P0 核心控制面（`backend/`）、`ModalRenderProvider`、账本熔断与暗房 PWA 联调 | **进行中**（`backend/` 与离线单测、前端暗房核心页面及 13 张 1:1 实拍复刻 35mm 暗盒资产渲染管线已完成；待真实 Modal 端到端联调与剩余 UI 收尾） |
| **阶段 2** | P1 iOS/iPadOS 原生桌面化（`Film Lab`）、Icon 定稿、热备、黄金样张与 `v1.0.0` 演练 | 待启动 |
| **阶段 3** | P2 长周期演进（UI 渐进打磨、`archived` 冷热归档、推送通知、CI、多镜头统计标定） | 规划预留 |
