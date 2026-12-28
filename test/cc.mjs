// cc's tool test (RELEASES.md): cc.wasm against LLVM's own release of the same
// version for Linux. WasmPLC's fork differs from it for Xtensa and in what
// builds it for WASI, so for WebAssembly the same call must give the same
// bytes: each file compiled, each program linked, and the programs run. The
// checker must say of a program what that clang says.
//
//   node --experimental-wasm-exnref test/cc.mjs <folder> <LLVM's bin folder> <MicroPython's VM> <the server's runner>
//
// <folder>: clang/build.sh's, with cc.wasm, checker.wasm, cc/ (the headers and
// libraries) and sysroot.pack (those a build takes). <MicroPython's VM>: a folder of its C (micropython_embed),
// for something large to compile, as every Python program does. The server's
// runner is wasmplc-wasm-tool, which must run cc as Node does.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { runWasi } from "../js/src/wasi.js";
import { checkC } from "../js/src/c.js";
import { checkCpp } from "../js/src/cpp.js";
import { tree } from "../tools/pack.mjs";

const [folder, bin, vm, runner, share] = process.argv.slice(2);
if (!runner) {
  console.error("usage: node test/cc.mjs <folder> <LLVM's bin folder> <MicroPython's VM> <the server's runner>");
  process.exit(2);
}
const root = resolve(import.meta.dirname, "..");
const mpy = join(root, "wasmplc-build/mpy");
const cc = new WebAssembly.Module(readFileSync(join(folder, "cc.wasm")));
const installed = tree(join(folder, "cc"), "cc");
const [major] = readdirSync(join(folder, "cc/lib/clang"));

const work = mkdtempSync(join(tmpdir(), "cc-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
let failures = 0;
const say = (good, what, why = "") => {
  if (!good) failures++;
  if (!good || !share) console.log(`${good ? "ok   " : "FAIL "} ${what}${good || !why ? "" : `\n${why.slice(0, 2000)}`}`);
};

// The official clang, told where the same headers and libraries are.
const native = (args, cwd) =>
  spawnSync(join(bin, "clang"), ["--start-no-unused-arguments", "--target=wasm32-wasip1", `--sysroot=${resolve(folder)}/cc/sysroot`, "-resource-dir", `${resolve(folder)}/cc/lib/clang/${major}`,
    "-fdebug-compilation-dir=/", "-fcoverage-compilation-dir=/", "--no-wasm-opt", "--end-no-unused-arguments", ...args], { cwd, encoding: "utf8" });

// A module without what names the compiler and the headers' folder: the
// producers section, and DWARF with its relocations.
function comparable(bytes) {
  if (Buffer.from(bytes).readUInt32BE(0) !== 0x0061736d) return Buffer.from(Buffer.from(bytes).toString().replace(/^\t\.(ident|int8|ascii).*$/gm, "")); // assembly
  const b = Buffer.from(bytes);
  const parts = [b.subarray(0, 8)];
  let at = 8;
  const leb = () => {
    let v = 0, shift = 0, byte;
    do { byte = b[at++]; v |= (byte & 0x7f) << shift; shift += 7; } while (byte & 0x80);
    return v >>> 0;
  };
  while (at < b.length) {
    const start = at;
    const id = b[at++];
    const size = leb();
    const end = at + size;
    if (id === 0) {
      const n = leb();
      const name = b.toString("utf8", at, at + n);
      if (/^(\.debug|reloc\.\.debug|producers$)/.test(name)) { at = end; continue; }
    }
    at = end;
    parts.push(b.subarray(start, at));
  }
  return Buffer.concat(parts);
}

let calls = 0;
/** The same call both ways: what cc.wasm wrote, when it is what clang wrote. */
function both(what, args, files, output) {
  const dir = join(work, String(calls++));
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), data);
  }
  const theirs = native([...args, "-o", output], dir);
  const mine = runWasi(cc, [...args, "-o", output], { ...installed, ...files }, { root: true });
  const a = existsSync(join(dir, output)) && readFileSync(join(dir, output));
  const b = mine.out[output];
  rmSync(dir, { recursive: true });
  const same = theirs.status === 0 && mine.code === 0 && a && b && comparable(a).equals(comparable(b));
  say(same, what, `clang: ${theirs.status} ${theirs.stderr}\ncc: ${mine.code} ${mine.stderr}`);
  return same ? b : null;
}

