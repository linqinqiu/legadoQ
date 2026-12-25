import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { allCss } from './css-corpus.ts'
import { planFilteredSourceMove } from '../src/features/source-editor/sourceOrder'
import type { SourceSummary } from '../src/lib/api/types'

/**
 * 「自定义书源排序，优化书源编辑功能」（用户 2026-10-02）。
 * 拖动的算术由 `DragSortMath.test.ts` 判（书架那一档已移除，`useDragSort` 现在只服务书源列表），
 * 这里判的是"书源这一侧真的接上了，而且顺序只有一个来源"。
 */
const read = (...parts: string[]) => fs.readFileSync(path.resolve(import.meta.dirname, ...parts), 'utf8')
// 0.8.2 拆组：书源页从 main.tsx 搬进 pages/SourcesPage.tsx；这三条读的书源页代码都在那里。
// 相对 import 因层级变化（./shelf → ../shelf），正则收两种写法，断言的事实不变。
const sourcesPage = () => read('../src/features/source-editor/SourcesPage.tsx')
const source = (id: string, sortOrder: number | null): SourceSummary => ({
  id,
  name: id,
  url: `https://${id}.test/`,
  enabled: true,
  isJsSource: false,
  hasLogin: false,
  updatedAt: 0,
  version: 1,
  sortOrder,
})

