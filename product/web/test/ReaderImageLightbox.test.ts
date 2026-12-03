import assert from 'node:assert/strict'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReaderImageLightbox } from '../src/features/reader/ReaderImageLightbox'

/**
 * 图片灯箱的渲染判据（R3 审计：`ReaderImageLightbox` 此前没有任何测试）。
 *
 * 只验「一屏里必须有什么」：关闭键、图片、缩放工具条、提示文案、初始 100%。
 * 交互（滚轮/拖动/双击）是纯函数 + 事件接线，算术在 `imageZoom.ts` 已有判据；
 * 本仓前端没有 jsdom，这里只做静态渲染，不碰事件。
 */
const html = renderToStaticMarkup(React.createElement(ReaderImageLightbox, { src: 'https://img.example/a.jpg', onClose: () => {} }))

test('灯箱画出图片与可关闭/可缩放的全部入口', () => {
  assert.match(html, /class="overlay-backdrop is-viewer"/)
  assert.match(html, /class="reader-image-lightbox"/)
  assert.match(html, /<img[^>]+src="https:\/\/img\.example\/a\.jpg"/)
  assert.match(html, /aria-label="关闭预览"/)
  assert.match(html, /aria-label="缩小"/)
  assert.match(html, /aria-label="放大"/)
  assert.match(html, />复位</)
  assert.match(html, /滚轮缩放 · 拖动平移 · 双击复位/)
})

test('初始 100%，缩小键不可点（已在最小倍率）', () => {
  assert.match(html, />100%</)
  // 初始 scale=1，缩小按钮 disabled。
  const zoomOut = html.match(/<button[^>]*aria-label="缩小"[^>]*>/)?.[0] ?? ''
  assert.match(zoomOut, /disabled/)
})

test('图片不能被浏览器原生拖拽抢走手势', () => {
  assert.match(html, /<img[^>]+draggable="false"/)
})
