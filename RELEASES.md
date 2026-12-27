# Releases: the rule for every tool

Every compiler here is somebody's program built to WebAssembly: iecf's,
MicroPython's, zig's clang, Binaryen's, Rust's, WAMR's. All of them are
released the same way. No tool has a way of its own.

**Status: this is the rule, and the workflows for it are not written yet.**
Until they are, `build.sh` builds everything on one machine.

## The rule

1. **Only a tool's own release starts a build of its `.wasm`.** Not a push
   here, not a schedule, not a tag made here by hand.
2. **It is built from exactly that release**, in its own folder, needing no
   other tool of the toolchain. (`cc`, `wamrc` and `rustc` link from the one
   LLVM, which is released once for the three.)
3. **Test 1: the tool alone.** Is this `.wasm` a correct build of the tool?
   It passes: the files are published here as that tool's release. It fails:
   nothing is published, and all stops.
4. **Test 2: the whole toolchain with the new tool in it.** Do all of them
   still work together? It passes: the toolchain's pin of the tool moves,
   and that set may become the next toolchain release. It fails: the
   toolchain stays with the tool's release before, and no server and no
   browser is given the new one.

| | Test 1: the tool alone | Test 2: the whole toolchain |
|---|---|---|
| Tests | the `.wasm` files just built | those, with every other tool's released files |
| How | against the tool's own native release: the same output for the same input | whole programs - Structured Text, Python, both - built, run, and their results checked |
| Runs in | a browser's kind of engine (Node) and the server's runner (`wasm-tool/`) | the same two |
| Needs | nothing of the other tools | no compiling of any tool |
| When it passes | the tool's release is published | the toolchain's pin moves |

What follows from it:

- The file tested is the file published. Nothing is built again between.
- What uses a tool downloads its release and checks its hash. `dist/` is
  where a build leaves its files on a developer's machine, and nothing else
  reads it.
- A test whose tool is missing fails. It never skips.

## The tools

| Released here | Follows the releases of |
|---|---|
| `iecf`: the checker and the compiler | iecf |
| `micropython`: the checker and `mpy-cross` | MicroPython |
| `cc`: `zig cc`, the C and C++ checkers, the sysroot | zig |
| `wasm-opt`: the command and `binaryen.js` | Binaryen |
| `wamrc` | WasmPLC's WAMR fork |
| `rustc`: the compiler and the libraries | Rust |

`wasmplc-build`, the module kit, the runner and `js/` are this repository's
own code, not a tool built from another's release: test 2 is their test.

## Not decided

- **How another project's release is noticed.** iecf and the forks are
  WasmPLC's: their release workflow can tell this repository. MicroPython,
  zig, Binaryen and Rust will not.
- **MicroPython is pinned between two releases** (a preview, 673 commits on),
  so it does not follow the rule until it is at one.
