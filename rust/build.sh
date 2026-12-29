#!/bin/sh
# rustc for wasm32-wasip1-threads, with LLVM's WebAssembly code generator,
# and the Rust libraries a program for wasm32-unknown-unknown links:
#
# 1. LLVM for wasm32-wasip1-threads (llvm/get.sh threads): the libraries
#    rustc_llvm links, with threads;
# 2. the Rust libraries a program links (core, compiler_builtins), built from
#    the installed Rust's own sources with the features of a program's C;
# 3. rust/driver, the compiler's binary, built from sources/rust's
#    compiler crates against the LLVM of 1;
# 4. the checker: the same driver without LLVM (rust/driver/check.rs), and a
#    library for it, core without what only a build reads.
#
# 2 to 4 are compiled by the Rust release rust-toolchain.toml names, INSTALLED
# (rustup; fetched when it is not): the same commit as sources/rust, so
# the libraries it builds load in this rustc as in it.
#
#   rust/build.sh <out>   writes <out>/rustc.wasm and <out>/rust.pack (core
#                         and compiler_builtins for wasm32-unknown-unknown,
#                         at lib/rustlib/, where rustc's sysroot "/" has them),
#                         <out>/rustc-check.wasm and <out>/rust-check.pack, the
#                         checker and its library, laid out the same
#
# Needs rustup. LLVM's libraries are downloaded (llvm/get.sh); the compiler's
# first build takes 15 minutes, a later one only what changed.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
TOOLCHAIN=$(cd "$HERE/.." && pwd)
RUST_DIR=$("$TOOLCHAIN/tools/source.sh" rust)
. "$TOOLCHAIN/llvm/env.sh"
T=wasm32-wasip1-threads

# The Rust that compiles: rust-toolchain.toml's release, at sources/rust's commit.
command -v rustup >/dev/null || PATH=$HOME/.cargo/bin:$PATH
cd "$TOOLCHAIN"
rustup toolchain install --no-self-update >/dev/null 2>&1 || true
RUSTC=$(rustup which rustc) || { echo "rust: no Rust of rust-toolchain.toml's release (rustup toolchain install)"; exit 1; }
[ "$("$RUSTC" -vV | sed -n 's/^commit-hash: //p')" = "$(tools/source.sh --pin rust)" ] \
  || { echo "rust: $RUSTC is not of the commit sources/rust is at: rust-toolchain.toml and sources/rust move together"; exit 1; }
export RUSTC_BOOTSTRAP=1

# 1. LLVM, with threads, on which rustc runs its code generation.
"$TOOLCHAIN/llvm/get.sh" threads

# 2. The libraries a no_std program links, from the installed Rust's sources
#    (rust-src): the WebAssembly features of the C a program is built from
#    (test/plc/build.mjs's TARGET), not LLVM's generic CPU, which adds
#    reference-types - so not the ones rustup has ready.
#    Built afresh, a minute: cargo keeps those of other options beside them,
#    and rustc refuses two libraries of one name.
LIBS=$HERE/libs
CPU="-Ctarget-cpu=mvp -Ctarget-feature=+bulk-memory,+sign-ext,+mutable-globals,+nontrapping-fptoint,+multivalue"
rm -rf "$LIBS/target/wasm32-unknown-unknown"
(cd "$LIBS" && RUSTFLAGS="$CPU$("$TOOLCHAIN/tools/no-paths.sh")" \
  cargo build --quiet --release --target wasm32-unknown-unknown -Zbuild-std=core,compiler_builtins)

# 3. The driver. What Rust's bootstrap gives the compiler's crates: its
#    version, as the installed rustc reports it.
v=$("$RUSTC" -vV)
field() { echo "$v" | sed -n "s/^$1: //p"; }
export CFG_RELEASE="$(field release)"
export CFG_RELEASE_CHANNEL=stable
export CFG_VER_HASH="$(field commit-hash)"
export CFG_VER_DATE="$(field commit-date)"
export CFG_VERSION="$(echo "$v" | head -1 | sed 's/^rustc //')"
export CFG_COMPILER_HOST_TRIPLE=$T
export CFG_LIBDIR_RELATIVE=lib
export CFG_DEFAULT_CODEGEN_BACKEND=llvm
export RUSTC_INSTALL_BINDIR=bin

