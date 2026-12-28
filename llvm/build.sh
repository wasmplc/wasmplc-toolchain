#!/bin/sh
# LLVM built to WebAssembly: one source, which cc, the C++ checker, wamrc
# and rustc all link from. And for Linux, for wamrc's test.
#
#   llvm/build.sh [wasm]     llvm/build/<revision>/wasm: clang, lld's
#                            WebAssembly linker, and LLVM for WebAssembly
#                            (cc) and the controllers' processors (wamrc)
#   llvm/build.sh threads    llvm/build/<revision>/threads: the libraries
#                            rustc links, for wasm32-wasip1-threads. rustc
#                            starts threads itself, and code compiled without
#                            them does not link into a shared memory
#   llvm/build.sh linux      llvm/build/<revision>/linux: LLVM for this
#                            machine and the processors wamrc makes code for,
#                            from which a Linux wamrc links, to compare
#                            wamrc.wasm with
#
# The source is WasmPLC's fork (sources/llvm-project, a pin
# only: what is compiled of it is fetched here): a release of LLVM,
# and Espressif's Xtensa backend with a fix (wasmplc-build/WAMRC.md, "Why
# a fork of LLVM"), and YoWASP's patch for LLVM on WASI, by Catherine
# "whitequark". What clang and lld make for WebAssembly is not
# changed: cc.wasm's output is that release's, byte for byte (test/cc.mjs).
#
# Not compiled with -flto: linking cc.wasm took 14 GB of memory and most of an
# hour with it, and takes under 1 GB and half a minute without. wasm-opt runs
# over the result either way.
#
# A new pin is a new folder: nothing built from the one before is mixed in.
# The first run compiles for an hour or more; later ones only what changed.
set -e
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
. "$TOOLCHAIN/llvm/env.sh"
mkdir -p "$LLVM"

case ${1:-wasm} in wasm | threads | linux) ;; *) echo "llvm/build: wasm, threads or linux, not $1" >&2; exit 1 ;; esac
[ "$1" = linux ] || "$TOOLCHAIN/tools/wasi-sdk.sh" >/dev/null

if [ ! -f "$LLVM/src/.fetched" ]; then
  rm -rf "$LLVM/src"
  git init -q "$LLVM/src"
  git -C "$LLVM/src" sparse-checkout set llvm clang lld cmake third-party libc
  git -C "$LLVM/src" fetch -q --depth 1 --filter=blob:none "$(git config -f "$TOOLCHAIN/.gitmodules" submodule.llvm-project.url)" "$LLVM_REVISION"
  git -C "$LLVM/src" -c advice.detachedHead=false checkout -q FETCH_HEAD
  touch "$LLVM/src/.fetched"
fi

COMMON="-G Ninja -Wno-dev -DCMAKE_BUILD_TYPE=MinSizeRel
  -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_INCLUDE_DOCS=OFF
  -DCLANG_INCLUDE_DOCS=OFF -DCLANG_INCLUDE_TESTS=OFF
  -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_LIBXML2=OFF -DLLVM_APPEND_VC_REV=OFF"

# Every library of LLVM's but those of its own developer tools, and the
# interpreter, which asks for signals WASI has not.
libraries() { # folder
  ninja -C "$1" -t targets all | sed -n 's|^lib/lib\(LLVM[A-Za-z0-9]*\)\.a:.*|\1|p' \
    | grep -v '^LLVM\(Interpreter\|CFIVerify\|Diff\|Exegesis.*\|OptDriver\)$'
}

if [ "$1" = linux ]; then
  # The processors of the build for WebAssembly below, but WebAssembly itself.
  if [ ! -f "$LLVM/linux/build.ninja" ]; then
    cmake -S "$LLVM/src/llvm" -B "$LLVM/linux" $COMMON "-DCMAKE_C_FLAGS=-ffile-prefix-map=$LLVM=/llvm" "-DCMAKE_CXX_FLAGS=-ffile-prefix-map=$LLVM=/llvm" \
      "-DLLVM_TARGETS_TO_BUILD=ARM;AArch64;X86" -DLLVM_EXPERIMENTAL_TARGETS_TO_BUILD=Xtensa -DLLVM_ENABLE_ASSERTIONS=OFF \
      -DLLVM_ENABLE_LIBEDIT=OFF -DLLVM_ENABLE_LIBPFM=OFF -DLLVM_ENABLE_PLUGINS=OFF -DLLVM_INCLUDE_UTILS=OFF -DLLVM_BUILD_TOOLS=OFF >/dev/null
  fi
  ninja -C "$LLVM/linux" $(libraries "$LLVM/linux")
  exit
fi

# For this machine: the table generators, and llvm-config, which rustc's
# build asks for its libraries (rust/llvm-config.sh).
if [ ! -x "$LLVM/host/bin/llvm-config" ]; then
  cmake -S "$LLVM/src/llvm" -B "$LLVM/host" $COMMON "-DLLVM_ENABLE_PROJECTS=clang;lld" -DLLVM_TARGETS_TO_BUILD=WebAssembly >/dev/null
  ninja -C "$LLVM/host" llvm-tblgen clang-tblgen llvm-config
fi

