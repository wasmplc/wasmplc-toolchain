#!/bin/sh
# rustc for wasm32-wasip1-threads, with LLVM's WebAssembly code generator,
# and the Rust libraries a program for wasm32-unknown-unknown links:
#
# 1. LLVM for wasm32-wasip1-threads (clang/build/wasm-threads): the
#    libraries rustc_llvm links, with threads, from the llvm-project checkout;
# 2. the Rust libraries a program links (core, compiler_builtins), built from
#    the installed Rust's own sources with the features of a program's C;
# 3. rust/driver, the compiler's binary, built from the Rust checkout's
#    compiler crates against the LLVM of 1.
#
# 2 and 3 are compiled by the Rust release pins.json names, INSTALLED
# (rustup; fetched here when it is not): the same commit as the checkout, so
# the libraries it builds load in this rustc as in it. Until 2026-12-26 that
# compiler was built here from the checkout (./x, stage 1) against a second,
# native LLVM built for it - hours and 15 GB for a compiler rustup has; and
# step 1 built all of LLVM and clang, its list of libraries empty (see there).
#
#   rust/build.sh <out>   writes <out>/rustc.wasm and <out>/rust.pack (core
#                         and compiler_builtins for wasm32-unknown-unknown,
#                         at lib/rustlib/, where rustc's sysroot "/" has them)
#
#   RUST_DIR  the Rust checkout (default ../rust beside this repository),
#             for the compiler's crates: rust/driver/Cargo.toml names them at
#             ../rust, so a checkout elsewhere needs a link there
#   LLVM_DIR  the llvm-project checkout (default ../llvm-project)
# Needs clang/build.sh run first (wasi-sdk and the table generators), and
# rustup. The first run builds the LLVM libraries (20 minutes on 8 threads)
# and the compiler (10); later runs rebuild only what changed.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
RUST_DIR=$(cd "${RUST_DIR:-$HERE/../../rust}" && pwd)
LLVM_DIR=$(cd "${LLVM_DIR:-$HERE/../../llvm-project}" && pwd)
export LLVM_DIR
B=$(cd "$HERE/../clang/build" && pwd)
SDK=$(ls -d "$B"/sdk/wasi-sdk-*)
SYSROOT=$SDK/share/wasi-sysroot
T=wasm32-wasip1-threads
[ -x "$B/host/bin/llvm-tblgen" ] || { echo "clang/build/host: run clang/build.sh first"; exit 1; }

# The Rust that compiles: pins.json's release, installed, and the checkout's commit.
command -v rustup >/dev/null || PATH=$HOME/.cargo/bin:$PATH
pin() { node -e "console.log(require('$HERE/../pins.json')$1)"; }
RUST_VERSION=$(pin .rust.version)
rustup toolchain install "$RUST_VERSION" --profile minimal --no-self-update \
  -c rust-src -t wasm32-unknown-unknown -t $T >/dev/null 2>&1 || true
RUSTC=$(rustup which --toolchain "$RUST_VERSION" rustc) || { echo "rust: no Rust $RUST_VERSION (rustup toolchain install $RUST_VERSION)"; exit 1; }
[ "$("$RUSTC" -vV | sed -n 's/^commit-hash: //p')" = "$(pin .rust.revision)" ] \
  || { echo "rust: $RUSTC is not at the commit pins.json names"; exit 1; }
export RUSTUP_TOOLCHAIN=$RUST_VERSION RUSTC_BOOTSTRAP=1
LEAN="-DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_DOCS=OFF
  -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_LIBXML2=OFF -DLLVM_APPEND_VC_REV=OFF
  -DLLVM_ENABLE_ASSERTIONS=OFF"

# 1. LLVM for wasm32-wasip1-threads, as clang/build.sh builds clang/build/wasm
#    but with threads, on which rustc runs its code generation.
{
  echo "set(CMAKE_SYSTEM_NAME WASI)"
  echo "set(CMAKE_SYSTEM_VERSION 1)"
  echo "set(CMAKE_SYSTEM_PROCESSOR wasm32)"
  echo "set(CMAKE_C_COMPILER $SDK/bin/clang)"
  echo "set(CMAKE_C_COMPILER_TARGET $T)"
  echo "set(CMAKE_CXX_COMPILER $SDK/bin/clang++)"
  echo "set(CMAKE_CXX_COMPILER_TARGET $T)"
  echo "set(CMAKE_LINKER $SDK/bin/wasm-ld)"
  echo "set(CMAKE_AR $SDK/bin/ar)"
  echo "set(CMAKE_RANLIB $SDK/bin/ranlib)"
  echo "set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)"
  echo "set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)"
  echo "set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)"
  echo "set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)"
  echo "set(CMAKE_C_FLAGS \"--sysroot $SYSROOT -mcpu=lime1 -matomics -mbulk-memory -pthread -D_WASI_EMULATED_MMAN\")"
  echo "set(CMAKE_CXX_FLAGS \"\${CMAKE_C_FLAGS}\")"
} > "$B/wasi-threads.cmake"
if [ ! -f "$B/wasm-threads/build.ninja" ]; then
  cmake -S "$LLVM_DIR/llvm" -B "$B/wasm-threads" -G Ninja -Wno-dev -DCMAKE_BUILD_TYPE=MinSizeRel \
    "-DLLVM_ENABLE_PROJECTS=clang;lld" -DLLVM_TARGETS_TO_BUILD=WebAssembly $LEAN \
    -DCMAKE_TOOLCHAIN_FILE="$B/wasi-threads.cmake" -DLLVM_NATIVE_TOOL_DIR="$B/host/bin" \
    -DLLVM_TABLEGEN="$B/host/bin/llvm-tblgen" -DCLANG_TABLEGEN="$B/host/bin/clang-tblgen" \
    -DLLVM_DEFAULT_TARGET_TRIPLE=wasm32-wasip1 -DLLVM_ENABLE_THREADS=ON \
    -DLLVM_BUILD_SHARED_LIBS=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_BUILD_STATIC=ON \
    -DLLVM_INCLUDE_UTILS=OFF -DLLVM_BUILD_UTILS=OFF -DLLVM_INCLUDE_RUNTIMES=OFF -DLLVM_BUILD_TOOLS=OFF \
    -DLLVM_ENABLE_PLUGINS=OFF -DLLVM_ENABLE_LIBEDIT=OFF -DLLVM_ENABLE_TERMINFO=OFF -DLLVM_ENABLE_LIBPFM=OFF \
    -DLLVM_ENABLE_BACKTRACES=OFF -DLLVM_ENABLE_CRASH_OVERRIDES=OFF -DLLVM_ENABLE_UNWIND_TABLES=OFF >/dev/null
