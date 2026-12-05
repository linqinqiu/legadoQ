/**
 * 详情弹窗「已在书架」的判定：同一副本（源 + 地址）或同一本书（书名 + 作者清洗后相同）。
 *
 * 重点是「书名缺失」这一路：早先的实现直接比清洗后的书名，空书名与空作者会互相匹配，
 * 于是任何一本缺书名/缺作者的书都显示「已在书架」，加入按钮还被禁用（用户无法把书加进去）。
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { isSameBookOnShelf } from '../src/lib/shelfMatch.ts'

const item = (name: string, author?: string | null) => ({
  sourceId: 'https://a.com',
  bookUrl: 'https://a.com/b/1',
  name,
  author,
})

test('同一书源 + 同一书地址就是同一副本，不看书名', () => {
  assert.equal(isSameBookOnShelf(item('旧书名', '甲'), {
    sourceId: 'https://a.com', bookUrl: 'https://a.com/b/1', name: '新书名', author: '乙',
  }), true)
})

test('换源之后靠书名与作者认出是同一本', () => {
  assert.equal(isSameBookOnShelf(item('《斗破苍穹》', '天蚕土豆'), {
    sourceId: 'https://b.com', bookUrl: 'https://b.com/x', name: '斗破苍穹', author: '天蚕土豆',
  }), true)
})

test('同名不同作者不算同一本', () => {
  assert.equal(isSameBookOnShelf(item('同名书', '甲'), {
    sourceId: 'https://b.com', bookUrl: 'https://b.com/x', name: '同名书', author: '乙',
  }), false)
})

test('书名缺失时绝不靠空串匹配（否则任意一本都会显示已在书架）', () => {
  assert.equal(isSameBookOnShelf(item('', ''), {
    sourceId: 'https://b.com', bookUrl: 'https://b.com/x', name: '', author: '',
  }), false)
  assert.equal(isSameBookOnShelf(item('   ', null), {
    sourceId: 'https://b.com', bookUrl: 'https://b.com/x', name: '未命名书籍', author: null,
  }), false)
})

test('作者缺失时按「双方都空」比较，不被脏值干扰', () => {
  assert.equal(isSameBookOnShelf(item('同一本书', '未知作者'), {
    sourceId: 'https://b.com', bookUrl: 'https://b.com/x', name: '同一本书', author: '未知',
  }), true)
})

test('作者不同但书名相同不算同一本', () => {
  assert.equal(isSameBookOnShelf(item('同一个名字', '甲'), {
    sourceId: 'https://b.com', bookUrl: 'https://b.com/x', name: '同一个名字', author: '乙',
  }), false)
})
