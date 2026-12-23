# legadoQ 长期任务框架：研究、对照与建议

> 本路线图基于 2026-11-11 至 2026-11-12 的调查与决策记录。当前发布版本、已完成功能及测试状态以 `docs/STATUS.md` 和 `product/CHANGELOG.md` 为准；路线条目执行前须复核源码与版本。

> **当前基线（2026-12-21 工作树）**：版本 **0.5.0 / build 59**，`main` 已收口为单线（`56b49096`，领先 `origin/main` 22 个提交、尚未推送），HTTP 契约以 `product/app/src/main/resources/agent-api.json` 的 `count` 与 `product/docs/API-REFERENCE.md` 为准（2026-12-21 `docs:api-check` 通过）。本轮落地：数据层启动顺序——先消费待恢复标记再开日志库（`80e7eb26`）、发版前强制真浏览器全量门禁（`56b49096`）、状态页口径刷新。现状与已知缺口以 `docs/STATUS.md` 为准，用户可见交付以 `product/CHANGELOG.md` 的 Unreleased 段为准。收口过程与后续切片见 `docs/research/研究-现状汇总与下一刀-2026-12-21.md`。
>
> **历史基线（2026-11-28 工作树）**：版本为 **0.3.0 / build 56**，HTTP 契约 19 组（总条数不写死，以 `product/app/src/main/resources/agent-api.json` 的 `count` 为准；当时新增手动 WebDAV 列目录、上传和拉取，以及历史书源版本列表、预览和启用共六条 POST；2026-11-24 新增匿名反馈提交与本人查询）。C-01 RSS/Atom 无列表规则直解、C-02 `<1,2,3>` 翻页已随 0.2.39 发布；C-03 段评详情只读后端与阅读器浮层均已接入（`a86a956`，2026-11-14）：选中正文 / 正文右键 → 段评，走 `POST /api/books/reviews`；统计徽章、回复与写操作仍零执行。AI 整套已于 2026-11-17 移到 `product/experimental/ai/`，不参与编译/打包、`/api/agent` 不注册。测试与已知缺口见 `docs/STATUS.md`，用户可见交付以 `product/CHANGELOG.md` 为准。
>
> 本文后续借鉴材料和阶段建议采集于 2026-11-11 至 2026-11-12。它们是决策背景，不自动代表当前未完成项；开始工作前先核对 `product/docs/compatibility.md`、当前源码、更新日志和测试。

> **2026-11-14 整合注记**：当日完成第一阶段全仓审计（`docs/engineering/audit/` 11 份）与第二阶段 P0-4/P0-1/P0-2 整改（执行记录见 `PHASE2_PREFLIGHT_REPORT.md` §10；P0-3 schema version 未开始）。**当前执行计划权威 = `docs/engineering/audit/ROADMAP.md` + 该执行记录**，本文保留产品长期框架。第二轮外部建议已逐条取证核对（`docs/research/研究-外部建议核对-2026-11-14.md`）：大部分断言已修复/已排期，新增项仅四个——N-1 typeset 分页簇待决（接入或删，归第三阶段）、N-2 备份导出+往返判据（建议并入兼容主线）、N-3 目录与文档治理（计划在 `docs/engineering/audit/directory/08-RECOMMENDED-STRUCTURE.md`）、N-4 AI 指令同步盲区。目录资产审计另证伪了 P1-3「Dao 数字漂移」（13 个 Dao 正确，勘误已追加）。

> 文档性质：基于公开仓库与项目自有文档的客观整理，供开发决策使用。  
> 生成日期：2026-11-11  
> 对象仓库：https://github.com/linqinqiu/legadoQ  
> 借鉴仓库：https://github.com/HapeLee/legado-with-MD3  

---

## 1. 文档范围与数据来源

### 1.1 范围

