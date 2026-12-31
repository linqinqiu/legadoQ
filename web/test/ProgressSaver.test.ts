import test from 'node:test'
import assert from 'node:assert/strict'
import { createProgressSaver, type ProgressSnapshot } from '../src/features/reader/content/progressSaver'

/**
 * G1-02-B P3 写侧守卫。
 *
 * 钉住两件事：`charOffset=-1`（段首降级的占位）与非安全整数**永不进入 save**，
 * 但章节/比例照常存；合法位置与旧校验值原样透传（P3 不改变老数据形态）。
 */

const base = { chapterUrl: 'u1', chapterIndex: 3, scrollPosition: 0.25 }

function capture() {
  const calls: ProgressSnapshot[] = []
  const saver = createProgressSaver(async snapshot => { calls.push(snapshot) })
  return { calls, saver }
}

test('charOffset=-1 被丢弃，只存章节与比例', async () => {
  const { calls, saver } = capture()
  saver.persist({ ...base, position: { charOffset: -1, paragraphAnchor: 'p2', positionChecksum: 'v2:x:y' } })
  await new Promise(r => setTimeout(r, 0))
  assert.equal(calls.length, 1)
  assert.equal(calls[0].position, undefined)
  assert.equal(calls[0].chapterIndex, 3)
  assert.equal(calls[0].scrollPosition, 0.25)
})

test('非安全整数同样丢弃', async () => {
  const { calls, saver } = capture()
  saver.persist({ ...base, position: { charOffset: Number.NaN, paragraphAnchor: 'p1', positionChecksum: '0123abcd' } })
  await new Promise(r => setTimeout(r, 0))
  assert.equal(calls[0].position, undefined)
})

test('合法位置原样进入（含 v2 校验值）', async () => {
  const { calls, saver } = capture()
  const position = { charOffset: 640, paragraphAnchor: 'p7', positionChecksum: 'v2:' + 'a'.repeat(32) + ':' + 'b'.repeat(32) }
  saver.persist({ ...base, position })
  await new Promise(r => setTimeout(r, 0))
  assert.deepEqual(calls[0].position, position)
})

test('旧 8 位校验值不被改写', async () => {
  const { calls, saver } = capture()
  saver.persist({ ...base, position: { charOffset: 12, paragraphAnchor: 'p0', positionChecksum: 'deadbeef' } })
  await new Promise(r => setTimeout(r, 0))
  assert.equal(calls[0].position?.positionChecksum, 'deadbeef')
})
