// wasm-opt as wasm-opt/build.sh leaves it, against Binaryen's own release for
// Linux (the tool test, RELEASES.md): the same bytes, the same words and the
// same exit code, in both exception forms and in the server's runner.
//
//   node --experimental-wasm-exnref test/wasm-opt.mjs <the folder> <native wasm-opt> <wasmplc-wasm-tool>
//
// The modules are Binaryen's own test files, each given the calls wasmplc-build
// makes (wasmplc-build/src/build/mod.rs) and the ones the builds here do.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";
import { runWasi } from "../js/src/wasi.js";

const root = resolve(dirname(import.meta.filename), "..");
const [out, native, runner] = process.argv.slice(2, 5).map((p) => resolve(p));
if (!runner) {
  console.error("usage: node --experimental-wasm-exnref test/wasm-opt.mjs <the folder wasm-opt/build.sh filled> <native wasm-opt> <wasmplc-wasm-tool>");
  process.exit(2);
}
const FEATURES = ["--enable-bulk-memory", "--enable-sign-ext", "--enable-mutable-globals", "--enable-nontrapping-float-to-int",
  "--enable-multivalue", "--enable-exception-handling", "--enable-reference-types"];
const CALLS = {
  "a program with Python tasks": ["--strip-dwarf", ...FEATURES, "-Os", "--skip-pass=memory-packing", "-g"],
  "a module of every feature": ["--all-features", "-Os"],
  "its exports": [...FEATURES, "--remove-exports", "--pass-arg=remove-exports@__heap_base,__data_end", "-g"],
  "its counts": [...FEATURES, "--metrics"],
  "a tool of the toolchain": [...FEATURES, "-Oz", "--strip-debug", "--strip-producers"],
  "a tool's other exception form": [...FEATURES, "--emit-exnref"],
};
const compile = (name) => new WebAssembly.Module(readFileSync(join(out, name)));

const assertion = (text) => /Assertion failed: (.*) \(\/\w+\/(src\/.*)\)/.exec(text)?.slice(1).join(" at ");

// One call by each: the native one's answer, and who differs from it.
function compare(work, engines, input, args) {
  const all = [...args, "in", "-o", "out"];
  const run = (program, before) => {
    rmSync(join(work, "out"), { force: true });
    const r = spawnSync(program, [...before, ...all], { cwd: work, encoding: "utf8", maxBuffer: 1 << 28 });
    if (r.error) throw r.error;
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, bytes: existsSync(join(work, "out")) ? readFileSync(join(work, "out")) : null };
  };
  cpSync(input, join(work, "in"));
  const expected = run(native, []);
  const file = readFileSync(input);
  const differs = [];
  for (const [name, engine] of Object.entries(engines)) {
    let answer;
    if (engine instanceof WebAssembly.Module) {
      const r = runWasi(engine, all, { in: file });
      answer = { ...r, bytes: r.out?.out ? Buffer.from(r.out.out) : null };
    } else answer = run(runner, [engine]);
    if (expected.code === null) {
      // Binaryen itself stops at one of its assertions: here it has to be the
      // same one. How a stopped program ends, and the folder it was built in,
      // are not the same, and what it had written is no module.
      if (answer.code === 0 || !assertion(expected.stderr) || assertion(answer.stderr) !== assertion(expected.stderr))
        differs.push(`${name}: ${answer.code} ${answer.stderr.slice(0, 200)} / native stopped with ${expected.stderr.slice(0, 200)}`);
      continue;
    }
    const what = ["code", "stdout", "stderr"].filter((k) => answer[k] !== expected[k]);
    if (expected.bytes ? !answer.bytes?.equals(expected.bytes) : answer.bytes) what.push("the module");
    if (what.length) differs.push(`${name} differs in ${what.join(", ")}: ${answer.code} ${answer.stderr.slice(0, 200)} / native ${expected.code} ${expected.stderr.slice(0, 200)}`);
  }
  return { expected, differs };
}

const tests = join(root, "sources/binaryen/test");
const inputs = ["", "lit/passes", "lit/basic", "lit/exec", "spec", "passes"].flatMap((d) => existsSync(join(tests, d))
  ? readdirSync(join(tests, d)).filter((f) => /\.(wasm|wast|wat)$/.test(f)).sort().map((f) => join(tests, d, f)) : []);

