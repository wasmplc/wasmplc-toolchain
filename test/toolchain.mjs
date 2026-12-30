// The toolchain test (RELEASES.md): the tools' released files, together, as
// they are in dist/. It compiles no tool.
//
//   node --experimental-wasm-exnref test/toolchain.mjs [<dist>]
//
// - every file is the one the manifest names, and nothing else is there;
// - each checker is of its compiler's version, and finds an error;
// - small PLC programs in Structured Text, C and Python are built by calling the
//   tools (test/plc/), run, and what they compute is checked;
// - wamrc makes their machine code for each controller;
// - a Rust program is compiled, linked by cc, and run (test/rustc.mjs);
// - Rust's checker finds what the compiler finds (test/rustc-check.mjs).
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { identityOf, sameCompiler } from "../js/src/identity.js";
import { runWasi, runWasiThreads } from "../js/src/wasi.js";
import { load as loadIecf } from "../js/src/iecf.js";
import { checkMicroPython } from "../js/src/micropython.js";
import { checkC } from "../js/src/c.js";
import { checkCpp } from "../js/src/cpp.js";
import { CONTROLLERS, machineCode, programs } from "./plc/build.mjs";

const dist = resolve(process.argv[2] ?? join(import.meta.dirname, "../dist"));
let failures = 0;
const say = (good, what, why = "") => {
  if (!good) failures++;
  console.log(`${good ? "ok   " : "FAIL "} ${what}${good || !why ? "" : `\n${String(why).slice(-2000)}`}`);
  return good;
};
const work = mkdtempSync(join(tmpdir(), "toolchain-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

// ---- the files: those the manifest names ----
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const every = [...Object.values(manifest.checkers), ...Object.values(manifest.build.files), ...Object.values(manifest.rust.files)];
const bytesOf = (entry) => readFileSync(join(dist, entry.file));
say(every.every((e) => createHash("sha256").update(bytesOf(e)).digest("hex") === e.sha256), `${every.length} files, each the one the manifest names`);
say(readdirSync(dist).sort().join() === [...every.map((e) => e.file), "manifest.json"].sort().join(), "and no other file", readdirSync(dist).join("\n"));
for (const [tool, release] of Object.entries(manifest.releases)) console.log(`       ${tool.padEnd(12)} ${release}`);

// ---- a browser's worker, where a page passes none of its own ----
{
  // A program that only imports a shared memory; the worker goes no further
  // than being made.
  const program = Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 2, 16, 1, 3, ...Buffer.from("env"), 6, ...Buffer.from("memory"), 2, 3, 1, 1,
  ]);
  const { process: node, Worker: before } = globalThis;
  let why;
  try {
    globalThis.process = undefined;
    globalThis.Worker = class {
      constructor(url, { type }) {
        throw new Error(`made: ${type} ${String(url).split("/").pop()}`);
      }
    };
    await runWasiThreads(program, [], {}).catch((error) => (why = error.message));
  } finally {
    Object.assign(globalThis, { process: node, Worker: before });
  }
  say(why === "made: module wasi-thread.js", "a program's threads run in a browser's own workers", why);
}

