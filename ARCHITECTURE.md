# How every file is built, and who runs it

Three pictures: what each file of `dist/` is built from, who runs it, and
what happens in one build of a program. The tables under them say the same
in words. `build.sh` is the build; this page is a map of it.

## 1. What each file is built from

### The ones that need LLVM (hours to compile, the heavy part)

```mermaid
flowchart LR
  llvm["LLVM 22.1.8<br/>the one inside zig"]
  llvmf["LLVM fork<br/>22.1.8 + Xtensa fixes"]
  sdk["wasi-sdk (downloaded)<br/>compiles LLVM to WebAssembly"]
  zig["zig 0.17.1 (downloaded)"]
  wamr["WAMR fork"]
  rust["Rust 1.99.1"]

  lw(["LLVM for WebAssembly"])
  lt(["LLVM for WebAssembly<br/>with threads"])
  lf(["LLVM fork for WebAssembly"])

  cpp["cpp.wasm<br/>C++ checker"]
  cc["cc.wasm<br/>compiler and linker"]
  rustc["rustc.wasm"]
  wamrc["wamrc.wasm"]

  sdk --> lw & lt & lf
  llvm --> lw --> cpp & cc
  zig -- "the calls zig makes, recorded" --> cc
  llvm --> lt --> rustc
  rust --> rustc
  llvmf --> lf --> wamrc
  wamr --> wamrc
```

LLVM is compiled to WebAssembly three times today: zig's 22.1.8 for `cc`
and the C++ checker, the same again with threads for `rustc`, and the fork
for `wamrc`. The fork is 22.1.8 with four commits to the Xtensa backend.

### The small ones (minutes)

```mermaid
flowchart LR
  iecf["iecf"]
  mpy["MicroPython"]
  zig["zig 0.17.1 (downloaded)"]
  bin["Binaryen"]
  sdk["wasi-sdk (downloaded)"]

  ciecf["iecf.wasm<br/>checker"]
  icli["iecf-cli.wasm<br/>compiler"]
  cmpy["micropython.wasm<br/>checker"]
  mxl["mpy-cross-legacy.wasm"]
  mx["mpy-cross.wasm"]
  cc_["c.wasm<br/>checker (Aro)"]
  wopt["wasm-opt.wasm<br/>for a server"]
  bjs["binaryen.js<br/>for a page"]

  iecf -- "cargo" --> ciecf & icli
  mpy --> cmpy & mxl
  zig -- "compiles them" --> cmpy & mxl
  mxl -- "Binaryen: exceptions<br/>in Wasm 3.0's form" --> mx
  zig -- "contains Aro" --> cc_
  bin --> wopt
  sdk -- "compiles it" --> wopt
  bin -- "npm package, as it is" --> bjs
```

### Our own, and the packs

```mermaid
flowchart LR
  own["this repository<br/>wasmplc-build, modkit"]
  zig["zig 0.17.1 (downloaded)"]
  rust["Rust 1.99.1"]
  tools(["cc, mpy-cross, iecf-cli"])

  wb["wasmplc-build.wasm"]
  sys["sysroot.pack<br/>headers, C runtime"]
  srcp["sources.pack<br/>the C compiled beside a program"]
  obj["objects.pack<br/>what every program shares, compiled"]
  rpk["rust.pack<br/>core, compiler_builtins"]

  own -- "cargo" --> wb
  own --> srcp
  zig --> sys
  rust --> rpk
  wb & tools & srcp & sys -- "real programs built once<br/>(tools/prebuild.mjs)" --> obj
```

| File | Built by | From | How |
|---|---|---|---|
| `iecf.wasm` (checker) | `iecf/build.sh` | iecf | cargo, `wasm32-unknown-unknown`; iecf's own front end |
| `iecf-cli.wasm` | `build.sh` | iecf | cargo, `wasm32-wasip1`; the whole compiler |
| `micropython.wasm` (checker) | `micropython/build.sh` | MicroPython | compiled by zig; MicroPython's compiler, check only |
| `mpy-cross-legacy.wasm` | `micropython/build.sh` | MicroPython | compiled by zig; exceptions in the legacy form |
| `mpy-cross.wasm` | `micropython/build.sh` | the file above | Binaryen's `--emit-exnref`: the same compiler in Wasm 3.0's form |
| `c.wasm` (checker) | `aro/build.sh` | zig | Aro, the C front end inside zig, built by `zig build-exe` |
| `cpp.wasm` (checker) | `clang/build.sh` | LLVM 22.1.8 | clang's front end without a code generator, linked by wasi-sdk |
| `cc.wasm` | `clang/build.sh` | LLVM 22.1.8 | clang's compiler and lld's WebAssembly linker, with the calls zig makes recorded from `zig cc -###` |
| `wamrc.wasm` | `wamrc/build.sh` | LLVM fork, WAMR fork | WAMR's ahead-of-time compiler, linked by wasi-sdk |
| `wasm-opt.wasm` | `tools/wasm-opt.sh` | Binaryen | Binaryen's command, compiled by wasi-sdk |
| `binaryen.js` | `tools/binaryen.sh` | Binaryen | not built: the npm package's file, by its integrity hash |
| `rustc.wasm` | `rust/build.sh` | Rust, LLVM 22.1.8 | rustc's driver for `wasm32-wasip1-threads`, compiled by the installed Rust of the same commit |
| `wasmplc-build.wasm` | `build.sh` | this repository | cargo, `wasm32-wasip1` |
| `sysroot.pack` | `tools/pack.mjs` | zig | zig's C headers, the C++ checker's standard headers, the C runtime |
| `sources.pack` | `tools/pack.mjs` | this repository, MicroPython | the C a build compiles beside a program |
| `objects.pack` | `tools/prebuild.mjs` | the files above | real programs built once; the objects every program shares, kept |
| `rust.pack` | `rust/build.sh` | Rust | `core` and `compiler_builtins` for a program |

