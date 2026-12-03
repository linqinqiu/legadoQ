// TTS 上下文（2026-12-04「全部重开」审计）：`tts/ReaderTtsContext.tsx` 是唯一还没有直接判据的
// 朗读文件。它本身没逻辑，价值全在「Provider 必须在 ReaderTtsManager 外层」这条约束上——
// 11-04 的回归就是把 Provider 放进子组件，父组件读不到。这里用 SSR 钉住两条：
// 1) Provider 里能拿到值；2) Provider 外调用 useTts 必须显式报错（否则会静默拿到 null）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TtsContext, TtsContextValue, useTts } from '../src/features/reader/tts/ReaderTtsContext.js'

const FakeConsumer = () => {
  const value = useTts()
  return createElement('span', null, String((value as unknown as { marker: string }).marker))
}

test('朗读上下文：Provider 内能读到同一份 hook 返回值', () => {
  const fake = { marker: 'ok' } as unknown as TtsContextValue
  const html = renderToStaticMarkup(
    createElement(TtsContext.Provider, { value: fake }, createElement(FakeConsumer)),
  )
  assert.ok(html.includes('ok'), `Provider 里的消费者应读到值，实际：${html}`)
})

test('朗读上下文：Provider 外调用 useTts 直接抛错，不静默返回 null', () => {
  assert.throws(
    () => renderToStaticMarkup(createElement(FakeConsumer)),
    /useTts 必须在 <ReaderTtsManager> 内部使用/,
  )
})