- 整理 legadoQ 当前能力与边界（以项目自有文档为准）
- 对照开源阅读生态中的兼容差异（以 legadoQ `compatibility.md` 为准）
- 以 **legado-with-MD3** 公开 README / Release 描述为借鉴清单（不臆测未公开实现）
- 给出可执行的长期任务框架（分层、阶段、模块矩阵、验收纪律）

### 1.2 主要数据来源（客观、可复核）

| 来源 | 路径或地址 | 用途 |
|------|------------|------|
| legadoQ README | `https://github.com/linqinqiu/legadoQ` / `README.md` | 产品定位、功能表、安全模型、版本 |
| legadoQ 兼容说明 | `product/docs/compatibility.md` | 与上游书源语义差异的权威表 |
| legadoQ 功能说明 | `product/docs/功能说明.md` | 用户可见能力清单 |
| legadoQ 待定功能 | `product/docs/待定功能.md` | 已移出界面、边界已定的设计记录 |
| legadoQ 架构 | `docs/ARCHITECTURE.md` | 端点数、域划分、表、安全边界 |
| legadoQ Changelog | `product/CHANGELOG.md` | 近期已交付能力（如阅读记录汇总） |
| MD3 README | `https://github.com/HapeLee/legado-with-MD3` | 分支特性原文 |
| MD3 English.md | 同仓库 | 英文特性表述对照 |
| MD3 Releases | 如 3.26.12 / 3.26.13 / 3.26.25 等 | 公开「新增」条目（主题、记录、缓存管理、设置搜索等） |
| MD3 开发文档站 | `https://hapelee.github.io/legado-with-MD3/dev/` | 规则/首页模块/段评等规范入口 |

### 1.3 刻意不采用的依据

- 未在兼容文档或源码 grep 中证实的「上游某文件某行」细节（除非项目自己已写入 compatibility.md）
- 对 MD3 内部未公开模块的猜测
- 无版本号、无公开描述的「社区传说功能」

---

## 2. legadoQ 客观现状摘要

### 2.1 产品定位（README；基于 2026-11-11 文档快照）

- **本地小说 / 漫画阅读服务**
- 技术栈：Kotlin + Ktor 后端、SQLite、内置 Web UI（React）
- 默认监听：`127.0.0.1:1234`
- 数据只在本机；不内置任何书源、订阅源或作品内容
- 写作时版本示例：**0.2.38**（当前版本以运行时 `/healthz` 为准）
- 许可：根目录 MIT；`product/` 为 GPL-3.0

### 2.2 功能面（README 功能表，基于 2026-11-11 快照）

| 功能面 | 能力（文档原文归纳） |
|--------|----------------------|
| 书架 | 增删、分组、拖动排序、阅读进度、批量操作 |
| 阅读 | TXT / EPUB；滚动与分页；字号/行距/字体/配色/简繁；目录；划线笔记；阅读记录 |
| 搜索 | 多书源并发；WebSocket 流式；可中途停止 |
| 发现 | 按书源 exploreUrl 分栏浏览 |
| 书源 | JSON 文本/文件/URL 导入；编辑；逐阶段调试；体检；分组与排序；书源订阅 |
| 登录与凭据 | Cookie 管理、登录动作、内置浏览器完成登录 |
| 离线缓存 | 服务端按章节缓存；浏览器 IndexedDB |
| 分章规则 | 内置 TXT 分章；可新建编辑；按文件自动匹配 |
| 净化规则 | 增删改、导入导出、预览 |
| 图片与媒体 | 漫画逐图、音频、视频、文件直链 |
| 朗读 | Edge TTS、自定义 HTTP 音频、浏览器语音；跨章连播、定时 |
| RSS | 订阅源与文章读取 |
| 备份 | Legado 备份包导入与导出 |
| 系统 | 服务端口、运行日志等 |
| PWA | 可安装到桌面，支持离线壳 |

### 2.3 架构客观数字（2026-11-13 核验）

