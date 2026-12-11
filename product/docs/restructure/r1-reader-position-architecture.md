# R1 阅读位置体系重构设计（章节级 PositionRegistry）

> **状态：设计定稿，本文不改任何代码。** 后续每个提交按 §8 的六刀执行，每刀单独验收、单独回滚。
>
> 取证基线：HEAD `142598a`（2026-12-10 09:21）**＋ 工作树未提交改动**。本文所引行号取自该基线，
> 工作树里 `content/restorePosition.ts`、`content/selectionDraft.ts` 两个新模块尚未提交（`git status` 可见），
> 因此 §7 的「现状」列标注了它们的实际状态；若这两个文件被落定或改写，行号需重核。
>
> 口径：本文只描述**已由源码直接确认**的缺陷与设计；「需浏览器回归才能定性」的条目单列 §11，
> 不写成已确认结论。全员路径以仓库根为基准。
>
> 相关文档：[facts.md](./facts.md)（实测事实源）· [frontend-host.md](./frontend-host.md)（前端宿主拆分）·
> [../../../docs/ARCHITECTURE.md](../../../docs/ARCHITECTURE.md)（现行全景）

---

## 1. 结论摘要

R1 要建立的是**「阅读位置只认语义坐标」**这一条不变量，而不是修一个函数。具体三条：

1. **一个阅读位置 = 章节身份 + 章内字符坐标 + 该章正文的校验值**，三者必须来自同一章。
   今天的缺陷全部是「章节身份取自 DOM，字符坐标和校验值取自锚点章」这一条错配的不同表现。
2. **`chapterUrl` 是章节身份，`chapterIndex` 只是当前目录中的序号。** 目录刷新会重排下标，
   位置不能跟着变成另一章的位置。
3. **布局可以随时重算，语义位置不能因此改变。** 页码、`scrollY`、`scrollPosition` 都是布局态；
   字号、窗口宽度、单栏/双栏、滚动↔分页，最终都走同一条「语义位置 → 新布局落点」的换算。

`LogicalPosition` 的类型不用推翻（`content/logicalPosition.ts:26`），要换掉的是它**只有一份**
这件事（`ReaderScreen.tsx:550` 的 `logicalMetaRef`）。

---

## 2. 现状：位置体系实际长什么样

### 2.1 三个位置采集入口，语义各不相同

| 入口 | 位置 | 采集范围 | 返回的章节身份 |
|---|---|---|---|
| `readLogicalPosition(chapter)` | `ReaderScreen.tsx:677` | 只扫**传入那一章**的 section | 调用方给的章，可信 |
| `readViewportPosition()` | `ReaderScreen.tsx:749` | 扫**窗口内所有** `section[data-chapter-index]` | 取实际相交段的章，可信 |
| `pageStartsRef`（分页测量时写入） | `usePaginationMeasurement.ts:148-160` | 扫**窗口内所有** section | 取每页首段所属章，可信 |

三个入口对「章节身份」的判断都已经对了——`findViewportAnchor()` 返回 `chapterIndex`，
分页测量也记了 `sectionChapter`。**错的是它们回头取字符坐标时，一致地用了同一个 `logicalMetaRef`。**

### 2.2 `logicalMetaRef` 的作用域

`ReaderScreen.tsx:533-551`：

```ts
const paragraphStarts = useMemo(() => {
  if (!content) return []
  const starts: number[] = []
  let running = 0
  for (const line of splitParagraphs(content)) {
    starts.push(running)
    running += line.length + 1
  }
  return starts
}, [content])

const logicalMetaRef = useRef({ starts: paragraphStarts, checksum: positionChecksum })
logicalMetaRef.current = { starts: paragraphStarts, checksum: positionChecksum }
```

注释写得很清楚（`:537`）：「每一段在**本章**原文里的起始字符偏移」。它本身没有错——
错在分页窗口里 `head/current/tail` 三章共享同一条 DOM 轨道（`ReaderBody.tsx` 把它们放进同一列容器），
而三章的段落索引**都从 0 开始**。

### 2.3 数据流

```text
正文 DOM（head / current / tail 三章，段落下标各自从 0 开始）
   ↓ data-chapter-index + data-paragraph-index          ← 章节身份在这层是对的
[位置采集]  readViewportPosition / pageStarts / readLogicalPosition
   ↓ 反查 logicalMetaRef.current.starts[paragraphIndex]  ← 坐标系在这层错配
LogicalPosition { charOffset, paragraphAnchor, positionChecksum }
   ↓
[位置恢复]  initialLogicalPositionRef / pendingModePositionRef / scrollToLogicalPosition
   ↓ offsetToParagraph(meta.starts, charOffset)          ← 回退路径同一个错配
页码 / scrollY / 进度快照
```

