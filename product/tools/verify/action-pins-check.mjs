// action-pins-check.mjs —— CI 里每条 `uses:` 都必须钉到 40 位 commit SHA。
//
// 为什么有这条门禁（2026-12-06）：`.github/workflows/` 里 53 处 `uses:` 原来全部写的是
// 可移动标签（`@v4`），标签由上游随时改指向 —— 上游账号被盗或维护者手滑推一次，
// 下一次 CI 就跑在别人写入的代码上，而且**版本号看起来完全没变**（仍是 `@v4`）。
// 钉 SHA 之后升级必须显式改这一行、走一次 PR，才有人看得见。
// 单靠"我们自己记得钉"，过两周就会被新加的一行 `@v4` 悄悄破掉，所以用门禁钉住。
//
// 三件事一起验（缺一个都等于没落地）：
//   ① `.github/workflows/*.yml` 里每条 `uses: <repo>@<ref>` 的 ref 是 40 位小写 hex；
//      `docker://` 形式（直接拉镜像）不在范围内，跳过；`uses: ./.github/workflows/x.yml`
//      是仓库内可复用 workflow（2026-12-21 起 build-jar.yml 这样调 gates.yml），没有外部 ref
//      可钉，只校验目标文件确实在库里 —— 不能因为它在而连别处也放行。
//   ② `.github/dependabot.yml` 存在且声明了 `github-actions` 生态 ——
//      钉死 SHA 之后就没人会自动升级，等于把依赖冻住，这是必须配套的代价。
//   ③ 钉住的行后面带 `# vX.Y.Z` 注释 —— 否则半年后没人知道这串 hex 是什么版本。
//
// 全程只读，离线可跑（不需要服务、不需要浏览器）。
//
// 跑法：node tools/verify/action-pins-check.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const WORKFLOWS = path.join(REPO_ROOT, '.github', 'workflows')
const DEPENDABOT = path.join(REPO_ROOT, '.github', 'dependabot.yml')

const results = []
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail })

// ① 逐行扫 uses:
const files = fs.existsSync(WORKFLOWS)
  ? fs.readdirSync(WORKFLOWS).filter(n => n.endsWith('.yml') || n.endsWith('.yaml')).sort()
  : []
check('找到 .github/workflows', files.length > 0, files.length ? `${files.length} 个文件` : WORKFLOWS)

let total = 0
let localUses = 0
const missingLocal = []
const unpinned = []
const noComment = []
for (const file of files) {
  const lines = fs.readFileSync(path.join(WORKFLOWS, file), 'utf8').split('\n')
  lines.forEach((line, i) => {
    const m = line.match(/^\s*(?:-\s*)?uses:\s*(\S+)(\s+#.*)?\s*$/)
    if (!m) return
    const spec = m[1]
    if (spec.startsWith('docker://')) return // 镜像不是 action，不在此门禁范围
    if (spec.startsWith('./')) { // 仓库内可复用 workflow：无外部 ref，只确认目标文件在库内
      localUses++
      if (!fs.existsSync(path.join(REPO_ROOT, spec))) missingLocal.push(`${file}:${i + 1}  ${spec}`)
      return
    }
    total++
    const at = spec.lastIndexOf('@')
    const ref = at >= 0 ? spec.slice(at + 1) : ''
    if (!/^[0-9a-f]{40}$/.test(ref)) {
      unpinned.push(`${file}:${i + 1}  ${spec}`)
      return
    }
    if (!/#\s*v\d/.test(line)) noComment.push(`${file}:${i + 1}  ${spec}`)
  })
}
check('工作流里至少有 uses: 行', total > 0, `共 ${total} 条`)
check('本地可复用 workflow 引用存在', missingLocal.length === 0, missingLocal.length ? missingLocal.join('\n') : `${localUses} 条（无外部 ref，不参与钉 SHA）`)
check('全部钉 40 位 commit SHA', unpinned.length === 0, unpinned.length ? unpinned.join('\n') : `${total}/${total}`)
check(
  '钉住的行带 # vX.Y 版本注释',
  noComment.length === 0,
  noComment.length ? noComment.join('\n') : '全部带注释',
)

// ② dependabot 必须配 github-actions，否则钉 SHA = 冻结依赖
let dependabot = ''
try {
  dependabot = fs.readFileSync(DEPENDABOT, 'utf8')
} catch { /* 下面判红 */ }
check('.github/dependabot.yml 存在', dependabot.length > 0, DEPENDABOT)
check(
  'dependabot 跟踪 github-actions',
  /package-ecosystem:\s*["']?github-actions["']?/.test(dependabot),
  '缺这一项就没有自动升级 PR',
)

// 汇总
const bad = results.filter(r => !r.ok)
for (const r of results) {
  const mark = r.ok ? 'PASS' : 'FAIL'
  const detail = r.detail ? `  — ${r.detail}` : ''
  console.log(`[${mark}] ${r.name}${detail}`)
}
console.log(`\n${results.length - bad.length}/${results.length} PASS`)
if (bad.length) {
  console.log('\n修法：把 uses: <repo>@<tag> 改成 uses: <repo>@<40 位 SHA> # vX.Y.Z（SHA 从 upstream tag 取）')
  process.exit(1)
}
