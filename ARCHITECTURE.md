# Architecture

`build.sh` compiles a set of compilers to WebAssembly and puts them in
`dist/`. Each file there is named by its content and listed in
`dist/manifest.json`. A browser and an engineering server run the same files.

## How the files are built

![What each file of dist/ is built from, one row per part](docs/build.svg)

Every compiler that needs LLVM links from one source, our fork of the release
inside zig. It is compiled twice: once for all of them, and once with threads,
which `rustc` needs.

| Part | Script |
|---|---|
| LLVM | `llvm/build.sh` |
| `cc`, `cpp` | `clang/build.sh` |
| `rustc`, `rust.pack` | `rust/build.sh` |
| `wamrc` | `wamrc/build.sh` |
| `iecf` | `iecf/build.sh` |
| `micropython`, `mpy-cross` | `micropython/build.sh` |
| `c` | `aro/build.sh` |
| `wasm-opt`, `binaryen.js` | `tools/wasm-opt.sh`, `tools/binaryen.sh` |
| `iecf-cli`, `wasmplc-build` | `build.sh` |
| `sysroot`, `sources`, `objects` packs | `tools/pack.mjs`, `tools/prebuild.mjs` |

## How a program is built with them

![wasmplc-build calls five tools in turn, in a page or on a server](docs/program.svg)

`mpy-cross` only turns a project's `.py` files into bytecode. The MicroPython
VM that runs it is C, in `sources.pack`; `cc` links it into a program that has
Python tasks. `objects.pack` has it compiled already.

## What is checked

| Check | Proves |
|---|---|
| `test/features.sh` | each file uses only the WebAssembly features allowed |
| `test/cc.mjs` | `cc.wasm` gives the same bytes as `zig cc` |
| `test/program.mjs` | a program built in WebAssembly is the native build's, byte for byte |
| `test/rustc.mjs` | `rustc.wasm` gives the same object as the native rustc |
| `test/aot.mjs` | an `.aot` is the native `wamrc`'s; needs a native `wamrc` |
| `tools/prebuild.mjs` | real programs build and run |
