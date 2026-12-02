import test from 'node:test'
import assert from 'node:assert/strict'
import { stageLabel } from '../src/lib/stageLabels'

/**
 * 运行诊断的阶段名（2026-12-02）。
 *
 * 这张表的意义是「后端加了阶段，界面别再冒裸英文」：2026-12-01 的
 * `rate`（每源并发率排队等待）就是先有指标、后补名字的例子 ——
 * 补之前用户会在一张中文表里看到一行 `rate`。
 */

test('已知阶段都念中文', () => {
  const known: Array<[string, string]> = [
    ['search', '搜索'],
    ['explore', '发现'],
    ['details', '详情'],
    ['toc', '目录'],
    ['content', '正文'],
    ['js', '脚本'],
    ['http', '网络'],
    ['rate', '限速'],
  ]
  for (const [id, label] of known) assert.equal(stageLabel(id), label, id)
})

test('没登记的阶段原样露出 id，不吞成空', () => {
  assert.equal(stageLabel('future-stage'), 'future-stage')
  assert.equal(stageLabel(''), '')
})