---

## 3. 已由源码确认的缺陷（P0）

以下每一条都在当前基线上逐行核对过，可按 `文件:行号` 复查。

### A. 视口位置采集：锚点章的段落下标，锚点章的表

`ReaderScreen.tsx:775-780`：

```ts
return {
  chapterIndex: anchorBox.chapterIndex,
  charOffset: meta.starts[anchorBox.paragraphIndex] ?? 0,
  paragraphAnchor: paragraphAnchor(anchorBox.paragraphIndex),
  positionChecksum: meta.checksum,
}
```

`anchorBox.chapterIndex` 可以属于上一章或下一章，`meta` 永远来自当前章。第二章 100 段、
第三章 300 段时，锚点落在第三章第 50 段，得到的是 `charOffset = 当前章.starts[50]`——
**章节索引对、字符位置和校验值是另一章的**。

影响：分页↔滚动切换的落点、窗口尺寸恢复、字号恢复、跨章阅读位置跳转、进度恢复全部受影响。

### B. 分页页首表：`sectionChapter` 动态，偏移表固定

`usePaginationMeasurement.ts:159`：

```ts
pageStarts.set(page, { chapterIndex: sectionChapter, charOffset: logicalMetaRef.current.starts[paragraph] ?? 0 })
```

同一循环里 `sectionChapter` 来自 `section.dataset.chapterIndex`（`:150`），是逐 section 变化的；
`logicalMetaRef.current.starts[paragraph]` 却恒为锚点章的表。`pageStartsRef` 因此是「章号正确、
偏移错误」的混合表，后续所有依赖它的路径（模式切换、按页续读、宽度 anchor）都被污染。

同文件 `:177`、`:183` 的 resize 分支同样拿 `logicalMetaRef.current.checksum` 当目标章的校验值。

### C. 模式切换：用当前章的表给另一章生成锚点

`hooks/useReaderModeRestore.ts:119-124`：

```ts
pendingModePositionRef.current = pageStart
  ? {
    chapterIndex: pageStart.chapterIndex,
    charOffset: pageStart.charOffset,
    paragraphAnchor: paragraphAnchor(offsetToParagraph(logicalMetaRef.current.starts, pageStart.charOffset).index),
    positionChecksum: logicalMetaRef.current.checksum,
  }
  : fallback
```

`pageStart.chapterIndex` 是目标章，`offsetToParagraph(...)` 和 `checksum` 是锚点章。
这使缺陷从「采集」一路进入「恢复」，并且**恰好是分页→滚动这条用户最常走的路径**。

### D. 位置恢复的回退分支：找对了 section，算错了偏移

`ReaderScreen.tsx:784` `scrollToLogicalPosition()`：section 已按 `data-chapter-index` 正确定位，
但当 `paragraphAnchor` 解析失败、走字符偏移回退时：

```ts
const { index, within } = offsetToParagraph(meta.starts, position.charOffset)
```

`meta` 仍是锚点章。**只修 A/B/C 而不动这里，旧问题会从回退路径复现**——这是本文强调
「采集与恢复必须同一刀」的原因。

### E. 笔记选区：所属章正确，坐标系仍是锚点章（半条）

外部评审把这写成「先算偏移、后定章」，**这个描述已过时**：`useReaderNotes.ts:93` 已经先取
`ownerIndex`，算术也已抽成纯函数（`content/selectionDraft.ts`，2026-12-09 的 A5-2）。

但缺陷的另一半还在。`content/selectionDraft.ts:61-71`：

```ts
const start = (context.paragraphStarts[startIndex] ?? 0) + offsetWithin(...)
const end = (context.paragraphStarts[endIndex] ?? 0) + offsetWithin(...)
```

`context.paragraphStarts` 是**锚点章**的表，而 `:67/:71` 写入的 `chapterUrl`/`chapterIndex` 取自
`startP.closest('[data-chapter-index]')` 判出的**所属章**。结论：章节身份对，字符偏移可能来自另一章。
目前没有拒绝跨章选区，所以「在连续滚动里选下一章的一段」就能触发。

### F. 笔记重锚与高亮按 `chapterIndex`

