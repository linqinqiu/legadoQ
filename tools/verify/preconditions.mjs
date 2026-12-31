// 「库有多大」这类门禁只在有真实书库的机器上有意义：CI 干净检出 / 新机器是空库，
// 空库上「5,000 个源的虚拟滚动」「超过 300 个源才不自动开跑」这类判据没有对象可测。
//
// 这类情况按**没测到**处理：SKIP + 写明门槛与实际规模，退出码 0；
// 不把它报成「测了但坏了」——那是两回事，混在一起只会让门禁长期红、红了也没人看。
//
// 什么时候这条会真的判 FAIL：书源数达标之后，断言本身不成立。判据一条没放松。
import { BASE } from './env.mjs'

export async function sourceScale() {
  const response = await fetch(`${BASE}/api/sources`)
  if (!response.ok) throw new Error(`GET /api/sources → HTTP ${response.status}`)
  const list = await response.json()
  return { total: list.length, enabled: list.filter(source => source.enabled).length, list }
}

/**
 * 书源数不到门槛就 SKIP 退出；到门槛返回规模，调用方照常跑判据。
 * why 写成「这条判的是什么」，SKIP 行会带上实际规模，便于区分"空库"与"库缩水了"。
 */
export async function skipUnlessSources(minimum, why) {
  const scale = await sourceScale()
  if (scale.total >= minimum) return scale
  console.log(`SKIP —— ${why}`)
  console.log(`  当前书库 ${scale.total} 个书源（启用 ${scale.enabled}），门槛 ${minimum}：空库上这条没有判据可测。`)
  process.exit(0)
}
