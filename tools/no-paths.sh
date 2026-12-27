#!/bin/sh
# rustc's options that keep this machine's folders out of a file built to be
# given to others: a panic's message names its source file, by the full path
# it was compiled at. So the file is also the same from any folder.
#
#   RUSTFLAGS="... $(tools/no-paths.sh [<folder>=<name>]...)"
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
# (of several that match, rustc takes the last)
for r in "$TOOLCHAIN=/toolchain" "${CARGO_HOME:-$HOME/.cargo}=/cargo" "$(rustc --print sysroot)=/rustc" "$@"; do
  printf ' --remap-path-prefix=%s' "$r"
done
