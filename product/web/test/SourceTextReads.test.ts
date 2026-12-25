import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

/**
 * SourceTextReads 基线：把「测试读哪个源码文件当文本」集中登记，只许单调缩小。
 *
 * 为什么需要它：拆 hot 文件（ReaderScreen / SourcesPage / ShelfPage ...）之前，
 * 测试套件里有大量 readFileSync 读源码文本的断言钉在具体文件上。不先登记基线，
 * 每拆一刀都要改一批测试、且说不清哪些是「随拆文件迁移」、哪些是「新增耦合」，
 * 拆分收益被测试维护吃掉（研究-架构现状与演进适配性 §3.2#1）。
 *
 * 口径（与基线生成时一致，改口径必须重新生成基线）：
 *   - 统计 web/test/*.test.ts 里**字面量** ../src/… 引用的出现次数（按被引用的源文件汇总）；
 *     覆盖 read('../src/…') 与 readFileSync(new URL('../src/…', import.meta.url)) 两种主流写法。
 *   - import / export-from 行是运行时依赖，不是文本断言，不计。
 *   - 动态拼接（path.join(SRC, name)）与全量扫描门禁不钉具体文件，不在登记范围。
 *   - 只数 .ts / .tsx / .css 结尾的引用；fixtures / public / 后端文件不在本基线范围。
 *
 * 规则（同 tools/verify/depth-check.mjs 的 KNOWN_DEEP 纪律）：
 *   - 基线外出现新的被引用源文件 → 红（新增文本断言要先评估、登记，不许悄悄长）
 *   - 某文件引用次数超过基线     → 红（耦合变深）
 *   - 某文件引用次数低于基线     → 红（基线必须同步缩小，防止退化成长期豁免）
 * 拆文件时的合法操作：把断言随代码迁移，然后**在同一次提交里**把基线条目从旧文件挪到新文件
 * （总数不增）；评审时盯着「总数只许减少」。
 */

const TEST_DIR = import.meta.dirname

function collectSourceTextReads(): { counts: Map<string, number>; testFiles: number; totalRefs: number } {
  const files = fs.readdirSync(TEST_DIR)
    .filter(name => name.endsWith('.test.ts') && name !== 'SourceTextReads.test.ts')
    .sort()
  const counts = new Map<string, number>()
  let totalRefs = 0
  for (const name of files) {
    const text = fs.readFileSync(path.join(TEST_DIR, name), 'utf8')
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*(import|export)\b/.test(line) || /^\s*\} from\b/.test(line)) continue
      for (const m of line.matchAll(/['"](\.\.\/src\/[^'"]+)['"]/g)) {
        const rel = m[1].slice('../src/'.length)
        if (!/\.(ts|tsx|css)$/.test(rel)) continue
        const key = 'src/' + rel
        counts.set(key, (counts.get(key) ?? 0) + 1)
        totalRefs++
      }
    }
  }
  return { counts, testFiles: files.length, totalRefs }
}

