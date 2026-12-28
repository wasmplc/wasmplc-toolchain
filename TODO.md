# To do

What is planned and not done. An item leaves this file when it is done.

## MicroPython's VM from its release

`micropython/build.sh` makes the VM's C beside `mpy-cross`, and the release
has both (`RELEASES.md`). `wasmplc-build` and `tools/pack.mjs` still take it
from `wasmplc-build/mpy/micropython_embed` and `debug/micropython_embed`,
which a person makes with `make`, and nothing checks that they are of
`mpy-cross`'s version. They are to take it from the release, and the two
Makefiles' folders go.

## wasmplc-core's screen drawer by `cc`

`hmi.wasm` (LVGL) is still compiled by an installed zig, of the version
`modkit/src/wasm_cc.rs` says (`ZIG_VERSION`), which wasmplc-core's, the Linux
runtime's and the server's scripts read. `cc.wasm` takes ordinary command lines
since 2026-12-28, so core can compile it with that: `--target=wasm32-wasip1 -Os
-ffunction-sections -fdata-sections`, and a link with `-mexec-model=reactor`.
Then `ZIG_VERSION` goes, and no WasmPLC repository uses zig.

## Tests: a missing tool fails, never skips

A test of `wasmplc-build` whose compiler is not installed prints that it
skips and returns, and `cargo test` counts it as passed: with no compilers
at all about 130 tests pass having run nothing, and with every compiler but
`wamrc` six do, wholly or in part.

1. **Each of them fails instead, naming the tool it needs**
   (`installed_compiler` and `mpy_environment` in
   `wasmplc-build/tests/support/mod.rs`, and the tests that look for
   `wamrc` or `readelf` themselves).

2. **The eight tests that need `wamrc` run with the one built here**, from
   `sources/wasm-micro-runtime` (`wamrc/build.sh`), or a released one: not
   a native `wamrc` on `PATH`, and not whatever is in `dist/`. Two of them
   fail without it today (`build_functions.rs`), six skip
   (`aot_command.rs`, `aot_xtensa.rs`, `reproducible.rs`). A `wamrc` in
   WebAssembly must be told the processor: it has none to ask.
