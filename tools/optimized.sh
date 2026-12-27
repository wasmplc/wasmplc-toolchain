#!/bin/sh
# The pinned wasm-opt over a linked compiler, once per linked file: the pass
# takes up to half an hour, so its result is kept in llvm/build/optimized
# under the hash of what it was made from - the linked file, the options and
# wasm-opt's version - and made again only when that is another.
#
#   tools/optimized.sh <name> <linked.wasm> <out.wasm> <wasm-opt options>...
set -e
TOOLS=$(cd "$(dirname "$0")" && pwd)
name=$1; in=$2; out=$3; shift 3
KEPT=$TOOLS/../llvm/build/optimized
VERSION=$(node -e "console.log(require('$TOOLS/../pins.json').binaryen.version)")
FROM=$({ echo "wasm-opt $VERSION $*"; cat "$in"; } | sha256sum | cut -c1-32)
if [ ! -f "$KEPT/$name-$FROM.wasm" ]; then
  mkdir -p "$KEPT"
  "$TOOLS/wasm-opt-pinned.sh" "$@" "$in" -o "$KEPT/$name.part"
  rm -f "$KEPT/$name"-*.wasm
  mv "$KEPT/$name.part" "$KEPT/$name-$FROM.wasm"
fi
cp "$KEPT/$name-$FROM.wasm" "$out"
