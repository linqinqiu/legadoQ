import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createJumpReturnPosition,
  resolveJumpReturnChapter,
} from '../src/features/reader/jumpReturn'

const source = {
  chapterIndex: 1,
  charOffset: 320,
  paragraphAnchor: 'p12',
  positionChecksum: 'checksum-a',
}

test('返回锚点保留实时章节、字符偏移与内容身份', () => {
  const saved = createJumpReturnPosition(source, { chapterIndex: 4, charOffset: 90 }, 'chapter-2')
  assert.deepEqual(saved, {
    ...source,
    chapterUrl: 'chapter-2',
    resolveIdentity: true,
  })
})

test('同章同偏移不制造无意义的返回锚点', () => {
  assert.equal(createJumpReturnPosition(source, { chapterIndex: 1, charOffset: 320 }), null)
  assert.ok(createJumpReturnPosition(source, { chapterIndex: 1, charOffset: 640 }))
  assert.ok(createJumpReturnPosition(source, { chapterIndex: 2, charOffset: 320 }))
})

test('无效视口位置不产生返回锚点', () => {
  assert.equal(createJumpReturnPosition(null, { chapterIndex: 0, charOffset: 0 }), null)
  assert.equal(
    createJumpReturnPosition({ ...source, chapterIndex: -1 }, { chapterIndex: 0, charOffset: 0 }),
    null,
  )
  assert.equal(
    createJumpReturnPosition({ ...source, charOffset: Number.NaN }, { chapterIndex: 0, charOffset: 0 }),
    null,
  )
})

test('目录刷新重排后按章节地址找回原章，找不到时不误跳同下标', () => {
  const chapters = [{ url: 'chapter-3' }, { url: 'chapter-1' }, { url: 'chapter-2' }]
  const saved = createJumpReturnPosition(source, { chapterIndex: 2, charOffset: 0 }, 'chapter-2')
  assert.ok(saved)
  assert.equal(resolveJumpReturnChapter(saved, chapters), 2)
  assert.equal(resolveJumpReturnChapter(saved, [{ url: 'chapter-9' }]), null)
})