| 项 | 数值或描述 | 备注 |
|----|------------|------|
| HTTP 端点 | **165** 条 | 19 组；2026-11-13 `docs:api-check` 实测；以契约和 `/api/catalog` 为准 |
| 路由组织 | Routes 装配点 + 多域 `*Routes.kt` | 领域含 source、rules、content、localbook、cache、tts、backup、subscription、ai、ops、reading 等 |
| 数据库 | SQLite WAL；代码建表约 **20** 张 | 书源、书架、进度、笔记、缓存、规则、订阅、日志等 |
| 安全 | 默认仅回环；写操作要求同源 Origin；出站拒内网/保留地址 | 无账号无 token；`LEGADO_HOST=0.0.0.0` 等于把写权限交给局域网 |
| 前端 | React 19 + Vite；构建进 jar | PWA / 静态 SPA |

### 2.4 书源语法支持度（compatibility.md 表格摘要）

**支持（文档标明支持）：**  
CSS（Jsoup）、XPath（`@xpath:`）、JSONPath / `@Json:`、`||` 备选、`<js>` / `@js:`（Rhino，允许顶层 return）、`{{…}}` 表达式、`:正则` 列表与 `$1`、comment 脚本、Packages/JavaImporter 白名单、java.ajax / ajaxAll / cache / cookie / jsLib、imageDecode、媒体类型 1–4、登录多入口等。

**已知兼容边界（按当前 `product/docs/compatibility.md`）：**

| 项 | 文档结论 |
|----|----------|
| 分页占位 `<1,2,3>` | **已支持**，与 `{{page}}` 等形式共存；具体语义见兼容说明 §4.1 |
| 标准 RSS/Atom 且未写 `ruleArticles` | **已支持**标准 feed 直解；非标准 feed 需显式规则 |
| `ruleReview` 段评 | **部分支持**：详情列表有只读后端实现；统计、回复、互动及阅读器 UI 接入情况按兼容说明复核 |
| `webView: true` / 依赖 WebView 过挑战 | 不提供服务端 Android WebView；体检标记 `needs_webview` |

**登录：** 文档写明五条路（填表 / 内置反代浏览器 / 真浏览器 / 粘贴 Cookie / 书签回传），与上游单一 WebView 登录不同。

**备份加解密：** 文档写明按上游 BackupAES 口径（AES/ECB/PKCS5Padding，密钥派生方式与上游一致）。

### 2.5 已发布的体验层变更（Changelog）

以下摘自 `product/CHANGELOG.md` 已发布条目（非规划）：

- 2026-11-13 / 0.2.42：正文加载失败时提供换源或返回书架入口（阅读）
- 2026-11-12 / 0.2.40：阅读配色跟随封面与壁纸；书源缺失时给出换源路径；AI 设置分区调整
- 2026-11-12 / 0.2.39：RSS/Atom 无列表规则时直解标准 feed；撤销分页占位误报
- 阅读记录：汇总卡片、按书统计、最近 30/90/365 天窗口（0.2.37）
- 书架默认只铺前 120 本 + 加载更多（0.2.37）
- 书签接回界面；与划线共用笔记表；按章+段落跳转（0.2.22，待定功能中已标记落地）
- 漫画双页对开、读到第几张记忆（0.2.27）
- AI：模型连接、技能、提示词、MCP 外部工具、按任务选模型等（多版本；2026-11-17 已移出构建，见 `product/experimental/ai/`）
- 运行诊断、书源无规则标记、Windows 免安装包等

---

## 3. 借鉴对象：legado-with-MD3 公开特性

### 3.1 项目定位（README 原文归纳）

- 基于开源阅读（Legado）的 **Material Design 3** 风格重构版本
- UI 重绘 + 多项分支独有功能
- 逐步从传统 View 迁移至 Jetpack Compose
- Stars 量级：公开页约 **6.9k–7k**（随时间变化，以 GitHub 实时为准）

