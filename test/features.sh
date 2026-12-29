#!/bin/sh
# What a built module asks of the browser that runs it: no feature beyond
# the ones it was compiled for, and the legacy exception form where a
# browser without exnref has to run it.
#
#   test/features.sh <folder>    with a folder of each tool in it: micropython, clang, ...
#
# Why: wasm-opt --all-features gave mpy-cross and cc typed function
# references, which Safari before 18.0 cannot parse; an iPhone on iOS 17
# could build nothing, with "WebAssembly.Module doesn't parse at byte 138"
# (2026-12-24). Two checks, because the first alone misses exactly that:
# Binaryen checks a module against the features it is given as it reads
# it, but it read cc's typed references in signatures with every GC and
# reference feature off. So each module is also printed, and searched for
# what no module here may have - typed references, call_ref, tail calls,
# GC's instructions - and, where a browser without exnref runs it, for
# `try_table`, which is what the exnref form looks like.
set -e
HERE=$(cd "$(dirname "$0")/.." && pwd)
. "$HERE/tools/wasm-features.sh"
B=${1:?the folder of the tools}
WASM_OPT="$HERE/tools/wasm-opt-pinned.sh"
EH="--enable-exception-handling"
failed=0

fits() { # file features...
  f=$1; shift
  if "$WASM_OPT" "$@" "$f" -o /dev/null 2>/dev/null; then
    echo "ok    $(basename "$(dirname "$f")")/$(basename "$f") uses only its CPU's features"
  else
    echo "FAIL  $(basename "$(dirname "$f")")/$(basename "$f") uses a feature beyond: $*"; failed=1
  fi
}
# What a browser before Safari 18.0 cannot parse, in Binaryen's text.
NEVER='call_ref|return_call|\(ref (null )?\$|struct\.(new|get|set)|array\.(new|get|set|len)|ref\.cast|ref\.test|br_on_cast'
none_of_it() { # file features...
  f=$1; shift
  # A module that cannot be read is no proof of anything (see legacy below).
  if ! text=$("$WASM_OPT" "$@" --print "$f" 2>/dev/null); then
    echo "FAIL  $(basename "$(dirname "$f")")/$(basename "$f") cannot be read with its features"; failed=1
  elif found=$(echo "$text" | grep -m3 -oE "$NEVER"); then
    echo "FAIL  $(basename "$(dirname "$f")")/$(basename "$f") has $(echo $found | tr '\n' ' ')- Safari before 18 cannot parse it"; failed=1
  else
    echo "ok    $(basename "$(dirname "$f")")/$(basename "$f") has no typed references, tail calls or GC"
  fi
}
legacy() { # file features...
  f=$1; shift
  # Read with its features: a module that cannot be read is no proof of
  # anything, and must not pass for legacy because no try_table was seen.
  if ! text=$("$WASM_OPT" "$@" --print "$f" 2>/dev/null); then
    echo "FAIL  $(basename "$(dirname "$f")")/$(basename "$f") cannot be read with its features"; failed=1
  elif echo "$text" | grep -q 'try_table'; then
    echo "FAIL  $(basename "$(dirname "$f")")/$(basename "$f") is in the exnref form; a browser without exnref cannot run it"; failed=1
  else
    echo "ok    $(basename "$(dirname "$f")")/$(basename "$f") is in the legacy exception form"
  fi
}

both() { fits "$@"; none_of_it "$@"; }
# (a tool's folder that is there has all of its files)
[ -d "$B/micropython" ] || [ -d "$B/clang" ] || [ -d "$B/wasm-opt" ] || [ -d "$B/wamrc" ] || [ -d "$B/rust" ] || { echo "features: no tool in $B" >&2; exit 1; }
if [ -d "$B/micropython" ]; then
  both "$B/micropython/micropython-check.wasm" $WASM_FEATURES_GENERIC $EH
  legacy "$B/micropython/micropython-check.wasm" $WASM_FEATURES_GENERIC $EH
  both "$B/micropython/mpy-cross-legacy.wasm" $WASM_FEATURES_GENERIC $EH
  legacy "$B/micropython/mpy-cross-legacy.wasm" $WASM_FEATURES_GENERIC $EH
  both "$B/micropython/mpy-cross.wasm" $WASM_FEATURES_GENERIC $EH
fi
if [ -d "$B/clang" ]; then
  both "$B/clang/cc-check.wasm" $WASM_FEATURES_LIME1
  both "$B/clang/cc.wasm" $WASM_FEATURES_LIME1
fi
if [ -d "$B/wamrc" ]; then both "$B/wamrc/wamrc.wasm" $WASM_FEATURES_LIME1; fi
if [ -d "$B/rust" ]; then
  both "$B/rust/rustc-check.wasm" $WASM_FEATURES_THREADS
  both "$B/rust/rustc.wasm" $WASM_FEATURES_THREADS
fi
if [ -d "$B/wasm-opt" ]; then
  both "$B/wasm-opt/wasm-opt-legacy.wasm" $WASM_FEATURES_GENERIC $EH
  legacy "$B/wasm-opt/wasm-opt-legacy.wasm" $WASM_FEATURES_GENERIC $EH
  both "$B/wasm-opt/wasm-opt.wasm" $WASM_FEATURES_GENERIC $EH
fi
exit $failed