// ---- the checkers: an error found, and none in what is right ----
{
  const module = (name) => new WebAssembly.Module(bytesOf(manifest.checkers[name]));
  const [iecfModule, micropython, clang] = ["iecf", "micropython", "cc"].map(module);
  // A page asks this before it trusts a checker's word for a server's build.
  const c1 = { compiler: "m", version: "1", commit: "06bcfd5b7" };
  say(
    sameCompiler(c1, { compiler: "m", version: "1" }) && sameCompiler(c1, { ...c1, commit: "06bcfd5b74c6" }) && !sameCompiler(c1, { ...c1, version: "2" }) &&
      !sameCompiler(c1, { ...c1, compiler: "n" }) && !sameCompiler(c1, { ...c1, commit: "16bcfd5b7" }) && !sameCompiler(null, c1),
    "two compilers are the same by name, version and, when both say one, commit",
  );
  const said = (name, file) => runWasi(new WebAssembly.Module(bytesOf(manifest.build.files[file])), ["--version"], {}).stdout;
  const ccSaid = said("cc", "cc");
  const iecfSaid = said("iecf", "iecf").trim().split(" ").pop().split("+");
  for (const [name, module, builds] of [
    ["iecf", iecfModule, { compiler: "iecf", version: iecfSaid[0], commit: iecfSaid[1] }],
    ["micropython", micropython, { compiler: "micropython", version: /MicroPython v([0-9.]+)/.exec(said("mpy-cross", "mpy-cross"))?.[1] }],
    ["cc", clang, { compiler: "clang", version: /^clang version (\S+)/m.exec(ccSaid)?.[1], commit: /^WasmPLC's LLVM (\S+)/m.exec(ccSaid)?.[1] }],
  ])
    say(builds.version && sameCompiler(identityOf(module), builds), `${name}: the checker and the compiler are of one version`, JSON.stringify([identityOf(module), builds]));
  const iecf = await loadIecf(iecfModule);
  const st = (x) => iecf.check([{ name: "main.st", text: `PROGRAM main\nVAR x : INT; END_VAR\nx := ${x};\nEND_PROGRAM\n` }]);
  const c = (x) => ({ "main.c": `int f(void) {\n  return ${x};\n}\n` });
  const cpp = (x) => ({ "main.cpp": `#include <vector>\nint f() { std::vector<int> v{1}; return ${x}; }\n` });
  for (const [what, wrong, right, line] of [
    ["Structured Text", st("nowhere"), st("1"), 3],
    ["Python", checkMicroPython(micropython, "x = 1\ny = (\n", "main.py"), checkMicroPython(micropython, "x = 1\n", "main.py")],
    ["C", checkC(clang, c("nowhere")), checkC(clang, c("1")), 2],
    ["C++", checkCpp(clang, cpp("nowhere")), checkCpp(clang, cpp("v[0]")), 2],
  ])
    say(wrong.length > 0 && (!line || wrong[0].line === line) && right.length === 0, `the checker for ${what}`, JSON.stringify([wrong, right]));
}

// ---- PLC programs, built with the tools and run ----
const path = (name) => join(dist, manifest.build.files[name].file);
const vm = join(work, "vm");
mkdirSync(vm);
execFileSync("tar", ["-xf", path("micropython-vm"), "-C", vm]);
const made = await programs({ cc: path("cc"), sysroot: path("sysroot"), iecf: path("iecf"), mpyCross: path("mpy-cross"), wasmOpt: path("wasm-opt"), vm });
const wamrc = new WebAssembly.Module(readFileSync(path("wamrc")));
for (const { name, wasm, check } of made) {
  const done = (what, job) => {
    try {
      say(true, `${name}: ${what}${job() ?? ""}`);
    } catch (error) {
      say(false, `${name}: ${what}`, error.message);
    }
  };
  done(`a program of ${wasm.length} bytes, which computes what it must`, () => check(wasm));
  for (const [controller, how] of Object.entries(CONTROLLERS))
    done(`machine code for the ${controller}`, () => `, ${machineCode(wamrc, wasm, how).length} bytes`);
}

// ---- Rust: the released compiler, its program linked by the released cc ----
const { rustc, rust } = manifest.rust.files;
const native = execFileSync("rustc", ["--print", "sysroot"], { encoding: "utf8", cwd: join(import.meta.dirname, "..") }).trim();
const r = spawnSync(process.execPath, [...process.execArgv, join(import.meta.dirname, "rustc.mjs"), join(dist, rustc.file), native],
  { encoding: "utf8", env: { ...process.env, CC_WASM: path("cc"), RUST_PACK: join(dist, rust.file) } });
process.stdout.write(r.stdout);
say(r.status === 0, "a Rust program", r.stderr);

// ---- Rust's checker, with its library: the errors a build gives ----
{
  const checker = manifest.checkers.rustc;
  say(sameCompiler(checker.identity, manifest.rust.identity), "rustc: the checker and the compiler are of one version", JSON.stringify([checker.identity, manifest.rust.identity]));
  const folder = join(work, "rustc-check"); // by the names of rustc's release
  mkdirSync(folder);
  symlinkSync(join(dist, checker.file), join(folder, "rustc-check.wasm"));
  symlinkSync(join(dist, manifest.rust.files["rust-check"].file), join(folder, "rust-check.pack"));
  const c = spawnSync(process.execPath, [...process.execArgv, join(import.meta.dirname, "rustc-check.mjs"), folder, native], { encoding: "utf8" });
  process.stdout.write(c.stdout);
  say(c.status === 0, "the checker for Rust", c.stderr);
}

console.log(failures ? `\n${failures} failed` : "\nthe tools work together");
process.exit(failures ? 1 : 0);
