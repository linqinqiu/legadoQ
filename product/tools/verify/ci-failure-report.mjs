#!/usr/bin/env node
// CI 失败时把「为什么失败」打成 GitHub 注解（::error::），而不是只留一句
// "Process completed with exit code 1"。
//
// 起因（2026-12-06）：c8268f2 上 build-jar 的「Run Web & Server Verification Tests」
// 与 gates 的「构建前端与 jar」两个 step 同时红，jobs API 只能看到结论，日志接口
// 未登录恒 403，于是只能对着 commit 猜。注解走 check-runs API 是**匿名可读**的，
// 把失败用例名和日志尾巴塞进去，就等于给这种「红了但看不见为什么」的场景装了个窗口。
//
// 只在 GitHub Actions 里干活（本地跑是空操作），且**永不失败**：它自己红掉会盖住
// 真正的失败原因。
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../../..')
const PRODUCT = join(ROOT, 'product')
const MAX_ANNOTATIONS = 12
const TAIL_LINES = 25

function emit(level, title, message) {
  // GitHub 的工作流命令：换行/百分号/冒号会破坏解析，先归一。
  const clean = (s) => String(s).replace(/\r/g, '').replace(/\n/g, ' ⏎ ').replace(/%/g, '%25').slice(0, 400)
  console.log(`::${level} title=${clean(title)}::${clean(message)}`)
}

function walkXml(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) walkXml(p, out)
    else if (name.endsWith('.xml')) out.push(p)
  }
  return out
}

function reportTestFailures() {
  const dir = join(PRODUCT, 'app/build/test-results/test')
  const files = walkXml(dir)
  if (files.length === 0) {
    emit('notice', '没有测试报告', `${dir} 不存在或为空`)
    return
  }
  let count = 0
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    // <testcase name="..." classname="..."> 后面紧跟 <failure message="..."> 或 <error ...>
    const re = /<testcase\b[^>]*name="([^"]*)"[^>]*classname="([^"]*)"[^>]*>\s*<(failure|error)\b([^>]*)>/g
    let m
    while ((m = re.exec(text)) !== null) {
      if (count >= MAX_ANNOTATIONS) return
      const [, testName, className, kind, attrs] = m
      const msg = /message="([^"]*)"/.exec(attrs)?.[1] ?? '(无 message 属性)'
      emit('error', `${className}.${testName}`, `${kind}: ${msg}`)
      count++
    }
  }
  if (count === 0) emit('notice', '测试报告里没有失败项', `扫描了 ${files.length} 个 xml`)
}

function tailFile(path) {
  if (!path || !existsSync(path)) return null
  const lines = readFileSync(path, 'utf8').split('\n')
  return lines.slice(Math.max(0, lines.length - TAIL_LINES)).join('\n').trim()
}

function reportLogTails(args) {
  const logs = args.filter((a) => a.startsWith('--log=')).map((a) => a.slice('--log='.length))
  for (const raw of logs) {
    const path = raw.startsWith('/') ? raw : join(PRODUCT, raw)
    const tail = tailFile(path)
    if (!tail) {
      emit('notice', `没有日志 ${raw}`, '文件不存在，可能是失败发生在它之前')
      continue
    }
    emit('error', `日志尾巴 ${raw}（最后 ${TAIL_LINES} 行）`, tail)
  }
}

if (process.env.GITHUB_ACTIONS !== 'true') {
  console.log('SKIP  不在 GitHub Actions 里，跳过失败注解')
  process.exit(0)
}

const args = process.argv.slice(2)
try {
  reportTestFailures()
  reportLogTails(args)
} catch (err) {
  emit('notice', '失败注解自身出错（不影响真实失败结论）', String(err?.message ?? err))
}
process.exit(0)
