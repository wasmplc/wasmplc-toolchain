// LLVM's tool test (RELEASES.md): a small program (test/llvm.cpp) is linked
// from the packed LLVM, unpacked where it was not built, and run.
//
//   node --experimental-wasm-exnref test/llvm.mjs wasm|threads <archive>
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { runWasi, runWasiThreads } from "../js/src/wasi.js";

const root = resolve(dirname(import.meta.filename), "..");
const [which, archive] = process.argv.slice(2);
if (!["wasm", "threads"].includes(which) || !archive) {
  console.error("usage: node test/llvm.mjs wasm|threads <archive>");
  process.exit(2);
}
const threads = which === "threads";
const work = mkdtempSync(join(tmpdir(), "llvm-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
const L = join(work, "llvm");
execFileSync(join(root, "llvm/unpack.sh"), [archive, L]);
const sdk = execFileSync(join(root, "tools/wasi-sdk.sh"), { encoding: "utf8" }).trim();
const manifest = JSON.parse(readFileSync(join(L, `manifest-${which}.json`), "utf8"));

let failures = 0;
const say = (good, what) => {
  if (!good) failures++;
  console.log(`${good ? "ok   " : "FAIL "} ${what}`);
};

const linked = join(work, "test.wasm");
const libs = execFileSync("sh", ["-c", `ls "${L}/${which}"/lib/*.a`], { encoding: "utf8" }).trim().split("\n");
execFileSync(join(sdk, "bin/clang++"), [
  ...(threads ? ["--target=wasm32-wasip1-threads", "-pthread", "-matomics", "-mbulk-memory", "-DTHREADS", "-Wl,--import-memory,--export-memory"] : ["--target=wasm32-wasip1"]),
  "-mcpu=lime1", "-O1", "-std=c++17", "-fno-exceptions", "-fno-rtti", "-DNDEBUG", "-w", "--no-wasm-opt",
  ...["src/llvm", "src/clang", "src/lld", which, "wasm/tools/clang"].map((d) => `-I${L}/${d}/include`),
  join(root, "test/llvm.cpp"), ...libs, "-lwasi-emulated-mman", "-ldl", "-Wl,--max-memory=4294967296", "-Wl,-z,stack-size=8388608", "-Wl,--strip-all", "-o", linked,
], { stdio: "inherit" });
say(true, `LLVM ${manifest.version} (${which}): a program links from it in another folder, ${libs.length} libraries`);

const bytes = readFileSync(linked);
const code = threads ? await runWasiThreads(bytes, [], {}) : runWasi(new WebAssembly.Module(bytes), [], {});
if (code.code !== 0) say(false, `it makes machine code: ${code.code} ${code.stderr.slice(0, 1000)}`);
// Of each processor, what only its own code has.
const own = { wasm32: /i32\.const\s+1000003[\s\S]*i32\.mul/, thumbv7em: /\bmla\b|\bmuls?\b/, thumbv6m: /\bmuls\b/, xtensa: /\bl32r\b[\s\S]*\bmull\b/, aarch64: /\bmadd\b/, x86_64: /\bimull\b/ };
const made = Object.fromEntries(code.stdout.split("== ").slice(1).map((t) => [t.split(/[-\n]/)[0], t]));
for (const cpu of threads ? ["wasm32"] : Object.keys(own))
  say(own[cpu].test(made[cpu] ?? ""), `it makes code for ${cpu}${threads ? ", four threads at once" : ""}${own[cpu].test(made[cpu] ?? "") ? "" : `:\n${made[cpu]}`}`);

if (!threads) {
  const c = "static int twice(int x) { return x * 2; }\nint answer(int n) { int s = 0; for (int i = 1; i <= n; i++) s += twice(i); return s; }\n";
  const r = runWasi(new WebAssembly.Module(bytes), ["program.c", "program.wasm"], { "program.c": c });
  const program = r.out["program.wasm"];
  const answer = program && new WebAssembly.Instance(new WebAssembly.Module(program), {}).exports.answer(20);
  say(r.code === 0 && answer === 420, `clang compiles C, lld links it, and the program gives ${answer}${r.stderr && `\n${r.stderr.slice(0, 1000)}`}`);
  const wrong = runWasi(new WebAssembly.Module(bytes), ["program.c", "program.wasm"], { "program.c": "int answer(void) { return nothing; }\n" });
  say(wrong.code === 1 && /program\.c:1:27: error: use of undeclared identifier 'nothing'/.test(wrong.stderr), "and says what is wrong in C that is");
}
process.exit(failures ? 1 : 0);
