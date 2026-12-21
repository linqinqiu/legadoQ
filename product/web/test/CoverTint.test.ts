import test from 'node:test'
import assert from 'node:assert/strict'
import { coverHue, coverTintBackground } from '../src/lib/coverTint'

test('CoverTint - 同一书名跨次调用色相稳定，且落在 12 档 30° 内', () => {
  for (const title of ['剑来', '诡秘之主', 'The Three-Body Problem', '📚 读书笔记', '']) {
    const hue = coverHue(title)
    assert.equal(hue, coverHue(title))
    assert.equal(hue % 30, 0)
    assert.ok(hue >= 0 && hue < 360)
  }
})

test('CoverTint - 不同书名能拿到不同色相，不会退回一堵同色墙', () => {
  const titles = ['剑来', '诡秘之主', '宿命之环', '凡人修仙传', '雪中悍刀行', '庆余年', '三体', '活着']
  const hues = new Set(titles.map(coverHue))
  assert.ok(hues.size >= 4, `8 本书只拿到 ${hues.size} 种色相：${[...hues].join(', ')}`)
})

test('CoverTint - 书架短标题不会因为散列聚集撞成同一种绿色', () => {
  const titles = ['神通者', '搜书范围探针', '诊断过渡']
  const hues = titles.map(coverHue)
  assert.equal(new Set(hues).size, titles.length, `短标题撞色：${titles.map((title, index) => `${title}=${hues[index]}°`).join(', ')}`)
})

test('CoverTint - 染色层保留主题令牌，随主题明暗切换而不是写死颜色', () => {
  const background = coverTintBackground('剑来')
  assert.match(background, /^linear-gradient\(180deg, hsl\(\d+ 46% 52% \/ 16%\), transparent 62%\), linear-gradient\(180deg, var\(--accent-soft\), var\(--surface\) 44%\), var\(--surface\)$/)
})
