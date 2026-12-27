#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP="$ROOT/src-tauri/target/release/bundle/macos/SwiftDown.app"
DMG_DIR="$ROOT/src-tauri/target/release/bundle/dmg"

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "DMG 只能在 macOS 上创建" >&2
  exit 1
fi
if [[ ! -d "$APP" ]]; then
  echo "找不到 $APP，请先运行 npm run build -- --bundles app" >&2
  exit 1
fi

VERSION="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$APP/Contents/Info.plist")"
case "$(uname -m)" in
  arm64) ARCH="aarch64" ;;
  x86_64) ARCH="x86_64" ;;
  *) echo "不支持的 macOS 架构：$(uname -m)" >&2; exit 1 ;;
esac
DMG="$DMG_DIR/SwiftDown_${VERSION}_${ARCH}.dmg"
STAGING="$(mktemp -d "${TMPDIR:-/tmp}/swiftdown-dmg.XXXXXXXX")"
trap 'rm -rf "$STAGING"' EXIT

mkdir -p "$DMG_DIR"
ditto "$APP" "$STAGING/SwiftDown.app"
ln -s /Applications "$STAGING/Applications"

# 不调用 Finder/AppleScript，适用于无界面或自动化权限受限的构建环境。
hdiutil create \
  -volname SwiftDown \
  -srcfolder "$STAGING" \
  -ov \
  -format UDZO \
  -imagekey zlib-level=9 \
  "$DMG"
hdiutil verify "$DMG"
echo "已创建 $DMG"
