import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resetWarmedContentImages, warmContentImages } from '../src/features/reader/content/contentImages'

/**
 * 正文图片预热（`contentImages.ts`，0.8.2 从 ReaderScreen 逐字拆出）。
 *
 * 它只做一件事：把 `![图](url)` 里的**外域**图提前发给服务端图片代理，
 * 让用户往下翻时图已经落盘。判据钉三处：只预热外域图、用同一套地址算法、
 * 失败静默（不抛异常、不阻塞）。
 */
test('warmContentImages：只给外域图建 Image，站内资产与非图片行跳过', () => {
  const created: Array<{ src: string; decoding: string }> = []
  const RealImage = globalThis.Image
  // node 里没有 DOM；用最小替身记录被预热的地址。函数体只碰 `new Image()` 与两个字段。
  ;(globalThis as unknown as { Image: unknown }).Image = class {
    src = ''
    decoding = ''
    constructor() {
      created.push(this)
    }
  }
  try {
    warmContentImages(
      [
        '青山村坐落在牛头山脚下。',
        '![插图](https://cdn.example.com/a.jpg)',
        '![站内](  /api/book/image?url=x  )',
        '![坏地址](javascript:void(0))',
      ].join('\n'),
      'https://book.example.com/chapter/1',
      'source-9',
    )
  } finally {
    ;(globalThis as unknown as { Image: unknown }).Image = RealImage
  }

  assert.equal(created.length, 1, '只有一张外域图该被预热')
  assert.equal(created[0].decoding, 'async')
  assert.match(created[0].src, /^\/api\/book\/image\?/)
  const params = new URLSearchParams(created[0].src.split('?')[1])
  assert.equal(params.get('url'), 'https://cdn.example.com/a.jpg')
  assert.equal(params.get('page'), 'https://book.example.com/chapter/1', '预热必须带当前章当 Referer，否则防盗链站取不到')
  assert.equal(params.get('sourceId'), 'source-9')
})

test('warmContentImages：同一张图重复预热只建一次 Image，换了章节 referer 才重取', () => {
  resetWarmedContentImages()
  const created: string[] = []
  const RealImage = globalThis.Image
  ;(globalThis as unknown as { Image: unknown }).Image = class {
    src = ''
    decoding = ''
    constructor() {
      created.push(this.src)
    }
  }
  const text = '![插图](https://cdn.example.com/same.jpg)'
  try {
    warmContentImages(text, 'https://book.example.com/chapter/1', 'source-9')
    const first = created.length
    warmContentImages(text, 'https://book.example.com/chapter/1', 'source-9')
    assert.equal(created.length, first, '同一章同一张图不该再发一次')
    warmContentImages(text, 'https://book.example.com/chapter/2', 'source-9')
    assert.equal(created.length, first + 1, 'referer 变了是新地址，要重新预热')
  } finally {
    ;(globalThis as unknown as { Image: unknown }).Image = RealImage
    resetWarmedContentImages()
  }
})

test('warmContentImages：空正文与纯文字不发任何预热', () => {
  const created: unknown[] = []
  const RealImage = globalThis.Image
  ;(globalThis as unknown as { Image: unknown }).Image = class {
    constructor() {
      created.push(this)
    }
  }
  try {
    warmContentImages('', undefined)
    warmContentImages('只有一段普通文字，没有任何图片。', undefined)
  } finally {
    ;(globalThis as unknown as { Image: unknown }).Image = RealImage
  }
  assert.equal(created.length, 0)
})

test('warmContentImages：离线时不预热，避免必然失败的请求占连接', () => {
  const created: unknown[] = []
  const RealImage = globalThis.Image
  const realNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  ;(globalThis as unknown as { Image: unknown }).Image = class {
    constructor() {
      created.push(this)
    }
  }
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true })
  try {
    warmContentImages('![插图](https://cdn.example.com/a.jpg)', 'https://book.example.com/1', 's')
  } finally {
    ;(globalThis as unknown as { Image: unknown }).Image = RealImage
    if (realNavigator) Object.defineProperty(globalThis, 'navigator', realNavigator)
  }
  assert.equal(created.length, 0)
})

test('warmContentImages：一章图太多时最多预热 24 张，其余留给渲染层按需取', async () => {
  const { MAX_WARM_IMAGES } = await import('../src/features/reader/content/contentImages')
  const created: unknown[] = []
  const RealImage = globalThis.Image
  ;(globalThis as unknown as { Image: unknown }).Image = class {
    constructor() {
      created.push(this)
    }
  }
  try {
    const lines = Array.from({ length: MAX_WARM_IMAGES + 6 }, (_, i) => `![图${i}](https://cdn.example.com/${i}.jpg)`)
    warmContentImages(lines.join('\n'), 'https://book.example.com/1', 's')
  } finally {
    ;(globalThis as unknown as { Image: unknown }).Image = RealImage
  }
  assert.equal(created.length, MAX_WARM_IMAGES)
})