### 3.2 分支特性（README「相比于官方版本」列表）

| 序号 | 公开描述 |
|------|----------|
| 1 | 全新 Material Design 3 设计界面；预测性返回手势；共享元素动画 |
| 2 | 更加个性化的阅读界面与菜单配置 |
| 3 | 详尽的阅读记录；**时间轴**与**章节维度**统计 |
| 4 | 更健全的**漫画阅读**、**有声书**与**发现**界面体验 |
| 5 | 更多书架布局选择；针对**平板端**的界面优化 |
| 6 | 书籍备注；**智能伴生分组**（自动归类已读/未读）；手柄上下翻页 |

### 3.3 Release 中可核对的相关「新增」方向（示例，非全量）

来自公开 Release 说明（如 3.26.12、3.26.13 等页面可见条目）：

- MD3 主题管理与分享系统
- 阅读记录展览、成就卡片、书籍详情阅读历史
- 缓存管理界面；下载线程调整
- 设置项搜索与定位
- 换源界面多选分组/书源、源编辑
- 发现页更多样式；主页模块可配置（另有 homepageModules 规范文档）
- 段评相关（如弹窗高度）；漫画导出图片文件夹/CBZ（较新 Release）
- AI 对话基础、章节总结等（分支后续版本）

**借鉴约束：** 仅将上述**已写在 README/Release 的能力名与体验目标**映射到 legadoQ 的 Web/服务架构；不引入 Android/Compose 实现栈。

---

## 4. 历史差距与优先级台账（2026-11-12）

本章保留原建议与当时的证据，不作为当前缺口清单。执行任何条目前，先核对顶部当前基线、`docs/STATUS.md`、`product/CHANGELOG.md` 与 `product/docs/compatibility.md`。

### 4.1 兼容内核切片记录

| ID | 差距 | legadoQ 现状 | 建议目标态 | 主要落点 |
|----|------|--------------|------------|----------|
| C-01 | 标准 RSS/Atom 无列表规则 | ✅ 已收口（0.2.39）：标准 feed 无规则直解列目 | 标准 feed 可直解列目 | subscription + Web RSS |
| C-02 | URL 分页 `<1,2,3>` | ✅ 已收口（0.2.39）：与上游语义一致，撤销误导告警 | 与上游语义兼容（可与 `{{page}}` 共存） | rules/RuleRunner |
| C-03 | ruleReview 段评 | ✅ 详情层只读后端 + 阅读器段评浮层均已落地（`a86a956` 2026-11-14，`ChapterReviewsDialog.tsx` + 划词/右键入口 + `POST /api/books/reviews`）；统计徽章、回复层、写操作仍零执行 | 只读展示目标态已达成；写操作仍不纳入主线 | rules + reading + Web |
| C-04 | WebView 依赖源 | 2026-11-12：按 `needs_webview` 分档 | 当时建议：保持明确分档；外部引擎属扩展层候选 | source 体检 |
| C-05 | 宿主 API / 规则字段执行缺口 | 🔶 `java.t2s`/`s2t`、`globalThis.environment`、`ruleToc.formatJs` 与 `concurrentRate` 已实现（后者 2026-12-01 起每源固定窗口限速，见 `rules/SourceConcurrentRate.kt`）；`preUpdateJs` 36 / `webJs` 8 条仍只告警不执行（2026-11-13 快照计数） | 保留明确告警；`preUpdateJs` 先核意图，`webJs` 受无 WebView 架构限制 | `rules/JsSandbox` + `rules/RuleRunner` |

### 4.2 当时提出的主路径与体验建议（2026-11-12 历史快照）

> 本表是调研时的候选差距，不是当前 backlog。阅读记录时间轴已在 0.2.37 发布，封面配色已在 0.2.40 发布；其它条目须逐项对照当前源码与 `product/CHANGELOG.md`，不要据此直接排期。

