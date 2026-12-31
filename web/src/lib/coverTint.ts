/**
 * 无封面书的稳定色相：同一本书跨页面、刷新、重启都保持同一个颜色。
 *
 * 借鉴上游 Reader 的 cover-tint：书名散列到 12 档 × 30°，只用作低强度染色；
 * 具体明暗由样式层混入当前主题令牌，因此浅色、暗色与自定义皮肤都能跟着变。
 */
export function coverHue(title: string): number {
  let hash = 5381
  for (const character of title) hash = (Math.imul(hash, 33) + character.codePointAt(0)!) >>> 0
  return (hash % 12) * 30
}

/** 给占位封面的第一层叠一层极淡的书名色相；保留下面的主题渐变。 */
export function coverTintBackground(title: string): string {
  return `linear-gradient(180deg, hsl(${coverHue(title)} 46% 52% / 16%), transparent 62%), linear-gradient(180deg, var(--accent-soft), var(--surface) 44%), var(--surface)`
}
