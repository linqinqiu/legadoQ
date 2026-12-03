// HlsVideo 的原生判定（2026-12-04「全部重开」审计）：Safari 走原生、Chrome 动态加载 hls.js。
// 这条判定决定"要不要拉 hls.js bundle"，之前没有判据。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { canPlayNativeHls, HlsVideo } from '../src/features/reader/content/HlsVideo.js'

test('canPlayNativeHls：Safari 系返回 maybe/probably 走原生', () => {
  assert.equal(canPlayNativeHls({ canPlayType: () => 'maybe' }), true)
  assert.equal(canPlayNativeHls({ canPlayType: () => 'probably' }), true)
})

test('canPlayNativeHls：Chrome/Firefox 返回空串则交给 hls.js', () => {
  assert.equal(canPlayNativeHls({ canPlayType: () => '' }), false)
})

test('canPlayNativeHls：只认 HLS 这一种 MIME', () => {
  const asked: string[] = []
  canPlayNativeHls({ canPlayType: (type: string) => { asked.push(type); return '' } })
  assert.deepEqual(asked, ['application/vnd.apple.mpegurl'])
})

test('HlsVideo：SSR 输出带 controls/playsInline 的 video 标签', () => {
  const html = renderToStaticMarkup(createElement(HlsVideo, { src: '/api/books/media/x.m3u8' }))
  assert.ok(/<video[^>]*controls=""/.test(html), `应带 controls，实际：${html}`)
  assert.ok(/<video[^>]*playsInline=""/.test(html))
  assert.ok(html.includes('data-media-type="video"'))
  assert.ok(!html.includes('src='), '真实地址由 effect 挂载，SSR 不应写死 src')
})
