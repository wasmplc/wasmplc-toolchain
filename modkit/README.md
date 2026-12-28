# modkit - building a module, on either side of the link

What every wasm module WasmPLC runs is built with, used by both sides of
a repository boundary (`wasmplc/spec/workspace.md` §1): the toolchain builds
programs with it, and the Linux runtime's tests build their test modules
with it while the toolchain's tests run on the Linux runtime.

It is the Rust crate `wasmplc-modkit` (library `wasmplc_modkit`), a cargo
workspace of its own. Each module's doc lists its API:

- `src/wasm_cc.rs` - the one C compiler, `cc` (clang of WasmPLC's LLVM, built
  to WebAssembly), and where it is found: `WASMPLC_CC`, else `cc` beside the
  running program. `ZIG_VERSION` there is only wasmplc-core's, whose scripts
  read it from its `pub const ZIG_VERSION: &str = "...";` line.
- `src/wasm_sections.rs` - reading and writing a module's custom sections
  (`wasmplc-core/spec/abi.md` §4).
- `src/gen_layout.rs` - the process-image layout a program's I/O map gives.
- `src/python_text.rs` - text as Python writes it (`json.dumps`, `repr`):
  the toolchain was Python, and what it writes stays byte for byte the same.
- `libm/`, `printf/` - the math and the `snprintf` a module without a C
  library links (each has its README). These are C, compiled into the
  modules; the toolchain finds them two folders up from its own files
  (`wasmplc-toolchain/modkit`), and the server's package lays them out the same way.

A crate takes it by path, as the toolchain does:

    wasmplc-modkit = { path = "../../wasmplc-toolchain/modkit" }

Checks, in this directory:

    cargo fmt --check
    cargo clippy --all-targets -- -D warnings
    cargo test

Until 2026-12-17 the kit was Python (`wasm_cc.py`, `wasm_sections.py`,
`gen_layout.py`); this crate is their port, and they are gone. A
standalone script that needs a section reads it itself
(`tools/mk_program_slot.py` carries the twenty-line reader).
