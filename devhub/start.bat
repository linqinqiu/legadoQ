@echo off
setlocal
cd /d "%~dp0"
where java >nul 2>nul || (echo [devhub] 未找到 java，请安装 JDK 17+ 并加入 PATH & pause & exit /b 1)
if not exist "build\install\devhub\lib" (
  echo [devhub] 缺少后端构建，正在构建...
  call ..\product\gradlew.bat --offline installDist || (echo [devhub] 后端构建失败 & pause & exit /b 1)
)
if not exist "web\dist\index.html" (
  echo [devhub] 缺少前端构建，正在构建...
  pushd web
  if not exist node_modules call npm install || (echo [devhub] npm install 失败 & popd & pause & exit /b 1)
  call npx vite build || (echo [devhub] 前端构建失败 & popd & pause & exit /b 1)
  popd
)
set "DEVHUB_HOME=%~dp0."
start "" http://127.0.0.1:1235/
java -cp "build\install\devhub\lib\*" io.legado.devhub.MainKt
endlocal
