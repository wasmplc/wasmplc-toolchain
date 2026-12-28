#!/bin/sh
# The LLVM that a compiler here links from, in llvm/build/<revision>: what is
# there already, or this repository's release of it (RELEASES.md), downloaded.
# Nothing is compiled: llvm/build.sh does that, for a release or a trial.
#
#   llvm/get.sh wasm|threads|linux
#   llvm/get.sh --release      prints that release's name, downloading nothing
set -e
which=${1:?usage: llvm/get.sh wasm|threads|linux|--release}
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
. "$TOOLCHAIN/llvm/env.sh"
if [ "$which" != --release ]; then
  [ "$which" = linux ] || "$TOOLCHAIN/tools/wasi-sdk.sh" >/dev/null
  [ ! -f "$LLVM/$which/build.ninja" ] && [ ! -f "$LLVM/manifest-$which.json" ] || exit 0
fi

url=$(git config -f "$TOOLCHAIN/.gitmodules" submodule.llvm-project.url)
version=$(git ls-remote --tags "$url" 'llvmorg-*-wasmplc.*' | sed -n "s|^$LLVM_REVISION	refs/tags/llvmorg-\([0-9][0-9.]*-wasmplc\.[0-9]*\)\(\^{}\)\?$|\1|p" | head -1)
build=$(sed -n 's/^  BUILD: //p' "$TOOLCHAIN/.github/workflows/llvm.yml")
[ -n "$version" ] || { echo "llvm: sources/llvm-project ($LLVM_REVISION) is no tag of the fork, so there is no release of it: llvm/build.sh $which" >&2; exit 1; }
[ "$which" != --release ] || { echo "llvm-v$version-wasm-build$build"; exit; }
name=llvm-$version-wasm-build$build
suffix=''
[ "$which" = wasm ] || suffix=-$which
from=https://github.com/wasmplc/wasmplc-toolchain/releases/download/llvm-v$version-wasm-build$build
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
echo "llvm: $name$suffix" >&2
curl -sSfL -o "$work/SHA256SUMS" "$from/SHA256SUMS"
curl -sSfL -o "$work/$name$suffix.tar.gz" "$from/$name$suffix.tar.gz"
(cd "$work" && grep "  $name$suffix.tar.gz\$" SHA256SUMS | sha256sum --check --quiet)
"$TOOLCHAIN/llvm/unpack.sh" "$work/$name$suffix.tar.gz" "$LLVM"
