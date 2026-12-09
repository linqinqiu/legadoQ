// 门禁自己的收尾动作也得守住一条线：探针写进**用户数据目录**（product/data/…）的文件，
// 不能 fs.rmSync 永久删。这里统一走回收站，删完回读确认，失败就把门禁标红，
// 而不是留一句"应该删掉了"。
//
// Windows 走 shell 回收站；其他平台走 freedesktop Trash（~/.local/share/Trash，
// 与文件管理器里"移到回收站"是同一个目录，用户能原样还原）。两条路都要求
// "能还原"，所以都不允许退化 rmSync —— 回收站不可用时宁可标红。
//
// 为什么单独一个模块：backup-upload-check / rss-check / toc-rule-check 都有
// 「探针造的条目探针自己收掉」这一段，各自 copy 一份迟早有人写成 rmSync。
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** 把文件送进回收站。返回 { deleted, error } —— deleted 只认"回读确实不存在"。 */
export function recycleFile(absPath) {
  if (!fs.existsSync(absPath)) return { deleted: false, missing: true, error: '' }
  const winPath = path.resolve(absPath)
  if (process.platform !== 'win32') return recycleFreedesktop(winPath)
  try {
    // 单引号里再出现单引号得按 PS 规则 doubled；路径来自我们自己拼的夹具名，仍然按最稳的写法处理
    const literal = winPath.replace(/'/g, "''")
    const script = 'Add-Type -AssemblyName Microsoft.VisualBasic; '
      + `[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('${literal}', 'OnlyErrorDialogs', 'SendToRecycleBin')`
    execFileSync('powershell.exe', ['-NoProfile', '-Command', script],
      { windowsHide: true, stdio: 'ignore', timeout: 60000 })
  } catch (error) {
    return { deleted: fs.existsSync(winPath) === false, error: (error.message || String(error)).split('\n')[0] }
  }
  return { deleted: !fs.existsSync(winPath), error: '' }
}

/**
 * freedesktop Trash：文件移到 Trash/files，同时在 Trash/info 写一份 .trashinfo 记下原路径，
 * 用户从文件管理器能"还原"到原位。回收站目录不可写时返回错误，由调用方标红。
 */
export function recycleFreedesktop(absPath) {
  const base = process.env.XDG_DATA_HOME
    ? path.join(process.env.XDG_DATA_HOME, 'Trash')
    : path.join(os.homedir(), '.local', 'share', 'Trash')
  try {
    const files = path.join(base, 'files')
    const info = path.join(base, 'info')
    fs.mkdirSync(files, { recursive: true })
    fs.mkdirSync(info, { recursive: true })
    // 回收站里可能已经有同名的、用户自己删的文件 —— 绝不覆盖，撞名就加序号
    const name = path.basename(absPath)
    const ext = path.extname(name)
    const stem = name.slice(0, name.length - ext.length)
    let candidate = name
    for (let i = 1; fs.existsSync(path.join(files, candidate)) || fs.existsSync(path.join(info, `${candidate}.trashinfo`)); i++) {
      candidate = `${stem}.${i}${ext}`
    }
    const encoded = encodeURI(absPath).replace(/[#?]/g, ch => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`)
    const deletionDate = new Date().toISOString().slice(0, 19)
    fs.writeFileSync(path.join(info, `${candidate}.trashinfo`),
      `[Trash Info]\nPath=${encoded}\nDeletionDate=${deletionDate}\n`, 'utf8')
    const target = path.join(files, candidate)
    try {
      fs.renameSync(absPath, target)
    } catch (error) {
      if (error.code !== 'EXDEV') throw error
      // 跨盘（数据目录和家目录不在同一个盘）：先复制再删原件，语义仍是"进回收站"
      fs.copyFileSync(absPath, target)
      fs.unlinkSync(absPath)
    }
    return { deleted: !fs.existsSync(absPath), error: '' }
  } catch (error) {
    return { deleted: !fs.existsSync(absPath), error: (error.message || String(error)).split('\n')[0] }
  }
}

/**
 * 只有内容逐字等于探针夹具时才回收 —— 用户对得上号的真实文件（同名但内容不同）绝不许被门禁动。
 * 返回一行给 ok() 用的说明文字，同时把"该不该继续红"交给调用方判断。
 */
export function recycleOwnFixture(absPath, ownFixtureText) {
  if (!fs.existsSync(absPath)) return { existed: false, deleted: false, detail: '数据目录里没有这个条目' }
  const text = fs.readFileSync(absPath, 'utf8')
  if (text !== ownFixtureText) return { existed: true, deleted: false, detail: '内容不是本探针的夹具，保留不动' }
  const result = recycleFile(absPath)
  if (result.deleted) return { existed: true, deleted: true, detail: '已送进回收站（内容逐字等于本探针夹具）' }
  // 回收站这条路走不通（比如没有 Shell 环境）——退而求其次也不能永久删，直接把门禁标红让人来看
  return { existed: true, deleted: false, detail: `送回收站失败：${result.error || '回读仍存在'}`, stale: true }
}