以下均为 2026-11-12 的对照建议，不表示功能缺失。逐项执行前需按当前 UI、API、测试及 `product/CHANGELOG.md` 复核。

| 主题 | legadoQ 已有客观基础 | MD3 公开可借鉴点 | 建议 |
|------|----------------------|------------------|------|
| 阅读记录 | 汇总卡片、按书、时间窗口 | 时间轴、章节维度、展览/历史 | 在现有 reading_log 上扩展查询与 UI，不重做进度模型 |
| 书架布局 | 卡片 + 分组 + 前 120 加载更多 | 多布局、平板优化、管理入口 | Web 增加列表/网格/紧凑；宽屏分栏 |
| 书籍备注 | 划线/笔记/书签 | 书籍备注 | 书级备注字段与详情展示（与段落笔记区分） |
| 智能分组 | 手工分组、已读完标记 | 已读/未读等伴生分组 | 虚拟/规则分组，可关，不覆盖用户组 |
| 缓存管理 | 整书缓存状态机、失败中止 | 缓存管理界面 | 占用、清理、暂停/恢复入口 |
| 主题 | 七套预设 + 自定义皮肤 | 主题管理与分享 | 导入/导出；是否进备份包需单独产品决策 |
| 发现/漫画 | 分栏发现、漫画双页与记忆 | 发现样式、漫画体验增强 | 样式与导出等作为体验层，不阻塞兼容层 |
| 设置 | 四分区 + 搜索 | 设置项搜索与定位 | 保持并强化，不新增顶级设置岛 |
| 换源 | 已有换源 | 多选源/分组、编辑入口 | 进度保持策略与失败说明写清 |

### 4.3 明确不纳入主线的项（客观冲突或形态不符）

| 项 | 原因 |
|----|------|
| Jetpack Compose / Android UI 迁移 | legadoQ 形态为本地服务 + Web UI |
| 默认内置 WebView 内核 | 与纯 JVM + 安全边界及 compatibility 结论冲突 |
| 内置书源或内容 | README 边界禁止 |
| MD3 comic 包本地 OCR/擦字等 | 依赖 Android 侧运行时与分包策略；无对等客观基础 |
| 完整段评发帖社区 | 超出「只读展示」最小目标；依赖 C-03 之后再评估 |

### 4.4 六大源仓库借鉴映射（2026-11-12 历史评估）

> 这六个仓库是借鉴仓 HapeLee/legado-with-MD3 的 README 致谢清单；本节往源头再挖一层。
> **硬约束**：legadoQ 是 Web 栈（React/Vite + Kotlin/Ktor），非 Android/Compose——
> 移植的是**算法思想与 UX 范式**，不是 Compose/View 代码。研究经隔离子代理核实源码级细节。
> **本表是借鉴映射，不是官方兼容清单**：官方兼容只以 `LegadoTeam/legado` 为准（固定提交见 `product/docs/compatibility.md` §1.1）；Sigma/MD3 等分支能力按独立扩展评估。

