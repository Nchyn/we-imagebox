@echo off
setlocal
call "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul 2>&1
set PATH=%USERPROFILE%\.cargo\bin;%PATH%

rem 先重建内置页面：EXE 内嵌 dist-single/，漏掉这步会静默打包旧版网页
pushd "%~dp0.."
echo [1/2] 重建单文件页面...
call corepack pnpm build:single
if errorlevel 1 (
  echo.
  echo 单文件页面构建失败，已中止。EXE 未生成，避免内嵌旧版页面。
  popd
  exit /b 1
)
popd

cd /d "%~dp0"
echo [2/2] 编译 EXE...
cargo build --release
if errorlevel 1 exit /b 1

echo.
echo 完成：%~dp0target\release\jpeg-clipboard-windows.exe