if (process.argv[5] === "--share") {
  const [share, shares, common] = [Number(process.argv[6]), Number(process.argv[7]), process.argv[8]];
  const engines = { "wasm-opt.wasm": compile("wasm-opt.wasm"), "wasm-opt-legacy.wasm": compile("wasm-opt-legacy.wasm"), "wasm-opt.wasm in the server's runner": join(common, "wasm-opt.wasm") };
  const work = join(common, `share${share}`);
  mkdirSync(work);
  const counts = { done: 0, refused: 0, failures: 0 };
  for (let i = share; i < inputs.length; i += shares)
    for (const [call, args] of Object.entries(CALLS)) {
      const { expected, differs } = compare(work, engines, inputs[i], args);
      expected.code === 0 ? counts.done++ : counts.refused++;
      for (const d of differs) { counts.failures++; console.error(`FAIL  ${inputs[i].slice(tests.length + 1)}, as ${call}: ${d}`); }
    }
  console.log(JSON.stringify(counts));
  process.exit(0);
}

const work = mkdtempSync(join(tmpdir(), "wasm-opt-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));
// Prepared once, as a server's is, on a copy: nothing is written beside the
// file to be published.
cpSync(join(out, "wasm-opt.wasm"), join(work, "wasm-opt.wasm"));
execFileSync(runner, ["--prepare", join(work, "wasm-opt.wasm")]);

const version = (text) => /^wasm-opt version (\d+)/.exec(text)?.[1];
const release = version(execFileSync(native, ["--version"], { encoding: "utf8" }));
for (const name of ["wasm-opt.wasm", "wasm-opt-legacy.wasm"]) assert.equal(version(runWasi(compile(name), ["--version"], {}).stdout), release, `${name} is of another version than the native wasm-opt`);

const shares = Math.max(1, Math.min(8, availableParallelism() - 1));
const results = await Promise.all(Array.from({ length: shares }, (_, i) => new Promise((done, failed) => {
  const p = spawn(process.execPath, [...process.execArgv, import.meta.filename, out, native, runner, "--share", i, shares, work], { stdio: ["ignore", "pipe", "inherit"] });
  let text = "";
  p.stdout.on("data", (d) => { text += d; });
  p.on("close", (code) => code === 0 ? done(JSON.parse(text)) : failed(new Error(`share ${i} stopped with ${code}`)));
})));
const sum = (k) => results.reduce((n, r) => n + r[k], 0);
let failures = sum("failures");
assert.ok(sum("done") > 1000 && sum("refused") > 100, `Binaryen's tests were not all there: ${sum("done")} calls done, ${sum("refused")} refused`);
console.log(`${failures ? "FAIL " : "ok   "} wasm-opt ${release}: ${sum("done")} calls done and ${sum("refused")} refused on ${inputs.length} modules, as Binaryen's own release does`);

// Binaryen 131 to 133 stop on this: a try that ends with delegate and gives a
// value (its Stack IR forgot the value). clang may write one in any program in
// the legacy exception form.
const delegate = join(work, "delegate.wat");
writeFileSync(delegate, `(module (import "e" "f" (func $f)) (import "e" "g" (func $g (result i32)))
  (func (export "run") (result i32) (local $x i32)
    (local.set $x (call $g))
    (i32.sub (try (result i32) (do (call $f) (call $g)) (delegate 0)) (local.get $x))))`);
const small = compare(work, { "wasm-opt.wasm": compile("wasm-opt.wasm"), "wasm-opt-legacy.wasm": compile("wasm-opt-legacy.wasm"), "wasm-opt.wasm in the server's runner": join(work, "wasm-opt.wasm") }, delegate, CALLS["a program with Python tasks"]);
let given = 10;
const answer = small.expected.bytes && new WebAssembly.Instance(new WebAssembly.Module(small.expected.bytes), { e: { f() {}, g: () => (given += 5) } }).exports.run();
if (answer !== 5) small.differs.push(`the optimized module gives ${answer}, not 5`);
failures += small.differs.length;
console.log(small.differs.length ? `FAIL  try .. delegate with a value: ${small.differs.join("\n")}` : "ok    try .. delegate with a value is optimized, and gives the right answer");

// A real module of several MB: wasm-opt itself.
const big = join(out, "wasm-opt-legacy.wasm");
const { expected, differs } = compare(work, { "wasm-opt.wasm": compile("wasm-opt.wasm"), "wasm-opt-legacy.wasm": compile("wasm-opt-legacy.wasm"), "wasm-opt.wasm in the server's runner": join(work, "wasm-opt.wasm") }, big, CALLS["a tool's other exception form"]);
if (expected.code !== 0 || !expected.bytes.equals(readFileSync(join(out, "wasm-opt.wasm")))) differs.push("wasm-opt.wasm is not wasm-opt-legacy.wasm in the other form");
failures += differs.length;
console.log(differs.length ? `FAIL  ${basename(big)}: ${differs.join("\n")}` : `ok    ${basename(big)}, ${readFileSync(big).length} bytes, turned into the other exception form`);
process.exit(failures ? 1 : 0);
