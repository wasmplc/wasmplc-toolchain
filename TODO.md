# To do

What is planned and not done. An item leaves this file when it is done.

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

The toolchain test gives them every compiler but matiec, `wamrc` too, and fails
when one says that it skips; run by hand they still pass.