const FEATURES = ["-mcpu=mvp", "-mbulk-memory", "-msign-ext", "-mmutable-globals", "-mnontrapping-fptoint", "-mmultivalue"];
const FREE = ["--target=wasm32-unknown-unknown", "-ffreestanding", "-fvisibility=hidden", "-DNDEBUG", ...FEATURES];
const WASI = ["--target=wasm32-wasip1", "-fvisibility=hidden", "-DNDEBUG"];
const EXNREF = ["-mexception-handling", "-mllvm", "-wasm-enable-sjlj", "-mllvm", "-wasm-use-legacy-eh=false"];
const LEGACY = ["-mexception-handling", "-mllvm", "-wasm-enable-sjlj"];

// ---- MicroPython's VM, every file, as a build compiles it in both forms ----
const headers = {};
for (const [p, d] of Object.entries(tree(vm, "vm"))) if (p.endsWith(".h")) headers[p] = d;
for (const [p, d] of Object.entries(tree(mpy, "mpy", (r) => /embed/.test(r)))) if (p.endsWith(".h")) headers[p] = d;
const sources = Object.keys(tree(vm, "vm")).filter((p) => p.endsWith(".c")).sort();
const vmFile = (path, i) => {
  const form = i % 2 ? LEGACY : EXNREF;
  both(`${path} (${i % 2 ? "legacy" : "exnref"})`, [...WASI, "-Os", "-g", "-DWASMPLC_HAS_PY", ...form, "-DWASMPLC_PY_STACK_LIMIT=24576", "-c", "-Impy/eh", "-Impy", "-Ivm", "-Ivm/port", path],
    { ...headers, [path]: readFileSync(join(vm, path.slice(3))) }, "out.o");
};
if (share) {
  const [i, of] = share.split("/").map(Number);
  sources.forEach((path, n) => n % of === i && vmFile(path, n));
  process.exit(failures ? 1 : 0);
}
const shares = Math.max(1, Math.min(availableParallelism() - 1, 6));
const inShares = Promise.all(Array.from({ length: shares }, (_, i) => new Promise((done) => {
  const p = spawn(process.execPath, [...process.execArgv, import.meta.filename, folder, bin, vm, runner, `${i}/${shares}`], { stdio: ["ignore", "inherit", "inherit"] });
  p.on("close", (code) => done(code === 0));
})));

// ---- the calls of a build, and what they make ----
const st = `static const char text[] = "counter";
int counter, limit = 10;
unsigned long long t;
double ratio = 0.5;
__attribute__((export_name("scan"))) int scan(void) {
  if (++counter >= limit) counter = 0;
  t += counter * 3ull;
  for (int i = 0; i < (int)sizeof text; i++) t ^= text[i];
  return (int)(t * ratio);
}
`;
const object = both("a program without a C library", [...FREE, "-O2", "-c", "prog.c"], { "prog.c": st }, "prog.o");
const LINK = ["-nostdlib", "-Wl,--no-entry", "-Wl,--stack-first", "-Wl,-z,stack-size=8192", "-Wl,--export=__heap_base", "-Wl,--export=__data_end"];
for (const [what, more] of [["its link", ["-Wl,--strip-all"]], ["its link, the names kept", []]]) {
  const program = object && both(what, [...FREE, ...LINK, ...more, "prog.o"], { "prog.o": object }, "prog.wasm");
  if (program) say(new WebAssembly.Instance(new WebAssembly.Module(program)).exports.scan() === 59, "and it runs", String(new WebAssembly.Instance(new WebAssembly.Module(program)).exports.scan()));
}
const run = (bytes, exports) => {
  const wasi = new Proxy({}, { get: () => () => 0 });
  const x = new WebAssembly.Instance(new WebAssembly.Module(bytes), { wasi_snapshot_preview1: wasi }).exports;
  x._initialize?.();
  return exports(x);
};
for (const [form, flags] of [["exnref", EXNREF], ["legacy", LEGACY]]) {
  const files = { "eh/setjmp.h": readFileSync(join(mpy, "eh/setjmp.h")), "wasm_eh_sjlj.c": readFileSync(join(mpy, "eh/wasm_eh_sjlj.c")), "sjlj.c": `#include "setjmp.h"
#include <string.h>
static jmp_buf top;
static int depth;
static void inner(int n) { if (n > 3) longjmp(top, n); inner(n + 1); depth = n; }
__attribute__((export_name("run"))) int run(void) {
  int r = setjmp(top);
  if (r == 0) inner(0);
  return r + depth + (int)strlen("abc");
}
` };
  const objects = {};
  for (const c of ["sjlj.c", "wasm_eh_sjlj.c"]) objects[c.replace(".c", ".o")] = both(`longjmp (${form}), ${c}`, [...WASI, "-Os", "-g", ...flags, "-c", "-Ieh", c], files, "out.o");
  if (Object.values(objects).every(Boolean)) {
    const program = both(`longjmp (${form}), the link with wasi-libc`, [...WASI, "-lc", "-mexec-model=reactor", "-Wl,--no-entry", "-Wl,--export-dynamic", "-Wl,--stack-first", "-Wl,-z,stack-size=32768", ...Object.keys(objects)], objects, "sjlj.wasm");
    if (program) say(run(program, (x) => x.run()) === 7, "and it lands in setjmp");
  }
}

