# wasmplc-toolchain

WasmPLC's toolchain, built to WebAssembly: one set of compilers, which an
engineering server and a web browser (or Node) both run, with no native
tools: checkers for Structured Text, MicroPython, C and C++, and a complete
build of Structured Text and MicroPython programs to WebAssembly.

| Language | Checker | Corresponds to | Size |
|---|---|---|---:|
| Structured Text (and LD, FBD, SFC through it) | iecf's check (`iecf/`) | iecf, same version and commit | 1.9 MB |
| MicroPython | MicroPython's own compiler, check only (`micropython/`) | MicroPython, same commit | 165 KB |
| C | Aro, the C front end inside zig (`aro/`) | zig, same version | 1.6 MB |
| C++ | clang's front end, at the LLVM release inside zig (`clang/`) | zig, same version | 23 MB (6.9 MB gzipped) |

Each checker is a WebAssembly file that checks source and produces nothing
else. iecf and MicroPython's are the compilers themselves, at a pinned
commit. The C++ checker is zig's clang (LLVM 22.1.8, as in zig 0.17.1) with
zig's own options for wasm32-wasi C++ (`-std=c++20`, no exceptions, no
RTTI), less the code generator, so it reports zig's errors word for word.
Aro is the one checker that is not the corresponding compiler: zig compiles
C with clang, so on GCC and clang extensions the two can rarely disagree.

The C++ checker carries a fixed set of standard headers
(`clang/headers.txt`: `<array>`, `<cstdint>`, `<numeric>`, `<algorithm>`,
`<span>`, `<type_traits>`, `<cmath>`, `<limits>`, `<optional>`, `<utility>`,
`<bit>`, `<cstring>`) and every header they pull in, 818 files served from
memory; any other standard header is "not found". A check takes about
20 ms for a file without standard headers and under 2 s with them, almost
all of it parsing libc++. `js/src/cpp.js` therefore keeps a preamble, as
clangd does: the file's leading `#include <...>` lines are precompiled
once (`check --make-pch`) and reused while they stay the same, so a check
after the first takes about 100 ms. A missing header is still reported
on its line.

## What is here

- **`wasmplc-build/`** - the build: a project's Structured Text (through
  iecf or matiec), Python tasks or C made a WasmPLC program, and its
  native code. One program, `wasmplc-build`: an engineering server runs it
  natively, a browser runs it as WebAssembly (`build.sh` builds that).
  With it the C it compiles beside a program, MicroPython's port (`mpy/`),
  the examples and `plctest.py`. Its own book: `wasmplc-build/README.md`,
  `IECF.md`, `PYTHON.md`, `MATIEC.md`, `WAMRC.md`.
- **`modkit/`** - the module kit the build compiles with: the one way zig
  is called (`wasm_cc`, which pins zig's version), a program's custom
  sections, the process-image layout, and the `libm` and `printf` a program
  without a C library links.
- **`wasm-tool/`** - the runner of the compilers built to WebAssembly, for
  a server: `zig`, `iecf`, `mpy-cross` and `wasm-opt` there are links to it.
- **`llvm/`** - LLVM built to WebAssembly, once: what `clang/`, `wamrc/` and
  `rust/` link from.
- **`iecf/`, `micropython/`, `aro/`, `clang/`, `wamrc/`, `rust/`** - each
  compiler built to WebAssembly; **`js/`** - what a browser loads them with.

The first three were the engineering server's (`toolchain/`, `wasm-tool/`)
and wasmplc-core's (`modkit/`) until 2026-12-26. The build is from this
repository and its submodules alone. Its tests need more: they run what they build on the Linux
runtime's scan engine (`wasmplc-runtime-linux/build.sh`) and read the
server's catalog (`wasmplc-server` beside this repository, or
`WASMPLC_SERVER_DIR`). `cargo test` at the root runs the three crates'
tests (a workspace; `iecf/` is one of its own, which loads only with
`sources/iecf` fetched).

## Identity

Every checker carries the compiler it corresponds to in a
`checker.identity` custom section, readable from the compiled module
without running it:

```json
{"compiler": "micropython", "version": "1.29.0", "commit": "0fd6c573e"}
```

