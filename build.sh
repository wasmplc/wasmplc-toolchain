#!/bin/sh
# Builds the checkers and the build in the browser, from the sources pinned
# here (sources/, tools/source.sh), into dist/:
#   dist/<name>-<hash>.wasm   each checker, its identity inside
#   dist/<name>-<hash>.wasm|.pack  the build in the browser (js/src/build.js):
#                             wasmplc-build, cc, iecf, mpy-cross (and
#                             mpy-cross-legacy, for a browser without exnref), binaryen
#                             (.js: Binaryen's own build, tools/binaryen.sh), and the
#                             files they read - sysroot (zig's headers and C
#                             runtime), sources (the C a build compiles
#                             beside a program), objects (the Python VM and
#                             libm, compiled: tools/prebuild.mjs)
#   dist/<name>-<hash>.wasm|.pack  rustc for the browser (rust/build.sh):
#                             rustc, and rust (the libraries a no_std
#                             program for wasm32-unknown-unknown links)
#   dist/<name>-<hash>.wasm   wamrc, a program to a controller's own machine
#                             code (wamrc/build.sh), with the build's files
#   dist/<name>-<hash>.wasm   wasm-opt, the command (tools/wasm-opt.sh): what an
#                             engineering server runs where a page runs binaryen.js
#   dist/manifest.json        {format: 2,
#                              checkers: {name: {file, size, sha256, identity}},
#                              build: {files: {name: {file, size, sha256}}, identity},
#                              rust: {files: {...}, identity}}
#
# dist/ is THE layout: a browser takes its files by the manifest, and so does
# an engineering server's runner (wasm-tool/src/named.rs), whose package is
# this folder as it is. There was a second one for a server
# (dist/server-tools) and a third made from that for browsers, until
# 2026-12-27: three scripts, three manifests, and a package that built and
# tested other files than these.
#
#   ZIG         the pinned zig (default: wasmplc-server's dist/zig-<version>-host)
# The compilers' sources are the submodules in sources/, fetched when they are
# not there; each must be at its pinned commit with nothing uncommitted.
# UNPINNED=1 builds from them as they are (for development: a dist/ to publish
# is built at the pins).
set -e
command -v cargo >/dev/null || PATH=$HOME/.cargo/bin:$PATH
HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE"
export UNPINNED
# All of them now, so a build does not stop for one after an hour.
IECF=$(tools/source.sh iecf)
for name in micropython rust binaryen wasm-micro-runtime; do tools/source.sh "$name" >/dev/null; done
BINARYEN_VERSION=$(node -p "require('$(tools/npm.sh)/package.json').version")
# zig's version is the module kit's (modkit/src/wasm_cc.rs).
ZIG_VERSION=$(node tools/zig-version.mjs)
ZIG=${ZIG:-$(cd .. && pwd)/wasmplc-server/dist/zig-$ZIG_VERSION-host/ziglang/zig}
export ZIG

[ "$("$ZIG" version)" = "$ZIG_VERSION" ] || { echo "zig: $ZIG is $("$ZIG" version), modkit/src/wasm_cc.rs pins $ZIG_VERSION"; exit 1; }

B=$HERE/target/checkers
rm -rf "$B" dist && mkdir -p "$B/iecf" dist

iecf/build.sh "$B/iecf"
micropython/build.sh "$B/micropython"
aro/build.sh "$B/c"
clang/build.sh "$B/cpp"
# Nothing built asks a browser for more than it was compiled for (test/features.sh).
test/features.sh "$B"

echo '{"checkers":{' > "$B/manifest.json"
sep=""
for name in iecf micropython c cpp; do
  node tools/identity.mjs "$B/$name/checker.wasm" "$B/$name/identity.json" "$B/$name/stamped.wasm"
  sha=$(sha256sum "$B/$name/stamped.wasm" | cut -d' ' -f1)
  file=$name-$(echo "$sha" | cut -c1-12).wasm
  cp "$B/$name/stamped.wasm" "dist/$file"
  printf '%s"%s":{"file":"%s","size":%s,"sha256":"%s","identity":%s}\n' "$sep" "$name" "$file" \
    "$(wc -c < "dist/$file")" "$sha" "$(cat "$B/$name/identity.json")" >> "$B/manifest.json"
  sep=","
done
echo '}}' >> "$B/manifest.json"

# The build in the browser: wasmplc-build and iecf for WASI, from their
# checkouts; mpy-cross and cc from the checkers' builds; the packs; then the
# builds run here once (tools/prebuild.mjs), which also tests them.
T=$B/build
mkdir -p "$T"
# wasmplc-build is this repository's own (wasmplc-build/, with the module kit
# in modkit/): it was the server's and core's until 2026-12-26, built from
# their checkouts at commits pinned here - while the server's package
# needed this build.
CARGO_TARGET_WASM32_WASIP1_RUSTFLAGS="$(tools/no-paths.sh)" \
  cargo build --quiet --locked --release --target wasm32-wasip1 --bin wasmplc-build
