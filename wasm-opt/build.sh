#!/bin/sh
# wasm-opt, Binaryen's command, built to WebAssembly for WASI: what a page and
# an engineering server both run to optimize a program.
#
#   wasm-opt/build.sh <dir>    writes into <dir>:
#     wasm-opt.wasm            in Wasm 3.0's exception form (exnref), the only
#                              one Wasmtime (the server) runs
#     wasm-opt-legacy.wasm     the same in the legacy form, for a browser
#                              without exnref (Safari before 18.4)
#
# Its source is sources/binaryen; the compiler is wasi-sdk's (tools/wasi-sdk.sh).
#
# Binaryen THROWS as it optimizes (Precompute.cpp ends an evaluation so), and
# wasi-sdk's libraries leave exceptions out: the part of libc++abi and of
# libunwind that throws and catches is compiled here, from the sources of our
# LLVM (sources/llvm-project's commit; only those folders are fetched).
# Compiled in the legacy form, and turned into the other by wasm-opt itself,
# as mpy-cross is (micropython/build.sh).
#
# The first run compiles for a quarter of an hour, and the shrinking takes as
# long: both are kept (target/, tools/optimized.sh).
set -e
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
OUT=$(mkdir -p "${1:?usage: wasm-opt/build.sh <dir>}" && cd "$1" && pwd)
SRC=$("$TOOLCHAIN/tools/source.sh" binaryen)
. "$TOOLCHAIN/llvm/env.sh"
. "$TOOLCHAIN/tools/wasm-features.sh"
"$TOOLCHAIN/tools/wasi-sdk.sh" >/dev/null
# The folder is of what it is built from, so a stopped build goes on where it
# was and another revision starts afresh.
B=$TOOLCHAIN/target/wasm-opt-$(git -C "$SRC" rev-parse --short=12 HEAD)-$(echo "$LLVM_REVISION" | cut -c1-12)-sdk$SDK_VERSION
mkdir -p "$B/eh" "$B/src"

L=$B/llvm
if [ ! -f "$L/.fetched" ]; then
  rm -rf "$L" && git init -q "$L"
  git -C "$L" sparse-checkout set libcxxabi libunwind libcxx/include libcxx/src
  git -C "$L" fetch -q --depth 1 --filter=blob:none "$(git config -f "$TOOLCHAIN/.gitmodules" submodule.llvm-project.url)" "$LLVM_REVISION"
  git -C "$L" -c advice.detachedHead=false checkout -q FETCH_HEAD
  touch "$L/.fetched"
fi
EH="-fwasm-exceptions -mllvm -wasm-use-legacy-eh=true"
# No folder of the machine that builds it in the file (an assertion names its
# source): the last of these that fits is the one clang takes.
NO_PATHS="-ffile-prefix-map=$TOOLCHAIN=/toolchain -ffile-prefix-map=$L=/llvm -ffile-prefix-map=$B/src=/binaryen"
for f in cxa_exception cxa_personality cxa_exception_storage fallback_malloc; do
  "$SDK/bin/clang++" --target=wasm32-wasip1 -O2 -DNDEBUG -w $NO_PATHS -std=c++23 $EH -D_LIBCXXABI_BUILDING_LIBRARY -D_LIBCPP_BUILDING_LIBRARY \
    -D_LIBCXXABI_HAS_NO_THREADS -DLIBCXXABI_NON_DEMANGLING_TERMINATE -I"$L/libcxxabi/include" -I"$L/libcxxabi/src" \
    -I"$L/libcxx" -I"$L/libcxx/src" -I"$L/libunwind/include" -c "$L/libcxxabi/src/$f.cpp" -o "$B/eh/$f.o"
done
"$SDK/bin/clang" --target=wasm32-wasip1 -O2 -DNDEBUG -w $NO_PATHS $EH -D_LIBUNWIND_HAS_NO_THREADS -D_LIBUNWIND_HIDE_SYMBOLS -fdeclspec \
  -I"$L/libunwind/include" -I"$L/libunwind/src" -c "$L/libunwind/src/Unwind-wasm.c" -o "$B/eh/unwind.o"
"$SDK/bin/clang" --target=wasm32-wasip1 -O2 -c "$TOOLCHAIN/wasm-opt/flock.c" -o "$B/eh/flock.o"

if [ ! -f "$B/build/build.ninja" ]; then
  # A copy: Binaryen's build asks for folders its tests' submodules have.
  git -C "$SRC" archive HEAD | tar x -C "$B/src"
  mkdir -p "$B/src/test/lit" && : > "$B/src/test/lit/CMakeLists.txt"
  cmake -G Ninja -Wno-dev -S "$B/src" -B "$B/build" -DCMAKE_TOOLCHAIN_FILE="$SDK/share/cmake/wasi-sdk-p1.cmake" \
    -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTS=OFF -DENABLE_WERROR=OFF -DBUILD_SHARED_LIBS=OFF \
    "-DCMAKE_CXX_FLAGS=$EH $NO_PATHS -D_WASI_EMULATED_PROCESS_CLOCKS -D_WASI_EMULATED_SIGNAL -D_WASI_EMULATED_MMAN" \
    "-DCMAKE_EXE_LINKER_FLAGS=$(echo "$B"/eh/*.o) --no-wasm-opt -lwasi-emulated-process-clocks -lwasi-emulated-signal -lwasi-emulated-mman -Wl,-z,stack-size=8388608,--stack-first" >/dev/null
fi
ninja -C "$B/build" wasm-opt

# Half of the linked file is debug information and names.
FEATURES="$WASM_FEATURES_GENERIC --enable-exception-handling"
"$TOOLCHAIN/tools/optimized.sh" wasm-opt "$B/build/bin/wasm-opt" "$OUT/wasm-opt-legacy.wasm" -Oz $FEATURES --strip-debug --strip-producers
"$TOOLCHAIN/tools/wasm-opt-pinned.sh" $FEATURES --emit-exnref "$OUT/wasm-opt-legacy.wasm" -o "$OUT/wasm-opt.wasm"
