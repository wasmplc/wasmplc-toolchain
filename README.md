# wasmplc-toolchain

WasmPLC's toolchain: compilers, and checkers for Structured Text, MicroPython, C,
C++ and Rust, each built to WebAssembly once. An engineering server and a web browser
(or Node) run the same files, with no native tools.

It knows nothing of PLC projects. What a project is, and how these tools are
called to make it a program, is the engineering server's; here are only small
programs that test the tools together (`test/plc/`).

![From the sources to one toolchain, run by an engineering server and a browser](docs/toolchain.svg)

How each part is built, drawn: [ARCHITECTURE.md](ARCHITECTURE.md).

## The checkers

| Language | Checker | Corresponds to | Size |
|---|---|---|---:|
| Structured Text (and LD, FBD, SFC through it) | `iecf-check`: iecf's check (`iecf/`) | iecf, same version and commit | 1.9 MB |
| MicroPython | `micropython-check`: MicroPython's own compiler, check only (`micropython/`) | MicroPython, same commit | 165 KB |
| C and C++ | `cc-check`: clang's front end, of the same LLVM as `cc` (`clang/`) | `cc`, same commit | 23 MB (6.9 MB gzipped) |
| Rust | `rustc-check`: rustc without LLVM, and a library of its own, `rust-check` (`rust/`) | `rustc`, same version and commit | 37 MB (9.8 MB gzipped), and 28 MB (8.4 MB gzipped) |

Each checker is a WebAssembly file that checks source and produces nothing
else. iecf and MicroPython's are the compilers themselves, at a pinned
commit. The C and C++ checker is `cc`'s clang less the code generator, with the
options a build compiles with, so it reports the build's errors word for word:
C for a program without a C library, and C++20 without exceptions or RTTI.

It carries a fixed set of standard headers. For C, those that need no C
library (`clang/headers-c.txt`: `<stdint.h>`, `<stdbool.h>`, `<limits.h>`,
...). For C++ (`clang/headers.txt`: `<array>`, `<cstdint>`, `<numeric>`, `<algorithm>`,
`<span>`, `<type_traits>`, `<cmath>`, `<limits>`, `<optional>`, `<utility>`,
`<bit>`, `<cstring>`) and every header they pull in, 819 files served from
memory; any other standard header is "not found". A check takes about
20 ms for a file without standard headers and under 2 s with them, almost
all of it parsing libc++. `js/src/cpp.js` therefore keeps a preamble, as
clangd does: the file's leading `#include <...>` lines are precompiled
once (`check --make-pch`) and reused while they stay the same, so a check
after the first takes about 100 ms. A missing header is still reported
on its line.

## What is here

- **`llvm/`** - LLVM built to WebAssembly, once: what `clang/`, `wamrc/` and
  `rust/` link from.
- **`iecf/`, `micropython/`, `clang/`, `wasm-opt/`, `wamrc/`, `rust/`** - each
  compiler built to WebAssembly. `micropython/vm/` has the settings that
  MicroPython's VM, the C a program with Python is compiled with, is made for.
- **`js/`** - what a page loads and runs them with.
- **`test/`** - each tool's own test, and the test of all together, with its
  small PLC programs in `test/plc/`.

The toolchain is built from this repository and its submodules alone.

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
left out where the compiler has no commit of its own.

## Cached in the browser

`loadChecker` downloads a checker on first use and keeps it in the
browser's Cache Storage. Its file name carries its content hash
(`micropython-check-7e6157f932bb.wasm`), so it can be served immutable; a new
version replaces the old one, and a checker unused for 90 days is dropped.

## The compilers

