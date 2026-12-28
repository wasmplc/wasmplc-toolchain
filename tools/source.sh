#!/bin/sh
# A compiler's source: a git submodule in sources/, whose commit in this
# repository is its pin. Fetched here when it is not there yet; refused when
# it is at another commit or changed, unless UNPINNED=1 (for development).
#
#   tools/source.sh <name>           prints its folder
#   tools/source.sh --pin <name>     prints the pinned commit, fetching nothing
#
# (--depth 1: that commit alone. "shallow" in .gitmodules is only for the clone,
# and the pinned commit is fetched after it, with all of its history.)
#
# To move a pin: check out the new commit in sources/<name>, `git add` it.
# sources/llvm-project and sources/matiec are pins only (update = none):
# llvm/build.sh fetches the part of LLVM it compiles, and matiec, which is
# GPLv3, is not built or shipped here.
set -e
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
pinned() { git -C "$TOOLCHAIN" ls-files -s "sources/$1" | cut -d' ' -f2; }
if [ "$1" = --pin ]; then
  pinned "${2:?usage: tools/source.sh --pin <name>}" | grep . || { echo "source: no submodule sources/$2" >&2; exit 1; }
  exit
fi
name=${1:?usage: tools/source.sh <name>}
S=$TOOLCHAIN/sources/$name
[ -e "$S/.git" ] || git -C "$TOOLCHAIN" submodule --quiet update --init --depth 1 "sources/$name" >&2
if [ "$UNPINNED" != 1 ]; then
  is=$(git -C "$S" rev-parse HEAD)
  [ "$is" = "$(pinned "$name")" ] \
    || { echo "$name: sources/$name is at $is, pinned is $(pinned "$name") (git submodule update sources/$name, or UNPINNED=1)" >&2; exit 1; }
  [ -z "$(git -C "$S" status --porcelain --untracked-files=no)" ] \
    || { echo "$name: sources/$name has uncommitted changes (UNPINNED=1 builds it as it is)" >&2; exit 1; }
fi
echo "$S"