// 基线快照：2026-11-12，HEAD 20cd5c1 + 第 1 批降成本 + 第 2 批 ShelfPage 两模态外移（BookModals 判据登记 +3）。
// 2026-12-11：笔记面板与 useReaderNotes 的文本断言各少 1（NotesPanel 3→2，useReaderNotes 1→0，
// 笔记状态改由 `notes/reanchor` 的行为判据覆盖），总数 256→254、源文件 88→87。
// 2026-12-14：取笔记的换书中止只有 `useReaderNotes.ts` 一处实现，登记 1 处（254→255，源文件 87→88）。
// 2026-12-18：BookModals 新增「管理弹窗跟随轮询终态」判据，ShelfPage 7→8（总数 256）。
// 这条是行为缺失（卡在 caching）的回归锚点，先登记、等 ShelfPage 轮询抽成纯函数后转行为判据再降回来。
// 2026-12-25：6.5 `chapterUrl` 归一接线断言（`ReadingLog.test.ts:70`）新增读 ReaderScreen / useReadingLog /
// reader.ts 各 1 次，按「新增必须登记」登记。后端章序归一已有行为用例；这条守的是「阅读页→hook→请求体」
// 无法在无浏览器环境下直接用行为判据替代的接线，待抽出纯函数后可降回。
// 244 个测试文件 / 183 处引用 / 76 个源文件。**只许缩小**：拆文件迁移断言时同步挪条目，总数不增。
const BASELINE: Record<string, number> = {
  'src/app/AppHeader.tsx': 7,
  'src/app/pages.tsx': 2,
  'src/components/DiagnosticsStrip.tsx': 1,
  'src/components/FirstRunAgreement.tsx': 1,
  'src/components/Logo.tsx': 1,
  'src/components/LogsModal.tsx': 1,
  'src/components/PwaManager.tsx': 11,
  'src/components/ReplaceRulesModal.tsx': 1,
  'src/components/ServerPortModal.tsx': 1,
  'src/components/TocRulesModal.tsx': 3,
  // 2026-11-17：AI 那批 web 判据挪到 product/experimental/ai/tests-web/，对上面这些文件的引用随之清零，
  // 基线按「只许单调缩小」的规矩跟着删；AiFloatingBall 仍被 main.tsx 的入口判断读到一次。

  'src/features/bookshelf/BookInfoEditModal.tsx': 1,
  'src/features/bookshelf/BookManageModal.tsx': 1,
  'src/features/bookshelf/LibraryPage.tsx': 2,
  'src/features/bookshelf/ShelfPage.tsx': 8,
  'src/features/explore/ExplorePage.tsx': 2,
  'src/features/reader/dialogs/BookSearchDialog.tsx': 3,
  'src/features/reader/dialogs/RefreshChaptersModal.tsx': 1,
  'src/features/reader/dialogs/TocDrawerHeader.tsx': 2,
  'src/features/reader/Md3Chrome.tsx': 1,
  'src/features/reader/NoteHighlights.tsx': 2,
  'src/features/reader/notes/noteExport.ts': 2,
  'src/features/reader/notes/NotesPanel.tsx': 2,
  'src/features/reader/notes/NoteToolbar.tsx': 1,
  'src/features/reader/ReaderBody.tsx': 5,
  'src/features/reader/ReaderCatalog.tsx': 2,
  'src/features/reader/ReaderChrome.tsx': 4,
  'src/features/reader/ReaderHeader.tsx': 3,
  'src/features/reader/ReaderOverlays.tsx': 1,
  // 2026-12-23：停靠目录只参与布局，不进入手势/推移/划词/Esc 的遮挡门控；
  // 「所有入口必须走 overlayDrawer」的接线断言新增一条（+1，14→15）。行为判据已在
  // ReaderGestureRefresh.test.ts，接线文本断言暂登记，待抽出纯函数后再降回。
  'src/features/reader/ReaderScreen.tsx': 16,
  // 2026-12-07 大改优化 A2 第 1 刀（总数不增，15→14 + 1）：「本地书目录重切」两条断言随代码从
  // ReaderScreen 搬进 `useReaderTocMaintenance.ts`，条目跟着挪，不新增耦合。
  // 2026-12-08 大改优化 A2-5（+1，总数不增不行的例外：高亮标记随渲染函数一起搬走）：
  // 「正文里要画临时高亮」原来钉在 ReaderScreen，现在钉在 components/ReaderParagraphContent.tsx。
  'src/features/reader/components/ReaderParagraphContent.tsx': 1,
  'src/features/reader/hooks/useReaderTocMaintenance.ts': 1,
  // 2026-12-02 追加（+1，总数 257→258）：书签动作抽到 `useReaderBookmark.ts` 后，
  // 「新建/取消都走笔记接口、位置取视口第一段」这几条文本断言随代码迁移到新文件；
  // 父组件仍保留 2 条负断言（不得绕过 notesApi 直接改 notes、死弹层不得复活），所以两处都读。
  'src/features/reader/useReaderBookmark.ts': 1,
  'src/features/reader/settingsPanel/BehaviorTab.tsx': 1,
  'src/features/reader/settingsPanel/OtherSettingsPanel.tsx': 4,
  'src/features/reader/settingsPanel/readerSettings.ts': 3,
  'src/features/reader/settingsPanel/SkinModal.tsx': 1,
  'src/features/reader/tts/ttsBarPosition.ts': 3,
  'src/features/reader/tts/ttsEngine.ts': 1,
  'src/features/reader/tts/TtsPlayerBar.tsx': 1,
  'src/features/reader/tts/useReaderTts.ts': 1,
  'src/features/reader/useReaderCacheStatus.ts': 1,
  'src/features/reader/useReaderChapterContent.ts': 2,
  // 2026-12-14 登记：取笔记的换书中止（AbortController + AbortError 不当成没笔记）只有
  // `useReaderNotes.ts` 这一处实现，行为断言落在 Note.test.ts；这是 +1，总量 254→255。
  'src/features/reader/useReaderNotes.ts': 1,
  'src/features/reader/useReaderPageTurn.ts': 1,
  'src/features/reader/useReaderPositionJump.ts': 2,
  'src/features/reader/useReadingLog.ts': 2,
  // 2026-12-05 追加（+1，总数 258→259）：停留计时的账本抽到 `content/readingLog.ts` 后，
  // 「每 30 秒一段」的常量与「只算可见时间」的规则由 ReaderReadingLog.test.ts 直接测纯函数；
  // 原接线断言仍在 useReadingLog.ts 上（断言 readingLog.add + visibilitychange 仍在 hook 里）。
  'src/features/reader/content/readingLog.ts': 1,
  'src/features/rss/RssPanel.tsx': 1,

  'src/features/settings/SettingsPage.tsx': 2,
  'src/features/settings/settingsSections.ts': 1,
  'src/features/source-editor/SourceDebugModal.tsx': 1,
  'src/features/source-editor/SourceEditorPanel.tsx': 3,
  'src/features/source-editor/SourceHealthModal.tsx': 2,
  'src/features/source-editor/SourcesPage.tsx': 7,

  'src/lib/api/domains/reader.ts': 4,
  'src/lib/api/domains/sources.ts': 1,
  'src/lib/api/domains/system.ts': 3,
  'src/lib/api/types.ts': 5,
  // 2026-11-21：预设图标（用户切图标功能）的接线与架构断言，沿用 BrandStore.test.ts 的「读源码文本」风格。
  // 钉的是：点预设走既有上传 API（不新开端点）、取字节用 requestBlob 而非裸 fetch、不建 blob URL、MIME 正确。
  'src/components/BrandModal.tsx': 1,
  'src/lib/brandPresets.ts': 1,
  'src/lib/api/domains/brand.ts': 1,

  'src/lib/nav.ts': 1,
  'src/lib/pageMeta.ts': 2,

  'src/lib/searchStore.ts': 1,
  'src/lib/shelfLayout.ts': 1,
  'src/lib/useFocusTrap.ts': 2,
  'src/main.tsx': 15,
  'src/plugins/about/AboutModal.tsx': 3,
  'src/plugins/about/AboutPage.tsx': 1,
  'src/plugins/about/FeatureGuide.tsx': 1,
  'src/plugins/about/GuideModal.tsx': 1,
  'src/plugins/backup/BackupModal.tsx': 1,
  'src/plugins/backup/BackupPage.tsx': 1,
  'src/plugins/reading-log/ReadingLogModal.tsx': 1,
  'src/plugins/reading-log/ReadingLogPage.tsx': 2,
  // 2026-12-15：`src/styles.css` 的 18 条整条下掉（18→0）。G8 拆出特性样式后，
  // 「这条规则在不在样式表里」统一走 `./css-corpus.ts` 的 `allCss()`（读全部样式表），
  // 没有用例再按文件名钉死读 styles.css —— 基线只许单调缩小，这里按实测缩到 0。
  // 2026-11-12 追加（+1，总数 256→257）：`ui/motion/spring.ts` 的**纯函数门禁**读自身源码，
  // 断言「不碰 DOM、不 import 任何模块」。这条没法用行为判据代替——跑得通只证明"当前这次没炸"，
  // 证明不了"以后也不会引浏览器 API"。文件写在 `ui/` 地基层，一旦被污染是全站动效一起坏。
  'src/ui/motion/spring.ts': 1,
}

