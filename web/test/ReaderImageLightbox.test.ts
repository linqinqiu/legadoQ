import assert from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReaderImageLightbox } from '../src/features/reader/ReaderImageLightbox.tsx'

const render = (src: string) => renderToStaticMarkup(createElement(ReaderImageLightbox, { src, onClose: () => {} }))

test('图片预览是可访问对话框，图片用传进来的地址', () => {
  const html = render('http://127.0.0.1:1234/api/book/media/img?u=a')
  assert.match(html, /role="dialog"/)
  assert.match(html, /aria-label="图片预览"/)
  assert.match(html, /<img [^>]*src="http:\/\/127\.0\.0\.1:1234\/api\/book\/media\/img\?u=a"/)
  assert.match(html, /draggable="false"/)
})

test('初始缩放 100%，缩小键不可点、放大键可点', () => {
  const html = render('/x.png')
  assert.match(html, /class="reader-image-lightbox-zoom">100%</)
  assert.match(html, /<button[^>]*aria-label="缩小"[^>]*disabled=""/)
  assert.match(html, /<button[^>]*aria-label="放大"(?![^>]*disabled)/)
})

test('提示与关闭按钮都在', () => {
  const html = render('/x.png')
  assert.match(html, /滚轮缩放 · 拖动平移 · 双击复位/)
  assert.match(html, /aria-label="关闭预览"/)
  assert.match(html, />复位</)
})