toolchain_file() { # target flags
  cat <<EOF
set(CMAKE_SYSTEM_NAME WASI)
set(CMAKE_SYSTEM_VERSION 1)
set(CMAKE_SYSTEM_PROCESSOR wasm32)
set(CMAKE_C_COMPILER $SDK/bin/clang)
set(CMAKE_C_COMPILER_TARGET $1)
set(CMAKE_CXX_COMPILER $SDK/bin/clang++)
set(CMAKE_CXX_COMPILER_TARGET $1)
set(CMAKE_LINKER $SDK/bin/wasm-ld)
set(CMAKE_AR $SDK/bin/ar)
set(CMAKE_RANLIB $SDK/bin/ranlib)
set(CMAKE_FIND_ROOT_PATH_MODE_PROGRAM NEVER)
set(CMAKE_FIND_ROOT_PATH_MODE_LIBRARY ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_INCLUDE ONLY)
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE ONLY)
set(CMAKE_C_FLAGS "--sysroot $SYSROOT $2 -D_WASI_EMULATED_MMAN -ffile-prefix-map=$LLVM=/llvm")
set(CMAKE_CXX_FLAGS "\${CMAKE_C_FLAGS}")
EOF
}
WASI="-DLLVM_NATIVE_TOOL_DIR=$LLVM/host/bin -DLLVM_TABLEGEN=$LLVM/host/bin/llvm-tblgen -DCLANG_TABLEGEN=$LLVM/host/bin/clang-tblgen
  -DLLVM_DEFAULT_TARGET_TRIPLE=wasm32-wasip1 -DLLVM_ENABLE_ASSERTIONS=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_BUILD_STATIC=ON
  -DLLVM_INCLUDE_UTILS=OFF -DLLVM_BUILD_UTILS=OFF -DLLVM_INCLUDE_RUNTIMES=OFF -DLLVM_BUILD_TOOLS=OFF
  -DLLVM_ENABLE_PLUGINS=OFF -DLLVM_ENABLE_LIBEDIT=OFF -DLLVM_ENABLE_TERMINFO=OFF -DLLVM_ENABLE_LIBPFM=OFF
  -DLLVM_ENABLE_BACKTRACES=OFF -DLLVM_ENABLE_CRASH_OVERRIDES=OFF -DLLVM_ENABLE_UNWIND_TABLES=OFF"

if [ "$1" = threads ]; then
  if [ ! -f "$LLVM/threads/build.ninja" ]; then
    toolchain_file wasm32-wasip1-threads "-mcpu=lime1 -matomics -mbulk-memory -pthread" > "$LLVM/threads.cmake"
    cmake -S "$LLVM/src/llvm" -B "$LLVM/threads" $COMMON -DCMAKE_TOOLCHAIN_FILE="$LLVM/threads.cmake" $WASI \
      -DLLVM_TARGETS_TO_BUILD=WebAssembly -DLLVM_ENABLE_THREADS=ON >/dev/null
  fi
  # Only what rustc_llvm links (its build.rs: REQUIRED_COMPONENTS and
  # webassembly): not all of LLVM builds for WASI. llvm-config names a library
  # only once it is there, and says which are not: those are built, until none
  # is missing.
  Q="--libnames webassembly ipo bitreader bitwriter linker asmparser lto coverage instrumentation"
  for pass in 1 2 3; do
    missing=$("$TOOLCHAIN/rust/llvm-config.sh" $Q 2>&1 >/dev/null | sed -n 's|.*missing: .*/lib\([A-Za-z0-9]*\)\.a|\1|p')
    [ -z "$missing" ] && break
    ninja -C "$LLVM/threads" $missing
  done
  # (all there: what changed since is built again)
  ninja -C "$LLVM/threads" $("$TOOLCHAIN/rust/llvm-config.sh" $Q | tr ' ' '\n' | sed 's|^lib\(.*\)\.a$|\1|')
  exit
fi

# The processors: WebAssembly for cc; for wamrc the controllers' (Xtensa, ARM)
# and those of a server or a Linux runtime (AArch64, X86). MinSizeRel: built
# for speed (-O3) wamrc is 12% faster in Wasmtime, 10 MB larger, and slower to
# start in a browser (WAMRC.md).
if [ ! -f "$LLVM/wasm/build.ninja" ]; then
  toolchain_file wasm32-wasip1 "-mcpu=lime1" > "$LLVM/wasi.cmake"
  cmake -S "$LLVM/src/llvm" -B "$LLVM/wasm" $COMMON -DCMAKE_TOOLCHAIN_FILE="$LLVM/wasi.cmake" $WASI \
    "-DLLVM_ENABLE_PROJECTS=clang;lld" "-DLLVM_TARGETS_TO_BUILD=WebAssembly;ARM;AArch64;X86" \
    -DLLVM_EXPERIMENTAL_TARGETS_TO_BUILD=Xtensa -DLLVM_ENABLE_THREADS=OFF \
    -DCLANG_BUILD_TOOLS=OFF -DCLANG_ENABLE_ARCMT=OFF -DCLANG_ENABLE_STATIC_ANALYZER=OFF \
    -DCLANG_ENABLE_OBJC_REWRITER=OFF -DCLANG_PLUGIN_SUPPORT=OFF >/dev/null
fi
ninja -C "$LLVM/wasm" $CHECKER_LIBS clangCodeGen lldWasm lldCommon $(libraries "$LLVM/wasm")
