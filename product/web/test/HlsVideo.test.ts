import assert from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { HlsVideo, canPlayNativeHls } from '../src/features/reader/content/HlsVideo.tsx'

test('Safari 系 canPlayType 非空才算原生支持', () => {
  assert.equal(canPlayNativeHls({ canPlayType: () => 'maybe' }), true)
  assert.equal(canPlayNativeHls({ canPlayType: () => 'probably' }), true)
})

test('Chrome/Firefox 返回空串时判为不支持，走 hls.js', () => {
  assert.equal(canPlayNativeHls({ canPlayType: () => '' }), false)
})

test('HLS 播放器首屏就是一个 controls 视频，不自动播放', () => {
  const html = renderToStaticMarkup(createElement(HlsVideo, { src: '/api/book/media/x.m3u8' }))
  assert.match(html, /^<video /)
  assert.match(html, /controls=""/)
  assert.match(html, /data-media-type="video"/)
  assert.doesNotMatch(html, /autoplay/)
  assert.doesNotMatch(html, /src="/, 'src 由 effect 挂，首屏不该有')
})
