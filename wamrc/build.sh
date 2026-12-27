#!/bin/sh
# wamrc, WAMR's ahead-of-time compiler (.wasm to the controller's own
# machine code, .aot), built to WebAssembly: one file for the browser and
# for every engineering server (wasmplc-server's wasmplc-toolchain/wasmplc-build/WAMRC.md).
#
#   wamrc/build.sh <out>    writes <out>/wamrc.wasm and <out>/identity.json
#
#   WAMR_DIR   the wasm-micro-runtime checkout (default
#              ../wasm-micro-runtime), at the revision wasmplc-core pins
#              (its deps.txt: the WAMR every runtime is built from, so
#              the WAMR this wamrc compiles for); UNPINNED=1
#              takes it as it is
#
# Its LLVM is the one every compiler here links from (llvm/build.sh).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../tools/wasm-features.sh"
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
WAMR_DIR=$(cd "${WAMR_DIR:-$HERE/../../wasm-micro-runtime}" && pwd)
B=$HERE/build
mkdir -p "$B"

if [ "$UNPINNED" != 1 ]; then
  [ "$(git -C "$WAMR_DIR" rev-parse HEAD)" = "$(node "$HERE/../tools/wamr-pin.mjs" revision)" ] \
    && [ -z "$(git -C "$WAMR_DIR" status --porcelain --untracked-files=no)" ] \
    || { echo "wamrc: $WAMR_DIR is not at the revision wasmplc-core's deps.txt pins ($(node "$HERE/../tools/wamr-pin.mjs" tag)), unchanged"; exit 1; }
fi

TOOLCHAIN=$(cd "$HERE/.." && pwd)
"$TOOLCHAIN/llvm/build.sh"
. "$TOOLCHAIN/llvm/env.sh"

# wamrc. Its own link asks for a system's libraries, so it is linked here.
# Its "host" is 32 bits wide, as X86_32 is; no code of it is x86's.
rm -rf "$B/wamrc"
RELEASE="-O3 -DNDEBUG -ffile-prefix-map=$WAMR_DIR=/wamr"
cmake -G Ninja -Wno-dev -S "$WAMR_DIR/wamr-compiler" -B "$B/wamrc" -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_TOOLCHAIN_FILE="$LLVM/wasi.cmake" "-DCMAKE_C_FLAGS_RELEASE=$RELEASE" "-DCMAKE_CXX_FLAGS_RELEASE=$RELEASE" -DWAMR_BUILD_WITH_CUSTOM_LLVM=1 -DCMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH \
  -DLLVM_DIR="$LLVM/wasm/lib/cmake/llvm" -DWAMR_BUILD_PLATFORM=wasi -DWAMR_BUILD_TARGET=X86_32 \
  -DWAMR_BUILD_INVOKE_NATIVE_GENERAL=1 -DWAMR_BUILD_LIBC_WASI=0 -DWAMR_BUILD_LIBC_UVWASI=0 \
  -DWAMR_BUILD_LIB_PTHREAD=0 -DWAMR_BUILD_LIB_WASI_THREADS=0 >/dev/null
ninja -C "$B/wamrc" aotclib vmlib CMakeFiles/wamrc.dir/main.c.obj
# --no-wasm-opt, then the pinned wasm-opt: as clang/build.sh's links.
"$SDK/bin/clang++" --target=wasm32-wasip1 --sysroot "$SYSROOT" -mcpu=lime1 -O2 -fno-exceptions -fno-rtti --no-wasm-opt \
  "$B/wamrc/CMakeFiles/wamrc.dir/main.c.obj" "$B/wamrc/libaotclib.a" "$B/wamrc/libvmlib.a" -DWAMRC "$TOOLCHAIN/llvm/not_linked.cpp" \
  $(ls "$LLVM"/wasm/lib/libLLVM*.a | grep -v "/libLLVM\($WAMRC_WITHOUT\)") -lwasi-emulated-mman -ldl \
  -Wl,--max-memory=4294967296 -Wl,-z,stack-size=8388608,--stack-first -Wl,--strip-all -o "$B/wamrc.linked.wasm"
"$TOOLCHAIN/tools/optimized.sh" wamrc "$B/wamrc.linked.wasm" "$OUT/wamrc.wasm" -O2 $WASM_FEATURES_LIME1
printf '{"compiler":"wamrc","version":"%s","commit":"%s"}\n' "$(node "$HERE/../tools/wamr-pin.mjs" tag | sed 's/^WAMR-//')" \
  "$(git -C "$WAMR_DIR" rev-parse HEAD)" > "$OUT/identity.json"
ls -l "$OUT/wamrc.wasm"
