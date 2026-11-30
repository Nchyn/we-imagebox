#!/bin/bash
set -euo pipefail
HERE="$(cd -- "$(dirname -- "$0")" && pwd)"
# HERE = <repo>/macos-client/app，仓库根往上两级
ROOT="$(dirname "$(dirname "$HERE")")"
SERVICE="$ROOT/macos-client/service"

# 先重建内置页面：.app 内嵌 dist-single/，漏掉这步会静默打包旧版网页。
# SKIP_SINGLE=1 可跳过（CI 已在前面统一构建过时用）。
if [[ "${SKIP_SINGLE:-0}" != "1" ]]; then
  echo "[1/3] 重建单文件页面..."
  (cd "$ROOT" && corepack pnpm build:single)
fi

# Build into a fresh staging bundle so no legacy Python files survive.
STAGE="$(mktemp -d "$HERE/.native-build.XXXXXX")"
APP="$STAGE/JPEG Clipboard.app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/mac-clipboard"
export MACOSX_DEPLOYMENT_TARGET=12.0
echo "[2/3] 编译 Rust 后台与 Swift 界面..."
cargo build --locked --release --manifest-path "$SERVICE/Cargo.toml"
/usr/bin/swiftc -O -target "$(uname -m)-apple-macosx12.0" -module-cache-path "$HERE/.module-cache" "$HERE/ClientApp.swift" -o "$APP/Contents/MacOS/JPEGClipboard"
/usr/bin/swiftc -O -target "$(uname -m)-apple-macosx12.0" -module-cache-path "$HERE/.module-cache" "$HERE/Clipboard.swift" -o "$APP/Contents/Resources/mac-clipboard/clipboard-helper"
cp "$SERVICE/target/release/jpeg-clipboard-service" "$APP/Contents/Resources/mac-clipboard/"
cp "$HERE/Info.plist" "$APP/Contents/Info.plist"
/usr/bin/codesign --force --deep --sign - "$APP"
/usr/bin/codesign --verify --deep --strict "$APP"
# Verify the exact replacement target before deleting the old generated bundle.
TARGET="$HERE/JPEG Clipboard.app"
if [[ "$TARGET" != "$ROOT/macos-client/app/JPEG Clipboard.app" ]]; then echo 'Unexpected bundle destination' >&2; exit 1; fi
if [[ -d "$TARGET" ]]; then rm -rf -- "$TARGET"; fi
/usr/bin/ditto "$APP" "$TARGET"
echo "[3/3] Built Python-free App: $TARGET"
