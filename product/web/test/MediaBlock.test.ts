import assert from 'node:assert/strict'
import { test } from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { createElement } from 'react'
import { MediaBlock } from '../src/features/reader/content/MediaBlock'

/**
 * 媒体章节的「地址 → 播放器」判据（审计缺口②：`MediaBlock` 三态此前无渲染判据）。
 *
 * 路由规则两条来源不同，都必须钉住：
 * - 书源声明（`sourceType` 1 音频 / 4 视频）：直链才播，不是直链当播放页；
 * - 地址本身（文件类型或兜底）：按后缀决定播放器还是下载。
 */
function html(mediaSrc: string | null, sourceType: number): string {
  return renderToStaticMarkup(createElement(MediaBlock, { mediaSrc, sourceType, onEnded: () => {} }))
}

test('没有媒体地址时不渲染任何东西', () => {
  assert.equal(html(null, 1), '')
})

test('音频源 + 直链 → 音频播放器（自动播放、可暂停）', () => {
  const out = html('https://cdn.example.com/a/ch1.mp3', 1)
  assert.match(out, /data-media-type="audio"/)
  assert.match(out, /<audio[^>]*controls=""/)
  assert.match(out, /<audio[^>]*autoPlay=""/)
})

test('社区视频源 + 直链 → 视频播放器', () => {
  const out = html('https://cdn.example.com/v/ch1.mp4', 4)
  assert.match(out, /data-media-type="video"/)
  assert.match(out, /<video[^>]*playsInline=""/)
})

test('音频源 + 播放页 → iframe，且 sandbox 不给 allow-same-origin，并留外链', () => {
  const out = html('https://jx.example.com/player/?url=https://v.example.com/x', 1)
  assert.match(out, /data-media-type="embed"/)
  assert.match(out, /sandbox="allow-scripts allow-forms allow-popups allow-presentation"/)
  assert.doesNotMatch(out, /allow-same-origin/)
  assert.match(out, /在浏览器打开/)
})

test('文件类型 + 视频直链 → 播放器而不是下载（电影/音乐源常见）', () => {
  const out = html('https://cdn.example.com/movie.mkv', 3)
  assert.match(out, /data-media-type="video"/)
  assert.doesNotMatch(out, /下载文件/)
})

test('文件类型 + 非媒体地址 → 下载链接，且带 download=1 走代理', () => {
  const out = html('https://cdn.example.com/book.epub', 3)
  assert.match(out, /data-media-type="file"/)
  assert.match(out, /下载文件/)
  assert.match(out, /href="https:\/\/cdn\.example\.com\/book\.epub\?download=1"/)
})

test('已有 query 的下载地址用 & 追加 download=1', () => {
  const out = html('https://cdn.example.com/book.epub?token=abc', 3)
  assert.match(out, /book\.epub\?token=abc&amp;download=1/)
})

test('本站代理地址按 query 里的原始 url 分类（不能被代理串误判）', () => {
  const proxied = '/api/book/media?url=' + encodeURIComponent('https://cdn.example.com/ch1.mp4')
  const out = html(proxied, 3)
  assert.match(out, /data-media-type="video"/)
})
