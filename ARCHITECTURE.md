# Architecture

WasmPLC's toolchain is a set of compilers, each built to WebAssembly once. A
browser and an engineering server run the same files.

## The whole toolchain

**1. How it is built.** Each tool is built and tested alone by GitHub, and
published as a pre-release of its own, `<tool>-v<version>-wasm-build<n>`
(`RELEASES.md`).

```
 SOURCE (pinned)         BUILT                       RELEASE

 iecf -----------------> iecf.wasm                   iecf-v0.1.0
                         iecf-cli.wasm

 MicroPython ----------> micropython.wasm            micropython-v1.29.0
                         mpy-cross.wasm
                         the VM's C

 Binaryen -------------> wasm-opt.wasm               wasm-opt-v134.a

 our LLVM fork --------> LLVM's libraries            llvm-v22.1.8-wasmplc.1
                           |
                           +-- 1 WebAssembly --+
                           +-- 2 threads ------|--+
                           +-- 3 Linux --------|--|--> a Linux wamrc, only
                                               |  |    for wamrc's test
            +----------------------------------+  |
            |                                     |
            +----------> cc.wasm                  |  cc-v22.1.8-wasmplc.1
            |            checker.wasm (C, C++)    |
            |            the sysroot              |
            |                                     |
 our WAMR --+----------> wamrc.wasm               |  wamrc-v2.4.6-wasmplc.10
                                                  |
 Rust -------------------+------------------------+
                         |
                         +--> rustc.wasm             rustc-v1.99.1
                              rust.pack (libraries)
```

**2. From the tools to one toolchain.** `build.sh` downloads the tools' releases
and compiles only this repository's own code: about two minutes. The set is
released when the test has passed on all of it.

```
  iecf   micropython   wasm-opt   cc   wamrc   rustc       this repository's own
    |         |            |       |     |       |         code (wasmplc-build,
    |         |            |       |     |       |         modkit, wasm-tool, js)
    |         |            |       |     |       |                   |
    +---------+------------+---+---+-----+-------+-------------------+
                               v
                      build.sh, into dist/
                               |
                               v
             the toolchain test (test/toolchain.sh)
             all tools together build and run programs
                               |
                               v
             one toolchain release, toolchain-v<version>
                               |
                  +------------+------------+
                  v                         v
               browser                    server
                     (the same .wasm files)
```

**3. What the tools do with a program.** `wasmplc-build` calls them in turn.

```
  Structured Text      Python               C
        |                 |                 |
        v                 v                 |
    iecf-cli          mpy-cross             |
        |                 |                 |
        | C               | bytecode,       |
        |                 | and the VM's C  |
        +-----------------+-----------------+
                          v
                         cc            compiles the C, and links
                          |
              +-----------+-----------+
              | Python, debug builds  | the others
              v                       |
          wasm-opt                    |
              |                       |
              +-----------+-----------+
                          v
                    program.wasm
                          |
                          v
                        wamrc          only for native code
                          |
                          v
                     program.aot       the controller's own machine code:
                                       ESP32-S3, STM32F7, Pico
```

`rustc` is built and tested, and no build of a program calls it yet. The
checkers (`iecf.wasm`, `micropython.wasm`, `checker.wasm`) are not part of a
build: they give the errors as somebody types.

## How the files are built

`build.sh` puts the files in `dist/`, each named by its content and listed in
`dist/manifest.json`.

![What each file of dist/ is built from, one row per part](docs/build.svg)

Every compiler that needs LLVM links from one source, our fork of it, compiled
once a release in three parts ("How LLVM's part is built"). Why a fork, and
which version: `RELEASES.md`, "LLVM".

Which parts need our fork of LLVM, and so wait for it:

