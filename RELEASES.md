# Releases: the rule for every tool

Every compiler here is somebody's program built to WebAssembly: iecf's,
MicroPython's, LLVM's clang, Binaryen's, Rust's, WAMR's. All of them are
released the same way. No tool has a way of its own.

**Status: every tool has its workflow (`.github/workflows/`): iecf,
MicroPython, wasm-opt, LLVM, cc, wamrc and rustc. So has the toolchain,
which is put together from their releases and tested as one.**

## The rule

1. **Only a tool's own release starts a build of its `.wasm`.** Not an
   ordinary push, not a clock, not a tag made here by hand. (How a release
   is noticed is below.)
2. **It is built from exactly that release**, in its own folder, needing no
   other tool of the toolchain. (`cc`, `wamrc` and `rustc` link from the one
   LLVM, which is released once for the three.)
3. **The tool test: the tool alone.** Is this `.wasm` a correct build of the tool?
   It passes: the files are published here as that tool's release, a
   **pre-release**: it works alone, and that is all that is known. It fails:
   nothing is published, and all stops.
4. **The toolchain test: everything, with the new tool in it.** Do all of them
   still work together? It passes: that set may become the next **toolchain
   release**, the only full release here and the one marked latest. It fails:
   the toolchain release before stays the latest, and no server and no
   browser is given the new tool.
5. **Every release is named `<tool>-v<version>-wasm-build<n>`**, as
   `iecf-v0.1.0-wasm-build1`. The version is the one the tool's own project
   gave it. `<n>` is which build of that version it is here: 1 for the first,
   one more when the same version is built again because something here
   changed, and 1 again at a new version. The archive in it is named the same
   without the `v`, `iecf-0.1.0-wasm-build1.tar.gz`, and holds the `.wasm`
   files, `manifest.json` with their hashes, and the licences; `SHA256SUMS`
   is beside it. No tool has another form. The toolchain's own release is
   `toolchain-v<version>`.

| | The tool test | The toolchain test |
|---|---|---|
| Tests | the `.wasm` files just built | those, with every other tool's released files |
| How | against the tool's own native release: the same output for the same input | small PLC programs - Structured Text, C, Python - built, run, and their results checked |
| Runs in | a browser's kind of engine (Node) | the same |
| Needs | nothing of the other tools | no compiling of any tool |
| When it passes | the tool's release is published, a pre-release | the toolchain's may be: a full release |

What follows from it:

- The file tested is the file published. Nothing is built again between.
- What uses a tool downloads its release and checks its hash
  (`tools/get-release.sh`). `dist/` is the toolchain, put together from those,
  and no tool is tested or packed from it.
- A test whose tool is missing fails. It never skips.

## What starts the toolchain test

Two things start it (`.github/workflows/toolchain.yml`):

1. **A tool's new release**, when its workflow has published it.
2. **A change of what puts them together, tests them, or loads them in a page**
   (`build.sh`, `tools/`, `test/`, `js/`). No tool's release covers it.

```
  the tools' releases (all but LLVM's, which only the tools are linked from)
                             |
                             | downloaded, hashes checked
                             v
                    build.sh, into dist/
                             |
                             v
             the toolchain test (test/toolchain.mjs)
   the checkers find an error, and none in what is right
   PLC programs in Structured Text, C and Python: built by calling
     the tools, run, and what they compute is checked
   their machine code for each controller
   a Rust program, linked by cc, and run
                             |
                fails <------+------> passes
                  |                     |
           nothing published     a new VERSION: release toolchain-v<version>
```

It compiles no tool. **What releases the toolchain is its version**: `VERSION`
in the workflow, made another one in a pull request. Merging it publishes the
files the pull request tested, `dist/` with the tools' licences
(`tools/package-toolchain.sh`), and `manifest.json` in it names the releases it
is made of. At the same version it is tested, and nothing is published.

**What it does not cover.** How a project is built, and that a server's Wasmtime
runs these files as Node does, is tested where that is, in the engineering
server's repository, with the released files. Nothing here runs on a controller.

## The tools