cp "target/wasm32-wasip1/release/wasmplc-build.wasm" "$T/"
NO_PATHS=$(tools/no-paths.sh "$IECF=/iecf")
(cd "$IECF" && CARGO_TARGET_WASM32_WASIP1_RUSTFLAGS="$NO_PATHS" cargo build --quiet --locked --release --target wasm32-wasip1 -p iecf-cli)
cp "$IECF/target/wasm32-wasip1/release/iecf.wasm" "$T/"
cp "$B/micropython/mpy-cross.wasm" "$B/micropython/mpy-cross-legacy.wasm" "$B/cpp/cc.wasm" "$T/"
node tools/pack.mjs "$T/sysroot.pack" --sysroot "$(dirname "$ZIG")/lib" "$B/cpp/rt" clang/build/gen/headers.inc
node tools/pack.mjs "$T/sources.pack" --sources "$HERE"
tools/binaryen.sh "$T/binaryen.js"
# Wasm 3.0 exceptions (exnref) in Node 22 are behind a flag; Node 24 has them.
node --experimental-wasm-exnref tools/prebuild.mjs "$T"
wamrc/build.sh "$B/wamrc"
cp "$B/wamrc/wamrc.wasm" "$T/"
tools/wasm-opt.sh "$T/wasm-opt.wasm"
# The same builds with wasm-opt.wasm where a page has binaryen.js: what a
# server runs, and a page given a server's files. The objects kept are the same.
mkdir -p "$B/as-a-server"
for f in wasmplc-build.wasm cc.wasm iecf.wasm mpy-cross.wasm mpy-cross-legacy.wasm wasm-opt.wasm sysroot.pack sources.pack; do
  ln -sf "$T/$f" "$B/as-a-server/$f"
done
node --experimental-wasm-exnref tools/prebuild.mjs "$B/as-a-server"
cmp "$T/objects.pack" "$B/as-a-server/objects.pack"
# In dist/ by content: iecf's as iecf-cli, beside iecf's checker.
: > "$B/build-files"
for f in wasmplc-build.wasm cc.wasm iecf.wasm mpy-cross.wasm mpy-cross-legacy.wasm wamrc.wasm wasm-opt.wasm binaryen.js sysroot.pack sources.pack objects.pack; do
  sha=$(sha256sum "$T/$f" | cut -d' ' -f1)
  stem=${f%.*}
  [ "$stem" = iecf ] && stem=iecf-cli
  file=$stem-$(echo "$sha" | cut -c1-12).${f##*.}
  cp "$T/$f" "dist/$file"
  echo "${f%.*} $file $sha" >> "$B/build-files"
done
# rustc and the Rust libraries (rust/build.sh), then rustc compiling a
# program with exactly the libraries shipped, linked by cc.wasm and run.
rust/build.sh "$B/rust"
RUST_PACK="$B/rust/rust.pack" CC_WASM="$B/cpp/cc.wasm" node test/rustc.mjs "$B/rust/rustc.wasm" \
  "$(rustc --print sysroot)"
: > "$B/rust-files"
for f in rustc.wasm rust.pack; do
  sha=$(sha256sum "$B/rust/$f" | cut -d' ' -f1)
  file=${f%.*}-$(echo "$sha" | cut -c1-12).${f##*.}
  cp "$B/rust/$f" "dist/$file"
  echo "${f%.*} $file $sha" >> "$B/rust-files"
done
node --input-type=module -e "
  import { readFileSync, statSync, writeFileSync } from 'node:fs';
  const m = { format: 2, ...JSON.parse(readFileSync('$B/manifest.json', 'utf8')) };
  const list = (f) => {
    const files = {};
    for (const line of readFileSync(f, 'utf8').trim().split('\n')) {
      const [name, file, sha256] = line.split(' ');
      files[name] = { file, size: statSync('dist/' + file).size, sha256 };
    }
    return files;
  };
  const files = list('$B/build-files');
  const rust = list('$B/rust-files');
  m.build = { files, identity: { cc: { compiler: 'zig', version: '$ZIG_VERSION' }, compiler: m.checkers.iecf.identity,
    micropython: '$(tools/source.sh --pin micropython)', binaryen: '$BINARYEN_VERSION',
    wamrc: JSON.parse(readFileSync('$B/wamrc/identity.json', 'utf8')), 'wasmplc-toolchain': '$(git -C "$HERE" rev-parse HEAD)' } };
  m.rust = { files: rust, identity: { compiler: 'rustc', version: '$(rustc -V | cut -d' ' -f2)', commit: '$(tools/source.sh --pin rust | cut -c1-12)' } };
  writeFileSync('dist/manifest.json', JSON.stringify(m, null, 2) + '\n');
  for (const [n, c] of [...Object.entries(m.checkers), ...Object.entries(files), ...Object.entries(rust)])
    console.log(n.padEnd(14), String(c.size).padStart(9), 'bytes ', c.file, c.identity ? JSON.stringify(c.identity) : '');
"
