// distribution-license-check.mjs —— 三种发行产物里必须带 GPL-3.0 正文与源码出处。
//
// 为什么有这条门禁（2026-12-06）：`docs/product/LICENSE` 是 GPL-3.0 全文、仓库根 `NOTICE.md`
// 是 MIT/GPL 的路径边界说明，但**构建产物里原来一份都没有**：
//   - `legado.jar` 单独拷到别的机器 = 一份没有许可证、没有源码地址的二进制；
//   - 桌面包（`legadoq-desktop-*.zip`）同理，而 GPL-3.0 第 6 条要求随二进制给对应源码；
//   - 容器镜像也是分发。
// 于是三处补齐：jar 的 `processResources`、`Dockerfile` 的 `COPY`、`package-desktop.mjs` 的镜像根。
// 这条门禁钉的就是"这三处还在，而且内容真的是 GPL-3.0 + 源码地址"——
// 光有文件不算，用户拿到一个写着 MIT 的 LICENSE 比没有更糟。
//
// 判据分两层：
//   A. 静态（总能跑）：许可证正文形状、`docs/product/NOTICE.md` 内容、三处打包接线在位。
//   B. 产物（有就验）：`app/build/resources/main/LICENSE` 与 `NOTICE.md` 是否真的落到资源里
//      （这条抓"接线写了但 Gradle 没执行"）；产物没构建时记 NOTE，不判红。
//
// 离线可跑（不需要服务/浏览器）。
//
// 跑法：node tools/verify/distribution-license-check.mjs

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const repo = (...p) => path.join(ROOT, ...p)
const read = p => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '')

const results = []
const check = (name, ok, detail = '') => results.push({ name, ok: !!ok, detail })
const note = (name, detail) => results.push({ name, ok: true, detail, note: true })

// ---- A. 许可证正文与来源说明 ----
const license = read(repo('LICENSE'))
check('docs/product/LICENSE 存在且非空', license.length > 1000, `${license.length} 字符`)
check(
  'docs/product/LICENSE 是 GPL-3.0 正文',
  /GNU GENERAL PUBLIC LICENSE/.test(license) && /Version 3, 29 June 2007/.test(license),
  '开头不是 GPL-3.0 —— 产物里的许可证必须与  的许可一致',
)

const notice = read(repo('NOTICE.md'))
check('docs/product/NOTICE.md 存在', notice.length > 0)
check('NOTICE 写明 GPL-3.0 分发', /GNU General Public License|GPL-3\.0/.test(notice))
check(
  'NOTICE 给出源码获取地址（GPL-3.0 §6 的对应源码）',
  /https:\/\/github\.com\/linqinqiu\/legadoQ/.test(notice),
  '没有源码地址，二进制接收方拿不到对应源码',
)

// ---- B. 三处打包接线 ----
const gradle = read(repo('app', 'build.gradle'))
check(
  'jar：processResources 打进 LICENSE 与 NOTICE.md',
  /from\("\$\{rootProject\.projectDir\}\/LICENSE"\)/.test(gradle) &&
    /from\("\$\{rootProject\.projectDir\}\/NOTICE\.md"\)/.test(gradle),
  'app/build.gradle 的 processResources 缺其一',
)
check(
  'jar：两个动态 from 已登记为任务输入',
  /bundledLicenseFiles/.test(gradle),
  '不登记输入 → 改了许可证 Gradle 仍判 UP-TO-DATE',
)

const dockerfile = read(repo('Dockerfile'))
check(
  '镜像：COPY LICENSE NOTICE.md',
  /COPY\s+LICENSE\s+NOTICE\.md\s/.test(dockerfile),
  '容器也是分发形态',
)

const desktop = read(repo('scripts', 'package-desktop.mjs'))
check(
  '桌面包：LICENSE.txt / NOTICE.txt 进镜像根',
  /LICENSE\.txt/.test(desktop) && /NOTICE\.txt/.test(desktop),
  'package-desktop.mjs 没有随包复制许可证',
)

// ---- C. 产物证据（有就验） ----
const resMain = repo('app', 'build', 'resources', 'main')
if (fs.existsSync(resMain)) {
  for (const name of ['LICENSE', 'NOTICE.md']) {
    check(`产物：resources/main/${name} 已落盘`, fs.existsSync(path.join(resMain, name)))
  }
} else {
  note('产物：resources/main 尚未构建', '跳过产物层判据（先跑 npm run build 才会验到）')
}

// ---- 汇总 ----
const bad = results.filter(r => !r.ok)
for (const r of results) {
  const mark = r.note ? 'NOTE' : r.ok ? 'PASS' : 'FAIL'
  const detail = r.detail && (!r.ok || r.note) ? `  — ${r.detail}` : ''
  console.log(`[${mark}] ${r.name}${detail}`)
}
console.log(`\n${results.length - bad.length}/${results.length} PASS`)
if (bad.length) process.exit(1)
