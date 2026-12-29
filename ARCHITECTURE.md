# Architecture

WasmPLC's toolchain is a set of compilers, each built to WebAssembly once. A
browser and an engineering server run the same files.

## The whole toolchain

![From the sources to one toolchain, run by an engineering server and a browser](docs/toolchain.svg)

Each tool is built and tested alone by GitHub, and published as a pre-release of
its own, `<tool>-v<version>-wasm-build<n>` (`RELEASES.md`). `build.sh` downloads
those and compiles nothing. The set is released when the toolchain test has
passed on all of it. What a PLC project is, and how it is built, is the
engineering server's.

## What the tools do with a program

![Each language is compiled by its own tool, linked by cc, and made machine code by wamrc](docs/program.svg)

`mpy-cross` turns `.py` files into bytecode. The MicroPython VM that runs it is
C (`micropython-vm`), which `cc` compiles into a program that has Python.

## The names

A checker has its compiler's name and `-check`:

| Language | Compiler | Checker |
|---|---|---|
| Structured Text | `iecf.wasm` | `iecf-check.wasm` |
| Python | `mpy-cross.wasm` | `micropython-check.wasm` |
| C and C++ | `cc.wasm` | `cc-check.wasm` |
| Rust | `rustc.wasm` | `rustc-check.wasm` |

(MicroPython's is named after MicroPython, as its release is: `mpy-cross` is
what MicroPython calls its compiler.) A checker is not part of a build: it gives
the errors as somebody types.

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
| `cc`, `cc-check` | yes |
| `wamrc` | yes, with the ESP32-S3's part of it |
| `rustc` | yes |
| `rustc-check` | no: it makes no code |

wasi-sdk's clang is LLVM too, another version of it, compiled by the wasi-sdk
project and downloaded. That version need not be our fork's: there clang only
builds a tool, and the tool's test compares what the tool does. What `cc`
makes is in a user's program, and `cc` is the fork.

| Part | Script |
|---|---|
| LLVM | `llvm/get.sh` downloads its release, which `llvm/build.sh` makes |
| `cc`, `cc-check`, the `sysroot` pack | `clang/build.sh` |
| `rustc`, `rust.pack`, `rustc-check`, `rust-check.pack` | `rust/build.sh` |
| `wamrc` | `wamrc/build.sh` |
| `iecf`, `iecf-check` | `iecf/build.sh` |
| `mpy-cross`, `micropython-check`, `micropython-vm` | `micropython/build.sh` |
| `wasm-opt` | `wasm-opt/build.sh` |

## How iecf's part is built

![iecf's part](docs/iecf.svg)

## How MicroPython's part is built

![MicroPython's part](docs/micropython.svg)

A native `mpy-cross` is built from the same source, for the test alone. Why the
VM is in the release: `RELEASES.md`, "The tools".

## How wasm-opt's part is built

![wasm-opt's part](docs/wasm-opt.svg)

A page and a server run the same file. Until 2026-12-28 a page had Binaryen's
JavaScript library instead, `binaryen.js`, and code here that made the
command's calls of it: a larger file, slower, and a second way to do one thing.

## How LLVM's part is built

![LLVM's part, and what is linked from it](docs/llvm.svg)

They are libraries, not programs: only the builds here download them. What is
linked from the first two archives is what a page and a server run; the third is
only for `wamrc`'s test.

Each takes the archive it needs from the release (`llvm/get.sh`), or an LLVM
that `llvm/build.sh` has compiled where it is built.

## How cc's part is built

![cc's part](docs/cc.svg)

`cc.wasm` is an ordinary clang. clang's own driver reads the command line, as
in any clang, and what it would start as other programs - the compile, the
link - runs in the same process. It finds its headers and libraries at `/cc`:

![What runs inside cc.wasm](docs/cc-inside.svg)

Our fork of LLVM differs from LLVM's release in what makes code for the ESP32
and in what builds LLVM itself for WASI. Neither changes what is made for
WebAssembly, so LLVM's own release is what to compare with.

## How wamrc's part is built

![wamrc's part](docs/wamrc.svg)

## How rustc's part is built

![rustc's part](docs/rustc.svg)

## What is checked

| Check | Proves |
|---|---|
| `test/features.sh` | each file uses only the WebAssembly features allowed |
| `test/iecf.mjs`, `test/iecf-check.mjs` | iecf's tool test: its compiler against iecf's own release, and its checker |
| `test/micropython.mjs` | MicroPython's tool test, the VM with it |
| `test/wasm-opt.mjs` | wasm-opt's tool test |
| `test/llvm.mjs` | LLVM's tool test: a program links from the packed libraries, and runs |
| `test/cc.mjs` | cc's tool test: the same bytes and the same errors as LLVM's own release |
| `test/rustc.mjs` | rustc's tool test: the same object as Rust's own release, linked by `cc` and run |
| `test/rustc-check.mjs` | its checker: the same errors as Rust's own release gives when it builds |
| `test/wamrc.mjs` | wamrc's tool test: the same machine code as a Linux `wamrc` |
| `test/toolchain.mjs` | the toolchain test: the released tools together build PLC programs in Structured Text, C and Python that compute what they must, their machine code, a Rust program, and its checker |
