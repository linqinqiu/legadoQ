# v5 落地记录（2026-12-18 收口）

对位原型：`prototype-turn4-v3.html`（用户 2026-12-16 发来，1461 行）。本篇只记**已做的事实**与**待决项**，设计论证仍看同目录的 `IMPLEMENTATION-PLAN-2026-12-12.md`。

## 1. 开关与边界

- v5 是当前唯一正式外壳。`product/web/src/lib/uiVersion.ts:17` 把 URL/storage 里的旧 `v4` 统一归一到 `v5`，默认值也是 `v5`；旧 `?ui=v4` 不再回退到旧外观。
- 外观层只剩 `product/web/src/styles/ui-v5.css`（1037 行），靠 `<html data-ui="v5">` 生效。旧 `features/ai/ai.css`、`styles/ui-v4.css`、`styles/redesign.css` 已删除。
- `main.tsx:62-70` 的顺序固定为：`styles.css → sources.css → shelf.css → reader.css → glass.css → reader-v3.css → ui-v5.css → backup.css`。`ui-v5.css` 在 `main.tsx:67`。
- 阅读器仍有自己的 `?readerUi=v3|v5`（`features/reader/readerUiMode.ts`）：桌面默认 v5，窄屏默认 v3，旧 `v4` 归一为 v5。管理页看 `data-ui`，阅读器看 `data-reader-ui`，两者互不覆盖。

## 2. 令牌

沿用 `styles.css` 既有令牌，不新增（唯一增补是族内别名 `--v5-muted: var(--muted)`）。原型令牌 → 产品的对应关系见 `IMPLEMENTATION-PLAN-2026-12-12.md`「令牌映射」一节，本次未改。

## 3. 尺寸（产品实测 vs 原型换算后）

原型整窗被脚本缩放到 0.7474，比对时原型值需 ÷0.7474：

| 位置 | 原型 | 产品 v5 |
| --- | --- | --- |
| 窗口标题条 | 25.4 → 34 | 无；左栏从 y=0 开始 |
| 左栏 | 173.4 → 232 | 232；1120–1279 为 208，860–1119 为 64 |
| 导航行 | 25.4 → 34 | 34 |
| 页面头 | 38.9 → 52 | 52 |
| 目录抽屉 | 194.3 → 260 | 264（原型 260，取 264 对齐 `--col-toc`） |
| 阅读页纸 | 538 → 720 | 720 |
| 正文控件 | 24 → 32 | 32 |

## 4. 逐页落地

- **书库**：原 `redesign.css:284` 的 `.library-hero` 是 760px 居中落地页（h1 clamp 28→42px），与 v5 密度冲突。v5 改为左对齐满宽：`grid-template-columns: minmax(0,1fr)`、h1 17px/600、kicker 11px 大写、搜索条 560×34、chips 24 高。
- **书架**：tabs 30、标签页 26/12px、`shelf-card` 圆角 12 且 hover 不位移、空态虚线 12。
- **发现**：来源 select 32/12px、tabs 30、当前 tab 用 `box-shadow: 0 0 0 1px hairline`。
- **书源**：左栏 padding 10/12 + surface 底 + 右发丝线、行 min-height 40、主区 14/18。
- **订阅**：面板 14/16 + r12 发丝线、筛选 30、行 min-height 34。
- **设置**：索引栏 196、label 11px、搜索 34、`.settings-row` padding 11/14、行内按钮 28；`≥1024` 两栏，窄屏隐藏索引。实测 11 行正常渲染。
- **阅读器**（v5 走 `main.tsx:699` 的 app-main 内嵌分支，不再整屏）：标题条 52 平顶带 + `.md3-primary-btn` 专注；左侧目录**默认 docked**（`ReaderScreen.tsx` 新增 `dockedToc` 状态，首次挂载置 `['toc']`，`openPanels` 过 `isDesktopUi` → `'v5'` 时改走 `ReaderPanelId[]` 栈）；底栏单行（`.md3-bottombar` 基础样式是 `flex-direction: column`，v5 层用 `row !important` 压回单行）；笔记浮卡；章节搜索与虚拟列表沿用原组件。

## 5. 2026-12-18 收口验证

### 5.1 静态门禁与构建

