#!/bin/sh
# The C and C++ part (RELEASES.md): the compiler, the checker, and the folder
# both take their headers and libraries from. All of WasmPLC's LLVM fork
# (llvm/get.sh: its release here, not compiled again) and of wasi-sdk.
#
#   clang/build.sh <out>    writes <out>/cc.wasm       clang and lld (cc.cpp)
#                                  <out>/cc-check.wasm clang's front end (check.cpp)
#                                  <out>/cc/           what cc finds at /cc (sysroot.mjs)
#                                  <out>/sysroot.tar   the same folder, whole
#                                  <out>/sysroot.pack  what of it a build takes (tools/pack.mjs)
#                                  <out>/identity.json
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../tools/wasm-features.sh"
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
TOOLCHAIN=$(cd "$HERE/.." && pwd)
"$TOOLCHAIN/llvm/get.sh" wasm
. "$TOOLCHAIN/llvm/env.sh"
B=$HERE/build
mkdir -p "$B"
COMMIT=$(echo "$LLVM_REVISION" | cut -c1-12)
VERSION=$(sed -n 's/^#define LLVM_VERSION_STRING "\(.*\)"$/\1/p' "$LLVM/wasm/include/llvm/Config/llvm-config.h")
printf '{"compiler":"clang","version":"%s","commit":"%s"}\n' "$VERSION" "$COMMIT" > "$OUT/identity.json"

# --no-wasm-opt: clang, linking for WebAssembly at -O, runs a wasm-opt it finds
# on PATH over the result, unasked: the files then depended on whether, and
# which, wasm-opt the building machine had. The pinned pass after each link is
# the only one. -DNDEBUG, as LLVM itself is compiled, and no folder of this
# machine's in it.
LINK="--target=wasm32-wasip1 --sysroot $SYSROOT -mcpu=lime1 -Os --no-wasm-opt -std=c++17 -fno-exceptions -fno-rtti
  -DNDEBUG -ffile-prefix-map=$TOOLCHAIN=/toolchain -ffile-prefix-map=$LLVM=/llvm
  -I$LLVM/src/llvm/include -I$LLVM/src/clang/include -I$LLVM/src/lld/include -I$LLVM/wasm/include -I$LLVM/wasm/tools/clang/include
  -Wl,--max-memory=4294967296 -Wl,-z,stack-size=8388608,--stack-first -Wl,--strip-all"

# cc. Every library but the other processors': the linker takes from each only
# what is used.
node "$HERE/sysroot.mjs" "$LLVM" "$SDK" "$OUT/cc"
"$SDK/bin/clang++" $LINK "-DWASMPLC_LLVM=\"$COMMIT\"" "$HERE/cc.cpp" "$TOOLCHAIN/llvm/not_linked.cpp" \
  $(ls "$LLVM"/wasm/lib/lib*.a | grep -v "/libLLVM\($CC_WITHOUT\)") -lwasi-emulated-mman -ldl -o "$B/cc.linked.wasm"

# The checker, with the headers cc finds for it built in.
node --no-warnings "$HERE/gen.mjs" "$B/cc.linked.wasm" "$OUT/cc" "$B/gen"
node "$TOOLCHAIN/tools/pack.mjs" "$OUT/sysroot.pack" --sysroot "$OUT/cc" "$B/gen/headers.inc"
chmod -R u=rwX,go=rX "$OUT/cc"
tar -C "$OUT" --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -cf "$OUT/sysroot.tar" cc
"$SDK/bin/clang++" $LINK -Wno-c23-extensions -I"$B/gen" --embed-dir="$B/gen" "$HERE/check.cpp" \
  $(for l in $CHECKER_LIBS; do echo "$LLVM/wasm/lib/lib$l.a"; done) -lwasi-emulated-mman -ldl -o "$B/cc-check.linked.wasm"
# Which compiler it is, inside it, as in every checker.
stamp() { node "$TOOLCHAIN/tools/identity.mjs" "$OUT/cc-check.wasm" "$OUT/identity.json" "$OUT/cc-check.wasm"; }

# UNSHRUNK=1: as linked, for a trial (the pass takes half an hour).
if [ "$UNSHRUNK" = 1 ]; then
  cp "$B/cc.linked.wasm" "$OUT/cc.wasm"
  cp "$B/cc-check.linked.wasm" "$OUT/cc-check.wasm"
  stamp
  exit
fi
# The pinned wasm-opt over both, side by side. lime1's features and no more:
# --all-features let Binaryen give cc typed function references, which Safari
# before 18.0 cannot parse (tools/wasm-opt-pinned.sh).
"$TOOLCHAIN/tools/optimized.sh" cc-check "$B/cc-check.linked.wasm" "$OUT/cc-check.wasm" -Oz $WASM_FEATURES_LIME1 & checker=$!
"$TOOLCHAIN/tools/optimized.sh" cc "$B/cc.linked.wasm" "$OUT/cc.wasm" -Oz $WASM_FEATURES_LIME1
wait $checker
stamp
