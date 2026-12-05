import assert from 'node:assert'
import { test } from 'node:test'
import { splitParagraphs } from '../src/features/reader/content/paragraphs.ts'

test('按行切段，空行与只含空白的行丢弃', () => {
  assert.deepEqual(splitParagraphs('甲\n\n  \n乙'), ['甲', '乙'])
})

test('CRLF 的 \\r 被 trim 掉，不会留在段尾', () => {
  assert.deepEqual(splitParagraphs('甲\r\n乙\r\n'), ['甲', '乙'])
})

test('源站的全角空格缩进被剥掉，但段内的空格保留', () => {
  assert.deepEqual(splitParagraphs('\u3000\u3000甲乙 丙丁'), ['甲乙 丙丁'])
})

test('空正文得到空数组', () => {
  assert.deepEqual(splitParagraphs(''), [])
  assert.deepEqual(splitParagraphs('\n\n'), [])
})