- `npm.cmd --prefix product/web run check`：通过，退出码 0。
- `npm.cmd --prefix product/web run build`：通过。入口 JS `641.10 kB / gzip 195.64 kB`；全部 CSS `277.65 kB / gzip 47.69 kB`。
- `npm.cmd --prefix product/web run budget`：`PASS 6 / FAIL 0`。入口 JS `195640 / 200000 B`；全部 JS `639108 / 640000 B`（13 个 chunk）；全部 CSS `47689 / 48000 B`。
- `node product/tools/verify/architecture-check.mjs`：G1–G8 全通过；G8 `styles.css 5552 / 上限 6760`。
- `node product/tools/verify/feature-boundary-check.mjs`：3 条基线、新增 0，`PASS`。
- `npm.cmd --prefix product/web test`：`1712` 个用例，`1712 pass / 0 fail`，耗时约 62 秒。上一轮曾因 Node→git 子进程退出码 `3221225794` 失败一次，本轮未复现。
- `npm.cmd --prefix product/web run verify:dist`：`11 项通过 / 0 项失败`；`ui-shell-check.mjs` 对 `5174` 实跑 `68/68 PASS`。
- 桌面页面内重复的可见页名已收起，顶栏只保留一颗 `h1`；书库与设置补了仅读屏可见的 `.page-a11y-title`，窄屏仍有页面级标题。
- `vite.config.ts` 增加 `/healthz` 代理。此前 Vite 只代理 `/api`，启动探活会拿到 `200 text/html` 的 `index.html`，顶栏版本为空、更新日志无法标出当前版本；代理后实测返回 `application/json`。

### 5.2 页面几何（独立 Vite `5180`，测试后端 `1234`）

- 全新 Chrome profile，先跳过首次协议浮层并写入 `legado_pwa_banner_dismissed=1`。
- `library / shelf / explore / subscriptions / settings` 在 `1440×900`、`1280×800`、`1024×768` 下，文档高度均等于视口，横向溢出为 0。
- `settings` 在 `1024+` 为索引 + 内容两栏，窄屏隐藏索引；`section-kicker` 与 `settings-index-label` 实测均为 `11px`。
- `sources` 桌面为内外两层：外层 `overflow-y: hidden`，`.sources-main` 内部滚动；`390×844` 下改为文档流纵向滚动，不是横向溢出。
- 390px 下 `library / shelf / explore / subscriptions / settings` 文档宽均为 `390/390`，无横向溢出。

### 5.3 PWA 安装横幅与阅读器

- 桌面安装横幅是 fixed 浮层。修复前 `styles.css` 给 `.app-shell` 的 92px 底部 padding 会把整壳撑高；现在 `ui-v5.css:46-53` 只在横幅出现时把余量移进普通页内容，`.app-shell` 自身为 0。
- 强制插入横幅复测：`library 1024×768`、`shelf 1440×900`、`explore 1280×800`、`settings 1440×900` 的文档高度均等于视口；`settings` 内部滚动为 `1012/848`，属于预期。
- 阅读器 `1440×900`：rail `x0 y0 w232 h900`；workspace `x232 y0 w1208 h900`；topbar `x232 y0 w1208 h52`；drawer `x232 y52 w264 h792`；main `x496 y52 w944 h792`；content `x608 y52 w720 h451`；bottom `x232 y844 w1208 h56`。
- 阅读器 `390×844`：workspace `390×1346`，文档 `1346/844`，无横向溢出。控制台仍有既有正文接口 `500/502`，不属于布局问题。

### 5.4 窄屏与替换规则弹窗补强（2026-12-18 晚）

- 替换规则弹窗原来是内联样式拼布局：页头动作组不换行、规则代码两列写死 `1fr 1fr`，390px 下内容被弹窗裁掉。现在外壳 `ReplaceRulesModal.tsx:249` 挂 `replace-rules-stack` / `replace-rules-modal`，页头、动作组、筛选、列表、页脚各有稳定类名（`ReplaceRulesModal.tsx:260-457`），`styles.css:2960-3010` 负责桌面与 `≤720px` 两档；代码区不再写 `gridTemplateColumns`。
- 窄屏触控档从 `ui-v5.css:968` 起统一补到约 36px：探索/书架 tabs、搜索历史 chip、书库搜索、书架布局/分组、书源动作、设置按钮、订阅动作、备份页按钮与输入框。复选框/单选框本体保持 18×18，外层标签可点区到 36px。
- 弹窗实测（390×844）：`phone-rules client=365/365 outside=0 clipped=0 small=0`；编辑/导入弹窗各剩 3/2 个 18×18 复选框，均包在可点标签内；桌面三个弹窗 `outside=0 clipped=0`。
- 全页审计（1440×900 / 1024×768 / 390×844）：页面级横向溢出 0、`clipped=0`。手机书架 `outside=2` 是分组横向滚动轨道里的后两个分组，不是页面溢出；手机备份页小目标从 23 降到 0，书库/发现/书源/规则/设置/备份均为 0。