| Released here | Follows the releases of |
|---|---|
| `iecf`: the checker and the compiler | iecf |
| `micropython`: the checker, `mpy-cross`, and the VM's C | MicroPython |
| `llvm`: LLVM's libraries, which `cc`, `wamrc` and `rustc` link from | WasmPLC's LLVM fork |
| `cc`: the C and C++ compiler, the one checker for both, the sysroot | WasmPLC's LLVM fork |
| `wasm-opt`: the command, for a page and a server | Binaryen |
| `wamrc` | WasmPLC's WAMR fork |
| `rustc`: the compiler and the libraries | Rust |

**MicroPython's compiler and its VM are one release.** `mpy-cross` writes a
program's bytecode, and the VM that runs it is C, which `cc` compiles into that
program. Of two versions they may not fit, and MicroPython notices only when
its bytecode format has another number. So `micropython/build.sh` makes both
from the same commit, the tool test runs the one's bytecode on the other, and
they are published together. A new MicroPython is then one new release. A program
already on a controller has its own VM in it and is not touched; it gets the
new one when it is built again.

## LLVM: WasmPLC's fork is the base

```
 standard LLVM + Espressif's ESP32-S3 + our fixes
                        |
                        v
                 our LLVM fork                    wasi-sdk
             (built once for all)         (C library, C++ library)
                        |                            |
        +---------------+---------------+            |
        v               v               v            |
      wamrc           rustc    cc + one checker  <---+
                                for C and C++

 on their own:  iecf <- Rust    wasm-opt <- Binaryen    micropython <- wasi-sdk
```

Until 2026-12-28 zig stood above it: `cc` was made to be `zig cc`, byte for
byte, with zig's headers, C library and options, and the fork had to be the LLVM
inside the pinned zig. C had a checker of its own then, zig's (Aro), which now
and then disagreed with the compiler.

- **The fork picks the LLVM version.** It moves when Espressif's part
  is there for the new version.
- **It stays on LLVM 22.1.8 for the first releases** (decided 2026-12-28), and
  moves to 23 when Espressif does. LLVM is at 23.1.8 and Rust 1.99.1 uses 23,
  but Espressif's newest is for 22 (`esp-22.1.4_20260825`): 58,000 lines in 70
  files, not to be ported here and then replaced by theirs. Only `wamrc` needs
  that part, but a second LLVM for the others is not worth keeping.
- **A person moves it**: puts the changes on the new LLVM, resolves the
  conflicts in git, tries it on an ESP32-S3, and tags it. No script patches
  LLVM as it is built: all that differs from LLVM's release is commits of the
  fork.
- **LLVM is built once** and released; `cc`, `wamrc` and `rustc` link from
  that release.
- **`cc`'s tool test** is against LLVM's own release of the same version for
  Linux. For WebAssembly the fork changes nothing, so both must give the same
  bytes, and no second LLVM is built to compare with.

### Why a fork of LLVM

Every processor `wamrc` compiles for but one has its backend in standard
LLVM. **Xtensa** is Cadence/Tensilica's configurable core, which
Espressif licenses for the ESP32, S2 and S3. Its backend is written and
maintained by Espressif in their fork of LLVM - the one their own ESP-IDF
Clang uses - and has been moving upstream piece by piece. LLVM 22.1.8 has
part of it, not enough for an ESP32-S3: every program stopped at "fixup
value must be 4-byte aligned" (2026-12-23). It is still marked
**experimental**: it is built only when asked
(`LLVM_EXPERIMENTAL_TARGETS_TO_BUILD=Xtensa`).

`wamrc` links WasmPLC's fork, `github.com/wasmplc/llvm-project`, branch
`wasmplc/llvmorg-22.1.8`: LLVM 22.1.8, the one `cc` is
linked from too, and on it

1. **Espressif's Xtensa backend**, from their `esp-22.1.4_20260825`.
   Their changes to what every target shares are left out, so the code
   for the other CPUs is standard LLVM's.
2. **A fix for constants on Xtensa.** LLVM 22 and Espressif's own fork
   load some constants from the place next to theirs once a program's code
   passes 16 KB. Nothing is reported; the program runs with wrong numbers,
   or stops.

