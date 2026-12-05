// 右键/长按菜单的项与顺序：无选区只有目录；有选区先给两个复制；能换算草稿才给写数据的动作。
import test from 'node:test'
import assert from 'node:assert/strict'
import { planContextMenu } from '../src/features/reader/interaction/bodyContextMenu.js'

test('没选正文：只有章节目录', () => {
  assert.deepEqual(planContextMenu({ selectedText: '', hasDraft: false }), ['toc'])
})

test('选了正文但换算不出草稿：只给复制与复制为引用，再加目录', () => {
  assert.deepEqual(planContextMenu({ selectedText: '一段正文', hasDraft: false }), ['copy', 'copy-cite', 'toc'])
})

test('选了正文且能换算草稿：五个正文动作都在，目录收尾', () => {
  assert.deepEqual(planContextMenu({ selectedText: '一段正文', hasDraft: true }), ['copy', 'copy-cite', 'highlight', 'note', 'reviews', 'toc'])
})

test('空串即使有草稿也没有正文动作（防御：选区被清掉但草稿没清）', () => {
  assert.deepEqual(planContextMenu({ selectedText: '', hasDraft: true }), ['toc'])
})