| 仓库 | 提供什么 | Web 可移植性 / 落点 | 优先级·状态 |
|------|----------|---------------------|-------------|
| **LegadoTeam/legado**（来源署名 `gedoor/legado`） | 书源鼻祖：规则方言（@css:/@json:/@XPath:/@js:、&&\|\|%%、@put/@get、{{}}、##净化）、UrlOption、java.* 桥、nextTocUrl/nextContentUrl 翻页、ruleReview 段评、loginCheckJs/coverDecodeJs/jsLib；翻页/缓存/换源/简繁 UX | 唯一 Android 语义基线（固定 `330e606`）；C-01/C-02 已交付，C-03 详情只读 API 与阅读器段评浮层均已交付。⚠️原仓 `gedoor/legado` 因侵权案已清空仅存公告，仅保留来源署名 | 持续对齐基线；具体缺口以兼容台账为准 |
| **Luoyacheng/legado-E**（阅读Sigma） | ⚠️**兼容增量**：`[newpage]` 正文分页、副文规则、`@webjs:`、eventListener+customButton、`java.refreshBookInfo/refreshBookToc/refreshContent/reLoginView/showBrowser`(半屏段评)`/showPhoto`、`chapter.update()`、`cache.get(onlyDisk)`、并发 skipRateLimit、登录检查规则、简介 HTML/MD/button、图片 click 键 | 书源会用、服务端不支持即报错。需逐项核实我们 JsSandbox 已支持哪些，再定缺口 | **兼容 backlog 待评估**（C-05+ 候选，先评估再决定是否插队 S0） |
| **komikku-app/komikku** | 漫画阅读器 UX：隐藏分类、批量收藏/多条目合并/范围选择迁移、**封面自动取色主题**、宽幅封面、更新错误屏+条目迁移、智能更新预览、更新分组、保存搜索芯片、源推荐 Feed；阅读器 tap zones（L形/电纸书/边缘）、webtoon 长条、宽页分割、双击缩放、跳过已读 | Compose 控件不可移植，取 UX 范式。tap zones 我们已有（`reader/interaction/tapZones`） | L2/L3 UX backlog |
| **FoedusProgramme/Gramophone** | 封面取色：确证**非 Palette API**，而是 Material `DynamicColorsOptions.setContentBasedSource(封面bitmap)` + `ColorUtils` HSL 派生背景/抬升/弱对比色，播放页 300ms 换色 | Web 等价：Canvas `getImageData` 量化选种子 + CSS transition。落点：阅读器/书详封面动态主题 | 封面主题链·组件①（S2 候选） |
| **jordond/MaterialKolor** | Material Color Utilities 的 KMP 移植：种子色→HCT→6 组 tonal palette→亮/暗 scheme（默认 TonalSpot，可调 contrast） | 官方 JS 移植 `@material/material-color-utilities`：`themeFromImage`/`themeFromSourceColor`/`applyTheme` 直接写 `--md-sys-color-*`，与我们现有 M3 令牌无缝对接 | 封面主题链·组件②（S2 候选） |
| **Calvin-LL/Reorderable** | 拖动排序：长按/即拖 handle、`onMove(from,to)`、`animateItem` 让位动画、边缘变速自动滚动、稳定 key | ✅**已有等价实现** `lib/dragSort.ts`（长按 250ms/移动阈值/边缘滚动/指针落点，书架与书源共用）；仅可选补让位动画 | 已对齐，勿重造 |

**当时综合判断（2026-11-12）**：Gramophone + MaterialKolor 合成「**书封面 → 种子色 → M3 动态主题**」链，
官方 `themeFromImage` + `applyTheme` 一个库即覆盖两者能力，且 komikku 也印证此范式。
落点齐全（7 套 theme-* 令牌 + `WallpaperLayer` + per-book `themeColor`）。注意：远程封面需 CORS（复用现有封面代理）、
量化前缩图、按书缓存。**当时排为 S2 候选**。书籍封面主题能力已在 0.2.40 发布；其余方案仅作历史背景，当前状态以源码为准。

---

### 4.5 前端设计内核记录（2026-11-12）

> 依据：`docs/research/研究-十二仓借鉴-2026-11-12.md`（12 仓证据台账，[核实] 58 条）。本节只记**已实现**的部分。