// ---- ordinary command lines ----
const cpp = `#include <algorithm>
#include <array>
#include <cstdio>
#include <map>
#include <string>
#include <vector>
int main(int argc, char **argv) {
  std::vector<int> v{5, 1, 4};
  std::sort(v.begin(), v.end());
  std::map<std::string, int> m{{"b", 2}, {"a", 1}};
  std::string s;
  for (auto &[k, n] : m) s += k + std::to_string(n);
  std::printf("%d %s\\n", v[2], s.c_str());
}
`;
const started = (bytes) => runWasi(new WebAssembly.Module(bytes), [], {}).stdout;
const plain = { "a.c": '#include <math.h>\n#include <stdio.h>\nint three(void);\nint main(void) { printf("%d %.3f\\n", three(), sqrt(2)); return 0; }\n', "b.c": "int three(void) { return 3; }\n" };
for (const level of ["-O0", "-O1", "-O2", "-O3", "-Os", "-Oz"]) {
  const c = both(`cc ${level} a.c b.c -o program.wasm`, [level, "a.c", "b.c"], plain, "program.wasm");
  if (c) say(started(c) === "3 1.414\n", "and it runs", started(c));
}
const cxx = both("c++ with libc++", ["--driver-mode=g++", "-std=c++20", "-fno-exceptions", "-O2", "p.cpp"], { "p.cpp": cpp }, "p.wasm");
if (cxx) say(started(cxx) === "5 a1b2\n", "and it runs", started(cxx));
both("assembly", ["-O2", "-S", "b.c"], plain, "b.s");

// ---- the checker, and what is wrong in a program ----
const checker = new WebAssembly.Module(readFileSync(join(folder, "checker.wasm")));
const errorsOf = (stderr) => stderr.split("\n").map((l) => /^(.+?):(\d+):(\d+): (?:fatal error|error): (.*)$/.exec(l)).filter(Boolean).map((m) => `${basename(m[1])}:${m[2]}:${m[3]} ${m[4]}`);
const io = "#include <stdbool.h>\nstruct io { bool start, stop, motor; };\nextern struct io io;\n";
const goodC = `#include <stdint.h>
#include <stdbool.h>
#include <stddef.h>
#include <limits.h>
#include <float.h>
#include "plc.h"
static uint32_t count;
void scan(uint32_t dt_us) { (void)dt_us; if (io.start && !io.stop) count++; io.motor = count < UINT32_MAX; }
`;
const goodCpp = `#include <array>
#include <cstdint>
#include <numeric>
#include <algorithm>
#include <span>
#include <cmath>
#include <optional>
#include <bit>
#include "plc.h"
template <typename T, std::size_t N> class Average {
  std::array<T, N> v{};
  std::size_t i = 0;
public:
  void add(T x) { v[i++ % N] = x; }
  T get() const { return std::accumulate(v.begin(), v.end(), T{}) / T(N); }
};
static Average<float, 8> level;
constexpr std::uint32_t mask = std::bit_ceil(5u);
std::optional<float> limit(std::span<const float> xs) {
  if (xs.empty()) return std::nullopt;
  return *std::max_element(xs.begin(), xs.end());
}
extern "C" void scan(std::uint32_t dt_us) {
  (void)dt_us;
  level.add(io.level);
  io.pump = std::fabs(level.get()) > 0.5f && !io.stop;
  io.count = mask;
}
`;
const ioCpp = "#include <cstdint>\nstruct Io { float level; bool stop, pump; std::uint32_t count; };\nextern Io io;\n";
const PROGRAMS = [
  ["main.c", "good", { "main.c": goodC, "plc.h": io }, 0],
  ["main.c", "undeclared", { "main.c": "int scan(void) { return nope; }\n" }, 1],
  ["main.c", "missing ;", { "main.c": "int scan(void) { int x = 1 return x; }\n" }, 1],
  ["main.c", "wrong type", { "main.c": "struct s { int a; };\nint scan(void) { struct s v; return v + 1; }\n" }, 2],
  ["main.c", "no header", { "main.c": '#include "missing.h"\n' }, 1],
  ["main.c", "no such function", { "main.c": "int scan(void) { return twice(2); }\n" }, 1],
  ["main.c", "second line", { "main.c": goodC.replace("count++;", "count++\n"), "plc.h": io }, 8],
  ["main.cpp", "good", { "main.cpp": goodCpp, "plc.h": ioCpp }, 0],
  ["main.cpp", "undeclared", { "main.cpp": "int scan() { return nope; }\n" }, 1],
  ["main.cpp", "missing ;", { "main.cpp": "int scan() { int x = 1 return x; }\n" }, 1],
  ["main.cpp", "template", { "main.cpp": '#include <array>\nstd::array<int, 2> a{1, 2};\nint f() { return a.at("x"); }\n' }, 3],
  ["main.cpp", "throw", { "main.cpp": "void f() { throw 1; }\n" }, 1],
  ["main.cpp", "constexpr", { "main.cpp": "constexpr int d(int x) { return 10 / x; }\nconstexpr int z = d(0);\n" }, 2],
  ["main.cpp", "overload", { "main.cpp": "struct A {};\nvoid g(int);\nvoid h() { g(A{}); }\n" }, 3],
  ["main.cpp", "second line", { "main.cpp": goodCpp.replace("level.add(io.level);", "level.add(io.level)"), "plc.h": ioCpp }, 25],
];
for (const [main, name, files, line] of PROGRAMS) {
  const dir = join(work, "check");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir);
  for (const [n, text] of Object.entries(files)) writeFileSync(join(dir, n), text);
  const isC = main === "main.c";
  const theirs = errorsOf(native([...(isC ? ["--target=wasm32-unknown-unknown", "-ffreestanding"] : ["-std=c++20", "-fno-exceptions", "-fno-rtti"]), "-fsyntax-only", main], dir).stderr);
  const t = performance.now();
  const found = (isC ? checkC : checkCpp)(checker, files).filter((x) => x.severity === "error");
  const ms = (performance.now() - t).toFixed(0);
  const mine = found.map((x) => `${basename(x.file)}:${x.line}:${x.column} ${x.message}`);
  const right = JSON.stringify(mine) === JSON.stringify(theirs) && (line ? found[0]?.line === line : mine.length === 0);
  say(right, `checker, ${main}: ${name}, ${ms} ms: ${mine.join("; ") || "no errors"}`, `checker: ${mine.join("; ")}\nclang:   ${theirs.join("; ")}`);
}
for (const [main, header, check] of [["main.c", "stdio.h", checkC], ["main.cpp", "iostream", checkCpp]]) {
  const d = check(checker, { [main]: `#include <${header}>\n` });
  say(d.length === 1 && d[0].message === `'${header}' file not found`, `checker, ${main}: <${header}> is not among its headers`, JSON.stringify(d));
}

