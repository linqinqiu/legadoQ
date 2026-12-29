import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clampRssPage,
  filterRssSources,
  RSS_SOURCE_PAGE_SIZE,
  rssPageCount,
  rssPageSlice,
  rssSourceGroups,
  type RssSourceFilters,
  type RssSourceSort,
} from '../src/features/rss/rssSourceList'
import type { RssSourceSummary } from '../src/lib/api'

/**
 * RSS 订阅源列表：只测纯函数，不起浏览器。
 * 这些判据覆盖搜索、分组、可读性、排序和翻页，页面只负责把结果渲染出来。
 */

const source = (
  name: string,
  options: Partial<RssSourceSummary> = {},
): RssSourceSummary => ({
  sourceUrl: `https://example.com/${encodeURIComponent(name)}`,
  name,
  enabled: true,
  hasListRule: true,
  updatedAt: 0,
  ...options,
})

const filters = (overrides: Partial<RssSourceFilters> = {}): RssSourceFilters => ({
  query: '',
  group: '',
  onlyReadable: true,
  sort: 'default',
  ...overrides,
})

test('rssSourceGroups：分组去空格、空分组忽略、按名称排序并统计条目', () => {
  const groups = rssSourceGroups([
    source('一', { group: ' tech, news ,' }),
    source('二', { group: 'news' }),
    source('三'),
    source('四', { group: '   ' }),
  ])
  assert.deepEqual(groups, [['news', 2], ['tech', 1]])
})

test('filterRssSources：搜索名称 / 地址 / 分组，不区分大小写；空搜索保留全部', () => {
  const list = [
    source('News Daily', { group: 'journal' }),
    source('文摘', { sourceUrl: 'https://example.com/tech', group: '新闻' }),
  ]
  assert.equal(filterRssSources(list, filters()).length, 2)
  assert.deepEqual(filterRssSources(list, filters({ query: 'DAILY' })).map(item => item.name), ['News Daily'])
  assert.deepEqual(filterRssSources(list, filters({ query: 'TECH' })).map(item => item.name), ['文摘'])
  assert.deepEqual(filterRssSources(list, filters({ query: '新闻' })).map(item => item.name), ['文摘'])
  assert.equal(filterRssSources(list, filters({ query: '不存在' })).length, 0)
})

test('filterRssSources：分组筛选要求任一逗号分组完全匹配，可读性筛选去掉无列表规则的源', () => {
  const list = [
    source('甲', { group: '新闻, 科技' }),
    source('乙', { group: '新闻' }),
    source('丙', { group: '科技', hasListRule: false }),
  ]
  assert.deepEqual(filterRssSources(list, filters({ group: '新闻' })).map(item => item.name), ['甲', '乙'])
  assert.deepEqual(filterRssSources(list, filters({ group: '科技' })).map(item => item.name), ['甲'])
  assert.deepEqual(filterRssSources(list, filters({ onlyReadable: false })).map(item => item.name), ['甲', '乙', '丙'])
  assert.deepEqual(
    filterRssSources(list, filters({ group: '科技', onlyReadable: false })).map(item => item.name),
    ['甲', '丙'],
  )
})

test('filterRssSources：默认顺序不动；按名称、分组、启用优先排序，同条件按名称与地址稳定排序', () => {
  const list = [
    source('Beta', { group: 'b', enabled: false }),
    source('Alpha', { group: 'b', enabled: false }),
    source('Gamma', { group: 'a', enabled: true }),
  ]
  const names = (sort: RssSourceSort) => filterRssSources(list, filters({ sort })).map(item => item.name)
  assert.deepEqual(names('default'), ['Beta', 'Alpha', 'Gamma'])
  assert.deepEqual(names('name'), ['Alpha', 'Beta', 'Gamma'])
  assert.deepEqual(names('group'), ['Gamma', 'Alpha', 'Beta'])
  assert.deepEqual(names('enabled'), ['Gamma', 'Alpha', 'Beta'])
})

test('分页：页数至少 1、页码越界夹紧、空列表返回空页', () => {
  assert.equal(RSS_SOURCE_PAGE_SIZE, 20)
  assert.equal(rssPageCount(0), 1)
  assert.equal(rssPageCount(19), 1)
  assert.equal(rssPageCount(20), 1)
  assert.equal(rssPageCount(21), 2)
  assert.equal(rssPageCount(45), 3)
  assert.equal(clampRssPage(0, 45), 1)
  assert.equal(clampRssPage(99, 45), 3)
  assert.equal(clampRssPage(Number.NaN, 45), 1)
  assert.equal(rssPageSlice([], 5).length, 0)

  const items = Array.from({ length: 45 }, (_, index) => index)
  assert.deepEqual(rssPageSlice(items, 3), [40, 41, 42, 43, 44])
  assert.deepEqual(rssPageSlice(items, 99).slice(0, 1), [40])
  assert.deepEqual(rssPageSlice(items, 1).slice(0, 1), [0])
  assert.equal(rssPageSlice(items, 1).length, 20)
})
