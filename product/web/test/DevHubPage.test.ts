import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

/**
 * 研发看板（DevHub）页面契约。
 *
 * 这一页是低频开发者目的地，判据只钉「接得对、不越界」，不做 DOM 渲染：
 * web/test 是 node:test、没有 jsdom，React 组件一律按源码契约钉（与 UiContract 同风格）。
 */
const SOURCE = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/features/devhub/DevHubPage.tsx'),
  'utf8',
)
const CSS = fs.readFileSync(
  path.resolve(import.meta.dirname, '../src/features/devhub/devhub.css'),
  'utf8',
)

test('DevHubPage 走按域客户端，不绕过 lib/api 直连 fetch', () => {
  assert.match(SOURCE, /from '\.\.\/\.\.\/lib\/api'/, '应从 lib/api 取 devhub 域客户端')
  assert.match(SOURCE, /devhub\.health\(\)/)
  assert.match(SOURCE, /devhub\.tasks\(/)
  assert.match(SOURCE, /devhub\.createTask\(/)
  assert.doesNotMatch(SOURCE, /fetch\(/)
})

test('DevHubPage 九个分区齐备，D3 管理面与 D4 自动化面板均已接真接口', () => {
  for (const key of ['overview', 'phases', 'workstreams', 'tasks', 'deliverables', 'evidence', 'risks', 'decisions', 'automation']) {
    assert.ok(SOURCE.includes(`key: '${key}'`), `缺分区 ${key}`)
  }
  assert.match(SOURCE, /devhub\.createPhase\(/, '阶段分区必须真调建表接口')
  assert.match(SOURCE, /devhub\.createRisk\(/, '风险分区必须真调接口')
  assert.match(SOURCE, /devhub\.updateTaskState\(/, '任务分区必须能改状态')
  assert.match(SOURCE, /devhub\.automation\(/, '自动化分区必须真调接口')
  assert.match(SOURCE, /devhub\.createRisk\(/, '风险分区必须真调接口')
  assert.match(SOURCE, /未接入/, '取不到的源必须显式「未接入」')
  assert.match(SOURCE, /20_000/, '轮询周期 20s 必须写死在源码里，便于门禁核对')
})

test('DevHubPage 不碰阅读主链路：不 import 阅读器、不读写阅读设置', () => {
  assert.doesNotMatch(SOURCE, /^import .*features\/reader/m)
  assert.doesNotMatch(SOURCE, /^import .*ReaderScreen/m)
  assert.doesNotMatch(SOURCE, /localStorage\.(get|set|remove)Item/)
})

test('DevHubPage 的类名都有样式，且样式只作用于 devhub 前缀', () => {
  assert.match(CSS, /\.devhub-page\s*\{/)
  assert.match(CSS, /\.devhub-task-list\s*\{/)
  assert.doesNotMatch(CSS, /^\s*\.(?!(devhub-|p-P))[a-z]/m, '样式表不许出现非 devhub 选择器')
})
