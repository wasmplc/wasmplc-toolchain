#!/bin/sh
# wasi-sdk: the clang and the C library that build C for WebAssembly here -
# LLVM itself, and the tools written in C. Downloaded once, at the version and
# SHA-256 of llvm/env.sh.
#
#   tools/wasi-sdk.sh     prints its folder
set -e
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
. "$TOOLCHAIN/llvm/env.sh"
if [ ! -x "$SDK/bin/clang++" ]; then
  mkdir -p "$(dirname "$SDK")"
  TGZ=$(dirname "$SDK")/wasi-sdk.tar.gz
  curl -sSfL "https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${SDK_VERSION%%.*}/wasi-sdk-$SDK_VERSION-x86_64-linux.tar.gz" -o "$TGZ"
  echo "$SDK_SHA256  $TGZ" | sha256sum -c --quiet >&2
  tar xzf "$TGZ" -C "$(dirname "$SDK")" && rm "$TGZ"
fi
echo "$SDK"