`notes/reanchor.ts:111` `if (note.chapterIndex !== chapterIndex) return note`；
`NoteHighlights.tsx:20` `note.chapterIndex === ownerIndex`。
目录刷新后 `chapterUrl` 不变、下标后移，笔记仍存在于库里却不再重锚/高亮。

### G. TTS 分页模式取「第一个 section」

`tts/useReaderTts.ts:279-280`：分页与滚动两个选择器都用 `:first-of-type` 取首章。
分页窗口含 `flowHead`/`flowTail` 时，首个 section 未必是正在朗读的章。

### H. 异步跳转等的是 `chapterIndex`

`useReaderPositionJump.ts:116` `if (chapter.index !== pending.chapterIndex) return`。
目录重排后 URL 不变、下标变化，待执行跳转可能永远等不到匹配。

### I. 进度快照的章节身份与位置可能不同源

`ReaderScreen.tsx:826-841`：

```ts
return {
  chapterUrl: current.chapter.url,
  chapterIndex: current.chapter.index,
  scrollPosition: clampScrollPosition(current.position),
  position: readLogicalPosition(current.chapter) ?? undefined,
}
```

章节身份取 `currentRef`（会话锚点章），位置取 `readLogicalPosition(current.chapter)`（只扫该章）。
两者**自洽**，但与「用户此刻实际看到第一段所属的章」不一定是同一章；且跨章推进时
`findFirstIntersectingParagraphIndex()` 无相交段落会返回 0，可能把旧章保存成 `p0`。
这条**需要用浏览器回归定性**（见 §11），本文不写成已确认结论。

---

## 4. 目标模型

新增 `product/web/src/features/reader/content/positionRegistry.ts`。不复用、不改写
`logicalPosition.ts` 的既有算法（`buildParagraphStarts` / `checksumText` / `offsetToParagraph` /
`paragraphAnchor`），只在其上建注册表。

```ts
import type { LogicalPosition } from './logicalPosition'

export type ChapterPositionMeta = {
  chapterUrl: string          // 章节身份（稳定）
  chapterIndex: number        // 当前目录中的序号（会变，仅用于 DOM/UI）
  starts: readonly number[]   // 章内每段起始字符偏移
  checksum: string            // 该章正文校验值（沿用现有 checksumText 输入语义）
  paragraphCount: number
  textLength: number
}

export type ReaderPositionTarget = LogicalPosition & {
  chapterUrl: string
  chapterIndex: number
  registryRevision: number    // 命中时的注册表版本，恢复前用于发现失效
}

export type PositionRegistry = {
  bookKey: string             // `${sourceId}::${bookUrl}`
  revision: number
  byChapterUrl: ReadonlyMap<string, ChapterPositionMeta>
}
```

设计约束（每条都有对应反面）：

- **键用 `chapterUrl`，不用 `chapterIndex`**：目录刷新会重排下标（§3.F/H）。
- **注册表按书隔离**：同一 URL 在不同书源下正文可能不同（换源场景）。
- **只收已挂载窗口内的章**（`flowHead` / `current` / `flowTail`），不扫全书——
  `starts` 只在正文落地时计算一次，绝不每帧重算（§10）。
- **过渡态不入表**：`content` 与 `loadedChapterUrl` 不一致（切章进行中）时不生成新的有效元数据。
  这正是 `restorePosition.ts`（未提交）里 `advancing → null` 那条判断要守住的边界。
- **校验值语义不动**：`checksumText()` 的输入字符串保持现状，抽函数不得改变已有校验值，
  否则全部旧进度会同时失效。

---

## 5. PositionController 接口

新增 `useReaderPositionController.ts`。它是**唯一**把 DOM 事实翻译成语义位置的地方；
`ReaderScreen` 不再自己算偏移。

```ts
export interface ReaderPositionController {
  captureVisiblePosition(): ReaderPositionTarget | null
  captureChapterPosition(chapterUrl: string): ReaderPositionTarget | null
  captureProgress(): ReaderProgressSnapshot | null
  positionAtParagraph(chapterUrl: string, paragraphIndex: number, within?: number): ReaderPositionTarget | null
  restorePosition(target: ReaderPositionTarget): Promise<boolean>
  resolveChapterIndex(chapterUrl: string): number
}
```

