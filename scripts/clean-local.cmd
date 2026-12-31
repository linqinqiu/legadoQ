@echo off
REM 安全清理本地「可再生产物」（全部已被 .gitignore 忽略）。
REM 用法：scripts\clean-local.cmd [--dry-run]
REM
REM 设计约束（对应 docs\STRUCTURE.md「禁止 git clean -fd」）：
REM   - 只删能由 npm start / gradle / CI 重建的产物；
REM   - 绝不碰用户数据：data（书库 DB）、legado-releases（含书库副本+发行包）、node_modules。
setlocal enabledelayedexpansion
cd /d "%~dp0.."

set DRY=0
if /I "%~1"=="--dry-run" set DRY=1

echo == legado 本地清理 ==
echo 提示：删除构建产物前建议先运行 npm run stop（避免运行实例占用文件）。

for %%D in (dist build app\build web\dist coverage-report web\coverage tools\verify\out .gradle .kotlin .trash .tmp logs app\logs tmp examples\plugin-hello\build examples\plugin-hello\.gradle logs .dsh-ops) do (
  if exist "%%D" (
    if "!DRY!"=="1" (
      echo [dry] would remove %%D
    ) else (
      echo remove %%D
      rmdir /s /q "%%D"
    )
  )
)

if "!DRY!"=="0" (
  if exist "web\tsconfig.tsbuildinfo" del /q "web\tsconfig.tsbuildinfo"
  del /q hs_err_pid*.log replay_pid*.log app\hs_err_pid*.log app\replay_pid*.log server*.log 2>nul
)

REM worktree：cmd 版只 prune 失效注册，不删工作目录（保守）；
REM 要清理干净的 worktree 目录用 sh 版（脏 worktree 默认跳过，--force 才强删）。
if "!DRY!"=="0" (
  where git >nul 2>nul && git worktree prune
)

echo == 受保护（未触碰）==
for %%P in (data legado-releases web\node_modules node_modules) do (
  if exist "%%P" echo keep %%P
)
echo done.
endlocal