export LLVM_CONFIG="$HERE/llvm-config.sh"
# as bootstrap tells rustc_llvm's build script: the library path it saw,
# a clang, and libc++ (wasi-sdk's C++ library) to link
export REAL_LIBRARY_PATH_VAR=LD_LIBRARY_PATH
export LLVM_COMPILER_IS_GNU_LIKE=1
export LLVM_USE_LIBCXX=1
# rustc_llvm's C++, as the LLVM libraries were compiled
export CXX_wasm32_wasip1_threads="$SDK/bin/clang++"
export CC_wasm32_wasip1_threads="$SDK/bin/clang"
export AR_wasm32_wasip1_threads="$SDK/bin/ar"
export CXXFLAGS_wasm32_wasip1_threads="--sysroot=$SYSROOT -mcpu=lime1 -matomics -mbulk-memory -pthread -D_WASI_EMULATED_MMAN -ffile-prefix-map=$LLVM=/llvm -fno-exceptions"
export CFLAGS_wasm32_wasip1_threads="--sysroot=$SYSROOT -mcpu=lime1 -matomics -mbulk-memory -pthread -D_WASI_EMULATED_MMAN"
# Linked by wasi-sdk's clang, with its libc++. --no-wasm-opt: clang would run a wasm-opt it
# finds on PATH over rustc.wasm, a different file on each machine.
export CARGO_TARGET_WASM32_WASIP1_THREADS_LINKER="$SDK/bin/clang"
export CARGO_TARGET_WASM32_WASIP1_THREADS_RUSTFLAGS="-Zunstable-options -Clinker-flavor=wasm-lld-cc -Clink-self-contained=no \
  -Clink-arg=--target=$T -Clink-arg=--sysroot=$SYSROOT -Clink-arg=-pthread -Clink-arg=-mcpu=lime1 \
  -Clink-arg=--no-wasm-opt -Clink-arg=-lc++ -Clink-arg=-lc++abi -Clink-arg=-lwasi-emulated-mman -Clink-arg=-ldl \
  -Clink-arg=-Wl,--max-memory=4294967296 -Clink-arg=-Wl,-z,stack-size=8388608 \
  -Clink-arg=-Wl,--wrap=stat,--wrap=lstat,--wrap=fstat,--wrap=fstatat $("$TOOLCHAIN/tools/no-paths.sh" "$RUST_DIR=/rust")"
# (driver/stat.rs takes the place of the stat family, for file modes)

(cd "$HERE/driver" && cargo build --locked --release --target $T)
# without the names: 127 MB with them, 89 MB without
"$SDK/bin/llvm-strip" -o "$OUT/rustc.wasm" "$HERE/driver/target/$T/release/rustc.wasm"

# The libraries a no_std program links, where rustc's sysroot has them.
L=$LIBS/target/wasm32-unknown-unknown/release/deps
P=$OUT/rust-libs/lib/rustlib/wasm32-unknown-unknown/lib
rm -rf "$OUT/rust-libs" && mkdir -p "$P"
for c in core compiler_builtins; do cp "$L"/lib$c-*.rlib "$P/"; done
node "$HERE/../tools/pack.mjs" "$OUT/rust.pack" lib="$OUT/rust-libs/lib"
rm -rf "$OUT/rust-libs"

# 4. The checker. rustc's crates have a code generator only when asked for one;
#    "dummy" is what they call none.
(cd "$HERE/driver" && CFG_DEFAULT_CODEGEN_BACKEND=dummy \
  cargo build --locked --profile small --no-default-features --features check --bin rustc-check --target $T)
"$SDK/bin/llvm-strip" -o "$OUT/rustc-check.wasm" "$HERE/driver/target/$T/small/rustc-check.wasm"
#    Which compiler it is, inside it, as in every checker.
printf '{"compiler":"rustc","version":"%s","commit":"%s"}\n' "$CFG_RELEASE" "$(echo "$CFG_VER_HASH" | cut -c1-12)" > "$OUT/identity.json"
node "$TOOLCHAIN/tools/identity.mjs" "$OUT/rustc-check.wasm" "$OUT/identity.json" "$OUT/rustc-check.wasm"

#    Its library: core's description alone (--emit=metadata), without the
#    functions' code, of the same sources less their documentation, each line of
#    it left empty so that the others keep their numbers. compiler_builtins has
#    nothing a program names: an empty one.
S=$(rustc --print sysroot)/lib/rustlib/src/rust/library
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
cp -r "$S/core" "$S/stdarch" "$S/portable-simd" "$W/"
find "$W" -name '*.rs' -exec sed -i -E 's@^[[:space:]]*//(!|/([^/]|$)).*$@@' {} +
printf '#![feature(compiler_builtins)]\n#![compiler_builtins]\n#![no_std]\n' > "$W/compiler_builtins.rs"
P=$W/libs/lib/rustlib/wasm32-unknown-unknown/lib
mkdir -p "$P"
description() { # <crate> <source> [option]...
  crate=$1 from=$2; shift 2
  rustc --crate-name "$crate" --edition=2024 --crate-type lib --emit=metadata="$P/lib$crate.rmeta" \
    -Copt-level=3 -Cpanic=abort --target wasm32-unknown-unknown $CPU -Zforce-unstable-if-unmarked --cap-lints allow \
    $("$TOOLCHAIN/tools/no-paths.sh" "$W=/rustc/lib/rustlib/src/rust/library") "$@" "$from"
}
description core "$W/core/src/lib.rs"
description compiler_builtins "$W/compiler_builtins.rs" --extern core="$P/libcore.rmeta"
node "$TOOLCHAIN/tools/pack.mjs" "$OUT/rust-check.pack" lib="$W/libs/lib"
ls -l "$OUT/rustc.wasm" "$OUT/rust.pack" "$OUT/rustc-check.wasm" "$OUT/rust-check.pack"