`identity.js` compares it with another toolchain's identity in the same
form: they match when the compiler and version are the same, and the commit
too when both have one (a short hash matches the full one). `commit` is
left out where the compiler has no commit of its own (zig 0.17.1).

## Cached in the browser

`loadChecker` downloads a checker on first use and keeps it in the
browser's Cache Storage. Its file name carries its content hash
(`micropython-f103c435876a.wasm`), so it can be served immutable; a new
version replaces the old one, and a checker unused for 90 days is dropped.

## The build

wasmplc-build, compiled for WASI, with the tools it runs. Where it would
start a tool, it calls the host (the `wasmplc_host` import), and
`js/src/build.js` runs that tool's WebAssembly build on the same files,
kept in memory:

| Tool | WebAssembly build | Size |
|---|---|---:|
| `wasmplc-build` | wasmplc-build, for wasm32-wasip1 | 4.9 MB |
| `iecf` | iecf's command-line compiler, for wasm32-wasip1 | 3.7 MB |
| `mpy-cross` | MicroPython's compiler, whole (`micropython/build.sh`) | 330 KB |
| `zig cc` | `clang/cc.wasm`: clang with the WebAssembly code generator, and lld's wasm linker | 43 MB (15.3 MB gzipped) |
| `wamrc` | WAMR's ahead-of-time compiler, `.wasm` to a controller's own machine code (`wamrc/build.sh`, on WasmPLC's fork of LLVM) | 38 MB (13 MB gzipped) |
| `wasm-opt` | Binaryen's command, whole (`wasm-opt/build.sh`) | 7.6 MB (2.1 MB gzipped) |

`cc.wasm` does not reimplement zig: for each call wasmplc-build makes
(`clang/gen-cc.mjs`'s profiles, six), it runs the compile or link zig itself
runs, taken from `zig cc -###`, with zig's headers and C runtime. One
profile is C++ as `zig c++` compiles it for wasm32-wasi (`cc c++ ...`: no
exceptions, no RTTI), with the C++ checker's standard headers. Objects
and programs come out byte for byte as zig's (`test/cc.mjs`).

An `.aot` file made here is the native `wamrc`'s to the byte
(`test/aot.mjs`). There is none for the target `host`: a browser has no such
machine.

**An engineering server runs the same files** in Wasmtime, from the same
folder: `dist/` is the one layout, and `wasm-tool/` finds each compiler by
`manifest.json` as a browser does (`wasmplc-wasm-tool --unpack` lays out
the `sysroot` pack beside itself, which `zig cc` reads as files). Everything
here that throws does so in Wasm 3.0's form (`exnref`), the only one Wasmtime
runs; `mpy-cross` and `wasm-opt` have a `-legacy` file too, for a browser
without it (Safari before 18.4).

**A program is the native build's to the byte**, Structured Text and
MicroPython (`test/program.mjs`), when both are given the same
`SOURCE_DATE_EPOCH`: the time a program says it was built is the one thing
in it that is not the same for the same source. `build(..., { env: {
SOURCE_DATE_EPOCH: "1767225600" } })` sets it.

A MicroPython program is built with MicroPython's setjmp/longjmp as
WebAssembly exceptions, as wasmplc-build builds every program with Python
tasks, and optimized by Binaryen's `-Os`. The exceptions are in Wasm 3.0's
form (`try_table`, `exnref`) by default since 2026-12-22, and in the legacy
form (`try`, `delegate`) for a project that says `"exceptions": "legacy"`
or is built with `--exceptions legacy`: `cc.wasm` has a compile profile for
each. Node 22 runs Wasm 3.0 exceptions only with
`--experimental-wasm-exnref` (Node 24 without), so the tests that run a
program pass it. A page needs `wasm-opt` only for a program with Python tasks
or a debug build.

Three packs hold the files the tools read (`tools/pack.mjs`):

- `sysroot`: zig's portable C headers, the C++ checker's standard headers
  and the C runtime zig links (`/zig`)
- `sources`: the C wasmplc-build compiles beside a program, with the
  embedded MicroPython (`/src`)
- `objects`: the MicroPython VM and libm, compiled (`tools/prebuild.mjs`
  runs the build once and keeps what it kept), so a first build compiles
  only the program: about half a second for a MicroPython program

A WasmPLC server gives its Workbench these files to build with on the
user's computer, from `dist/` as it is: each file named by its content,
with the `manifest.json`.

## Building

```sh
./build.sh          # -> dist/<name>-<hash>.wasm|.pack, dist/manifest.json
node test/run.mjs   # each checker against its native compiler
ZIG=... node --experimental-wasm-exnref test/cc.mjs target/checkers/cpp/cc.wasm target/checkers/cpp/rt
                    # cc.wasm against zig cc
WASMPLC_BUILD=<native wasmplc-build> node test/program.mjs target/checkers/build
                    # whole programs against the native build's
```

`build.sh` also runs `tools/prebuild.mjs`, which builds a Structured Text
and a MicroPython program in Node and runs them.

### What is pinned, and where

| What | Pinned by |
|---|---|
| the compilers' sources: iecf, MicroPython, Binaryen, Rust, WasmPLC's forks of WAMR and LLVM | git submodules, `sources/` |
| Rust, the compiler of everything here | `rust-toolchain.toml` |
| Binaryen's npm package, whose `wasm-opt` optimizes the files built here | `package.json`, `package-lock.json` |
| zig | `modkit/src/wasm_cc.rs`, `ZIG_VERSION`; `ZIG` is its path (default `../wasmplc-server/dist/zig-<version>-host`) |
| wasi-sdk | `llvm/env.sh`, with its SHA-256 |

`build.sh` fetches a submodule that is not there and refuses one at another
commit or with uncommitted changes (`tools/source.sh`); `UNPINNED=1` builds
them as they are, for development. To move one: check the new commit out in
`sources/<name>`, `git add` it, build and test. These move together, and the
build says so when they did not: `sources/rust` and `rust-toolchain.toml`;
`sources/wasm-micro-runtime` and its `tag` in `.gitmodules`.

`sources/llvm-project` and `sources/matiec` are pins with nothing checked out
(`update = none`). `llvm/build.sh` fetches the part of LLVM it compiles.
WasmPLC's fork of it has YoWASP's patch for LLVM on WASI. matiec, which is
GPLv3, is a separate tool that is neither built nor shipped here.

WAMR is pinned here for the runtimes too: wasmplc-core fetches the WAMR they
embed at this repository's pin, so a controller runs what `wamrc` compiles
for.

`iecf/build.sh <dir>` builds all of iecf's part, the checker and the compiler, and needs nothing of the
other tools.

Needs rustup, make and a C compiler
(MicroPython's generated headers), CMake and Ninja (LLVM), and Node 22
with npm. `llvm/build.sh` downloads wasi-sdk (pinned) and
keeps LLVM in `llvm/build`: `cc`, the C++ checker, `wamrc` and `rustc` all
link from it. The first run compiles it, which takes an hour or more; later
ones only link.

The tests compare each checker with its native compiler: `iecf --version`
and iecf's protocol tests; the native mpy-cross at the same commit, error by
error and line by line; zig's version, and `zig cc` on the programs Aro
accepts; `zig c++` on the same C++ programs, error by error; the native `wamrc` at
the same commit, file by file (`test/aot.mjs`).

How each tool is built, tested and released - one rule for all of them - is
in [RELEASES.md](RELEASES.md).

## How a tool is released

Each tool has a workflow of its own in `.github/workflows/`: `iecf`,
`micropython`, `wasm-opt` and `llvm` so far. GitHub builds, tests and publishes
it. No file built on a person's computer is released.

What starts it is a commit that points the tool's submodule in `sources/` at
another release, or that changes the tool's workflow file. Other commits start
nothing. The first job then asks what is left to do (`tools/ci-built.sh`):

```
  a pull request is opened, changed, or merged into main
                 |
                 v
  is this release on the Releases page?  --- yes --->  stop
                 |
                 no
                 v
  has a run built and tested the same  ----- yes --->  take that run's files
  already, and are its files kept?                               |
                 |                                               |
                 no                                              |
                 v                                               |
  compile, pack, run the tool test                               |
                 |                                               |
        fails <--+--> passes                                     |
          |             |                                        |
        stop            +-------------------+--------------------+
                                            v
                            a pull request: nothing is published
                            merged:         the tag and the release
```

| | What it leaves on GitHub |
|---|---|
| a pull request | the packed files, kept with the run for 90 days; no tag, no release |
| merging it into `main` | the tag and the release, with the files, kept for good |

So a pull request shows whether a new version builds and passes, and merging it
publishes the files it tested, without compiling them again. The files are never
in git. A pull request from a fork is tested too, but its files are never
published: after the merge they are compiled here.

"The same" is every source, script and test the tool is made with: the workflow
lists them.

To release, open a pull request with one of these, and merge it when it passes:

- **a new version of a tool**: point its submodule at the release, and set
  `BUILD` in its workflow to 1;
- **the same version, built differently**: change its build, and make `BUILD`
  one more. Without that nothing is built, for that release is there.

A release is named `<tool>-v<version>-wasm-build<BUILD>`, and has the files
packed with their licences and a manifest, and `SHA256SUMS`.

## Rust: `rust/`

rustc for wasm32-wasip1-threads, with LLVM's WebAssembly code generator, and
the Rust libraries a `no_std` program for wasm32-unknown-unknown links
(`rust/build.sh`, at `sources/rust`'s commit):

| File | What | Size |
|---|---|---:|
| `rustc` | rustc 1.99.1, the compiler's binary (`rust/driver/`) | 89 MB (24.8 MB gzipped) |
| `rust` | a pack of `core` and `compiler_builtins`, at `lib/rustlib/`, as rustc's sysroot `/` has them | 50 MB (15.0 MB gzipped) |

The libraries are built for the WebAssembly features of the C a program is
compiled from (`-Ctarget-cpu=mvp` with bulk-memory, sign-ext,
mutable-globals, nontrapping-fptoint and multivalue; no reference-types), so
a Rust program and its C glue link as one. A program is compiled with the
same `-C` options.

rustc runs on the threads host in `js/src/wasi.js` (`runWasiThreads`: every
thread a worker over one shared memory, so a page needs cross-origin
isolation for SharedArrayBuffer), with its sysroot at `/`: `bin/rustc` a
symbolic link that `argv[0]` names, `lib/rustlib/` from the pack, and
`RUSTC_ICE=0`. The compiler's crates come from `sources/rust`,
unchanged, and are compiled - as the libraries are, from its own `rust-src`
- by the Rust release `rust-toolchain.toml` names, installed with rustup: the same
commit, so no compiler is built for this machine. `test/rustc.mjs` compiles
a program with the shipped files to a static library whose object is byte
for byte that native rustc's, then links it with `cc.wasm` and runs it.

## JavaScript: `js/`

`@wasmplc/toolchain`, plain JavaScript modules with no dependencies:

```js
import { loadChecker } from "@wasmplc/toolchain";
const manifest = await (await fetch("/checkers/manifest.json")).json();
const checker = await loadChecker(manifest, "micropython", { base: "/checkers/", server });
checker?.check({ "main.py": text }); // [{ file, line, column, severity, message }]
```

And the build:

```js
import { build, newFs, addPack } from "@wasmplc/toolchain/build";
const fs = newFs();
for (const pack of [sysroot, sources, objects]) addPack(fs, pack); // Uint8Arrays
fs.files.set("work/main.st", new TextEncoder().encode(source));
const { code, stdout } = build(tools, fs, ["st", "/work/main.st", "-o", "/work/main.wasm"]);
fs.files.get("work/main.wasm");
```

`tools` holds the compiled modules (`WebAssembly.Module`): `build`, `cc`,
`iecf`, `mpyCross` and `wasmOpt`.

`loadChecker` goes through the cache and returns null when the checker does
not match `server`, the identity of the toolchain it should correspond to.
The parts are usable alone: `cache.js`, `identity.js`, `wasi.js` (the little
of WASI the command-line tools ask for, from memory), `iecf.js`,
`micropython.js`, `c.js`, `cpp.js` and `build.js`.
