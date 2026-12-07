# A3 接入 `core/session`：落点分析与施工计划

> 状态：**分析完成，未动代码** · 2026-12-08 · 依据：`product/web/src/features/reader/core/session.ts`（113 行）与 `ReaderScreen.tsx`（2,300 行）实测
> 目的：把「闲置状态机接活」这件最关键的架构改造，先落成可验收的分步计划，而不是一次性重写阅读器外壳。

## 1. 现状取证（代码级）

| 事实 | 证据 |
|---|---|
| `core/session` 是 113 行的纯 reducer，导出 8 个函数 | `session.ts:5,29,84,93,100,104,110` |
| **全仓只有 1 处 import** | `ReaderScreen.tsx:35` 只用了 `readableIndexTowards` |
| `reduceSession` / `createSession` / `canTurn` / `targetForOpen` / `nextReadableIndex` / `currentChapter` **零调用** | `grep -rn "from './core/session'" src/` 只命中 :35 |
| 有单测，且在**独立目录** `test/`（不在 `src/`） | `test/ReaderCoreSession.test.ts`（173 行、19 条）已覆盖 open/chapters/loaded/failed/jump/turn/layout、URL 认章、`normalizeTarget` 边界、`readableIndexTowards` 越界语义 |
| ~~零覆盖~~（首版结论已更正） | 首版用 `grep --include=*.test.ts src/` 判定「零测试」是**错的** —— 前端判据不放在 `src/`，由 `test/run-all.ts` 扫 `test/**` 目录执行（`npm test`，node:test + tsx，不是 vitest） |
| 外壳自己维护当前章 | `const [chapterIndex, setChapterIndex] = useState(startIndex)`（`ReaderScreen.tsx:150`） |
| 章节跳转有 4 个写入点 + 1 处外传 | 写：`:1060`（翻页/切章）、`:1212`（目录跳转）、`:1407`（首屏恢复）、`:1614`（章末提示条）；外传：`:350` 把 `setChapterIndex` 交给子 hook |
| 布局模式在 settings 里，不在 session | `settings.pageMode`（'scroll' \| 'paginate'），`session.layout` 同名但无人读写 |

**结论**：reducer 是一份**已经写好的、正确的、但没人用的规则副本**。它与外壳里散落的判断（跳过卷分组头、夹取下标、恢复目标）是同一套语义的两次实现 —— 这正是 R-03「重写丢功能」最容易发生的地方。

## 2. 状态映射

| session 字段 | 外壳对应物 | 差异 |
|---|---|---|
| `bookUrl` / `sourceId` | `currentBook.bookUrl` / `details.sourceId` | 无 |
| `chapters: ChapterRef[]` | `currentBook.chapters: Chapter[]` | `ChapterRef` 是 `{index,title,url,isVolume}` 子集，可直接派生 |
| `currentIndex` | `chapterIndex`（useState） | **双源**，目前只靠人工同步 |
| `pending: ReadingTarget \| null` | `initialLogicalPositionRef` / `pendingNoteJumpRef` | 外壳用两个 ref + 一串 effect 表达同一个「待落点」 |
| `layout` | `settings.pageMode` | **同名不同源**，session.layout 恒为 'scroll'（createSession 默认值） |
| `status: 'idle'\|'loading'\|'ready'\|'error'` | `bookLoading` + `chapterLoading` + `errorMessage` 三个独立状态 | 没有单一真源 |
| `error` | `errorMessage` | 无 |

## 3. 施工计划（三阶段，每阶段独立可回滚）

### A3-1 只读镜像 ✅（2026-12-08 完成）

实现：`product/web/src/features/reader/hooks/useSessionMirror.ts`（约 110 行）——用 `useReducer(reduceSession, createSession)` 持有 session，把外壳的四个事实（bookUrl/sourceId、chapters、chapterIndex、pageMode）按 open → chapters → jump → layout 的顺序喂进去，**不回写外壳任何状态**。

可观测：外壳把 `session.currentIndex` 渲染成 `main.reader-workspace[data-session-index]`，判据不用读 React 内部状态就能比对。

判据（三层，全部转绿）：
| 层 | 判据 | 结果 |
|---|---|---|
| 纯函数 | `test/ReaderSessionMirror.test.ts` 7 条：目录重排后 index 跟随新顺序、四个换章入口 + 布局切换后 `currentIndex` 与外壳一致、换源目录变短后夹取一致、空目录不算漂移、`mirrorMatches` 真能抓到人为漂移 | 7 pass |
| 全量单测 | `npm test` | **1,469 / 1,469 pass**（+7） |
| 真浏览器 | 判据 11：初始 / 滚动后 / 切分页后 / 分页连翻三页后，`data-session-index` 必须等于屏幕上第一个段落所在 section 的 `data-chapter-index` | **11 pass / 0 fail** |

行为不变：判据 1–10 全绿（含切模式漂移仍为 9 段，与接镜像前一致），`tsc -b` 无错，`npm run build` RC=0。

> 下一步 A3-2：把这 4 个写入点 + 把 setter 外传给子 hook 的那一处收敛成 `dispatch({type:'jump'|'turn'})`；判据 11 会从「镜像 == 外壳」自然升级为「外壳 == 模型」。


### A3-2 接管导航（4 个写入点 + `:350` 外传收敛成 1 个入口）

把 `setChapterIndex` 的 4 个写入点与 `:350` 的外传改成 `dispatch({type:'jump'\|'turn'})`，由 reducer 算出 `currentIndex`，外壳订阅。

- `readableIndexTowards` 已经与 reducer 的 `turn` 共用同一份规则（注释 `:1031` 已写明），说明这条路径**本来就该合并**；
- 验收：真浏览器 `reader-progress-check` 10 条 + 切章（章末提示条 → 下一章）、目录跳转、Home/End 三者各跑一次；
- 失败即回滚：本阶段只有一处 import 与 5 处赋值，`git revert` 干净。

### A3-3 接管 layout（pageMode 单一真源）

`settings.pageMode` 改为「session.layout 的持久化副本」：写设置时 dispatch `{type:'layout'}`，读时从 session 取。

- 风险最高的一步，因为它连到续读/锚点（A2-5 刚搬走的那簇）；
- 验收：判据 10（切模式漂移 ≤12，A4 后 ≤1）必须仍绿。

## 4. 为什么先 A3-1 而不是直接重写

`ReaderScreen` 2,300 行里，真正的复杂度不在「渲染」而在「同一语义有 2～3 份实现」（chapterIndex/pending/layout）。直接重写会把现有真浏览器判据一起推翻（10 条里 7 条依赖具体实现细节）。

用「镜像 → 接管导航 → 接管布局」三步走，每步都有可回滚点与现成判据，符合本项目「每刀可回滚、不许放宽基线」的硬约束。

## 5. 未决问题

1. `pending: ReadingTarget` 能否替代 `initialLogicalPositionRef` + `pendingNoteJumpRef` 两个 ref？需要先确认「笔记跳转」与「首屏恢复」在时序上是否真的同构（外壳把它们分开是有原因的，注释未写）。
2. `status` 三态能否合并 `bookLoading` / `chapterLoading`？章节级加载与书级加载的错误处理不同（`:1407` 一带），合并要先把错误路径列全。
3. ~~是否需要补 reducer 单测~~ —— **不需要再补**：`test/ReaderCoreSession.test.ts` 已有 19 条，覆盖了 reducer 全部分支与两处边界语义。A3-1 的单元安全带**已经存在**，可直接开工；唯一要补的是「外壳状态 ↔ session 镜像一致」的**新**断言（那是 A3-1 自己产出的判据，现有测试里没有）。
