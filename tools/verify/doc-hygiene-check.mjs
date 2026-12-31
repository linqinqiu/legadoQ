// doc-hygiene-check.mjs —— 文档卫生门禁：索引覆盖 / STRUCTURE 登记 / 根目录白名单 / 相对链接可达。
//
// 为什么有这条门禁（2026-12-06）：`docs/engineering/audit/directory/08-RECOMMENDED-STRUCTURE.md` §3
// 早在 2026-11-14 就提过这份门禁，但一直没落地。三个多月里持续产生的四类漂移本来都能静态发现：
//   ① 新文档写完不进索引——落地前实测 `docs/` 下有 26 份 md 没有任何索引提到过它们（含目录审计
//      的 8 份分册、7 份阅读器/规则研究、9 份工程日志）；文档越多，"找到了但没人知道它存在"越严重。
//   ② 新目录不进 STRUCTURE 职责表——`core`、`examples`、`extensions`、
//      `gradle`、`plugins`、`.githooks`、`docs/development` 全部实际存在
//      且在用，职责表里查不到，"新增文件放哪里"就只能靠猜。
//   ③ 根目录散文件——STRUCTURE 原则 3 写着"根目录只放入口"，但没有任何机器口径，加不加全靠自觉。
//   ④ 文档里的相对链接指向已迁移或已归档的文件，旧路径原地失效。
// 人肉 review 抓不住这四类（漏一次就是永久漏掉），所以钉成门禁。
//
// 口径说明（不写清楚，门禁只会制造噪音）：
//   - 索引覆盖按**文件名**匹配，不按链接语法匹配。`docs/engineering/README.md` 列举分册用的是
//     纯文字（"01 根目录～08 建议结构"那种写法本来就不产生链接），只查链接会把"名字写了、
//     语法没写"误判成未登记，逼人造无意义的链接。
//   - 索引面 = 仓库里所有 `README.md` + `AGENTS.md` + `docs/STRUCTURE.md`。目录自己的 README
//     算该目录的索引（`docs/sessions/` 由 `docs/sessions/README.md` 索引，不必每轮挤进总目录）。
//   - 快照区（`docs/research|sessions|archive|engineering/`、`docs/restructure/`）**不扫链接**：
//     本仓库纪律是"旧快照里的路径按当时写，不回改"，扫它只会把纪律判成错误。
//   - 根目录散 log 只报不计红：那是别的任务的在途产物，门禁无权替人删文件。
//
// 全程只读、离线可跑（不碰服务、不碰浏览器）。
// 跑法：node tools/verify/doc-hygiene-check.mjs

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 不复用 tools/verify/env.mjs：那个模块在 import 期就会 mkdir 截图目录、mkdtemp 建临时目录，
// 还会去探测 Chrome 路径。本门禁只读仓库文件，不该有这些副作用。
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const results = []
// note=true 的行**只报不计红**：那是等人处置的现场状态，不是仓库坏了。
const check = (name, ok, detail = '', note = false) => results.push({ name, ok: note ? null : !!ok, detail, note })

const read = rel => {
  try {
    return fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8')
  } catch {
    return ''
  }
}

/**
 * git 取不到清单时不许抛栈：Windows 上 `detected dubious ownership` 是常态（换盘符/换用户跑），
 * 抛一个 Error 只会让人去翻"是不是脚本坏了"，而真相是"这个目录 git 不肯认"。
 */