fi
# Only the libraries rustc_llvm links (its build.rs: REQUIRED_COMPONENTS and
# webassembly): not all of LLVM builds for WASI. llvm-config (this machine's,
# clang/build/host) names a library only once it is there, and says which
# are not: those are built, until none is missing. (Asked for the names
# first, it printed none, and ninja with no target built everything.)
ninja -C "$B/host" llvm-config
Q="--libnames webassembly ipo bitreader bitwriter linker asmparser lto coverage instrumentation"
for pass in 1 2 3; do
  missing=$("$HERE/llvm-config-threads.sh" $Q 2>&1 >/dev/null | sed -n 's|.*missing: .*/lib\([A-Za-z0-9]*\)\.a|\1|p')
  [ -z "$missing" ] && break
  ninja -C "$B/wasm-threads" $missing
done
"$HERE/llvm-config-threads.sh" $Q >/dev/null

# 2. The libraries a no_std program links, from the installed Rust's sources
#    (rust-src): the WebAssembly features of the C a program is built from
#    (clang/gen-cc.mjs's FEATURES), not LLVM's generic CPU, which adds
#    reference-types - so not the ones rustup has ready.
LIBS=$HERE/libs
(cd "$LIBS" && RUSTFLAGS="-Ctarget-cpu=mvp -Ctarget-feature=+bulk-memory,+sign-ext,+mutable-globals,+nontrapping-fptoint,+multivalue" \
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

export LLVM_CONFIG="$HERE/llvm-config-threads.sh"
# as bootstrap tells rustc_llvm's build script: the library path it saw,
# a clang, and libc++ (wasi-sdk's C++ library) to link
export REAL_LIBRARY_PATH_VAR=LD_LIBRARY_PATH
export LLVM_COMPILER_IS_GNU_LIKE=1
export LLVM_USE_LIBCXX=1
# rustc_llvm's C++, as the LLVM libraries were compiled
export CXX_wasm32_wasip1_threads="$SDK/bin/clang++"
export CC_wasm32_wasip1_threads="$SDK/bin/clang"
export AR_wasm32_wasip1_threads="$SDK/bin/ar"
export CXXFLAGS_wasm32_wasip1_threads="--sysroot=$SYSROOT -mcpu=lime1 -matomics -mbulk-memory -pthread -D_WASI_EMULATED_MMAN -fno-exceptions"
export CFLAGS_wasm32_wasip1_threads="--sysroot=$SYSROOT -mcpu=lime1 -matomics -mbulk-memory -pthread -D_WASI_EMULATED_MMAN"
# Linked by wasi-sdk's clang, with its libc++. --no-wasm-opt: clang would run a wasm-opt it
# finds on PATH over rustc.wasm, a different file on each machine.
export CARGO_TARGET_WASM32_WASIP1_THREADS_LINKER="$SDK/bin/clang"
export CARGO_TARGET_WASM32_WASIP1_THREADS_RUSTFLAGS="-Zunstable-options -Clinker-flavor=wasm-lld-cc -Clink-self-contained=no \
  -Clink-arg=--target=$T -Clink-arg=--sysroot=$SYSROOT -Clink-arg=-pthread -Clink-arg=-mcpu=lime1 \
  -Clink-arg=--no-wasm-opt -Clink-arg=-lc++ -Clink-arg=-lc++abi -Clink-arg=-lwasi-emulated-mman -Clink-arg=-ldl \
  -Clink-arg=-Wl,--max-memory=4294967296 -Clink-arg=-Wl,-z,stack-size=8388608 \
  -Clink-arg=-Wl,--wrap=stat,--wrap=lstat,--wrap=fstat,--wrap=fstatat"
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