| 方法 | 职责 | 硬性要求 |
|---|---|---|
| `captureVisiblePosition` | 读视口第一段 | 无有效可见段时返回 `null`，**不得伪造成 `p0`** |
| `captureChapterPosition` | 指定章的位置 | 该章未挂载或处于过渡态时返回 `null` |
| `captureProgress` | 进度快照 | 章节身份、字符偏移、章节内比例**必须同源** |
| `positionAtParagraph` | TTS/漫画 → 语义位置 | 走目标章的 `starts` |
| `restorePosition` | 语义位置 → 布局落点 | 先校验 `checksum`，不一致降级到字符偏移 |
| `resolveChapterIndex` | URL → 当前下标 | 目录刷新后唯一的下标来源 |

`Registry` 是只读仓库，`Controller` 是操作入口，**不要合并成一个巨型 Hook**——
合并后又会变成一个新的 `ReaderScreen`。

---

## 6. 位置语义：优先级与五个时机

### 6.1 恢复优先级

| 序 | 依据 | 使用条件 |
|---|---|---|
| 1 | `chapterUrl` | 先定章，再做任何换算 |
| 2 | `checksum` + `paragraphAnchor` | 校验值一致，锚点可信 |
| 3 | `charOffset` + 目标章 `starts` | 校验值不一致时的最佳努力 |
| 4 | 旧 `scrollPosition` | 无逻辑位置的历史数据回退 |
| 5 | 章首/章末 | 以上全失效 |

`paragraphAnchor = p12` **不是跨正文修改永久有效的锚点**，它只是章内序号；校验值不匹配时
不得直接采信（笔记有 `excerpt` 可重定位，普通进度没有，只能最佳努力）。
「恢复不确定时允许降级，不许假装成功」是这层的验收底线。

### 6.2 五个时机

- **切章**：旧章元数据保留到新章正文落地；新章元数据生成前不许覆盖。
- **目录刷新**：记录 `chapterUrl + LogicalPosition` → 刷新 → 按 URL 找新下标 → 校验 checksum → 恢复或降级。
- **排版变化**（字号/行距/窗口/单双栏）：采集 → 换布局 → 按新表换算；`useLayoutEffect` 时序不变
  （滚动切分页时 `initialLogicalPositionRef` 必须先于分页测量写入）。
- **模式切换**：分页用 `pageStarts` 的**带章身份**版本，不再回头猜锚点章。
- **退出/隐藏**：`progressSaver` 现有节流、串行、失败保最新快照全部保留，只换输入来源。

---

## 7. 文件级施工清单

「状态」列：**已存在** / **未提交**（工作树已有但未落定）/ **待新增**。

| 文件 | 改动 | 优先级 | 状态 |
|---|---|---|---|
| `content/positionRegistry.ts` | 新增注册表与类型 | P0 | 待新增 |
| `content/logicalPosition.ts` | 增加 `buildChapterPositionMeta()`，复用既有算法 | P0 | 已存在（142 行） |
| `useReaderPositionController.ts` | 新增控制器 | P0 | 待新增 |
| `ReaderBody.tsx` | section 增加 `data-chapter-url`（`reader-page-chapter` 与 `reader-flow-chapter` 两处）；保留 `data-chapter-index` | P0 | 已存在，仅 `data-chapter-index`（`:170/:177/:206/:261/:292`） |
| `ReaderScreen.tsx` | 建注册表；A/B/D/I 四处改走 Controller；删单章 `logicalMetaRef` 的跨章复用 | P0 | 已存在（2331 行） |
| `usePaginationMeasurement.ts` | `PageStart` 扩为带章身份+校验值+revision；`:159` 走注册表 | P0 | 已存在（228 行） |
| `hooks/useReaderModeRestore.ts` | `:119-124` 直接用 `pageStart` 的章身份与校验值 | P0 | 已存在（177 行） |
| `content/restorePosition.ts` | 首屏恢复逻辑与 Controller 对齐（`advancing → null` 保留） | P0 | **未提交**（75 行） |
| `content/selectionDraft.ts` | 偏移改用所属章的 `starts`；跨章选区第一版直接拒绝 | P0 | **未提交**（80 行） |
| `useReaderPositionJump.ts` | `NoteTarget` 带 `chapterUrl`，`:116` 改按 URL 匹配 | P0 | 已存在（120 行） |
| `useReaderProgress.ts` | 消费 `captureProgress()`，不再自己解释位置 | P0 | 已存在（32 行） |
| `notes/reanchor.ts` / `NoteHighlights.tsx` | `:111` / `:20` 改 URL 优先，下标兜底 | P1 | 已存在（121 行） |
| `tts/useReaderTts.ts` | `:279-280` 按当前朗读章 URL 定位 section，弃 `:first-of-type` | P1 | 已存在（383 行） |
| `ReaderScreen.tsx`（TTS 高亮） | 段落高亮加章节身份判断 | P1 | 已存在 |
| `useReaderBookmark.ts` / `notes/bookmark.ts` | 书签改由 `captureVisiblePosition()` 生成；判重 URL 优先 | P1 | 已存在 |
| `hooks/useTypographyAnchor.ts` / `useWindowResizeAnchor.ts` | 按章 URL 存/取锚点 | P1 | 已存在 |
| `core/types.ts` / `core/position.ts` / `core/session.ts` | `ReadingTarget` 带 `chapterUrl`；URL 优先解析 | P1 | 已存在 |

