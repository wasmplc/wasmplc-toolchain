# The features of each CPU this repository compiles for, as wasm-opt's
# flags: what LLVM 22 enables for `-mcpu=<cpu>` (llvm/lib/Target/
# WebAssembly/WebAssembly.td, its ProcessorModel lines), so wasm-opt
# optimizes within what the compiler emitted and adds nothing a browser
# may not have (tools/wasm-opt-pinned.sh says what --all-features did).
# Sourced by the build scripts.

# -mcpu=generic: clang's default, and so wasi-sdk's.
WASM_FEATURES_GENERIC="--enable-bulk-memory --enable-bulk-memory-opt --enable-call-indirect-overlong
  --enable-multivalue --enable-mutable-globals --enable-nontrapping-float-to-int --enable-reference-types
  --enable-sign-ext"

# -mcpu=lime1: llvm/build.sh's.
WASM_FEATURES_LIME1="--enable-bulk-memory-opt --enable-call-indirect-overlong --enable-extended-const
  --enable-multivalue --enable-mutable-globals --enable-nontrapping-float-to-int --enable-sign-ext"

# rustc's: lime1 with threads (rust/build.sh), whose memory is shared and filled
# by bulk-memory's instructions.
WASM_FEATURES_THREADS="$WASM_FEATURES_LIME1 --enable-threads --enable-bulk-memory"