## 6. 风格档（2026-12-17）

同一份 DOM、同一份几何，只换「语言」。开关 `?style=` → `localStorage['legado.uiStyle']` → `minimal`（`product/web/src/lib/uiStyle.ts`），CSS 全部挂在 `html[data-ui='v5'][data-ui-style='X']` 下、只有一个属性差异所以不用 `!important`。

| 档 | 语言 | 关键手法 |
| --- | --- | --- |
| `minimal` | 简白（基线，即 v5 原样） | 8/12 圆角、发丝线、实底表面 |
| `airy` | 留白 / 编辑感 | 左栏 248、页面头 64、控件 34、圆角 6、标题条透明化、导航用左侧 2px 竖线、卡片只留底边线 |
| `glass` | 浮层 / 半透明 | 径向淡光底纹、`backdrop-filter: blur(18px)` 挂在左栏/页头/顶栏/抽屉、卡片圆角 16 + 阴影 |
| `night` | 深夜 / 升降面 | 自带一套深色中性色（挂在壳根上，避免继承 body 浅色墨）、`color` 一并钉住、卡片靠亮一级的面而非边框 |
| `mono` | 直线 / 密集 | 圆角 0、全 1px 边框、等宽字体标签、选中项反白块、控件 28 |
| `calm` | 温和 / 色块 | 画布掺 4% accent、圆角 12/18、卡片无边框只留极轻阴影、左栏淡色填充 |

夜里那档的坑记一笔：只改 `--ink` 这类变量不够 —— 壳里大量文字没有显式 `color`，靠继承从 body 拿到浅色主题的深墨，深底上就是「黑字黑底」（实测对比度 1.14）。壳根上同时钉 `color: var(--ink)` 后才回到 14.87。`product/tmp/ui-shots/contrast.mjs` 就是量这个的：六档 × 六个取样点，除这一处外全部 ≥ 4.5，`overflowX` 全为 0。

## 7. 已知偏差（都还没改）

1. 原型目录脚有「42% 进度条 + 剩余时间」，产品抽屉里**没有 footer 组件**（`features/reader` 下无 `drawer-footer`），该块无处落。
2. 目录行高产品 40px、原型 34px —— `VirtualChapterList.tsx` 的 `TOC_ROW_HEIGHT` 与点击区耦合，未动。
3. 原型默认 `data-chrome="off"`（没有底栏），产品的底栏是自己的取舍，v5 保留。
4. 皮肤 / 材质层（原型 11 套皮肤、paper/solid/md3/glass 四材质、主题工作室）本次**没接**，v5 只改几何与密度。
5. `product/tools/verify/ui-shell-check.mjs` 已改为 v5 真实结构判据：检查五层外壳、左栏六项导航、rail/页头尺寸、单一滚动容器，并继续覆盖皮肤 / 壁纸 / 更新日志 / 分章规则的行为。
6. `product/scripts/audit/css-split.mjs`、`css-split-verify.mjs` 已标记为历史迁移脚本，并移除已删除的 `features/ai/ai.css` 目标。

## 8. 工具

`product/tmp/ui-shots/` 下是这一轮的临时脚本（不进仓库）：`compare.mjs` 原型⇄产品几何差、`struct.mjs` 结构并排、`toc.mjs`/`lib.mjs`/`page.mjs`/`parts.mjs` 分区量测、`shots.mjs` 六页 + 阅读器截图，以及 2026-12-18 的 `audit-v5-final.mjs`、`probe-shelf-data.mjs`、`probe-shelf-reader.mjs`、`diagnose-overflow.mjs`、`verify-install-banner-shell.mjs`。
