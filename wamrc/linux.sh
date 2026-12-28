#!/bin/sh
# wamrc for this machine, of the same WAMR and the same LLVM as wamrc.wasm
# (build.sh): what the tool test compares that with, and nothing else. Its LLVM
# is the Linux archive of this repository's release (llvm/get.sh linux).
#
#   wamrc/linux.sh <out>    writes <out>/wamrc
set -e
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
WAMR_DIR=$("$TOOLCHAIN/tools/source.sh" wasm-micro-runtime)
"$TOOLCHAIN/llvm/get.sh" linux
. "$TOOLCHAIN/llvm/env.sh"
B=$TOOLCHAIN/wamrc/build/linux
rm -rf "$B"
# The settings of build.sh, but the machine's.
cmake -G Ninja -Wno-dev -S "$WAMR_DIR/wamr-compiler" -B "$B" -DCMAKE_BUILD_TYPE=Release -DWAMR_BUILD_WITH_CUSTOM_LLVM=1 \
  -DLLVM_DIR="$TOOLCHAIN/wamrc/llvm" -DLLVM_BUILT="$LLVM/linux" -DWAMR_BUILD_PLATFORM=linux -DWAMR_BUILD_TARGET=X86_64 \
  -DWAMR_BUILD_INVOKE_NATIVE_GENERAL=1 -DWAMR_BUILD_LIBC_WASI=0 -DWAMR_BUILD_LIBC_UVWASI=0 \
  -DWAMR_BUILD_LIB_PTHREAD=0 -DWAMR_BUILD_LIB_WASI_THREADS=0 >/dev/null
ninja -C "$B" aotclib vmlib CMakeFiles/wamrc.dir/main.c.o
g++ "$B/CMakeFiles/wamrc.dir/main.c.o" "$B/libaotclib.a" "$B/libvmlib.a" \
  -Wl,--start-group "$LLVM"/linux/lib/libLLVM*.a -Wl,--end-group -lpthread -ldl -lm -o "$OUT/wamrc"
"$OUT/wamrc" --version
