# G1-02-A · 实施记录（A-lite：checksum 不匹配时按段号降级）

> 任务卡：`G1-02-A-a-lite-task-2026-12-10.md`；前置审计：`G1-02-reading-state-protocol-2026-12-10.md`。
> 状态：**已实施并验证（未提交）**。基线：本地 `a043f06` + 工作树，2026-12-10 夜。

## 1. 结论

`positionChecksum` 不一致时（简繁切换、换源、正文被改写），不再按旧 `charOffset` 直跳，也不回退到
`scrollPosition` 比例；改为用存档里的 `paragraphAnchor`（`p{n}`）落到**当前正文同一段的段首**。
checksum 相同、旧数据无 checksum 两种情况完全维持原行为。

行为变化（有意，任务卡 T8 已定义）：mismatch 时若存档带可用锚点 → 段首；锚点缺失/非法/越界 → 仍回退
`saved.scrollPosition`（未传新参数的 `planRestore` 调用方逐字节不变，见 T7）。

## 2. 实现

### 2.1 纯函数：只产出「第几段」

`product/web/src/features/reader/content/restorePosition.ts`

- `planRestore()` 新增输入 `currentChecksum` / `paragraphCount`，输出新增 `anchorIndex?: number`。
- 判定顺序：`advancing` → `alreadyRestored` / 非起始章 → 逻辑位置 → **新增：checksum 不一致且锚点可解析、未越界 → `anchorIndex`（`logical:null`）** → 比例退路。
- 校验：`/^p(\d+)$/`、`Number.isSafeInteger`、`0 ≤ index < paragraphCount`；不合法一律不给 `anchorIndex`（任务卡边界 4）。

### 2.2 消费端：段号 → 当前排版的字符位置

`ReaderScreen.tsx` 的 `handleChapterLoaded` 按 `anchorIndex` 合成一个 `LogicalPosition`：
`charOffset = -1` 占位 + `paragraphAnchor = p{index}` + `positionChecksum = 当前 checksum`。
两条消费路径各自用**自己的** `logicalMetaRef.current.starts` 把段号解析成字符位置，再走既有的
「按字符位置落段/落页、整页吸附」逻辑：

- 滚动：`ReaderScreen.tsx:1374-1385`（解析）+ 首屏恢复 effect；
- 分页：`usePaginationMeasurement.ts:174-190`（`pendingLogical` 同样解析后再 `offsetToParagraph`）。

这样不改两条路径原有的 checksum 守卫与分页吸附语义，只是把「旧偏移」换成「当前排版的段首偏移」。

### 2.3 首屏落版校正（一次）

简繁场景的浏览器判据暴露：首屏恢复那一帧章节标题/正文尚未完全落版，量到的段顶会偏（实测偏 ~970px），
滚动落在半途。`scrollToTarget` 在逻辑位置恢复成功后补一次 `setTimeout(..., 120)` 的**同位置校正**；
只补一次、不跟踪用户后续滚动。matching-checksum 的正常恢复同样受益（落点更准）。

## 3. 验证

| 项 | 命令 | 结果 |
| --- | --- | --- |
| 纯函数 T1–T8（含兼容形状） | `cd product/web && npx tsx test/ReaderRestorePosition.test.ts` | **13 pass / 0 fail**（旧 5 + 新 8） |
| 类型 | `npm --prefix product/web run check`（`tsc -b`） | 通过，无输出 |
| 浏览器判据：简繁 mismatch → 段首 | `LEGADO_ONLY=19 node product/tools/verify/reader-progress-check.mjs` | **PASS 19**（落点 top≈0、`scrollY≈2479`、未掉章首） |
| 阅读器浏览器套件 1–19 | 同上（全量） | **19 pass / 0 fail** |
| 现有进度保存/恢复场景 | 套件内既有场景 | 未放宽断言 |

浏览器判据实现要点（`product/tools/verify/reader-progress-check.mjs` 场景 19）：

- 先正常滚动保存一次，取回真实 `body`（含 `paragraphAnchor`/`positionChecksum`）；
- 把 `positionChecksum` 改成 `…-traditional`，`evaluateOnNewDocument` 注入 `window.__injectProgress`；
- `page.goto(fixture)` 新导航（非 reload/返回，避开浏览器滚动还原）→ 首次挂载即带「口径已变」的存档；
- 断言 `p{n}` 段元素 `top ∈ [-80, 80]` 且 `scrollY > 200`（不允许落到章首）。
- 夹具修正：导航会中断在飞的 PUT，`h.active` 残留会让 `quiet()` 永远等不到静默——goto 后显式 `h.active.clear()`。

## 4. 边界与未做

- 不改 `reading_progress` schema、不新增持久化字段（任务卡约束）。
- 旧数据（无 `positionChecksum`）：`usableLogical` 仍返回 null → 走 `scrollPosition`，行为不变。
- 空正文：`nextChecksum` 为空串时 `currentChecksum: null`，不产生伪造 `anchorIndex`。
- 非法/越界锚点：不夹取，直接回退比例（判据 T5/T6）。
- **未做** G1-02-B：不拆 checksum 的「内容/模式」双值，不加跨版本语义迁移；待 A-lite 实测后再评估。
- 未改 G2-01 模板解析，未提交 Git。
