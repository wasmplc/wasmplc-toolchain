// The toolchain test (RELEASES.md): the tools' released files, together, as
// they are in dist/. Whole programs are built with them in the two places they
// run, a page's kind of engine (Node) and an engineering server (its runner,
// Wasmtime), and run, and what they compute is checked.
//
//   node --experimental-wasm-exnref test/toolchain.mjs <dist> <programs of this repository>
//
// <programs of this repository>: the folder with the native wasmplc-build and
// wasmplc-wasm-tool, built by cargo.
import { cpSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addPack, build, newFs } from "../js/src/build.js";
import { identityOf, sameCompiler } from "../js/src/identity.js";
import { runWasi } from "../js/src/wasi.js";
import { load as loadIecf } from "../js/src/iecf.js";
import { checkMicroPython } from "../js/src/micropython.js";
import { checkC } from "../js/src/c.js";
import { checkCpp } from "../js/src/cpp.js";

const [distArg, bin] = process.argv.slice(2);
if (!bin) {
  console.error("usage: node test/toolchain.mjs <dist> <programs of this repository>");
  process.exit(2);
}
const dist = resolve(distArg);
let failures = 0;
const say = (good, what, why = "") => {
  if (!good) failures++;
  console.log(`${good ? "ok   " : "FAIL "} ${what}${good || !why ? "" : `\n${String(why).slice(-2000)}`}`);
  return good;
};
const work = mkdtempSync(join(tmpdir(), "toolchain-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

// ---- the files: those the manifest names, and nothing else needed ----
const manifest = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8"));
const every = [...Object.values(manifest.checkers), ...Object.values(manifest.build.files), ...Object.values(manifest.rust.files)];
const bytesOf = (entry) => readFileSync(join(dist, entry.file));
say(every.every((e) => createHash("sha256").update(bytesOf(e)).digest("hex") === e.sha256), `${every.length} files, each the one the manifest names`);
for (const [tool, release] of Object.entries(manifest.releases)) console.log(`       ${tool.padEnd(12)} ${release}`);

// ---- the checkers: an error found, and none in what is right ----
{
  const module = (name) => new WebAssembly.Module(bytesOf(manifest.checkers[name]));
  const [iecfModule, micropython, clang] = ["iecf", "micropython", "clang"].map(module);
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
    ["clang", clang, { compiler: "clang", version: /^clang version (\S+)/m.exec(ccSaid)?.[1], commit: /^WasmPLC's LLVM (\S+)/m.exec(ccSaid)?.[1] }],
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

// ---- a page: the tools in memory ----
const mod = (name) => new WebAssembly.Module(bytesOf(manifest.build.files[name]));
const tools = { build: mod("wasmplc-build"), cc: mod("cc"), iecf: mod("iecf"), mpyCross: mod("mpy-cross"), wasmOpt: mod("wasm-opt"), wamrc: mod("wamrc") };
const packs = ["sysroot", "sources", "objects"].map((name) => bytesOf(manifest.build.files[name]));
const SOURCE_DATE_EPOCH = "1767225600"; // the time a program carries: the same bytes at any time
function inPage(files, args, out) {
  const fs = newFs();
  for (const p of packs) addPack(fs, p);
  fs.dirs.add("work");
  for (const [name, bytes] of Object.entries(files)) fs.files.set(`work/${name}`, bytes);
  const r = build(tools, fs, args.map((a) => (a in files || a === out ? `/work/${a}` : a)), { env: { SOURCE_DATE_EPOCH } });
  return { bytes: fs.files.get(`work/${out}`), said: r.stdout + r.stderr };
}

// ---- a server: dist/ as it is, and the compilers links to the runner ----
const server = join(work, "bin");
const toolchain = join(work, "toolchain");
mkdirSync(server);
cpSync(dist, toolchain, { recursive: true });
for (const p of ["wasmplc-build", "wasmplc-wasm-tool"]) copyFileSync(join(bin, p), join(server, p));
for (const p of ["cc", "iecf", "mpy-cross", "wasm-opt"]) symlinkSync("wasmplc-wasm-tool", join(server, p));
const started = (command, args, options) =>
  new Promise((done) => {
    const p = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
    let text = "";
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (text += d));
    p.on("error", (e) => done({ code: -1, text: String(e) }));
    p.on("close", (code) => done({ code, text }));
  });
{
  const runner = join(server, "wasmplc-wasm-tool");
  const compilers = await started(runner, ["--compilers", toolchain]);
  for (const how of [["--unpack", join(toolchain, manifest.build.files.sysroot.file)], ["--prepare", ...compilers.text.trim().split("\n")]]) {
    const r = await started(runner, how, { cwd: toolchain });
    say(r.code === 0, `the server's runner: ${how[0]}`, r.text);
  }
}
const env = {
  PATH: process.env.PATH, HOME: work, SOURCE_DATE_EPOCH,
  WASMPLC_CC: join(server, "cc"), WASMPLC_IECF_BIN: join(server, "iecf"), WASMPLC_MPY_CROSS: join(server, "mpy-cross"),
  WASMPLC_WASM_OPT: join(server, "wasm-opt"), WASMPLC_WAMRC_BIN: join(toolchain, manifest.build.files.wamrc.file),
};
async function onServer(files, args, out) {
  const folder = mkdtempSync(join(work, "build-"));
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(folder, name), bytes);
  const r = await started(join(server, "wasmplc-build"), args, { cwd: folder, env });
  let bytes;
  if (r.code === 0) bytes = readFileSync(join(folder, out));
  return { bytes, said: r.text };
}

// ---- a controller: a program's variables, by their names ----
class Plc {
  constructor(wasm) {
    const module = new WebAssembly.Module(wasm);
    this.x = new WebAssembly.Instance(module, {}).exports;
    const [symbols] = WebAssembly.Module.customSections(module, "wasmplc.symbols");
    this.symbols = JSON.parse(new TextDecoder().decode(symbols));
    this.x.init();
  }
  scan(times = 1) {
    for (let i = 0; i < times; i++) this.x.scan(10000);
    return this;
  }
  at(name) {
    const end = name.toUpperCase();
    const s = this.symbols.find(({ path }) => path.toUpperCase() === end || path.toUpperCase().endsWith(`.${end}`));
    if (!s) throw new Error(`no variable ${name}: ${this.symbols.map(({ path }) => path).join(" ")}`);
    const region = s.flags.includes("retain") ? this.x.retain_offset() : s.flags.includes("aux") ? this.x.aux_offset() : this.x.pi_offset();
    return { ...s, view: new DataView(this.x.memory.buffer, region + s.offset, s.size) };
  }
  get(name) {
    const { type, view, bit = 0 } = this.at(name);
    switch (type) {
      case "BOOL": return ((view.getUint8(0) >> bit) & 1) === 1;
      case "INT": return view.getInt16(0, true);
      case "DINT": return view.getInt32(0, true);
      case "UDINT": return view.getUint32(0, true);
      case "REAL": return view.getFloat32(0, true);
      case "LREAL": return view.getFloat64(0, true);
      case "STRING": { // its characters, then a zero
        const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
        return new TextDecoder("latin1").decode(bytes.subarray(0, bytes.indexOf(0)));
      }
      default: throw new Error(`${name} is a ${type}`);
    }
  }
  set(name, value) {
    const { type, view, bit = 0, flags, offset, size } = this.at(name);
    if (flags.includes("aux")) {
      // one with no address: the program takes the value itself
      if (type !== "REAL") throw new Error(`${name} is a ${type}`);
      new DataView(this.x.memory.buffer).setFloat32(this.x.write_box(), value, true);
      if (this.x.write_var(2, offset, size) !== 1) throw new Error(`${name} is not written`);
    } else if (type === "BOOL") view.setUint8(0, (view.getUint8(0) & ~(1 << bit)) | (Number(value) << bit));
    else if (type === "INT") view.setInt16(0, value, true);
    else if (type === "REAL") view.setFloat32(0, value, true);
    else throw new Error(`${name} is a ${type}`);
    return this;
  }
}
const equal = (plc, wanted) => {
  for (const [name, value] of Object.entries(wanted)) {
    const is = plc.get(name);
    const same = typeof value === "number" && !Number.isInteger(value) ? Math.abs(is - value) < 1e-6 : is === value;
    if (!same) throw new Error(`${name} is ${is}, not ${value}`);
  }
};

// ---- the programs, and what each must compute ----
const st = (name, check) => ({ name, sources: [`${name}.st`], args: ["st", `${name}.st`, "--compiler", "iecf"], check });
const PROGRAMS = [
  st("demo_math", (p) =>
    equal(p.scan(), {
      r_sqrt: Math.SQRT2, r_sin: Math.sin(1), r_cos: Math.cos(1), r_tan: Math.tan(1), r_asin: Math.asin(0.5), r_acos: Math.acos(0.5), r_atan: Math.atan(1),
      r_exp: Math.E, r_ln: Math.LN10, r_log: 3, r_expt: 1024, r_str: 2.5, r_real: Math.SQRT2, i_half_even: 2, i_half_up: 4,
    })),
  st("demo_real_to_int", (p) => equal(p.scan(), { r_2_4: 2, r_2_6: 3, r_2_5: 2, r_3_5: 4, r_neg: -2, r_big: 5005 })),
  st("demo_string", (p) => equal(p.scan(), { message: "hello world", msg_len: 11, same: true, before: true })),
  st("demo_to_string", (p) => {
    p.scan();
    const tests = p.symbols.map(({ path }) => path.split(".").pop()).filter((n) => n.startsWith("OK_"));
    if (tests.length !== 13) throw new Error(`${tests.length} variables ok_...`);
    equal(p, Object.fromEntries(tests.map((n) => [n, true])));
  }),
  st("demo_time_types", (p) => equal(p.scan(3), { ticks: 3, note: "kept" })),
  st("demo_multitask", (p) => equal(p.scan(100), { counter_fast: 100, counter_slow: 20 })),
  st("demo_switch", (p) => {
    // (its addresses overlap by design: di0 is sp's lowest bit, dout0 is pv's,
    // so pv is 1 when the first scan adds it)
    equal(p.set("sp", 777).scan(), { di0: true, dout0: true, pv: 777, scan_counter: 1, totalizer: 1 });
    equal(p.scan(), { dout0: true, pv: 777, scan_counter: 2, totalizer: 778 });
    equal(p.set("sp", 2).scan(), { di0: false, di1: true, dout0: false, pv: 2, scan_counter: 3, totalizer: 778 });
  }),
  st("demo_ld", (p) => {
    equal(p.set("start", true).set("jog", true).scan(), { motor: true, pulsed: true });
    equal(p.set("start", false).scan(), { motor: true, pulsed: false });
    equal(p.set("halt", true).scan(), { motor: false });
  }),
  st("demo_fbd", (p) => {
    equal(p.set("start", true).scan(100), { run: true, warm: false }); // 1 s of the timer's 2
    equal(p.scan(110), { run: true, warm: true });
    equal(p.set("start", false).set("halt", true).scan(), { run: false, warm: false });
  }),
  st("demo_sfc", (p) => {
    equal(p.scan(2), { running: false, entries: 0 });
    // a P action runs twice an entry: its pulse, and its final scan (IEC 61131-3)
    equal(p.set("start", true).scan(3), { running: true, entries: 2 });
    equal(p.set("start", false).scan(3), { running: false, entries: 2 });
    equal(p.set("start", true).scan(3), { running: true, entries: 4 });
  }),
  st("demo_setpoint", (p) => {
    equal(p.scan(), { hot: false, batches: 7 });
    equal(p.set("setpoint", 60).scan(), { hot: true });
  }),
  st("demo_fb_aux", (p) => equal(p.scan(5), { local_counter: 5 })),
  st("demo_external_globals", (p) => {
    equal(p.scan(), { g_do0: false });
    equal(p.scan(), { g_do0: true });
    equal(p.set("g_di0", true).scan(), { g_do0: true });
  }),
  st("demo_retain_v1", (p) => equal(p.set("sp", 9).scan(4), { scan_counter: 4, keep: 11, echo: 9 })),
  st("demo_retain_v2", (p) => equal(p.set("sp", 9).scan(4), { scan_counter: 4, echo: 9 })),
  {
    name: "demo_mixer (C)", sources: ["demo_mixer.vars.json", "demo_mixer_logic.c"], args: ["spec", "demo_mixer.vars.json", "demo_mixer_logic.c"],
    check: (p) => {
      equal(p.set("di0", true).set("sp", 10).scan(), { dout0: true, dout1: true, pv: 1, scan_count: 1, retained_counter: 1 });
      equal(p.set("di0", false).set("di1", true).scan(), { dout0: false, pv: 1.9, scan_count: 2, retained_counter: 2 });
    },
  },
  {
    // Structured Text every 10 ms and Python every 50, on the same variables
    name: "demo_py (Structured Text and Python)", python: true, sources: ["demo_py.st", "demo_py.wasmplc.json", "demo_py_super.py"],
    args: ["st", "demo_py.st", "--compiler", "iecf", "--config", "demo_py.wasmplc.json", "--py", "demo_py_super.py"],
    check: (p) => {
      equal(p.scan(100), { counter: 100, total: 25, lamp: false }); // 5 to begin with, and 20 runs
      const setpoint = p.get("setpoint");
      if (setpoint < 190 || setpoint > 200 || setpoint % 2) throw new Error(`setpoint is ${setpoint}, twice the counter as Python last saw it`);
    },
  },
];
PROGRAMS.push({ ...PROGRAMS.at(-1), name: "demo_py, the exceptions of an older browser", args: [...PROGRAMS.at(-1).args, "--exceptions", "legacy"] });

const examples = resolve(import.meta.dirname, "../wasmplc-build/examples");
const CONTROLLERS = ["esp32s3", "stm32f7_fpu", "stm32f7_vfp", "rp2040"];
/** Every job, a few at a time. */
async function all(jobs) {
  const left = [...jobs];
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    while (left.length) await left.shift()();
  }));
}
for (const program of PROGRAMS) program.files = Object.fromEntries(program.sources.map((f) => [f, readFileSync(join(examples, f))]));
await all(PROGRAMS.map((program) => async () => (program.server = await onServer(program.files, [...program.args, "-o", "out.wasm"], "out.wasm"))));
for (const program of PROGRAMS) {
  const page = inPage(program.files, [...program.args, "-o", "out.wasm"], "out.wasm");
  if (!say(page.bytes, `${program.name}: a page builds it`, page.said) || !say(program.server.bytes, `${program.name}: a server builds it`, program.server.said)) continue;
  program.wasm = page.bytes;
  say(program.server.bytes.equals(page.bytes), `${program.name}: the same ${page.bytes.length} bytes in both`);
  try {
    program.check(new Plc(page.bytes));
    say(true, `${program.name}: runs, and computes what it must`);
  } catch (error) {
    say(false, `${program.name}: runs, and computes what it must`, error.stack);
  }
}

// ---- a controller's own machine code, of a program in each language ----
const NATIVE = ["demo_math", "demo_mixer (C)", "demo_py (Structured Text and Python)"].map((name) => PROGRAMS.find((p) => p.name === name)).filter((p) => p.wasm);
const native = [];
await all(NATIVE.flatMap((program) => CONTROLLERS.map((controller) => async () => {
  const args = ["aot", "in.wasm", "--aot-target", controller, "-o", "out.aot"];
  native.push({ program, controller, args, server: await onServer({ "in.wasm": program.wasm }, args, "out.aot") });
})));
for (const { program, controller, args, server } of native) {
  const page = inPage({ "in.wasm": program.wasm }, args, "out.aot");
  say(page.bytes && server.bytes?.equals(page.bytes), `${program.name} for ${controller}: ${page.bytes?.length} bytes of machine code, the same in a page and on a server`, page.said + server.said);
}

console.log(failures ? `\n${failures} failed` : "\nthe tools work together");
process.exit(failures ? 1 : 0);