**后端与数据库：不改。** `ReadingProgress`、`BookNote`、`BookNoteWrite` 已含
`chapterUrl/charOffset/paragraphAnchor/positionVersion/positionChecksum`，R1 只是把这些字段
组织正确，不动表结构、不动 REST 契约、不重置旧进度。

---

## 8. 六刀施工顺序

每刀单独提交、单独验收、单独回滚。**顺序不可并行**，因为后一刀依赖前一刀的坐标系。

### R1-1 位置模型（基础层）

- 新增 `positionRegistry.ts` + `buildChapterPositionMeta()`；`ReaderPositionRegistry.test.ts`。
- 验收：三章三份独立 `starts`；同段落下标在不同章得到不同偏移；不同书的同名 URL 隔离；
  空正文不产生元数据；**既有 checksum 逐字节不变**（对旧进度做一次兼容断言）。
- 回滚：删除新文件，恢复旧辅助函数。

### R1-2 分页与 DOM 身份（核心修复）

- `ReaderBody` 加 `data-chapter-url`；`PageStart` 带章身份；`:159` 与 `:177/:183` 改走注册表。
- 验收：每页首段能查到所属章元数据；三章不同段落数下 `pageStarts` 偏移正确；
  前后章 checksum 不互串；窗口宽度变化后回到同一段而非同一页号。
- 回滚：恢复旧 `PageStart` 结构，保留注册表（不影响运行时）。

### R1-3 采集与恢复统一（核心修复）

- 新增 Controller；`readViewportPosition`、`scrollToLogicalPosition`、`useReaderModeRestore` 接入；
  与**未提交的** `restorePosition.ts` 合并落地（二者是同一件事的两个入口）。
- 验收：滚动↔分页往返落在同一段；`checksum` 不匹配时降级而不报错；无可见段时返回 `null`，
  不得写入 `p0`；字号与窗口变化共用同一条换算。
- 回滚：恢复旧 hook 接口，注册表保留。

### R1-4 导航、笔记、书签

- `useReaderPositionJump` 带 URL；`selectionDraft` 用所属章表并拒绝跨章选区；
  `reanchor`/`NoteHighlights`/`bookmark` 改 URL 优先。
- 验收：目录刷新后笔记仍属原章；从第二章选区不产生第一章偏移；跨章搜索跳转正确；
  旧笔记/旧书签可读。
- 回滚：恢复适配器，数据库无需回滚。

### R1-5 进度与 TTS

- `useReaderProgress` 消费 `captureProgress()`；TTS 定位与高亮加章身份。
- 验收：跨章翻页保存的章身份与偏移同源；相邻章同号段落不再误高亮；TTS 切章后续读不中断；
  进度保存队列（节流/串行/重试）不退化。
- 回滚：恢复旧采集与 TTS 定位，保留前四刀。

### R1-6 清场

- 删 `logicalMetaRef` 的跨章复用、删 `ReaderScreen` 里重复的段落起点计算、统一用
  `buildParagraphStarts()`；更新本文与 `facts.md` 的实测节。
- 验收：全量前端测试、`tsc -b`、生产构建、全部阅读器浏览器门禁通过。
- 回滚：恢复类型适配层。

### 门禁对照

| 阶段 | 必跑 |
|---|---|
| R1-1 | `npm --prefix product/web test`（LogicalPosition + ReaderPositionRegistry） |
| R1-2 | 同上 + `ReaderPagination` + 分页浏览器场景 |
| R1-3 | `ReaderPositionController.test.ts` + `reader-position-check.mjs` |
| R1-4 | `Note` / `Bookmark` / `SearchJump` 单测 + `note-check.mjs` |
| R1-5 | `ReaderProgressSave` / `ReaderProgressStore` + 进度门禁 + TTS 相关 |
| R1-6 | 全量单测 + `npm --prefix product/web run check` + 浏览器门禁全绿 |

