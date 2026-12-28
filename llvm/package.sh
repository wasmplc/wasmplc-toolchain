#!/bin/sh
# What llvm/build.sh built, as its release here has it (RELEASES.md): the
# libraries and headers cc, the checker, wamrc, rustc and wamrc's test link from, in the
# folders they are in here, so that what links from llvm/build/<revision> links
# from the unpacked archive too (llvm/unpack.sh).
#
#   llvm/package.sh wasm|threads|linux <version> <build> <out>
#
# Writes <out>/llvm-<version>-wasm-build<build>.tar.gz, with -threads or
# -linux before .tar.gz for those builds. The same files give the same archive.
# CMake's files name the folder they were made in and wasi-sdk's: @LLVM@ and
# @SDK@ in the archive.
set -e
which=${1:?usage: llvm/package.sh wasm|threads|linux <version> <build> <out>}
version=${2:?a version}
build=${3:?a build number}
out=$(mkdir -p "${4:?a folder}" && cd "$4" && pwd)
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
. "$TOOLCHAIN/llvm/env.sh"
from=$(cd "$LLVM" && pwd -P)
case $which in
  wasm) suffix='' keep='wasi.cmake wasm/lib/cmake src/clang/include src/clang/lib/Headers src/lld/include wasm/include wasm/tools/clang/include wasm/tools/lld/include' ;;
  threads) suffix=-threads keep='threads.cmake threads/lib/cmake threads/include host/bin/llvm-config' ;;
  linux) suffix=-linux keep='linux/lib/cmake linux/include' ;;
  *) echo "llvm/package: wasm, threads or linux, not $which" >&2; exit 1 ;;
esac
sdk=$SDK
[ ! -d "$SDK" ] || sdk=$(cd "$SDK" && pwd -P)
work=$(mktemp -d "$TOOLCHAIN/llvm/build/package.XXXXXX")
trap 'rm -rf "$work"' EXIT
name=llvm-$version-wasm-build$build
top=$work/$name
mkdir -p "$top/$which/lib" "$top/licenses"
# (what CMake and Ninja keep beside the headers they make is not a header)
(cd "$from" && for k in $keep src/llvm/include; do [ ! -e "$k" ] || find "$k" -type f ! -name '*.d' ! -name cmake_install.cmake ! -name CMakeLists.txt ! -path '*/CMakeFiles/*'; done \
  | tar -cf - -T -) | tar -xf - -C "$top"
cp "$from/$which"/lib/*.a "$top/$which/lib/"
find "$top" -name '*.cmake' -exec sed -i "s#$from#@LLVM@#g; s#$LLVM#@LLVM@#g; s#$sdk#@SDK@#g" {} +
# Nothing given out names a folder of the machine that built it, but the
# program that runs there: llvm-config finds its files from where it is.
if grep -rlF -e "$TOOLCHAIN/" -e "$HOME/" "$top" | grep -v '/host/bin/llvm-config$'; then
  echo "llvm/package: the files above name a folder of this machine" >&2
  exit 1
fi
cp "$from/src/llvm/LICENSE.TXT" "$top/licenses/llvm-LICENSE.TXT"
cp -r "$TOOLCHAIN/tools/licenses/wasi-libc" "$top/licenses/"
printf '{\n  "name": "llvm",\n  "version": "%s",\n  "build": %s,\n  "part": "%s",\n  "source": "%s",\n  "commit": "%s",\n  "wasi-sdk": "%s",\n  "wasmplc-toolchain": "%s"\n}\n' \
  "$version" "$build" "$which" "$(git -C "$TOOLCHAIN" config -f .gitmodules submodule.llvm-project.url)" "$LLVM_REVISION" "$SDK_VERSION" \
  "$(git -C "$TOOLCHAIN" rev-parse HEAD)" > "$top/manifest-$which.json"
[ "$which" != linux ] || sed -i '/"wasi-sdk"/d' "$top/manifest-$which.json"
chmod -R u=rwX,go=rX "$top"
tar -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$(git -C "$from/src" log -1 --format=%ct)" -cf - "$name" \
  | gzip -9n > "$out/$name$suffix.tar.gz"
ls -l "$out/$name$suffix.tar.gz"