## 2. Who runs each file

```mermaid
flowchart TB
  subgraph DIST["dist/ : every file named by its content, listed in manifest.json"]
    chk["checkers<br/>iecf, micropython, c, cpp"]
    wb["wasmplc-build.wasm"]
    tools["cc, iecf-cli, mpy-cross"]
    bjs["binaryen.js"]
    wopt["wasm-opt.wasm"]
    wamrc["wamrc.wasm"]
    packs["sysroot, sources, objects packs"]
    rs["rustc.wasm, rust.pack"]
  end

  subgraph PAGE["A page, or Node"]
    js["js/ : loaders<br/>loadChecker, build"]
    edit["checking while typing"]
    pbuild["a build in the page"]
  end

  subgraph SRV["An engineering server"]
    native["wasmplc-build<br/>the same source, native"]
    runner["wasmplc-wasm-tool<br/>runs a .wasm as a command, in Wasmtime"]
  end

  chk --> js
  js --> edit
  wb --> pbuild
  tools --> pbuild
  bjs --> pbuild
  packs --> pbuild
  wamrc -. "only for native code" .-> pbuild
  rs -. "only for a Rust program" .-> pbuild

  native -- "starts zig, iecf, mpy-cross, wasm-opt" --> runner
  tools --> runner
  wopt --> runner
  wamrc --> runner
  packs -- "sysroot, unpacked once" --> runner
  DIST -- "given to browsers as it is" --> SRV
```

| Who | Runs | With |
|---|---|---|
| A page, while typing | one checker for the language | `js/src/iecf.js`, `micropython.js`, `c.js`, `cpp.js` |
| A page, building | `wasmplc-build.wasm`, and through it `cc`, `iecf-cli`, `mpy-cross`, `binaryen.js`, `wamrc` | `js/src/build.js`; files held in memory |
| An engineering server | `wasmplc-build` (native), and through it the same `cc`, `iecf-cli`, `mpy-cross`, `wasm-opt`, `wamrc` files | `wasm-tool/`: `zig`, `iecf`, `mpy-cross` and `wasm-opt` there are links to the runner, which finds each file by `manifest.json` |

One folder for both: a server gives browsers the files it runs itself.

## 3. One build of a program

`wasmplc-build` knows the recipe and compiles nothing itself. It asks its
host for each tool: in a page the host is `js/src/build.js`, on a server
the tools are commands.

```mermaid
sequenceDiagram
  participant P as Project
  participant B as wasmplc-build
  participant I as iecf-cli
  participant M as mpy-cross
  participant C as cc
  participant O as wasm-opt
  participant W as wamrc

  P->>B: Structured Text, Python tasks, C
  B->>I: Structured Text
  I-->>B: C
  B->>M: Python task files
  M-->>B: frozen bytecode
  Note over B: writes the glue C and the process-image layout
  B->>C: each C file (objects.pack has the shared ones)
  C-->>B: objects
  B->>C: link
  C-->>B: module
  B->>O: optimize (Python tasks, debug builds)
  O-->>B: module
  Note over B: writes identity and symbols into it
  B-->>P: program.wasm
  B->>W: program.wasm, for a controller's CPU
  W-->>B: program.aot
```

## What checks it

| Check | Says |
|---|---|
| `test/features.sh` | every file uses only the WebAssembly features allowed |
| `test/cc.mjs` | `cc.wasm`'s objects and programs are `zig cc`'s, byte for byte |
| `test/program.mjs` | a program built in WebAssembly is the native build's, byte for byte |
| `test/rustc.mjs` | `rustc.wasm`'s object is the native rustc's |
| `test/aot.mjs` | an `.aot` made here is the native `wamrc`'s |
| `tools/prebuild.mjs` | real programs build and run, with `binaryen.js` and again with `wasm-opt.wasm` |