| 借鉴源 | 落成了什么 | 判据 |
|---|---|---|
| Gramophone（封面取色）+ MaterialKolor（seed→scheme）+ komikku（阅读器按封面换色） | `web/src/ui/color/`：封面像素 → seed → 38 个 M3 角色 → **翻译回现有 16 个皮肤令牌**；阅读时按当前书的封面生成 `html.theme-dynamic` 覆盖层，关书回皮肤 | `DesignColorScheme` (11) / `DesignColorSeed` (9) / `DesignKernelTheme` (9) |
| mochi-compose（软、弹、跟手）+ COUI / miuix（跟手动效参数） | `web/src/ui/motion/spring.ts`：五档弹簧解析解 → CSS `linear()`；`styles.css` 留同名 cubic-bezier 兜底 + `prefers-reduced-motion` 全局降级 | `DesignMotionSpring` (13) |
| AndroidLiquidGlass | `web/src/ui/material/`：两层 blur + 混色 + 轮廓光；无 `backdrop-filter` 与「减少透明度」降级为不透明面 | `DesignGlassMaterial` (12) |
| Calvin-LL/Reorderable | 已有等价实现（`lib/dragSort.ts`），本轮只把曲线换成可复用弹簧令牌 | — |

**明确未做**（写在这里避免被当成"顺带完成"）：玻璃材质尚未挂到任何真实浮层上（只有库与 CSS 就位）；
书架多布局、虚拟分组、主题导入导出仍是 S2 backlog；rimvoid 的阅读页面模板只在研究文档里，
未动 `features/reader/`。

## 5. 长期任务框架（结构性）

### 5.1 四层结构

```
L0  兼容内核层   书源/规则/RSS/分页/段评     → 决定「能不能用」
L1  阅读主路径层 书架/阅读器/记录/换源/缓存   → 决定「好不好用」
L2  体验与布局层 主题/布局/发现/漫画/备注/分组 → 借鉴 MD3 的主战场（Web）
L3  扩展与工程层 AI/可选引擎/同步/门禁/文档   → 差异化与可维护
```

**依赖规则：** L2/L3 不得绕过 L0 的兼容结论；L3 不得破坏默认回环与同源写门。

### 5.2 阶段（2026-11-12 历史阶段框架；完成定义用客观产物，不绑死日历）

> 阶段表保留原决策记录。S0 的 C-01/C-02 已完成，C-03 后端已实现、UI 尚缺；S1 的阅读记录时间轴已于 0.2.37 发布。其余工作项须先复核现状，再决定是否继续、重排或关闭。

| 阶段 | 层级 | 主题 | 完成定义（可检查） |
|------|------|------|-------------------|
| S0 | L0 | C-01、C-02、C-03 | C-01/C-02/C-03 只读展示目标态均已完成；C-03 段评详情只读 API、规则执行与阅读器浮层均已支持，写操作不在范围内 |
| S1 | L1 | 阅读记录时间轴+章节维、缓存管理、换源说明 | 时间轴已在 0.2.37 发布；其余条目执行前复核 |
| S2 | L2 | 书架多布局、主题导入导出、书级备注、虚拟分组 | 窄屏/宽屏各一套验收 |
| S3 | L2+L1 | 发现样式、漫画体验收口、设置搜索强化 | 不新增顶级主导航 |
| S4 | L3 | 可选外部引擎、WebDAV（配置/进度）、AI 阅读快捷动作 | 默关或显式配置 |
| 持续 | 工程 | API 契约、备份双向抽检、诊断指标、兼容表同步 | 发版清单可勾选 |

### 5.3 模块 × 层级矩阵

| 域 | L0 | L1 | L2 | L3 |
|----|----|----|----|-----|
| rules | 分页、段评执行 | — | — | — |
| source | 体检分档 | 换源协作 | — | 外部引擎适配 |
| subscription | RSS 直解 | — | 订阅/发现数据 | — |
| reading | 段评展示数据 | 记录/进度/笔记 | 备注、菜单配置 | AI 快捷 |
| cache | — | 生命周期/清理 | — | — |
| shelf | — | 换源后状态 | 布局、虚拟分组 | — |
| tts | — | 连播/定时体验 | — | httpTTS 文档对齐 |
| backup | — | 字段不丢 | 主题是否入包（决策） | WebDAV |
| ai（experimental，未参与构建） | — | — | — | 恢复前先定内网政策 |
| web | 各入口 | 记录页/缓存页 | 主题/布局/发现 | 开关与设置 |
| docs/工程 | compatibility | 功能说明 | ROADMAP（可选） | 门禁与 sessions |

