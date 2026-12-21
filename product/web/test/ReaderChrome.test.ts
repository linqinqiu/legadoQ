import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { allCss } from './css-corpus.ts'

/**
 * 阅读器外壳的入口分布：章节导航与笔记各自只留必要的一份。
 *
 * 用户 2026-11-02：「这顶部导航栏内容有冲突的要将上下一章的功能删掉，部分重复的功能也改掉」。
 * 上一章 / 下一章走翻页键、点按区、键盘 ←→ 与目录抽屉，顶栏不再摆；笔记入口只留
 * 宽屏顶栏 / 窄屏底栏那一份，目录头不再重复。legacy 回退档没有别处常驻入口，保留原样。
 *
 * 判据都在源码结构上：这套壳是 JSX + CSS，本仓库前端判据没有 jsdom，纯组件渲染跑不通
 * （与 ImmersiveDefault.test.ts 同一套办法）。每条都带反向对照，避免「扫到新写法」的空判。
 */
const SRC = path.resolve(import.meta.dirname, '../src')
const read = (...parts: string[]) => fs.readFileSync(path.join(SRC, ...parts), 'utf8')

const chrome = read('features', 'reader', 'Md3Chrome.tsx')
const legacy = read('features', 'reader', 'ReaderHeader.tsx')
const screen = read('features', 'reader', 'ReaderScreen.tsx')
// 正文画布（分页轨道 / 滚动续接 / 页脚）已拆进 ReaderBody。
const body = read('features', 'reader', 'ReaderBody.tsx')
const styles = allCss()

test('底栏那行进度条彻底删除：DOM 与样式都不许再出现', () => {
  assert.doesNotMatch(chrome, /md3-progress-row/, 'Md3BottomBar 不许再渲染 .md3-progress-row')
  assert.doesNotMatch(chrome, /md3-progress\b/, '进度条那组 class 要从底栏清掉')
  assert.doesNotMatch(chrome, /type="range"/, '进度滑杆不该还挂在底栏里')
  assert.doesNotMatch(chrome, /onSeekChapter/, '滑杆的跳章回调一起删掉')
  assert.doesNotMatch(styles, /\.md3-progress-row/, '样式里那行进度条要清零')
  assert.doesNotMatch(styles, /\.md3-progress\b/, '进度条的样式要清零')
  // 反向对照：动作 pill 那一排**不在**本次删除范围（宽屏隐藏、窄屏可见）。
  assert.match(chrome, /md3-actions-row/, '底栏那排动作 pill 必须保留')
  assert.match(chrome, /className="md3-pill"/, '动作 pill 仍在')
})

test('MD3 顶栏不再摆上一章/下一章（翻页键/点按区/键盘/目录已经覆盖）', () => {
  // v5 桌面底栏（Md3BottomBar 的 v5 分支）确实带「上一章 / 下一章」，那是桌面第三入口；
  // 这里判的是顶栏：把断言收在 Md3TopBar 的函数体里，别让底栏的合法 props 误伤。
  const topBar = /export function Md3TopBar\(([\s\S]*?)\n}\n/.exec(chrome)?.[1] ?? ''
  assert.ok(topBar.length > 200, '找不到 Md3TopBar 函数体（正则会退化成对空串断言）')
  assert.doesNotMatch(topBar, /onPrevChapter|onNextChapter/, 'Md3TopBar 不该再接章节回调')
  assert.doesNotMatch(topBar, /aria-label="上一章"|aria-label="下一章"/, '顶栏不该再有这两颗键')
  assert.doesNotMatch(topBar, /disabled=\{atStart\}|disabled=\{atEnd\}/, '章节禁用态判据一起走')
  assert.doesNotMatch(topBar, /chapterIndex|totalChapters/, '章节序号不再进顶栏 props')
  // 反向对照：顶栏不是空壳，返回与目录仍在（删过头会只剩标题）。
  assert.match(chrome, /aria-label="返回书架"/, '返回书架仍在')
  assert.match(chrome, /aria-label="目录"/, '目录仍在')
  // 旧底栏也不再接收这两个动作
  assert.doesNotMatch(chrome, /onPrev:/, '底栏不该再接收 onPrev')
  assert.doesNotMatch(chrome, /onNext:/, '底栏不该再接收 onNext')
})

