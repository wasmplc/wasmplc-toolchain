#!/bin/sh
# wasm-opt at the pinned Binaryen version, run by node: the npm package's
# own command (one file, its WebAssembly inside; tools/npm.sh). It was whatever wasm-opt the
# building machine had on its PATH, and skipped where it had none, so two
# machines made two different files from one commit.
#
#   tools/wasm-opt-pinned.sh <wasm-opt arguments>
#
# NEVER --all-features. With every feature allowed Binaryen may rewrite a
# module into features the compiler never asked for: on --all-features it
# turned mpy-cross's and cc's indirect calls into typed function references
# (ref.func, call_ref), which Safari before 18.0 refuses to parse -
# "WebAssembly.Module doesn't parse at byte 138: can't get 3th argument
# Type" on an iPhone, 2026-12-24, and no build at all on it. Name the
# features the module was compiled for instead; tools/wasm-features.sh has
# them for the CPUs used here.
set -e
for a in "$@"; do
  [ "$a" = "--all-features" ] || [ "$a" = "-all" ] && { echo "wasm-opt-pinned: name the features, not --all-features (see this file)"; exit 1; }
done
exec node --stack-size=8192 "$("$(dirname "$0")/npm.sh")/bin/wasm-opt" "$@"
