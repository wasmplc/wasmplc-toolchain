// MicroPython's part as micropython/build.sh leaves it, against the native
// mpy-cross made there from the same commit (the tool test, RELEASES.md):
//
//   node test/micropython.mjs <the folder>
//
// - both say one version, a number;
// - the checker refuses what mpy-cross refuses, with its words and its line;
// - mpy-cross.wasm, in both exception forms, writes the native one's .mpy, byte
//   for byte;
// - the VM, compiled from vm.tar, runs what mpy-cross.wasm wrote.
//
// The programs are MicroPython's own tests, whole and cut short: a cut one is
// an error most times.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";
import { identityOf } from "../js/src/identity.js";
import { checkMicroPython } from "../js/src/micropython.js";
import { runWasi } from "../js/src/wasi.js";

// The VM's run of main.mpy, in a process of its own, which can be stopped: at
// an error it cannot raise, the VM stays in a loop for ever.
if (process.argv[2] === "--vm") {
  const r = runWasi(new WebAssembly.Module(readFileSync(process.argv[3])), ["main.mpy"], { "main.mpy": readFileSync(process.argv[4]) });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  process.exit(r.code);
}

const root = resolve(dirname(import.meta.filename), "..");
const out = process.argv[2] && resolve(process.argv[2]);
if (!out) {
  console.error("usage: node test/micropython.mjs <the folder micropython/build.sh filled>");
  process.exit(2);
}
const sources = join(root, "sources/micropython");
const native = join(out, "native/mpy-cross");
const load = (file) => new WebAssembly.Module(readFileSync(file));
const line = (text) => Number(/line (\d+)/g.exec(text)?.[1]);

// -1073741824 is the least of MicroPython's small integers. Its digits alone
// are one too many for a small one, so a 32-bit mpy-cross (WebAssembly's)
// writes the number out as a big one, and a 64-bit one does not. It is the
// same number: the VM's test below runs both.
const OTHER_BYTES = ["basics/int_64_basics.py", "basics/int_big1.py"];

// ---- one share of the programs, in a process of its own ----
if (process.argv[3] === "--share") {
  const [share, shares, work] = [Number(process.argv[4]), Number(process.argv[5]), process.argv[6]];
  const checker = load(join(out, "micropython-check.wasm"));
  const forms = { "mpy-cross.wasm": load(join(out, "mpy-cross.wasm")), "mpy-cross-legacy.wasm": load(join(out, "mpy-cross-legacy.wasm")) };
  const programs = [];
  for (const folder of ["basics", "float", "micropython", "misc", "stress", "perf_bench"])
    for (const f of readdirSync(join(sources, "tests", folder)).filter((f) => f.endsWith(".py")).sort()) {
      const text = readFileSync(join(sources, "tests", folder, f), "utf8");
      programs.push([`${folder}/${f}`, text], [`${folder}/${f}, cut`, text.slice(0, Math.floor(text.length * 0.6))]);
    }
  const args = ["-s", "main.py", "-o", "main.mpy", "main.py"];
  const cwd = join(work, `share${share}`);
  mkdirSync(cwd);
  const counts = { accepted: 0, refused: 0, otherBytes: [], failures: 0 };
  const fail = (name, what) => { counts.failures++; console.error(`FAIL  ${name}: ${what}`); };
  const run = (program) => {
    rmSync(join(cwd, "main.mpy"), { force: true });
    const r = spawnSync(program, args, { cwd, encoding: "utf8" });
    if (r.error) throw r.error;
    return { code: r.status, stderr: r.stderr, mpy: r.status === 0 ? readFileSync(join(cwd, "main.mpy")) : null };
  };
  for (let i = share; i < programs.length; i += shares) {
    const [name, text] = programs[i];
    writeFileSync(join(cwd, "main.py"), text);
    const expected = run(native);
    expected.code === 0 ? counts.accepted++ : counts.refused++;

    // The checker has no machine code, on purpose (micropython/build.sh):
    // there @micropython.native is an error, and nothing more is compared.
    const said = checkMicroPython(checker, text);
    const machineCode = said[0]?.message === "SyntaxError: invalid micropython decorator";
    if (machineCode) {
      if (!/@micropython\.\w+/.test(text.split("\n")[said[0].line - 1])) fail(name, `the checker says ${JSON.stringify(said[0])}`);
    } else if (expected.code === 0 ? said.length : !said.length || !expected.stderr.trim().endsWith(said[0].message)
      || (/line \d+/.test(expected.stderr) && line(expected.stderr.trim().split("\n").at(-2)) !== said[0].line))
      fail(name, `mpy-cross says ${expected.stderr.trim() || "nothing"}, the checker ${JSON.stringify(said[0])}`);

    const answers = Object.entries(forms).map(([form, module]) => {
      const r = runWasi(module, args, { "main.py": text });
      return [form, { code: r.code, stderr: r.stderr, mpy: r.code === 0 ? Buffer.from(r.out["main.mpy"]) : null }];
    });
    const other = [];
    for (const [form, answer] of answers) {
      if (answer.code !== expected.code || answer.stderr !== expected.stderr) fail(name, `${form} says ${answer.code} ${answer.stderr}, the native one ${expected.code} ${expected.stderr}`);
      else if (expected.mpy && !answer.mpy.equals(expected.mpy)) other.push(form);
    }
    if (other.length > 0) {
      if (OTHER_BYTES.includes(name.replace(", cut", "")) && other.length === answers.length) counts.otherBytes.push(name);
      else fail(name, `${other.join(" and ")}: other bytes than the native mpy-cross's`);
    }
  }
  console.log(JSON.stringify(counts));
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), "micropython-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

