# To do

What is planned and not done. An item leaves this file when it is done.

## wasmplc-core's screen drawer by `cc`

`hmi.wasm` (LVGL) is still compiled by an installed zig, of the version
wasmplc-core pins. `cc.wasm` takes ordinary command lines
since 2026-12-28, so core can compile it with that: `--target=wasm32-wasip1 -Os
-ffunction-sections -fdata-sections`, and a link with `-mexec-model=reactor`.
Then core pins no zig.

## MicroPython's settings: two old folder names in their comments

`micropython/vm/mpconfigport.h` and `debug/`'s name folders that are now in the
engineering server's repository. The files are in MicroPython's release as they
are, so they are changed with its next build and not for this alone.
