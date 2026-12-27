#!/bin/sh
# rustc for wasm32-wasip1-threads, with LLVM's WebAssembly code generator,
# and the Rust libraries a program for wasm32-unknown-unknown links:
#
# 1. LLVM for wasm32-wasip1-threads (llvm/build.sh threads): the libraries
#    rustc_llvm links, with threads;
# 2. the Rust libraries a program links (core, compiler_builtins), built from
#    the installed Rust's own sources with the features of a program's C;
# 3. rust/driver, the compiler's binary, built from the Rust checkout's
#    compiler crates against the LLVM of 1.
#
# 2 and 3 are compiled by the Rust release pins.json names, INSTALLED
# (rustup; fetched here when it is not): the same commit as the checkout, so
# the libraries it builds load in this rustc as in it.
#
#   rust/build.sh <out>   writes <out>/rustc.wasm and <out>/rust.pack (core
#                         and compiler_builtins for wasm32-unknown-unknown,
#                         at lib/rustlib/, where rustc's sysroot "/" has them)
#
#   RUST_DIR  the Rust checkout (default ../rust beside this repository),
#             for the compiler's crates: rust/driver/Cargo.toml names them at
#             ../rust, so a checkout elsewhere needs a link there
# Needs rustup. The first run builds the LLVM libraries (20 minutes on 8
# threads) and the compiler (10); later runs rebuild only what changed.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
RUST_DIR=$(cd "${RUST_DIR:-$HERE/../../rust}" && pwd)
TOOLCHAIN=$(cd "$HERE/.." && pwd)
. "$TOOLCHAIN/llvm/env.sh"
T=wasm32-wasip1-threads

# The Rust that compiles: pins.json's release, installed, and the checkout's commit.
command -v rustup >/dev/null || PATH=$HOME/.cargo/bin:$PATH
RUST_VERSION=$(pin .rust.version)
rustup toolchain install "$RUST_VERSION" --profile minimal --no-self-update \
  -c rust-src -t wasm32-unknown-unknown -t $T >/dev/null 2>&1 || true
RUSTC=$(rustup which --toolchain "$RUST_VERSION" rustc) || { echo "rust: no Rust $RUST_VERSION (rustup toolchain install $RUST_VERSION)"; exit 1; }
[ "$("$RUSTC" -vV | sed -n 's/^commit-hash: //p')" = "$(pin .rust.revision)" ] \
  || { echo "rust: $RUSTC is not at the commit pins.json names"; exit 1; }
export RUSTUP_TOOLCHAIN=$RUST_VERSION RUSTC_BOOTSTRAP=1

# 1. LLVM, with threads, on which rustc runs its code generation.
"$TOOLCHAIN/llvm/build.sh" threads

# 2. The libraries a no_std program links, from the installed Rust's sources
#    (rust-src): the WebAssembly features of the C a program is built from
#    (clang/gen-cc.mjs's FEATURES), not LLVM's generic CPU, which adds
#    reference-types - so not the ones rustup has ready.
#    Built afresh, a minute: cargo keeps those of other options beside them,
#    and rustc refuses two libraries of one name.
LIBS=$HERE/libs
rm -rf "$LIBS/target/wasm32-unknown-unknown"
(cd "$LIBS" && RUSTFLAGS="-Ctarget-cpu=mvp -Ctarget-feature=+bulk-memory,+sign-ext,+mutable-globals,+nontrapping-fptoint,+multivalue$("$TOOLCHAIN/tools/no-paths.sh")" \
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

(cd "$HERE/driver" && cargo build --release --target $T)
# without the names: 127 MB with them, 89 MB without
"$SDK/bin/llvm-strip" -o "$OUT/rustc.wasm" "$HERE/driver/target/$T/release/rustc.wasm"

# The libraries a no_std program links, where rustc's sysroot has them.
L=$LIBS/target/wasm32-unknown-unknown/release/deps
P=$OUT/rust-libs/lib/rustlib/wasm32-unknown-unknown/lib
rm -rf "$OUT/rust-libs" && mkdir -p "$P"
for c in core compiler_builtins; do cp "$L"/lib$c-*.rlib "$P/"; done
node "$HERE/../tools/pack.mjs" "$OUT/rust.pack" lib="$OUT/rust-libs/lib"
rm -rf "$OUT/rust-libs"
ls -l "$OUT/rustc.wasm" "$OUT/rust.pack"
