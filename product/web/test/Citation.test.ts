import assert from 'node:assert/strict'
import test from 'node:test'
import { citationOf } from '../src/features/reader/notes/citation'

test('引用 = 正文 + 一行出处', () => {
  assert.equal(citationOf('这一句', '探针书', '第 1 章'), '这一句\n—— 《探针书》 · 第 1 章')
})

test('没有章节名时只留书名', () => {
  assert.equal(citationOf('这一句', '探针书', null), '这一句\n—— 《探针书》')
})

test('章节名为空串同样只留书名', () => {
  assert.equal(citationOf('这一句', '探针书', ''), '这一句\n—— 《探针书》')
})

test('正文不做任何裁剪（trim 由调用方在取选区时做）', () => {
  assert.equal(citationOf('  前后都留空格  ', '探针书', '第 1 章'), '  前后都留空格  \n—— 《探针书》 · 第 1 章')
})
