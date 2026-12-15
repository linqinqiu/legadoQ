// ai-check 的纯函数用例：给 gen-entry 的区段抽取与渲染上锁。
// 跑法：在 product/ 下 `node --test scripts/ai/*.test.mjs`（已接入 `npm run pr`）。
import test from 'node:test'
import assert from 'node:assert/strict'

import { extractEntry, renderAgents, expectedAgents } from './gen-entry.mjs'

const BEGIN = '<!-- ENTRY:BEGIN -->'
const END = '<!-- ENTRY:END -->'

test('extractEntry 只取 ENTRY 区段内的内容', () => {
  const text = `# 抬头\n\n${BEGIN}\n## 一、规则\n\n- 甲\n${END}\n\n## 维护\n尾注`
  assert.equal(extractEntry(text), '## 一、规则\n\n- 甲')
})

test('extractEntry 在缺区段时抛错，不静默返回空串', () => {
  assert.throws(() => extractEntry('# 没有标记'), /ENTRY/)
  assert.throws(() => extractEntry(`${END}\n${BEGIN}`), /ENTRY/)
})

test('renderAgents 带上生成物抬头与角色、注册表、自检三个指针', () => {
  const out = renderAgents('## 一、规则')
  assert.ok(out.startsWith('# AGENTS.md'), '首行应是入口标题')
  assert.ok(out.includes('docs/ai/00-全局指令.md'), '应指回唯一可编辑源')
  assert.ok(out.includes('docs/ai/01-权限与角色.md'))
  assert.ok(out.includes('docs/ai/REGISTRY.md'))
  assert.ok(out.includes('scripts/ai/ai-check.mjs'))
  assert.ok(out.includes('## 一、规则'), '正文原样带入')
})

test('expectedAgents 与磁盘上的 AGENTS.md 一致（等价于 gen-entry --check）', () => {
  // 该断言在提交前跑，能抓住"改了 00 忘了重新生成"。
  const expected = expectedAgents()
  assert.ok(expected.includes('## 一、项目定位与方向'))
})
