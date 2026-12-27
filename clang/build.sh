#!/bin/sh
# C++'s checker and the browser's zig cc, from the LLVM release inside the
# pinned zig, built to WebAssembly:
# - checker.wasm: clang's front end with only what parsing and type-checking
#   need (no code generator, no driver binary), around check.cpp;
# - cc.wasm: clang with the WebAssembly code generator, and lld's wasm
#   linker, around cc.cpp - zig cc's compiles and links as zig itself runs
#   them (gen-cc.mjs), for the build in the browser; rt/ is the C runtime
#   zig links a program with.
#
#   clang/build.sh <out>    writes <out>/checker.wasm, <out>/identity.json,
#                           <out>/cc.wasm and <out>/rt/
#
#   ZIG        the pinned zig
#
# Both link from the one LLVM (llvm/build.sh), which has clang and lld as the
# pinned zig's LLVM release has them.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../tools/wasm-features.sh"
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
: "${ZIG:?the pinned zig}"
TOOLCHAIN=$(cd "$HERE/.." && pwd)
"$TOOLCHAIN/llvm/build.sh"
. "$TOOLCHAIN/llvm/env.sh"
B=$HERE/build
mkdir -p "$B"

# The options and headers zig's clang uses, then the checker. --no-wasm-opt:
# clang, linking for WebAssembly at -O, runs a wasm-opt it finds on PATH over
# the result, unasked: the files then depended on whether, and which, wasm-opt
# the building machine had. The pinned pass after each link is the only one.
node "$HERE/gen.mjs" "$ZIG" "$B/gen"
# -DNDEBUG, as LLVM itself is compiled, and no folder of this machine's in it.
LINK="--target=wasm32-wasip1 --sysroot $SYSROOT -mcpu=lime1 -Os --no-wasm-opt -std=c++17 -fno-exceptions -fno-rtti
  -DNDEBUG -ffile-prefix-map=$LLVM=/llvm -ffile-prefix-map=$TOOLCHAIN=/toolchain
  -I$LLVM/src/llvm/include -I$LLVM/src/clang/include -I$LLVM/src/lld/include -I$LLVM/wasm/include -I$LLVM/wasm/tools/clang/include
  -Wl,--max-memory=4294967296 -Wl,-z,stack-size=8388608,--stack-first -Wl,--strip-all"
"$SDK/bin/clang++" $LINK -Wno-c23-extensions -I"$B/gen" --embed-dir="$B/gen" "$HERE/check.cpp" \
  $(for l in $CHECKER_LIBS; do echo "$LLVM/wasm/lib/lib$l.a"; done) -lwasi-emulated-mman -o "$B/checker.linked.wasm"
printf '{"compiler":"zig","version":"%s"}\n' "$("$ZIG" version)" > "$OUT/identity.json"

# zig cc: the code generator and the linker besides, and zig's commands.
rm -rf "$OUT/rt"
node "$HERE/gen-cc.mjs" "$ZIG" "$B/gen-cc"
cp -r "$B/gen-cc/rt" "$OUT/rt"
# Every library but the other processors': the linker takes from each only
# what is used.
"$SDK/bin/clang++" $LINK -I"$B/gen-cc" "$HERE/cc.cpp" "$TOOLCHAIN/llvm/not_linked.cpp" \
  $(ls "$LLVM"/wasm/lib/lib*.a | grep -v "/libLLVM\($CC_WITHOUT\)") -lwasi-emulated-mman -ldl -o "$B/cc.linked.wasm"
# The pinned wasm-opt over both, side by side. lime1's features and no more:
# --all-features let Binaryen give cc typed function references, which Safari
# before 18.0 cannot parse (tools/wasm-opt-pinned.sh).
"$TOOLCHAIN/tools/optimized.sh" checker "$B/checker.linked.wasm" "$OUT/checker.wasm" -Oz $WASM_FEATURES_LIME1 & checker=$!
"$TOOLCHAIN/tools/optimized.sh" cc "$B/cc.linked.wasm" "$OUT/cc.wasm" -Oz $WASM_FEATURES_LIME1
wait $checker
