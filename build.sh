#!/bin/sh
# Puts the toolchain together, in dist/: every tool from its release here
# (RELEASES.md), downloaded and checked, and this repository's own code, which
# is all that is compiled.
#
#   ./build.sh          -> dist/<name>-<hash>.wasm|.pack, dist/manifest.json
#
#   the tools           cc, iecf, mpy-cross, wasm-opt, wamrc, rustc and the
#                       checkers (tools/get-release.sh, kept in target/releases)
#   wasmplc-build       the program that calls them, for a page (js/src/build.js)
#   sources, objects    the C it compiles beside a program, and what is compiled
#                       of it already (tools/pack.mjs, tools/prebuild.mjs)
#
# dist/ is THE layout: a browser takes its files by the manifest
# (tools/dist.mjs), and so does an engineering server's runner
# (wasm-tool/src/named.rs), whose package is this folder as it is.
#
# A tool itself is built by its own folder's build.sh, in its own workflow.
set -e
command -v cargo >/dev/null || PATH=$HOME/.cargo/bin:$PATH
cd "$(dirname "$0")"
R=target/releases
B=target/toolchain
rm -rf "$B" dist && mkdir -p "$B" dist

# All at once; each says what it is, and one that fails stops the build.
tools/vm.sh & jobs=$!
for tool in iecf wasm-opt cc wamrc rustc; do
  tools/get-release.sh "$tool" "$R/$tool" & jobs="$jobs $!"
done
CARGO_TARGET_WASM32_WASIP1_RUSTFLAGS="$(tools/no-paths.sh)" \
  cargo build --quiet --locked --release --target wasm32-wasip1 -p wasmplc-toolchain --bin wasmplc-build & jobs="$jobs $!"
for job in $jobs; do wait "$job"; done

cp target/wasm32-wasip1/release/wasmplc-build.wasm "$R/cc/cc.wasm" "$R/cc/sysroot.pack" "$R/wamrc/wamrc.wasm" \
  "$R/micropython/mpy-cross.wasm" "$R/micropython/mpy-cross-legacy.wasm" "$R/wasm-opt/wasm-opt.wasm" "$R/wasm-opt/wasm-opt-legacy.wasm" "$B/"
cp "$R/iecf/iecf-cli.wasm" "$B/iecf.wasm"
node tools/pack.mjs "$B/sources.pack" --sources .
# Wasm 3.0 exceptions (exnref) in Node 22 are behind a flag; Node 24 has them.
node --no-warnings --experimental-wasm-exnref tools/prebuild.mjs "$B"
node tools/dist.mjs "$R" "$B" dist
