#!/bin/sh
# Structured Text: all that is built from sources/iecf, and nothing of the
# other tools is needed for it (UNPINNED=1 where iecf is not at its pin).
#
#   iecf/build.sh <dir>    writes into <dir>:
#     iecf.wasm            the compiler: iecf's command, Structured Text to C,
#                          for WASI
#     iecf-check.wasm      the checker: iecf's check, for a page that shows
#                          errors as a program is typed, with the iecf it is
#                          inside (identity.json)
#
#   CARGO_TARGET_DIR  where cargo builds (default iecf/target, and
#                     sources/iecf/target for the command)
set -e
command -v cargo >/dev/null || PATH=$HOME/.cargo/bin:$PATH
mkdir -p "${1:?usage: iecf/build.sh <dir>}"
OUT=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
IECF=$(tools/source.sh iecf)
# In iecf/: the checker is a workspace of its own (iecf/Cargo.toml).
NO_PATHS=$(tools/no-paths.sh "$IECF=/iecf")
(cd iecf && CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS="$NO_PATHS" cargo build --quiet --locked --target wasm32-unknown-unknown --profile wasm)
cp "${CARGO_TARGET_DIR:-iecf/target}/wasm32-unknown-unknown/wasm/iecf_check.wasm" "$OUT/iecf-check.wasm"
# Its version and commit, as `iecf --version` gives them (0.0.1+b82f0f1a1eb6):
# the checker computes them from the checkout as the binary does.
v=$(node -e "
  const x=new WebAssembly.Instance(new WebAssembly.Module(require('fs').readFileSync('$OUT/iecf-check.wasm')),{}).exports;
  const n=x.iecf_version(); console.log(new TextDecoder().decode(new Uint8Array(x.memory.buffer,x.iecf_result(),n)))")
printf '{"compiler":"iecf","version":"%s","commit":"%s"}\n' "${v%%+*}" "${v#*+}" > "$OUT/identity.json"
node tools/identity.mjs "$OUT/iecf-check.wasm" "$OUT/identity.json" "$OUT/iecf-check.wasm"
# The command, from iecf's own workspace and lock.
(cd "$IECF" && CARGO_TARGET_WASM32_WASIP1_RUSTFLAGS="$NO_PATHS" cargo build --quiet --locked --release --target wasm32-wasip1 -p iecf-cli)
cp "${CARGO_TARGET_DIR:-$IECF/target}/wasm32-wasip1/release/iecf.wasm" "$OUT/iecf.wasm"