### 5.4 垂直切片模板（每个任务卡必填）

1. 用户故事（一句话）  
2. 数据：新列/新表或仅用现有表  
3. API：是否变更 `/api/catalog` 契约  
4. UI 入口  
5. 与 MD3 公开描述的对应句（若有）  
6. 验收步骤 + 回滚方式（开关或配置）  
7. 文档：compatibility / 功能说明 / Changelog 何者必改  

### 5.5 工程纪律（与现有仓库实践对齐）

| 纪律 | 客观依据 |
|------|----------|
| 兼容差异以 compatibility.md 为唯一台账 | 项目自有文档定位 |
| 增 API 须源码与契约双改 | ApiCatalog / ARCHITECTURE 门禁描述 |
| Changelog 只写用户可见；顺序 新增→变更→修复→移除 | product/CHANGELOG 约定 |
| 默认安全模型不放宽 | README 安全模型 |
| 借鉴可追溯 | 建议在 Changelog 或 docs 标注「对齐 MD3 公开特性：…」 |

### 5.6 Web 信息架构（建议长期固定）

```
主导航：书架 | 书库(搜索) | 发现 | 订阅
次级：书源管理 | 阅读记录 | 设置 | 关于
阅读器：独立壳（全屏）
设置分区：阅读 | 外观 | 数据与凭据 | 服务与接入
```

L2 新能力只挂入上述分区，避免再增加顶级设置岛。

---

## 6. 建议的近期唯一主线（2026-11-12 历史记录）

当时在框架依赖下，**优先推进 S0**：

1. **C-01** 标准 RSS/Atom 无 `ruleArticles` 时直解列目  
2. **C-02** URL 分页占位 `<1,2,3>` 与现有 `{{page}}` 共存  
3. **C-03** `ruleReview` 段评只读展示  

RSS/Atom 直解与 `<1,2,3>` 分页随 0.2.39 发布；段评详情只读规则、API 与阅读器浮层（`a86a956` 2026-11-14）均已实现，S0 的只读展示目标态已完成（写操作不在范围内）。阅读记录时间轴于 0.2.37 发布。此节保留当时的建议顺序，不代表当前待办；当前优先级应从 `docs/STATUS.md`、`product/docs/compatibility.md` 与最新 Changelog 重新确定。

---

## 7. 总结

| 维度 | 结论（有文档支撑） |
|------|-------------------|
| legadoQ 定位 | 本地优先、书源规则兼容、无内置内容的本机阅读服务；架构与门禁已较完整 |
| 最大客观短板 | 以当前 `product/docs/compatibility.md` 为准：段评只读详情层与阅读器浮层已交付，仍缺统计徽章、回复与写操作；以及 WebView 源诚实分档 |
| MD3 最值得借的公开点 | 阅读记录多维度、书架多布局与平板友好、书籍备注、智能伴生分组、主题管理分享、缓存管理、设置搜索 |
| 不应借的 | Android/Compose 栈、默认 WebView、comic 本地推理包、内容与书源内置 |
| 长期方法 | L0→L1→L2→L3 分层；垂直切片；兼容表与契约同步；完成定义可检查 |

---

## 8. 附录：关键链接

- legadoQ：https://github.com/linqinqiu/legadoQ  
- legadoQ compatibility：仓库内 `product/docs/compatibility.md`  
- legadoQ 功能说明：仓库内 `product/docs/功能说明.md`  
- legado-with-MD3：https://github.com/HapeLee/legado-with-MD3  
- MD3 开发文档：https://hapelee.github.io/legado-with-MD3/dev/  

---

*本文件仅整理公开与项目自有客观信息及据此推导的任务结构；实现细节以各仓库当前源码与发版为准。*