test('legacy 回退档保留上一章/下一章（没有别的常驻入口）', () => {
  assert.match(legacy, /onPrevChapter/, 'ReaderHeader 要接 onPrevChapter')
  assert.match(legacy, /onNextChapter/, 'ReaderHeader 要接 onNextChapter')
  assert.match(legacy, /label="上一章"/, 'legacy 顶栏要有上一章按钮')
  assert.match(legacy, /label="下一章"/, 'legacy 顶栏要有下一章按钮')
  assert.match(legacy, /disabled=\{atStart\}/, 'legacy 首章禁用上一章')
  assert.match(legacy, /disabled=\{atEnd\}/, 'legacy 末章禁用下一章')
})

test('ReaderScreen 只把章节导航交给 legacy 顶栏，并沿用旧的先落进度再切章', () => {
  // 外壳 JSX 搬进了 ReaderChrome；goPrev/goNext 的实现仍在阅读器。
  const shell = read('features', 'reader', 'ReaderChrome.tsx')
  const md3Call = /<Md3TopBar([\s\S]*?)\/>/.exec(shell)?.[1] ?? ''
  assert.ok(md3Call, '找不到 Md3TopBar 调用（正则会退化成对空串断言）')
  assert.doesNotMatch(md3Call, /chapterIndex|totalChapters|onPrevChapter|onNextChapter/, 'MD3 顶栏不该再接章节导航')
  // 两份入口：legacy 顶栏（旧回退档）与 v5 桌面底栏（原型 .wbottom）。计数写死，
  // 避免复制粘贴出第三份；v5 底栏那一份由 MD3 外壳自己的用例盯。
  assert.equal((shell.match(/onPrevChapter=\{actions\.onPrevChapter\}/g) ?? []).length, 2, '上一章只该接给 legacy 顶栏与 v5 底栏')
  assert.equal((shell.match(/onNextChapter=\{actions\.onNextChapter\}/g) ?? []).length, 2, '下一章只该接给 legacy 顶栏与 v5 底栏')
  assert.match(screen, /const goPrevChapter = useCallback\(\(\) => \{\s*if \(chapterIndex <= 0\) return\s*persist\(\)/, '上一章：首章直接返回，否则先落进度')
  assert.match(screen, /const goNextChapter = useCallback\(\(\) => \{\s*if \(chapterIndex >= currentBook\.chapters\.length - 1\) return\s*persist\(\)/, '下一章：末章直接返回，否则先落进度')
  // 底栏不再传被删掉的 props
  assert.doesNotMatch(shell, /onSeekChapter=/, '外壳不该再给底栏传滑杆回调')
})

/**
 * 笔记入口只留一份（用户 2026-11-02「部分重复的功能也改掉」）：
 * 宽屏顶栏与窄屏底栏各一处，目录头不再摆第二个「笔记」；图标也从 bookmark 改成 edit，
 * 免得和目录头的「加入书架」书签并排时像同一件事。
 */
test('笔记入口只留一份：目录头不再重复，图标与书架键区分', () => {
  const tocHeader = read('features', 'reader', 'dialogs', 'TocDrawerHeader.tsx')
  assert.doesNotMatch(tocHeader, /onToggleNotes|notesCount/, '目录头不再接笔记开关')
  assert.doesNotMatch(tocHeader, /笔记（/, '目录头没有第二个笔记入口')
  assert.match(tocHeader, /label="回到目录"[\s\S]{0,60}?icon="arrowLeft"/, '「回到目录」要能返回，且别和倒序键共用 list 图标')
  assert.match(tocHeader, /label=\{inShelf \? '移出书架' : '加入书架'\}[\s\S]{0,80}?icon="bookmark"/, '书架键仍是 bookmark')
  const shell = read('features', 'reader', 'ReaderChrome.tsx')
  assert.equal((shell.match(/onToggleNotes=/g) ?? []).length, 2, '笔记入口只该有顶栏与底栏两处')
  assert.match(shell, /onBackToToc=\{actions\.onBackToToc\}/, '「回到目录」要真的把面板切回目录')
  assert.match(screen, /onBackToToc: \(\) => notesApi\.setNotesPanel\(false\)/, '阅读器要把切回目录的动作接上')
  // 顶栏与底栏的笔记键改用 edit：同一个 bookmark 不再分别表示「书架」和「笔记」。
  assert.match(chrome, /md3-topbar-notes[\s\S]{0,300}?<Icon name="edit" \/>/, '顶栏笔记键用 edit 图标')
  assert.match(chrome, /aria-label=\{`笔记（\$\{notesCount\}）`\}[\s\S]{0,120}?<Icon name="edit" \/>/, '窄屏底栏笔记 pill 也用 edit')
  assert.doesNotMatch(chrome, /aria-label=\{`笔记（\$\{notesCount\}）`\}[\s\S]{0,120}?<Icon name="bookmark" \/>/, '笔记入口不该再用 bookmark 图标')
})

/**
 * 用户 2026-11-02：「阅读界面多余的按钮比如翻页，有些功能重复」。
 *
 * 翻页已经有三条路：左右点按区（`tapZones`）、键盘左右键、滚轮/滑动。页脚再摆一排
 * 「上一页 / 下一页」是同一件事的第三份可见入口；滚动模式那条「上一章 / 进度 / 下一章」
 * 也和键盘/点按区 + 目录抽屉重复。这条判据盯的是"别再长回来"。
 */
test('分页页脚只报状态，不再挂翻页键', () => {
  const footer = /<footer className="reader-paginated-footer">([\s\S]*?)<\/footer>/.exec(body)?.[1] ?? ''
  assert.ok(footer, '找不到分页页脚（正则会退化成对空串断言）')
  assert.doesNotMatch(footer, /<button/, '页脚又出现按钮了：翻页/跳章已有三条入口，这里是第四份')
  assert.match(footer, /reader-paginated-pagecount/, '页码是状态，要保留')
  assert.doesNotMatch(styles, /\.reader-paginated-pager/, '旧的翻页键容器样式要清零')
})

test('滚动模式的章节页脚与旧移动导航只在 legacy 外壳渲染', () => {
  assert.match(body, /\{!uiV2 && hasContent && <footer className="reader-navigation">/,
    'MD3 下滚动模式不该再有文末「上一章 / 进度 / 下一章」——键盘/点按区与目录已经覆盖')
  assert.match(screen, /\{!uiV2 && <nav className="mobile-reader-nav">/,
    'MD3 下旧移动导航会和新底栏叠在一起（390px 实测三层相压），只能留给 legacy')
})

/**
 * 窄屏顶栏去重：底栏已经承载 目录 / 搜书 / 笔记 / 朗读 / 设置，顶栏不要再来一份。
 * 这条同时钉死层叠顺序 —— 隐藏规则必须排在 `.md3-icon-btn` 的 `display: grid` 之后，
 * 否则同权重被盖回去，实拍时 390px 顶栏照样十颗图标、标题被挤成一条缝。
 */
test('窄屏顶栏不重复底栏动作，且隐藏规则排在图标基础样式之后', () => {
  for (const cls of ['md3-topbar-toc', 'md3-topbar-search', 'md3-topbar-notes']) {
    assert.ok(chrome.includes(cls), `顶栏缺少定位类 ${cls}，窄屏无法只藏重复项`)
  }
  assert.match(chrome, /const className = `md3-icon-btn md3-action-\$\{id\}`/,
    '可配置动作要带上 md3-action-<id>，窄屏才能按动作藏')
  const hide = /@media \(max-width: 959px\) \{[\s\S]*?\.md3-topbar-toc,[\s\S]*?\.md3-topbar-search,[\s\S]*?\.md3-topbar-notes,[\s\S]*?\.md3-action-settings,[\s\S]*?\.md3-action-tts \{ display: none; \}/
  assert.match(styles, hide, '窄屏隐藏 目录/搜书/笔记/朗读/设置 的规则不在了')
  const hideAt = styles.search(/@media \(max-width: 959px\) \{[\s\S]*?\.md3-topbar-toc,/)
  const baseAt = styles.indexOf('.md3-icon-btn {')
  assert.ok(hideAt > baseAt,
    '隐藏规则排在 .md3-icon-btn 前面会被它的 display:grid 盖回去（2026-11-02 实拍确认过）')
})

test('v4/v5 顶栏按原型排版：书名为主、作者·章节为辅、目录并入右侧动作排', () => {
  // 结构判据（无 jsdom，与上面几条同一套办法）：v4 分支必须真的接进组件与样式。
  const shell = read('features', 'reader', 'ReaderChrome.tsx')
  assert.match(shell, /bookAuthor=\{bookAuthor\}/, 'v4 顶栏需要作者，副标题才有内容')
  // v5 是 v4 顶栏的加宽版：同一套标题/动作排，另外加 v5 专属底栏。两个代号都要传下去。
  assert.match(shell, /v4=\{readerUiMode === 'v4' \|\| readerUiMode === 'v5'\}/,
    'ReaderChrome 要把 v4/v5 顶栏代号传下去')
  assert.match(shell, /v5=\{readerUiMode === 'v5'\}/, 'ReaderChrome 要把 v5 代号传给底栏')
  assert.match(chrome, /\{!v4 && <button className="md3-icon-btn md3-topbar-toc"/, 'v3 目录仍在左侧')
  assert.match(chrome, /\{\(v4 \|\| v5\) && <button className="md3-icon-btn md3-topbar-toc"/, 'v4/v5 目录移到右侧动作排')
  assert.match(chrome, /\[bookAuthor, chapterTitle\]\.filter\(Boolean\)\.join\(' · '\)/, 'v4 副标题是「作者 · 章节」')
  assert.match(styles, /\.reader-desktop \.md3-topbar-actions \{/, 'v4 动作排左分隔线要在样式里')
  // 反向对照：v3 的副标题仍是书名，老排版不许被顺手改掉。
  assert.match(chrome, /<small>\{bookName\}<\/small>/, 'v3 副标题仍是书名')
})

test('B4：v4 划词条与设置 tab 换成分段控件，且样式块不接管定位', () => {
  // 拆文件后「从划词条规则切到 settings-tabs 规则」这种跨规则取块不再成立（两段可能不在
  // 同一份样式表里，中间会夹进无关规则）。改成按选择器精确取 v4 划词条那一条规则 ——
  // 判的还是同一件事：这条样式块不许接管定位（贴边夹取归 markingMenuPlacement.ts）。
  const blocks = [...styles.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(m => m[1].includes('.reader-desktop .reader-marking-menu'))
    .map(m => m[2])
  assert.ok(blocks.length > 0, 'v4 划词条样式块缺失')
  const segment = blocks.join('\n')
  assert.ok(segment.includes('color-mix'), '分段控件的底应来自 color-mix 而不是硬编码色')
  assert.doesNotMatch(segment, /position\s*:|left\s*:|top\s*:/, '贴边定位归 markingMenuPlacement.ts，样式块不许接管')
  assert.ok(styles.includes('.reader-desktop .settings-tab.selected'), 'v4 设置 tab 选中态缺失')
})

test('目录页脚只报真实章节进度，不编造剩余时间', () => {
  const catalog = read('features', 'reader', 'ReaderCatalog.tsx')
  const catalogView = catalog
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
  assert.match(catalog, /className="drawer-footer reader-toc-footer"/, '目录抽屉底部要有页脚')
  assert.match(catalog, /role="progressbar"[\s\S]{0,160}?aria-valuenow=\{summary\.percent\}/, '进度条要带可访问的当前值')
  assert.match(catalog, /进度 \{summary\.percent\}% · 第 \{summary\.chapter\} \/ \{summary\.total\} 章/, '文案只报章节进度')
  assert.match(catalog, /<TocProgressFooter chapterIndex=\{chapterIndex\} total=\{chapters\.length\} \/>/, '页脚要接当前章与总章数')
  assert.doesNotMatch(catalogView, /剩余|小时|分钟|字\/分钟|阅读速度/, '没有总字数与速度数据，不许出现剩余时间估算')
  assert.match(styles, /\.reader-toc-progress \{/, '进度条样式要存在')
  assert.match(styles, /\.reader-toc-progress-text \{/, '进度文案样式要存在')
})