test('SourceTextReads 扫描面哨兵：扫不到足够用例时「无新增」不可信', () => {
  const { testFiles, totalRefs, counts } = collectSourceTextReads()
  assert.ok(testFiles >= 100, `测试文件只扫到 ${testFiles} 个，明显偏少——先确认 TEST_DIR 路径有效`)
  assert.ok(totalRefs >= 150, `源码文本引用只扫到 ${totalRefs} 处，明显偏少——扫描口径可能被改坏`)
  assert.ok(counts.size >= 50, `被引用源文件只扫到 ${counts.size} 个，明显偏少`)
})

test('读源码文本的断言只许减少：新增要登记、变深要拦、变浅要缩基线', () => {
  const { counts } = collectSourceTextReads()
  const fresh = [...counts.keys()].filter(k => !(k in BASELINE)).sort()
  const grown = [...counts.entries()]
    .filter(([k, n]) => k in BASELINE && n > BASELINE[k])
    .map(([k, n]) => `${k}: ${BASELINE[k]} → ${n}`)
    .sort()
  const shrunk = Object.keys(BASELINE)
    .filter(k => (counts.get(k) ?? 0) < BASELINE[k])
    .map(k => `${k}: ${BASELINE[k]} → ${counts.get(k) ?? 0}`)
    .sort()
  assert.deepEqual(fresh, [],
    '出现基线外的「读源码文本」引用——新断言请先评估是否必要，确要保留则登记进 BASELINE（评审盯总数不增）')
  assert.deepEqual(grown, [],
    '这些源文件被文本断言钉得更深了——拆分/重构请随代码迁移断言，不要新增耦合')
  assert.deepEqual(shrunk, [],
    '这些文件的引用已经变浅——请把 BASELINE 对应条目同步缩小（基线只许单调缩小，不许留过期豁免）')
})