| Part | Our LLVM fork |
|---|---|
| iecf | no: Rust |
| MicroPython's tools | no: wasi-sdk |
| `wasm-opt` | no: wasi-sdk (and the few files that throw C++ exceptions, from our fork's sources) |
| `cc`, the C and C++ checker | yes |
| `wamrc` | yes, with the ESP32-S3's part of it |
| `rustc` | yes |

wasi-sdk's clang is LLVM too, another version of it, compiled by the wasi-sdk
project and downloaded. That version need not be our fork's: there clang only
builds a tool, and the tool's test compares what the tool does. What `cc`
makes is in a user's program, and `cc` is the fork.

| Part | Script |
|---|---|
| LLVM | `llvm/get.sh` downloads its release, which `llvm/build.sh` makes |
| `cc`, the C and C++ checker, the `sysroot` pack | `clang/build.sh` |
| `rustc`, `rust.pack` | `rust/build.sh` |
| `wamrc` | `wamrc/build.sh` |
| `iecf`, `iecf-cli` | `iecf/build.sh` |
| `micropython`, `mpy-cross` | `micropython/build.sh` |
| `wasm-opt` | `wasm-opt/build.sh` |
| `wasmplc-build` | `build.sh` |
| `sources`, `objects` packs | `tools/pack.mjs`, `tools/prebuild.mjs` |

## How a program is built with them

![wasmplc-build calls five tools in turn, in a page or on a server](docs/program.svg)

`mpy-cross` only turns a project's `.py` files into bytecode. The MicroPython
VM that runs it is C, in `sources.pack`; `cc` links it into a program that has
Python tasks. `objects.pack` has it compiled already.

```
 main.py --> mpy-cross.wasm --> bytecode --+
                                           +--> cc.wasm --> wasm-opt.wasm --> program.wasm
 the VM's C -------------------------------+
```

`sources.pack` is all the C that is compiled into users' programs:

| In it | Size | For |
|---|---:|---|
| MicroPython's VM | 2.7 MB | programs with Python tasks |
| the same VM for the debugger | 2.7 MB | stopping in Python |
| `modkit/libm` | 137 KB | `SIN`, `SQRT`, `EXPT`, ... |
| the glue for iecf and matiec | 74 KB | makes their C a WasmPLC program |
| `modkit/printf` | 27 KB | numbers to `STRING` |
| `wasmplc-build/mpy/`, `wasmplc_dbg.h` | 20 KB | the VM's settings, exceptions and log; the debugger |

## How iecf's part is built

```
  sources/iecf                     Rust
  (at a release)          (rust-toolchain.toml's)
        |                            |
        +-------------+--------------+
                      v
               iecf/build.sh
                      |
        +-------------+--------------+
        v                            v
     checker                     compiler
 errors as you type         Structured Text to C
        |                            |
        v                            v
    iecf.wasm                  iecf-cli.wasm
        |                            |
        +-------------+--------------+
                      v
     the tool test (test/iecf.mjs, test/iecf-cli.mjs)
 checker: the errors it must find, and where
 compiler: the same C as iecf's own release for Linux
                      |
         fails <------+------> passes
           |                     |
   nothing published     release iecf-v<version>-wasm-build<n>
```

And a program in Structured Text:

```
 main.st --> iecf-cli.wasm --> C --+
                                   +--> cc.wasm --> program.wasm --> controller
 the glue, libm (sources.pack) ----+
```

## How MicroPython's part is built

```
  sources/micropython                 wasi-sdk
  (at a release)             (clang + C library, downloaded)
           |                              |
           +--------------+---------------+
                          v
               micropython/build.sh          then wasm-opt, on each .wasm
                          |
       +------------------+--------------------+
       v                  v                    v
    checker           mpy-cross             the VM
       |           (exnref, and legacy         | stays C, generated with
       |            for older browsers)        | our settings
       v                  v                    v
micropython.wasm   mpy-cross.wasm       micropython-vm.tar
       |           mpy-cross-legacy.wasm       |
       +------------------+--------------------+
                          v
          the tool test (test/micropython.mjs)
   checker, mpy-cross: as the native mpy-cross does
   VM: runs what mpy-cross.wasm wrote
                          |
             fails <------+------> passes
               |                     |
       nothing published     release micropython-v<version>-wasm-build<n>
```

A native `mpy-cross` is built from the same source, for the test alone. Why the
VM is in the release: `RELEASES.md`, "The tools".

## How wasm-opt's part is built

```
  sources/binaryen          wasi-sdk          our LLVM fork's sources
  (at a release)       (clang + C++ library)  (the C++ exceptions' code,
        |                       |              which wasi-sdk leaves out)
        +-----------------------+------------------------+
                                v
                       wasm-opt/build.sh
                                |
                        compiled, shrunk
                                |
                +---------------+----------------+
                v                                v
          wasm-opt.wasm                wasm-opt-legacy.wasm
    the server, and browsers              older browsers
                |                                |
                +---------------+----------------+
                                v
                the tool test (test/wasm-opt.mjs)
      the same as Binaryen's own release for Linux, byte for byte,
                 on Binaryen's own test files
                                |
                   fails <------+------> passes
                     |                     |
             nothing published     release wasm-opt-v<version>-wasm-build<n>
```

A page and a server run the same file. Until 2026-12-28 a page had Binaryen's
JavaScript library instead, `binaryen.js`, and code here that made the
command's calls of it: a larger file, slower, and a second way to do one thing.

## How LLVM's part is built

```
      our LLVM fork (sources/llvm-project)          wasi-sdk
      LLVM + Xtensa (ESP32) + the WASI patch   (clang + C++ library)
                      |                                |
                      +---------------+----------------+
                                      v
                                llvm/build.sh
                    three builds side by side, once a release
                                      |
          +---------------------------+---------------------------+
          v                           v                           v
  archive 1, WebAssembly     archive 2, WebAssembly       archive 3, Linux
  clang, lld, and LLVM for   with threads                 (the system's compiler,
  WebAssembly, Xtensa, ARM,  LLVM for WebAssembly,        not wasi-sdk)
  AArch64, x86-64            and llvm-config              LLVM for Xtensa, ARM,
          |                           |                   AArch64, x86-64
          |                           |                           |
          +---------------------------+---------------------------+
                                      v
                       the tool test (test/llvm.mjs)
            a small program is linked from each archive, and run
                                      |
                         fails <------+------> passes
                           |                     |
                   nothing published     release llvm-v<version>-wasm-build<n>
```

They are libraries, not programs: only the builds here download them. What is
linked from the first two is what a page and a server run. The third is only
for a test:

```
  archive 1  ---+--->  cc.wasm        compiles C and C++, and links
                +--->  checker.wasm   checks C and C++
                +--->  wamrc.wasm     .wasm to the controller's machine code

  archive 2  ------->  rustc.wasm     compiles Rust

  archive 3  ------->  a Linux wamrc  what wamrc.wasm is to be the same as
```

Each takes the archive it needs from the release (`llvm/get.sh`), or an LLVM
that `llvm/build.sh` has compiled where it is built.

## How cc's part is built

```
     LLVM's release here                            wasi-sdk
  (archive 1, downloaded)                 (clang + C library + C++ library)
             |                                          |
             +---------------------+--------------------+
                                   v
                            clang/build.sh             then wasm-opt, on each .wasm
                                   |
        +--------------------------+--------------------------+
        v                          v                          v
    the compiler              the checker           headers and libraries
  clang, for WebAssembly,   clang's front end,     clang's headers (LLVM),
  and lld, the linker       with its headers       the C and C++ libraries
        |                   inside the file        (wasi-sdk)
        v                          v                          v
     cc.wasm                 checker.wasm          sysroot.tar    all of them
        |                          |               sysroot.pack   what a build takes
        +--------------------------+--------------------------+
                                   v
                     the tool test (test/cc.mjs)
      the same as LLVM's own release for Linux, byte for byte:
      programs compiled and linked, and MicroPython's VM, 136 files
      the checker: the same errors, in the same place
                                   |
                      fails <------+------> passes
                        |                     |
                nothing published     release cc-v<version>-wasm-build<n>
```

`cc.wasm` is an ordinary clang. clang's own driver reads the command line, as
in any clang, and what it would start as other programs - the compile, the
link - runs in the same process. It finds its headers and libraries at `/cc`:

```
  cc -O2 main.c -o main.wasm
        |
        v
  clang's driver  --->  compile main.c  --->  link  --->  main.wasm
                             |                  |
                       /cc/lib/clang/<n>   /cc/sysroot/lib
                       /cc/sysroot/include
```

Our fork of LLVM differs from LLVM's release in what makes code for the ESP32
and in what builds LLVM itself for WASI. Neither changes what is made for
WebAssembly, so LLVM's own release is what to compare with.

## How wamrc's part is built

```
   WasmPLC's WAMR (sources/wasm-micro-runtime) and LLVM's release here
                 |                         |
          with archive 1            with archive 3
          (WebAssembly)                (Linux)
                 |                         |
                 v                         v
          wamrc/build.sh            wamrc/linux.sh
          then wasm-opt                    |
                 |                         |
                 v                         v
            wamrc.wasm               a Linux wamrc
                 |                 (for the test only)
                 +------------+------------+
                              v
              the tool test (test/wamrc.mjs)
     both compile the same programs: the same machine code
     16 example programs   for the ESP32-S3, STM32F7 and Pico
     2 large modules       for those, a PC and a Raspberry Pi
                              |
                 fails <------+------> passes
                   |                     |
           nothing published     release wamrc-v<version>-wasm-build<n>
```

## How rustc's part is built

```
      Rust's source                    LLVM's release here
      (sources/rust)                  (archive 2, with threads)
             |                                  |
             +----------------+-----------------+
                              |
                              v
                        rust/build.sh  <---  Rust's own release of the same
                              |              version, which compiles it
             +----------------+-----------------+
             v                                  v
        rustc.wasm                          rust.pack
        the compiler                 the libraries a program links
             |                                  |
             +----------------+-----------------+
                              v
              the tool test (test/rustc.mjs)
     a program compiled by rustc.wasm and by Rust's own release:
     the same object; then linked by the released cc, and run
                              |
                 fails <------+------> passes
                   |                     |
           nothing published     release rustc-v<version>-wasm-build<n>
```

## What is checked

| Check | Proves |
|---|---|
| `test/features.sh` | each file uses only the WebAssembly features allowed |
| `test/iecf.mjs`, `test/iecf-cli.mjs` | iecf's tool test: its checker, and its compiler against iecf's own release |
| `test/micropython.mjs` | MicroPython's tool test, the VM with it |
| `test/wasm-opt.mjs` | wasm-opt's tool test |
| `test/llvm.mjs` | LLVM's tool test: a program links from the packed libraries, and runs |
| `test/cc.mjs` | cc's tool test: the same bytes and the same errors as LLVM's own release |
| `test/rustc.mjs` | rustc's tool test: the same object as Rust's own release, linked by `cc` and run |
| `test/wamrc.mjs` | wamrc's tool test: the same machine code as a Linux `wamrc` |
| `test/toolchain.mjs` | the toolchain test: the released tools together build programs, the same in a page and on a server, that compute what they must |
| `test/toolchain.sh` | that, `test/rustc.mjs`, and this repository's own tests with the released tools |
| `tools/prebuild.mjs` | `objects.pack` is made by building programs, which run |