test('顺序只有一个来源：筛选后拖动只移动被拖项，不重排隐藏项', () => {
  const main = sourcesPage()
  assert.doesNotMatch(main, /filteredSources[\s\S]{0,200}\.sort\(/,
    '客户端不写第二套比较器 —— 中文书名上 SQLite 的 nocase 与 localeCompare 本来就会分歧')
  assert.match(main, /import \{ planFilteredSourceMove \} from '\.\/sourceOrder'/)
  assert.match(main, /const plan = planFilteredSourceMove\(current, ordered, moved\)/)
  assert.match(main, /sourcesApi\.reorder\(plan\.persistIds\)/, '只回写需要显式钉位的前缀')
  assert.doesNotMatch(main, /sourcesApi\.reorder\(ordered\.map\(item => item\.id\)\)/,
    '不能把筛选后的可见区当成完整清单重新编号')
  assert.match(main, /items: visibleSources,\s*\n\s*onReorder: applySourceOrder/, '拖的是屏幕上这一列')
  // 0.8.2 数据面拆组：这条 SQL 住在 BookSources.kt（Database.kt 只剩连接/建表/迁移）
  const server = read('../../app/src/main/kotlin/io/legado/data/BookSourceDao.kt')
  assert.match(server, /order by sort_order is null, sort_order, name collate nocase/,
    '排过序的在前、没排过的按名称跟在后面（全 NULL 时等价于原来的按名称排）')
})

test('筛选拖动保留隐藏书源相对顺序，只钉住必要前缀', () => {
  const a = source('a', 1)
  const b = source('b', 2)
  const c = source('c', null)
  const hidden = source('hidden', null)
  const e = source('e', null)
  const all = [a, b, c, hidden, e]

  const plan = planFilteredSourceMove(all, [e, a, c], e)

  assert.deepEqual(plan.items.map(item => item.id), ['e', 'a', 'b', 'c', 'hidden'])
  assert.deepEqual(plan.persistIds, ['e', 'a', 'b'])
  assert.deepEqual(plan.items.map(item => item.sortOrder), [1, 2, 3, null, null])
})

test('全空位时只钉住被拖的一项，其余继续按名称排在后面', () => {
  const all = ['a', 'b', 'c', 'd', 'e'].map(id => source(id, null))

  const plan = planFilteredSourceMove(all, [all[4], all[0], all[2]], all[4])

  assert.deepEqual(plan.items.map(item => item.id), ['e', 'a', 'b', 'c', 'd'])
  assert.deepEqual(plan.persistIds, ['e'])
  assert.equal(plan.items[0].sortOrder, 1)
  assert.ok(plan.items.slice(1).every(item => item.sortOrder === null))
})

test('只回写前缀后按服务端规则重载，筛选拖动结果不会弹回', () => {
  const a = source('a', 1)
  const b = source('b', 2)
  const c = source('c', null)
  const hidden = source('hidden', null)
  const e = source('e', null)
  const all = [a, b, c, hidden, e]
  const plan = planFilteredSourceMove(all, [e, a, c], e)
  const ranks = new Map(plan.persistIds.map((id, index) => [id, index + 1]))
  const reloaded = all.map(item => ({
    ...item,
    sortOrder: ranks.get(item.id) ?? item.sortOrder,
  })).sort((left, right) => {
    const leftEmpty = left.sortOrder == null
    const rightEmpty = right.sortOrder == null
    if (leftEmpty !== rightEmpty) return leftEmpty ? 1 : -1
    if (!leftEmpty && !rightEmpty && left.sortOrder !== right.sortOrder) {
      return (left.sortOrder ?? 0) - (right.sortOrder ?? 0)
    }
    return left.name.localeCompare(right.name)
  })

  assert.deepEqual(reloaded.map(item => item.id), plan.items.map(item => item.id))
})

test('跨越空位边界时补足前缀，避免刷新后顺序弹回', () => {
  const all = [source('a', 1), source('b', 2), source('c', null), source('d', null), source('e', null)]

  const plan = planFilteredSourceMove(all, [all[2], all[4], all[0]], all[0])

  assert.deepEqual(plan.items.map(item => item.id), ['b', 'c', 'd', 'e', 'a'])
  assert.deepEqual(plan.persistIds, ['b', 'c', 'd', 'e', 'a'])
  assert.deepEqual(plan.items.map(item => item.sortOrder), [1, 2, 3, 4, 5])
})

test('书源拖动与书架共用同一份手势，且批量模式让路', () => {
  const main = sourcesPage()
  assert.match(main, /from '[.][./]*lib\/dragSort'/, '手势在 dragSort.ts 里，两处共用一份')
  assert.match(main, /itemSelector: '\.source-list-item'/)
  assert.match(main, /enabled: \(\) => !isBatchMode/, '批量模式里点按是勾选，不能抢成拖动')
  assert.match(main, /onPointerDown=\{onSourcePointerDown\(index\)\}/)
  assert.match(main, /onClickCapture=\{onSourceClickCapture\}/, '松手那一下不能同时被当成"选中这本书源"')
  assert.match(allCss(), /\.source-item-drop-before::before \{/)
})

test('有位置才给"清除自定义顺序"，并且说的是条数', () => {
  const main = sourcesPage()
  assert.match(main, /orderedCount > 0 && \(/)
  assert.match(main, /个书源有自定义位置；其余按名称排在后面/, '不能只说"已自定义"而不讲清其余那批还是按名称')
  assert.match(main, /sourcesApi\.clearOrder/)
  // 0.2.14：sources 域实现在 lib/api/domains/sources.ts（reorder）
  assert.match(read('../src/lib/api/domains/sources.ts'), /reorder: \(ids: string\[\]\) =>[\s\S]{0,200}'\/api\/sources\/order'[\s\S]{0,120}method: 'PUT'[\s\S]{0,80}JSON\.stringify\(\{ ids \}\)/)
})

test('路由注册在 /sources/{id} 之前，PUT /sources/order 不会被当成某个源', () => {
  // 0.8.2 拆组：order 与 {id} 两条同住 SourcesRoutes.kt，先后关系仍然当场可证
  const routes = read('../../app/src/main/kotlin/io/legado/http/SourcesRoutes.kt')
  const order = routes.indexOf('put("/sources/order")')
  const parameterized = routes.indexOf('route("/sources/{id}")')
  assert.ok(order > 0, '要有这条路由')
  assert.ok(order < parameterized, '顺序摆在读得懂的位置，不靠路由树的优先级')
  assert.match(routes, /delete\("\/sources\/order"\)/)
})
