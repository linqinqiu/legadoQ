import fs from 'node:fs'
import path from 'node:path'

/**
 * 全部样式表语料，按 `main.tsx` 的 import 顺序拼接。
 *
 * 为什么需要它：2026-12-15 的门禁 G8 把 `styles.css` 按归属拆出四份特性样式
 * （书源 / 书架 / 阅读器 / AI），规则不再都躺在 `src/styles.css` 里。断言「某个类名有规则、
 * 某条规则带某个属性」的用例如果继续只读 `styles.css`，规则一迁出就误报「规则不存在」——
 * 那是测试没见过的新文件，不是样式丢了。
 *
 * 顺序不能随便排：`main.tsx` 里 `import` 的先后就是浏览器里的级联顺序，迁移过的规则
 * 靠这个顺序保持原有的同特异性优先级。所以这里的拼接顺序也从 `main.tsx` 读，不写死。
 * 没被 `main.tsx` 引入的样式表（组件级、按需加载）排在后面，它们不参与全局级联。
 */
const srcDir = path.resolve(import.meta.dirname, '../src')

function importedOrder(): string[] {
  const entry = fs.readFileSync(path.join(srcDir, 'main.tsx'), 'utf8')
  const out: string[] = []
  for (const m of entry.matchAll(/^\s*import\s+'(\.[^']+\.css)'/gm)) {
    const rel = m[1].replace(/^\.\//, '')
    if (fs.existsSync(path.join(srcDir, rel))) out.push(rel)
  }
  return out
}

function allCssFiles(): string[] {
  const every = fs.readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
    .filter(name => name.endsWith('.css'))
    .map(name => name.split(path.sep).join('/'))
  const ordered = importedOrder().filter(name => every.includes(name))
  const rest = every.filter(name => !ordered.includes(name)).sort()
  return [...ordered, ...rest]
}

export const CSS_FILES: readonly string[] = allCssFiles()

export function allCss(): string {
  return CSS_FILES.map(name => fs.readFileSync(path.join(srcDir, name), 'utf8')).join('\n')
}

/**
 * 只取「这条规则所在的那个文件」的全文。
 *
 * 拆分之后，`indexOf(a)`–`indexOf(b)` 那种「从 A 规则切到 B 规则」的取块写法不再成立：
 * A、B 可能落在不同文件里，中间会夹进别的特性的规则。要用这种写法就先定位归属文件，
 * 在文件内切 —— 归属跟着规则走，不对整个语料切。
 */
export function cssFileOf(needle: string): { name: string; text: string } {
  for (const name of CSS_FILES) {
    const text = fs.readFileSync(path.join(srcDir, name), 'utf8')
    if (text.includes(needle)) return { name, text }
  }
  throw new Error(`找不到包含 ${needle} 的样式表 —— 规则被删了还是换了选择器？`)
}