提交前统一再跑：`npm --prefix product run version:check` / `docs:api-check` / `changelog:check` /
`verify:doc-hygiene`。**不预设测试条数**，以当次实跑为准。

---

## 9. 测试设计

### 9.1 三个新单测

**`ReaderPositionRegistry.test.ts`**（纯函数）——三章独立 `starts`、同下标不同偏移、同 URL 更新正文、
跨书隔离、下标变化后 URL 仍可查、空正文、checksum 变化使旧锚点失效、重复 URL 不互相覆盖。

**`ReaderPositionController.test.ts`**（控制器直连，不做全 DOM）——URL→元数据、段号↔字符偏移双向换算、
不可见章返回 `null`、过渡态不返回旧元数据、恢复时先校验 checksum、分页与滚动给出同一语义位置。

**`ReaderCrossChapterPosition.test.ts`**（集成，R1 最重要的一条）——夹具：20 段 / 100 段 / 300 段三章，
每章段落自带可识别文本（如 `CHAPTER_3_PARAGRAPH_128`）。判据：

1. 首页落第 1 章，位置正确；
2. 页跨第 1、2 章，位置落在实际首段所属章；
3. 页落第 3 章时不使用第 2 章 `starts`；
4. 分页→滚动，章 URL 与段落不变；
5. 滚动→分页，回到同一段；
6. 改窗口宽度，回到同一段；
7. 改字号，回到同一段；
8. 切章过渡期不读旧正文元数据；
9. 跨章保存进度，章 URL 与偏移同源；
10. 三章都有第 5 段时，TTS 只高亮正在朗读那章的第 5 段。

### 9.2 浏览器门禁

| 脚本 | 新增场景 |
|---|---|
| `reader-position-check.mjs`（**新增，独立跑**） | 注册表 + 恢复全过程 |
| `reader-progress-check.mjs` | 三章窗口进度保存、章身份与偏移一致 |
| `reader-interaction-check.mjs` | 分页跨章、滚动跨章、TTS 跟读 |
| `note-check.mjs` | 下一章选区、目录重排后定位 |

新增脚本独立的原因：`reader-progress-check.mjs` 已经承担进度保存与分页测量，
再把章节导航、TTS、笔记堆进去，一个脚本出事就无法定位是哪一层坏了。

---

## 10. 性能边界

- `starts` 只在**正文落地或内容版本变化**时算一次；滚动帧、翻页帧一律不重算。
- `checksum` 不在翻页时重算全文。
- 注册表随章节窗口增删（约 3 章），不随全书章节数增长；更新时不得触发 `ReaderScreen` 全量重渲染。
- DOM 几何采集沿用现有 rAF/节流，不新增每帧 `querySelectorAll`。

---

## 11. 需要浏览器回归才能定性的条目（本文不当结论用）

1. 切章边界处进度是否保存到旧章错误位置（`findFirstIntersectingParagraphIndex` 返回 0 的回退路径）。
2. 目录重排后搜索/笔记待执行跳转是否卡死（§3.H 的后果）。
3. TTS 分页模式是否真的取到前置章 section（选择器层面的推断，需实测 DOM 顺序）。
4. 同号段落跨章误高亮的实际触发面。
5. **R2 两条未核**：`useReaderChapterContent` 的缓存键是否只有 `url`、换源时是否未清 `inFlight`。
   本轮未取证，**不在 R1 范围**，但优先级不低于 R1——若成立，是「换源串正文」级别的数据正确性问题，
   建议紧随 R1-1 单独开一刀。

## 12. 明确不做

- 不重写 `ReaderScreen.tsx`，不替换 CSS 多栏分页，不重写 `LogicalPosition` 类型。
- 不改数据库表、不改 `/api/reading-progress` 与 `/api/notes` 契约、不重置旧进度。
- 不重写 TTS 引擎与 `ttsTextProcessor`，不重做漫画阅读器（漫画只需经 `positionAtParagraph` 接进来）。
- 不为「看起来模块化」把逻辑拆成一堆小文件；先让语义正确，再谈文件形状。
- 不把 R2（缓存身份）混进 R1。