// ---- the version: a number, and one for all of them ----
{
  const { version } = identityOf(load(join(out, "micropython-check.wasm")));
  assert.match(version, /^\d+\.\d+\.\d+(-preview)?$/, "the checker's version");
  const said = runWasi(load(join(out, "mpy-cross.wasm")), ["--version"], {}).stdout;
  assert.ok(said.includes(`MicroPython v${version} `), `mpy-cross.wasm says it is ${said}, the checker ${version}`);
  console.log(`ok    the checker and mpy-cross are MicroPython ${version}`);
}

// ---- the checker and mpy-cross ----
const shares = Math.max(1, Math.min(8, availableParallelism() - 1));
const results = await Promise.all(Array.from({ length: shares }, (_, i) => new Promise((done, failed) => {
  const p = spawn(process.execPath, ["--no-warnings", import.meta.filename, out, "--share", i, shares, work], { stdio: ["ignore", "pipe", "inherit"] });
  let text = "";
  p.stdout.on("data", (d) => { text += d; });
  p.on("close", (code) => code === 0 ? done(JSON.parse(text)) : failed(new Error(`share ${i} stopped with ${code}`)));
})));
const sum = (k) => results.reduce((n, r) => n + r[k], 0);
let failures = sum("failures");
assert.ok(sum("accepted") > 500 && sum("refused") > 100, "MicroPython's tests were not all there");
console.log(`${failures ? "FAIL " : "ok   "} the checker and mpy-cross: ${sum("accepted")} programs compiled and ${sum("refused")} refused, as the native mpy-cross does`
  + ` (${results.flatMap((r) => r.otherBytes).length} with -1073741824 written the longer way)`);

// ---- the VM, from the same commit and with mpy-cross's bytecode ----
const hash = (file) => /MICROPY_GIT_HASH "([^"]+)"/.exec(readFileSync(file, "utf8"))[1];
const clang = join(execFileSync(join(root, "tools/wasi-sdk.sh"), { encoding: "utf8" }).trim(), "bin/clang");
const vm = join(work, "vm");
mkdirSync(vm);
execFileSync("tar", ["-xf", join(out, "vm.tar"), "-C", vm]);
const mpyCross = load(join(out, "mpy-cross.wasm"));
const compiled = {
  "mpy-cross.wasm": (text) => Buffer.from(runWasi(mpyCross, ["-s", "main.py", "-o", "main.mpy", "main.py"], { "main.py": text }).out["main.mpy"]),
  "the native mpy-cross": (text) => {
    writeFileSync(join(work, "main.py"), text);
    execFileSync(native, ["-s", "main.py", "-o", "main.mpy", "main.py"], { cwd: work });
    return readFileSync(join(work, "main.mpy"));
  },
};
const program = `
class Motor:
    def __init__(self, name):
        self.name = name
        self.speed = 0.0
    def step(self, to):
        self.speed += (to - self.speed) / 4
        return self.speed
m = Motor("fan")
for i in range(3):
    m.step(100)
print(m.name, m.speed)
def counter():
    n = 0
    def up():
        nonlocal n
        n += 1
        return n
    return up
c = counter()
print([c() for _ in range(4)], sum(x * x for x in range(10)))
least = -1073741824
print(least, least - 1, 1 << 70, 3600000000 // 7, -7 % 3)
def deep(n):
    try:
        if n == 0:
            raise ValueError("bottom")
        deep(n - 1)
    finally:
        seen.append(n)
seen = []
try:
    deep(3)
except ValueError as e:
    print(e, seen)
print({"a": 1}["b"])
`;
// What Python prints, and at the end an error with its file and line.
const expected = `fan 57.8125
[1, 2, 3, 4] 285
-1073741824 -1073741825 1180591620717411303424 514285714 2
bottom [0, 1, 2, 3]
Traceback (most recent call last):
  File "main.py", line 36, in <module>
KeyError: b
`;
for (const [name, folder] of [["the VM", vm], ["the debugger's VM", join(vm, "debug")]]) {
  const tree = join(folder, "micropython_embed");
  if (hash(join(tree, "genhdr/mpversion.h")) !== hash(join(out, "native/genhdr/mpversion.h"))) {
    failures++;
    console.log(`FAIL  ${name} is of another commit than mpy-cross`);
  }
  const files = ["py", "port", "shared/runtime"].flatMap((d) => readdirSync(join(tree, d)).filter((f) => f.endsWith(".c")).map((f) => join(tree, d, f)));
  const wasm = join(work, `${basename(folder)}.wasm`);
  execFileSync(clang, ["--target=wasm32-wasip1", "-mexception-handling", "-mllvm", "-wasm-enable-sjlj", "-mllvm", "-wasm-use-legacy-eh=true", "-O1", "--no-wasm-opt",
    "-DNDEBUG", "-w", "-ffunction-sections", "-Wl,--gc-sections", "-Wl,-z,stack-size=1048576", "-I", folder, "-I", tree, join(root, "test/micropython-vm.c"), ...files, "-lsetjmp", "-lm", "-o", wasm], { stdio: "inherit" });
  for (const [by, compile] of Object.entries(compiled)) {
    const mpy = join(work, "vm.mpy");
    writeFileSync(mpy, compile(program));
    const r = spawnSync(process.execPath, ["--no-warnings", import.meta.filename, "--vm", wasm, mpy], { encoding: "utf8", timeout: 20000 });
    const same = r.status === 0 && r.stdout === expected;
    if (!same) failures++;
    console.log(same ? `ok    ${name} runs the bytecode of ${by}` : `FAIL  ${name} with the bytecode of ${by}: ${r.status ?? "stopped after 20 seconds"}\n${r.stdout}${r.stderr}`);
  }
}
process.exit(failures ? 1 : 0);
