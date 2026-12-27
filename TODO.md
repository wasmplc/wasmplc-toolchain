# To do

What is planned and not done. An item leaves this file when it is done.

## `cc`: accept more than the calls wasmplc-build makes

`cc.wasm` holds clang's compiler (cc1) and lld's WebAssembly linker, and a
table of twelve calls recorded from `zig cc -###` (`clang/gen-cc.mjs`). A
call that matches a row is run with its files and its `-I`/`-D` put in;
any other is refused. What turns an ordinary command line into those calls
- the driver - is zig's own code and is not in it. So `cc.wasm` is today a
compiler for wasmplc-build, not one a person can call as `cc`.

1. **The calls as a file, not compiled in.** The table (`cc.inc`) read
   from a file shipped with the sysroot pack, so a new call is a line in
   `clang/gen-cc.mjs` and a new pack - no link of `cc.wasm` (14 GB of
   memory, about an hour). Every call stays zig's own, byte for byte
   (`test/cc.mjs`). A call nobody recorded is still refused.

   The first use: wasmplc-core's screen drawer, `hmi.wasm` (LVGL), which is
   compiled by an installed zig with two calls not in the table:

   ```
   --target=wasm32-wasi -Os -ffunction-sections -fdata-sections ... -c
   --target=wasm32-wasi -mexec-model=reactor -Wl,--strip-all -Wl,--gc-sections -Wl,-z,stack-size=65536
   ```

   With them recorded, core builds it with `cc.wasm` and needs no zig.
   Until then core reads zig's version from this repository
   (`modkit/src/wasm_cc.rs`, `ZIG_VERSION`) and uses a zig of that version.

2. **Ordinary command lines, by clang's own driver.** clang's driver
   library linked into `cc.wasm`, its compile and link steps run in this
   process (WebAssembly starts no other), and the sysroot laid out as
   clang looks for it. A second way in beside the table: a call the table
   has is zig's, as now; any other is clang 22 for WASI, and says so - its
   defaults are not zig's, so its output is not promised to be `zig cc`'s.
   wasmplc-build keeps to the table.

   To find out first: how much of the driver takes for granted that it
   can start the linker as another program.

3. Not planned: zig itself built to WebAssembly. It would be `zig cc` for
   every command, and it is weeks of work that may not come to anything.