function gitFiles(args) {
  try {
    return execFileSync('git', args, { cwd: REPO_ROOT, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
      .toString('utf8').split('\0').filter(Boolean)
  } catch (error) {
    console.error(`\n[doc-hygiene] git ${args[0]} 失败，无法确定扫描面：${String(error.stderr || error.message).split('\n')[0]}`)
    console.error('  Windows 上多半是所有权没被信任：git config --global --add safe.directory <仓库根>')
    process.exit(1)
  }
}

const tracked = gitFiles(['ls-files', '-z'])
/**
 * 未跟踪但也没被 ignore 的文件要一起看：门禁只读 `git ls-files` 时，新写的文档在
 * `git add` 之前完全看不见 —— 实测那份未索引的新研究照样判绿。而"写完忘了进索引"恰恰
 * 发生在提交之前，所以本地跑必须能拦住它（`--exclude-standard` 会自动跳过 `docs/.scratch/`
 * 这类已忽略的草稿区）。
 */
const untracked = gitFiles(['ls-files', '-z', '--others', '--exclude-standard'])
const visible = [...new Set([...tracked, ...untracked])].filter(f => fs.existsSync(path.join(REPO_ROOT, f)))

// 空转哨兵：git 取不到文件时"全部通过"是假绿（dubious ownership、非 git 目录都会这样）。
if (tracked.length < 500) {
  console.error(`\n[doc-hygiene] 扫描面异常：git ls-files 只取到 ${tracked.length} 个文件，明显偏少。`)
  console.error('  此时「无缺口」不可信——请确认仓库根有效（Windows 上可能要 git config --add safe.directory）。')
  process.exit(1)
}

const mdFiles = visible.filter(f => f.endsWith('.md'))

/** 索引面：所有 README（含各目录自己的）+ AGENTS.md + STRUCTURE.md。 */
const INDEX_FILES = [...new Set([...mdFiles.filter(f => path.basename(f) === 'README.md'), 'AGENTS.md', 'docs/STRUCTURE.md'])]
  .filter(f => fs.existsSync(path.join(REPO_ROOT, f)))
const INDEX_BLOB = INDEX_FILES.map(read).join('\n')

// ① 索引覆盖：docs/ 与 docs/ 下每份文档，文件名要能在索引面里找到。
{
  const orphans = []
  for (const f of mdFiles) {
    const inScope = f.startsWith('docs/') || f.startsWith('docs/')
    if (!inScope) continue
    if (path.basename(f) === 'README.md') continue
    if (!INDEX_BLOB.includes(path.basename(f, '.md'))) orphans.push(f)
  }
  check(
    '① docs/ 与 docs/ 下每份文档都被索引收录',
    orphans.length === 0,
    orphans.length ? `\n      ${orphans.slice(0, 12).join('\n      ')}${orphans.length > 12 ? `\n      …共 ${orphans.length} 份` : ''}\n      修法：写进对应目录的 README（docs/ 根级文档进 docs/README.md），别只留在磁盘上。` : `索引面 ${INDEX_FILES.length} 份，覆盖全部文档`,
  )
}

// ② STRUCTURE 登记：docs/ 与  下每个一级目录都得在职责表里出现。
{
  const structure = read('docs/STRUCTURE.md')
  const firstLevel = prefix => {
    const dirs = new Set()
    for (const f of visible) {
      if (!f.startsWith(`${prefix}/`)) continue
      const parts = f.split('/')
      if (parts.length < 3) continue
      dirs.add(parts[1])
    }
    return [...dirs].sort()
  }
  const unregistered = []
  for (const prefix of ['docs']) {
    for (const dir of firstLevel(prefix)) {
      if (!structure.includes(`${prefix}/${dir}`)) unregistered.push(`${prefix}/${dir}/`)
    }
  }
  check(
    '② docs/ 与  的一级目录都在 STRUCTURE.md 登记职责',
    unregistered.length === 0,
    unregistered.length ? `\n      ${unregistered.join('\n      ')}\n      修法：在 docs/STRUCTURE.md「目录职责」表补一行（放什么 / 不放什么）。` : '全部已登记',
  )
}

// ③ 根目录白名单：仓库根只允许仓库级入口文件（STRUCTURE 原则 3 的机器口径）。
{
  const ROOT_ALLOW = new Set([
    '.cursorrules', '.gitattributes', '.gitignore',
    'AGENTS.md', 'CHANGELOG.md', 'CLAUDE.md', 'GEMINI.md', 'NOTICE.md',
    'README.md', 'RELEASES.md', 'RELEASING.md', 'CONTRIBUTING.md', 'SECURITY.md', 'MAINTENANCE-SLICES.md',
    'LICENSE', 'VERSION', 'BUILD_NUMBER', 'package.json',
    // 2026-12-31 扁平化：Gradle 工程根、Docker 与启动入口从 product/ 提到仓库根
    'settings.gradle', 'build.gradle', 'gradle.properties', 'gradlew', 'gradlew.bat', 'init-mirror.gradle',
    'Dockerfile', 'compose.yml', '.dockerignore', '.env.example', '.java-version', '.nvmrc',
    'start.cmd', 'start.mjs', 'stop.mjs',
  ])
  const strays = tracked.filter(f => !f.includes('/') && !ROOT_ALLOW.has(f)).sort()
  check(
    '③ 仓库根没有白名单外的跟踪文件',
    strays.length === 0,
    strays.length ? `\n      ${strays.join('\n      ')}\n      修法：移到 docs/、 或仓库外；确属仓库级入口再把它加进本门禁白名单。` : `白名单 ${ROOT_ALLOW.size} 项，实到 ${tracked.filter(f => !f.includes('/')).length} 项`,
  )
  // 散 log / 临时产物：要么已 gitignore、要么还没提交，都是**现场状态**而不是仓库坏了，
  // 所以只报不红（门禁无权替人删文件，也不该拦住别人正在跑的在途工作）。
  const rootFiles = fs.readdirSync(REPO_ROOT).filter(name => {
    try { return fs.statSync(path.join(REPO_ROOT, name)).isFile() && !name.startsWith('.') } catch { return false }
  })
  // 已登记的历史日志（2026-12-11 用户批准）：只认确切路径，不移动/不删除/不用通配。
  // 它们不是当前构建产物；后续 G0 文档卫生专项再决定归档或清理。
  const HISTORICAL_LOGS = new Set([
    'build-bk-full.log', 'build-bk1.log',
    'build-ds1.log', 'build-ds2.log', 'build-ds3.log',
    'build-full-wal.log', 'nohup.out',
  ])
  const junk = rootFiles.filter(name => /\.(log|tmp|bak|jsonl)$/i.test(name)).sort()
  const uncommittedRoot = untracked.filter(f => !f.includes('/')).sort()
  const registered = junk.filter(name => HISTORICAL_LOGS.has(name))
  const messy = [...new Set([...junk, ...uncommittedRoot])].filter(name => !HISTORICAL_LOGS.has(name))
  const detail = [
    registered.length ? `已登记历史日志 ${registered.length} 个：${registered.join(' ')}` : '',
    messy.length ? `${messy.length} 个：${messy.join(' ')} —— 建议移入 logs/、仓库外，或该入库的就登记进本门禁白名单` : '',
  ].filter(Boolean).join('；')
  check('③b 根目录没有散落的 log/临时/未提交文件（只报不计红）', messy.length === 0, detail || '干净', true)
}

// ④ 相对链接可达：非快照区的 md，正文里指向仓库文件的相对链接必须存在。
{
  const SNAPSHOT_ZONE = /^(docs\/(research|sessions|archive|engineering)\/|docs\/product\/restructure\/)/
  const broken = []
  let checkedLinks = 0
  for (const f of mdFiles) {
    if (SNAPSHOT_ZONE.test(f)) continue
    if (!fs.existsSync(path.join(REPO_ROOT, f))) continue
    const dir = path.dirname(f)
    for (const m of read(f).matchAll(/\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g)) {
      const raw = m[1]
      if (/^(https?:|mailto:|data:|#)/.test(raw)) continue
      // 占位与示例形状（`<数据目录>`、`docs/{A,B}.md`、`url`）不是真链接
      if (/[<>*{}"'`|\\]/.test(raw)) continue
      const target = raw.split('#')[0]
      if (!target) continue
      // 只判"像仓库内文件"的目标：带扩展名或带斜杠；裸词（`url`、`绝对地址`）是文档里的占位
      if (!/\.[a-z0-9]{2,5}$/i.test(target) && !target.includes('/')) continue
      checkedLinks++
      if (!fs.existsSync(path.resolve(REPO_ROOT, dir, target))) broken.push(`${f} → ${raw}`)
    }
  }
  check(
    '④ 非快照区文档的相对链接全部可达',
    broken.length === 0,
      broken.length ? `\n      ${broken.slice(0, 12).join('\n      ')}${broken.length > 12 ? `\n      …共 ${broken.length} 条` : ''}\n      修法：改成迁移后的现路径；确属历史叙述就把文档归进快照区。` : `扫了 ${checkedLinks} 条真链接`,
  )
}

// ⑤ 本地临时目录没有异常膨胀：`tmp` 是 `java.io.tmpdir` 的落点，sqlite-jdbc 每次启动都会把
//    原生库解压成一份新的 `sqlite-<ver>-<uuid>-sqlitejdbc.dll`（不回收），esbuild 也会留中间目录。
//    实测 2026-12-06 累积 **103 份 / 98 MB**，加上浏览器 profile 与编译缓存共 152 MB。
//    只报不计红：CI 上没有这个目录，本地也不该由门禁替人删（`scripts/clean-local` 才删）。
{
  const tmpDir = path.join(REPO_ROOT, 'tmp')
  let bytes = 0
  let natives = 0
  let files = 0
  const walk = dir => {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) walk(full)
      else if (e.isFile()) {
        files++
        try { bytes += fs.statSync(full).size } catch {}
        if (/^sqlite-.*-sqlitejdbc\.dll$/i.test(e.name)) natives++
      }
    }
  }
  walk(tmpDir)
  const mb = bytes / 1024 / 1024
  const detail = files === 0
    ? '干净'
    : `${mb.toFixed(1)} MB / ${files} 个文件，其中 sqlite 原生库 ${natives} 份 —— 超过 50 MB 建议跑 scripts/clean-local（Windows 用 .cmd，其余 bash .sh）`
  check('⑤ 本地临时目录没有异常膨胀（只报不计红）', mb <= 50, detail, true)
}

// 汇总
const bad = results.filter(r => r.ok === false)
for (const r of results) {
  const mark = r.ok === null ? 'NOTE' : r.ok ? 'PASS' : 'FAIL'
  console.log(`[${mark}] ${r.name}${r.detail ? `  — ${r.detail}` : ''}`)
}
const strict = results.filter(r => r.ok !== null)
console.log(`\n${strict.filter(r => r.ok).length}/${strict.length} PASS`)
if (bad.length) {
  console.log('\n修法总则：文档卫生的修法是**补登记**，不是删文档。快照不回改（本仓库文档纪律）。')
  process.exit(1)
}
