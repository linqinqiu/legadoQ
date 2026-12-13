package io.legado.devhub

import io.legado.model.DevHubGitStatus
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import java.util.concurrent.TimeUnit

/**
 * 只读探测本仓库的 Git 状态（D4 自动接入 · Git 这一路）。
 *
 * 三条纪律：
 * 1. **不碰工作树**：只跑 `rev-parse` / `log` / `diff --name-only` / `status --porcelain`，
 *    不 add、不 commit、不 checkout；探测失败绝不写任何文件。
 * 2. **无 shell**：`ProcessBuilder` 参数数组直传，路径里的空格/中文/引号不需要再转义一层。
 * 3. **必有超时**：单条命令 10s；超时 kill 并返回 `unavailable`，不让看板被一个卡住的 git 拖死。
 *
 * 结果缓存 60s：页面 20s 轮询一次，没必要每次都 fork 一个进程。
 */
object GitProbe {

    private const val COMMAND_TIMEOUT_SECONDS = 10L
    private const val CACHE_TTL_MS = 60_000L
    private const val MAX_CHANGED_FILES = 50

    /** 向上找 `.git`（工作树里是目录，worktree/submodule 里可能是文件）。找不到返回 null。 */
    fun locateRepoRoot(start: Path = Paths.get("").toAbsolutePath()): Path? {
        var current: Path? = start
        while (current != null) {
            if (Files.exists(current.resolve(".git"))) return current
            current = current.parent
        }
        return null
    }

    @Volatile
    private var cacheKey: String? = null

    @Volatile
    private var cachedAt: Long = 0L

    @Volatile
    private var cached: DevHubGitStatus = unavailable("未探测")

    fun probe(start: Path = Paths.get("").toAbsolutePath(), now: Long = System.currentTimeMillis()): DevHubGitStatus {
        val root = locateRepoRoot(start) ?: return unavailable("未找到 .git：当前目录不在 Git 仓库内").also { remember("-", now, it) }
        val key = root.toString()
        cacheKey?.let { cachedKey -> if (cachedKey == key && now - cachedAt < CACHE_TTL_MS) return cached }

        val status = runProbe(root)
        remember(key, now, status)
        return status
    }

    private fun remember(key: String, now: Long, status: DevHubGitStatus) {
        cacheKey = key
        cachedAt = now
        cached = status
    }

    /** 清缓存（测试用；生产只有 TTL 自然过期）。 */
    fun clearCache() {
        cacheKey = null
        cachedAt = 0L
    }

    private fun unavailable(error: String): DevHubGitStatus = DevHubGitStatus(available = false, error = error)

    private data class CommandResult(val ok: Boolean, val output: String, val error: String?)

    private fun run(root: Path, vararg args: String): CommandResult {
        val process = try {
            ProcessBuilder(listOf("git") + args.toList())
                .directory(root.toFile())
                .redirectErrorStream(true)
                .start()
        } catch (error: Exception) {
            return CommandResult(false, "", "无法启动 git：${error.message ?: error.javaClass.simpleName}")
        }
        return try {
            if (!process.waitFor(COMMAND_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                process.destroyForcibly()
                return CommandResult(false, "", "git ${args.firstOrNull() ?: ""} 超时（${COMMAND_TIMEOUT_SECONDS}s）")
            }
            val output = process.inputStream.bufferedReader().readText().trim()
            if (process.exitValue() != 0) {
                CommandResult(false, output, "git ${args.firstOrNull() ?: ""} 退出码 ${process.exitValue()}：${output.take(200)}")
            } else {
                CommandResult(true, output, null)
            }
        } finally {
            process.destroy()
        }
    }

    private fun runProbe(root: Path): DevHubGitStatus {
        val head = run(root, "rev-parse", "HEAD")
        if (!head.ok) return unavailable(head.error ?: "rev-parse 失败")

        val log = run(root, "log", "-1", "--format=%H%x00%an%x00%aI%x00%s")
        val fields = if (log.ok) log.output.split('\u0000') else emptyList()
        val status = run(root, "status", "--porcelain")
        val changed = if (status.ok) {
            status.output.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.take(MAX_CHANGED_FILES).toList()
        } else {
            emptyList()
        }
        return DevHubGitStatus(
            available = true,
            head = head.output.takeIf { it.length in 40..64 },
            lastCommitAuthor = fields.getOrNull(1)?.takeIf { it.isNotBlank() },
            lastCommitAt = fields.getOrNull(2)?.takeIf { it.isNotBlank() },
            dirty = changed.isNotEmpty(),
            changedFiles = changed,
        )
    }
}