It is standard LLVM **plus** Xtensa, so one `wamrc` built against it covers every
processor. There is no fork per platform; Espressif's RISC-V chips (C3, C6, H2,
P4) need none.

### The two releases of LLVM

```
 the fork, github.com/wasmplc/llvm-project       this repository

 1. the source: a tag                            2. the compiled LLVM
    llvmorg-22.1.8-wasmplc.1     ----------->       llvm-v22.1.8-wasmplc.1-wasm-build1
                                                               |
                                               +---------------+--------------+
                                               v               v              v
                                       cc + the checker      wamrc          rustc
```

1. **The source release** is a tag of the fork,
   `llvmorg-<LLVM's version>-wasmplc.<n>`: `<n>` is 1 at a new LLVM, and one
   more when something of ours changes. `sources/llvm-project` is pointed at it.
2. **The compiled release** saves the hours of compiling. It is for the builds
   here: no server and no page is given it. It has three archives of libraries
   and headers, which `llvm/unpack.sh` puts where `llvm/build.sh` would:
   - `llvm-<version>-wasm-build<n>.tar.gz`: clang, lld's WebAssembly linker,
     and LLVM for WebAssembly and the controllers' processors, for `cc`, the
     checker and `wamrc`;
   - `llvm-<version>-wasm-build<n>-threads.tar.gz`: LLVM with threads, for
     `rustc`, and `llvm-config`, which its build asks for the libraries;
   - `llvm-<version>-wasm-build<n>-linux.tar.gz`: LLVM for Linux and the same
     processors, for a Linux `wamrc`. Nobody else publishes a `wamrc` of our
     forks, so `wamrc`'s tool test needs one of ours to compare with.

   A new LLVM is built as all three, side by side, and published together. An
   archive the release has not yet is built alone and added to it; the others
   are not compiled again.

A library cannot be compared with another program's output. LLVM's **tool
test** links a small program with what was packed, unpacked in another folder,
and runs it (`test/llvm.mjs`): it compiles C, links it and runs the result, and
makes machine code for each processor. What is made of LLVM is compared in
`cc`'s, `wamrc`'s and `rustc`'s own tests.

## How a release is noticed

One way for every tool, WasmPLC's own and another project's alike: the tool's
submodule in `sources/` is pointed at the release, and that change starts the
tool's workflow. The tool's own repository knows nothing of this
one and sends it nothing.

- **One change is one branch and one pull request.** The branch is named after
  the change (`llvm-23.1.8`, `cc-without-zig`), lives as long as its pull
  request, and is deleted when that is merged. No tool has a branch of its own
  that stays: `main` is the only one that does.
- **`cc` follows LLVM by itself.** A new LLVM is one pull request, `sources/llvm-project`
  pointed at the new tag. When merging it has published LLVM's release, that
  starts `cc`'s workflow, which links from the release, tests and publishes.
  `wamrc`'s and `rustc`'s versions are WAMR's and Rust's, so a new LLVM makes
  them another build of the same version: their workflow's `BUILD` is made one
  more, in a pull request.
- **Nothing is compiled twice.** A pull request's run builds and tests, and
  publishes nothing. Merging it publishes the files that run built, and
  compiles only what has changed since. When the release is there, nothing is done
  (`tools/ci-built.sh`; drawn in `README.md`, "How a tool is released").
- **For now a person points it**, in a pull request, which starts the build and
  the tool test. Merging it publishes, and that starts
  the toolchain test.
- **Later Renovate does**, run in this repository's own GitHub Actions: it
  looks for releases and opens a pull request that points the submodule at a
  new one. The tool test runs on the pull request, the toolchain test when it
  is merged and the release is there.

Another project tells nobody who packages it, so somebody has to look, as
conda-forge's and Homebrew's bots do. Looking is not building: with no new
release nothing is built.

A pull request suits this for a second reason: a new Rust often needs work
here first (it may want a newer LLVM than the fork is). Until that is done its
tests fail, and nothing is published.

## Not decided

- **Renovate is not set up or tried here yet**, and is the last step of all
  this: until then a person moves the pins. Its support for submodules is
  a beta, and wants the release's tag written in `.gitmodules`.