| Tool | WebAssembly build | Size |
|---|---|---:|
| `iecf` | iecf's command-line compiler, for wasm32-wasip1 | 3.7 MB |
| `mpy-cross` | MicroPython's compiler, whole (`micropython/build.sh`) | 330 KB |
| `cc` | clang with the WebAssembly code generator, and lld's wasm linker (`clang/cc.cpp`) | 43 MB (15.3 MB gzipped) |
| `wamrc` | WAMR's ahead-of-time compiler, `.wasm` to a controller's own machine code (`wamrc/build.sh`, on WasmPLC's fork of LLVM) | 38 MB (13 MB gzipped) |
| `wasm-opt` | Binaryen's command, whole (`wasm-opt/build.sh`) | 7.6 MB (2.1 MB gzipped) |

`cc.wasm` is an ordinary clang: `cc -O2 main.c -o main.wasm`, for WASI unless
`--target=` says otherwise, with the C and C++ libraries. clang's own driver
reads the command line, and the compile and the link run in the same process.
What it makes is what LLVM's own release of the version makes, byte for byte
(`test/cc.mjs`). Until 2026-12-28 it was `zig cc`, with a table of the calls it knew.

An `.aot` file made here is the native `wamrc`'s to the byte
(`test/wamrc.mjs`).

**An engineering server runs the same files**, in Wasmtime: `dist/` is the one
layout, and both find each file by `manifest.json`. Everything
here that throws does so in Wasm 3.0's form (`exnref`), the only one Wasmtime
runs; `mpy-cross` and `wasm-opt` have a `-legacy` file too, for a browser
without it (Safari before 18.4). Node 22 runs Wasm 3.0 exceptions only with
`--experimental-wasm-exnref` (Node 24 without), so the tests that run a
program pass it.

Two files hold what a compiler reads:

- `sysroot`: clang's headers, the C library, and the C++ headers the checker
  has, at `/cc` (`clang/sysroot.mjs`; a pack, `tools/pack.mjs`);
- `micropython-vm`: MicroPython's VM in C, and a second one for a debugger, with
  the settings they were generated for (`micropython/vm/`; a tar archive).

To build a program, call them one after another, as `test/plc/build.mjs` does
for its three.

## Building

```sh
./build.sh            # -> dist/<name>-<hash>.wasm|.pack|.tar, dist/manifest.json
node --experimental-wasm-exnref test/toolchain.mjs     # the toolchain test, of dist/
```

`build.sh` downloads the tools' releases (kept in `target/releases`) and compiles
nothing: it needs Node 22 and curl. The toolchain test takes about two minutes,
and rustup for the Rust it compares with (what it does: `RELEASES.md`).

One tool is built by its own folder's script, as its workflow does it
(`iecf/build.sh <dir>`, `clang/build.sh <dir>`, ...), and tested alone by its
own test in `test/`.

### What is pinned, and where

| What | Pinned by |
|---|---|
| the compilers' sources: iecf, MicroPython, Binaryen, Rust, WasmPLC's forks of WAMR and LLVM | git submodules, `sources/` |
| Rust, the compiler of everything here | `rust-toolchain.toml` |
| Binaryen's npm package, whose `wasm-opt` optimizes the files built here | `package.json`, `package-lock.json` |
| wasi-sdk | `llvm/env.sh`, with its SHA-256 |

A tool's script fetches a submodule that is not there and refuses one at another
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

To build the tools takes rustup, make and a C compiler
(MicroPython's generated headers), CMake and Ninja (LLVM), and Node 22
with npm. `llvm/build.sh` downloads wasi-sdk (pinned) and
keeps LLVM in `llvm/build`: `cc`, `cc-check`, `wamrc` and `rustc` all
link from it. It is downloaded, this repository's own release of it
(`llvm/get.sh`); `llvm/build.sh` compiles it, in an hour or more.

The tools' tests compare each with its native compiler: `iecf --version`
and iecf's protocol tests; the native mpy-cross at the same commit, error by
error and line by line; LLVM's own clang and lld, byte by byte and error by
error (`test/cc.mjs`); a Linux `wamrc` of
the same WAMR and LLVM, file by file (`test/wamrc.mjs`).

How each tool is built, tested and released - one rule for all of them - is
in [RELEASES.md](RELEASES.md).

## How a tool is released

Each tool has a workflow of its own in `.github/workflows/`: `iecf`,
`micropython`, `wasm-opt`, `llvm`, `cc`, `wamrc` and `rustc`. GitHub builds, tests and publishes
it. No file built on a person's computer is released.

What starts it is a commit that points the tool's submodule in `sources/` at
another release, or that changes the tool's workflow file. Other commits start
nothing. (`cc` is linked from LLVM's release, so that release being published
starts it.) The first job then asks what is left to do (`tools/ci-built.sh`):

![How a tool is released](docs/release.svg)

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

To release, make a branch named after the change (`micropython-1.30.0`), open a
pull request with one of these, merge it when it passes, and delete the branch:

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

| `rustc-check` | the checker: the same driver without LLVM, compiled for size (`rust/driver/check.rs`) | 37 MB (9.8 MB gzipped) |
| `rust-check` | the checker's library: `core` for its names and types alone, without its functions' code and its documentation | 28 MB (8.4 MB gzipped) |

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

`rustc-check` is run as `rustc` is, with `--emit=metadata` and
`rust-check` for its library. It writes the errors and warnings a build
gives, an index out of range and an overflow among them, which rustc itself
finds only when it makes code. One kind is left to the build: what is wrong
only with one value of a generic constant (`A::<5>`), for that is found by
following every call into the libraries, whose functions it has not.
`test/rustc-check.mjs` compares its messages with those of Rust's own release
building the same programs.

## JavaScript: `js/`

`@wasmplc/toolchain`, plain JavaScript modules with no dependencies:

```js
import { loadChecker } from "@wasmplc/toolchain";
const manifest = await (await fetch("/checkers/manifest.json")).json();
const checker = await loadChecker(manifest, "micropython", { base: "/checkers/", server });
checker?.check({ "main.py": text }); // [{ file, line, column, severity, message }]
```

A compiler is run as a command, on files in memory:

```js
import { runWasi } from "@wasmplc/toolchain/wasi";
const { code, stderr, out } = runWasi(cc, ["-O2", "main.c", "-o", "main.wasm"], { ...sysroot, "main.c": source }, { root: true });
out["main.wasm"];
```

`loadChecker` goes through the cache and returns null when the checker does
not match `server`, the identity of the toolchain it should correspond to.
The parts are usable alone: `cache.js`, `identity.js`, `wasi.js` (the little
of WASI the command-line tools ask for, from memory), `iecf.js`,
`micropython.js`, `c.js` and `cpp.js`.
