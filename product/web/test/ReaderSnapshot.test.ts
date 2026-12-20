import test from 'node:test'
import assert from 'node:assert/strict'
import { parseReaderSnapshot } from '../src/lib/readerSnapshot'

const validSnapshot = {
  book: {
    bookUrl: 'https://example.com/book/1',
    details: {
      sourceId: 'source-1',
      name: '测试书',
      author: '作者甲',
      tocUrl: 'https://example.com/toc/1',
    },
    chapters: [
      { index: 0, title: '第一卷', url: '', isVolume: true },
      { index: 1, title: '第一章', url: 'https://example.com/c/1' },
      { index: 2, title: '第二章', url: 'https://example.com/c/2' },
    ],
  },
  index: 1,
}

const parse = (value: unknown) => parseReaderSnapshot(JSON.stringify(value))

test('合法快照原样通过，卷分组头的空地址允许保留', () => {
  const parsed = parse(validSnapshot)
  assert.ok(parsed)
  assert.equal(parsed.index, 1)
  assert.equal(parsed.book.chapters.length, 3)
  assert.equal(parsed.book.chapters[0].isVolume, true)
})

test('缺少快照或 JSON 损坏时返回 null', () => {
  assert.equal(parseReaderSnapshot(null), null)
  assert.equal(parseReaderSnapshot(undefined), null)
  assert.equal(parseReaderSnapshot(''), null)
  assert.equal(parseReaderSnapshot('{bad json'), null)
  assert.equal(parseReaderSnapshot('null'), null)
  assert.equal(parseReaderSnapshot('[]'), null)
})

test('目录缺失、为空或章节结构不合法时返回 null', () => {
  const cases: unknown[] = [
    { ...validSnapshot, book: undefined },
    { ...validSnapshot, book: { ...validSnapshot.book, details: [] } },
    { ...validSnapshot, book: { ...validSnapshot.book, chapters: [] } },
    { ...validSnapshot, book: { ...validSnapshot.book, chapters: 'not-array' } },
    { ...validSnapshot, book: { ...validSnapshot.book, chapters: [null] } },
    { ...validSnapshot, book: { ...validSnapshot.book, chapters: [{ index: 0, title: '缺地址' }] } },
    { ...validSnapshot, book: { ...validSnapshot.book, chapters: [{ index: 0, title: '空地址', url: '' }] } },
    { ...validSnapshot, book: { ...validSnapshot.book, chapters: [{ index: 0, title: '坏卷标', url: '', isVolume: 'yes' }] } },
    { ...validSnapshot, book: { ...validSnapshot.book, chapters: [{ index: -1, title: '负序号', url: 'https://example.com/c/1' }] } },
  ]
  for (const invalid of cases) assert.equal(parse(invalid), null)
})

test('详情字段类型不合法时返回 null', () => {
  const cases: unknown[] = [
    { ...validSnapshot, book: { ...validSnapshot.book, details: { ...validSnapshot.book.details, sourceId: '' } } },
    { ...validSnapshot, book: { ...validSnapshot.book, details: { ...validSnapshot.book.details, name: 1 } } },
    { ...validSnapshot, book: { ...validSnapshot.book, details: { ...validSnapshot.book.details, tocUrl: null } } },
    {
      ...validSnapshot,
      book: {
        ...validSnapshot.book,
        details: { ...validSnapshot.book.details, alternateSources: [null] },
      },
    },
    {
      ...validSnapshot,
      book: {
        ...validSnapshot.book,
        details: { ...validSnapshot.book.details, alternateSources: [{ sourceId: 's', name: 'n', bookUrl: 'u', coverUrl: 1 }] },
      },
    },
  ]
  for (const invalid of cases) assert.equal(parse(invalid), null)
})

test('恢复下标越界或不是整数时返回 null', () => {
  for (const index of [-1, 1.5, 3, '1', null]) {
    assert.equal(parse({ ...validSnapshot, index }), null)
  }
})

test('进度可选，但结构残缺时返回 null', () => {
  const withProgress = {
    ...validSnapshot,
    book: {
      ...validSnapshot.book,
      progress: {
        sourceId: 'source-1',
        bookUrl: 'https://example.com/book/1',
        chapterUrl: 'https://example.com/c/1',
        chapterIndex: 1,
        scrollPosition: 0.4,
        updatedAt: 1700000000000,
        charOffset: 12,
        paragraphAnchor: 'p2',
        positionChecksum: 'abc',
      },
    },
  }
  assert.ok(parse(withProgress))
  for (const progress of [null, 'bad', {}, { sourceId: 's', chapterIndex: -1 }]) {
    assert.equal(parse({ ...withProgress, book: { ...withProgress.book, progress } }), null)
  }
})