// ---- a server: the runner started as cc, with the pack unpacked ----
{
  const server = join(work, "server");
  mkdirSync(join(server, "bin"), { recursive: true });
  mkdirSync(join(server, "toolchain"));
  symlinkSync(resolve(runner), join(server, "bin/cc"));
  for (const f of ["cc.wasm", "sysroot.pack"]) copyFileSync(join(folder, f), join(server, "toolchain", f));
  writeFileSync(join(server, "toolchain/manifest.json"), JSON.stringify({ build: { files: { cc: { file: "cc.wasm" }, sysroot: { file: "sysroot.pack" } } } }));
  for (const how of [["--unpack", "sysroot.pack"], ["--prepare", "cc.wasm"]]) {
    const r = spawnSync(resolve(runner), how, { cwd: join(server, "toolchain"), encoding: "utf8" });
    say(r.status === 0, `the server's runner: ${how[0]}`, r.stderr);
  }
  for (const [n, text] of Object.entries(plain)) writeFileSync(join(server, n), text);
  const r = spawnSync(join(server, "bin/cc"), ["-O2", "a.c", "b.c", "-o", "program.wasm"], { cwd: server, encoding: "utf8" });
  const inNode = runWasi(cc, ["-O2", "a.c", "b.c", "-o", "program.wasm"], { ...installed, ...plain }, { root: true }).out["program.wasm"];
  say(r.status === 0 && inNode && readFileSync(join(server, "program.wasm")).equals(Buffer.from(inNode)), "the server's cc: the same program as in Node", r.stderr);
  writeFileSync(join(server, "main.cpp"), goodCpp);
  writeFileSync(join(server, "plc.h"), ioCpp);
  const c = spawnSync(join(server, "bin/cc"), ["-std=c++20", "-fno-exceptions", "-fno-rtti", "-c", "main.cpp"], { cwd: server, encoding: "utf8" });
  say(c.status === 0, "the server's cc: C++ with the headers the checker has", c.stderr);
}

const wholes = await inShares;
say(wholes.every(Boolean), `MicroPython's VM: ${sources.length} files, each the same`);
console.log(failures ? `\n${failures} failed` : "\ncc is LLVM's own clang and lld, for WebAssembly");
process.exit(failures ? 1 : 0);
