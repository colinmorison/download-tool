#!/bin/bash
set -euo pipefail

if [ "$#" -ne 4 ]; then
  echo "用法：build-aria2-macos.sh <源码目录> <空构建目录> <target> <输出文件>" >&2
  exit 2
fi

SOURCE_DIR=$1
BUILD_DIR=$2
TARGET=$3
OUTPUT=$4
case "$TARGET" in
  aarch64-apple-darwin) ARCH=arm64 ;;
  x86_64-apple-darwin) ARCH=x86_64 ;;
  *) echo "不支持的 macOS target：$TARGET" >&2; exit 2 ;;
esac

: "${CC:=clang}"
: "${CXX:=clang++}"
export CC CXX
export CFLAGS="-O2 -arch $ARCH -mmacosx-version-min=12.0"
export CXXFLAGS="-O2 -arch $ARCH -mmacosx-version-min=12.0"
export LDFLAGS="-arch $ARCH -mmacosx-version-min=12.0"

cd "$BUILD_DIR"
"$SOURCE_DIR/configure" \
  --host="$TARGET" \
  --disable-dependency-tracking \
  --disable-nls \
  --disable-shared \
  --enable-static \
  --with-appletls \
  --with-libz \
  --without-openssl \
  --without-gnutls \
  --without-libgcrypt \
  --without-libnettle \
  --without-libssh2 \
  --without-libxml2 \
  --without-libexpat \
  --without-sqlite3 \
  --without-libcares \
  --without-libuv

make -j"$(sysctl -n hw.ncpu)"
cp "$BUILD_DIR/src/aria2c" "$OUTPUT"
chmod 755 "$OUTPUT"
strip -S "$OUTPUT"
otool -L "$OUTPUT"
if otool -L "$OUTPUT" | grep -E '/(opt/homebrew|usr/local)/' ; then
  echo "引擎包含非系统动态库依赖，拒绝打包" >&2
  exit 1
fi
