// wamrc's tool test (RELEASES.md): the machine code wamrc.wasm makes against
// that of a Linux wamrc of the same WAMR and the same LLVM (wamrc/linux.sh):
// the same bytes.
//
//   node --experimental-wasm-exnref test/wamrc.mjs <wamrc.wasm> <the Linux wamrc> <tools> <programs of this repository>
//
// <tools>: a folder with the releases of cc, iecf, micropython and wasm-opt
// (tools/get-release.sh), all in one. <programs of this repository>: the folder
// with wasmplc-build and wasmplc-wasm-tool, built by cargo.
//
// - Programs for the controllers: the examples, built as a server builds them,
//   each compiled for each controller with the settings a build has for it
//   (wasmplc-build/src/build/aot.rs), wamrc.wasm in the server's runner.
// - Two large modules, for each processor, wamrc.wasm in Node, as in a page.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { runWasi } from "../js/src/wasi.js";

const [wasm, linux, tools, bin, one] = process.argv.slice(2);
if (!bin) {
  console.error("usage: node test/wamrc.mjs <wamrc.wasm> <the Linux wamrc> <tools> <programs of this repository>");
  process.exit(2);
}
let failures = 0;
const say = (good, what, why = "") => {
  if (!good) failures++;
  console.log(`${good ? "ok   " : "FAIL "} ${what}${good || !why ? "" : `\n${why.slice(-2000)}`}`);
};
const work = mkdtempSync(join(tmpdir(), "wamrc-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

const PROCESSORS = [
  ["--target=x86_64"],
  ["--target=aarch64v8"],
  ["--target=xtensa", "--cpu=esp32s3", "--size-level=0"],
  ["--target=thumbv7em", "--cpu=cortex-m7", "--target-abi=eabi", "--cpu-features=+fp-armv8d16sp,-fp64"],
  ["--target=thumbv6m", "--cpu=cortex-m0plus", "--target-abi=eabi"],
];
if (one) {
  // One module for one processor, in Node: a process of its own (below).
  const [name, i] = one.split(":");
  const module = readFileSync(join(tools, name));
  const args = [...PROCESSORS[i], "-o", "out.aot", "in.wasm"];
  writeFileSync(join(work, "in.wasm"), module);
  const theirs = spawnSync(resolve(linux), args, { cwd: work, encoding: "utf8" });
  const start = performance.now();
  const mine = runWasi(new WebAssembly.Module(readFileSync(wasm)), args, { "in.wasm": module });
  const ours = mine.out["out.aot"];
  const same = theirs.status === 0 && mine.code === 0 && ours && readFileSync(join(work, "out.aot")).equals(Buffer.from(ours));
  say(same, `${name}, ${PROCESSORS[i][0]}, in Node: ${ours?.length} bytes, ${((performance.now() - start) / 1000).toFixed(1)} s`, `Linux: ${theirs.status} ${theirs.stderr}\nwasm: ${mine.code} ${mine.stderr}`);
  process.exit(failures ? 1 : 0);
}

const started = (command, args, options) =>
  new Promise((done) => {
    const p = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
    let text = "";
    for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (text += d));
    p.on("error", (e) => done({ code: -1, text: String(e) }));
    p.on("close", (code) => done({ code, text }));
  });
/** Every job, a few at a time: wamrc takes up to 1 GB. */
async function all(jobs) {
  const left = [...jobs];
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
    while (left.length) await left.shift()();
  }));
}

// ---- a server: its programs beside the compilers they are links to ----
const server = join(work, "bin");
const toolchain = join(work, "toolchain");
for (const d of [server, toolchain, join(work, "out")]) mkdirSync(d);
const FILES = { cc: "cc.wasm", iecf: "iecf-cli.wasm", "mpy-cross": "mpy-cross.wasm", "wasm-opt": "wasm-opt.wasm", sysroot: "sysroot.pack" };
for (const f of Object.values(FILES)) copyFileSync(join(tools, f), join(toolchain, f));
copyFileSync(wasm, join(toolchain, "wamrc.wasm"));
writeFileSync(join(toolchain, "manifest.json"), JSON.stringify({ build: { files: Object.fromEntries(Object.entries(FILES).map(([k, file]) => [k, { file }])) } }));
for (const p of ["wasmplc-build", "wasmplc-wasm-tool"]) copyFileSync(join(bin, p), join(server, p));
for (const p of ["cc", "iecf", "mpy-cross", "wasm-opt"]) symlinkSync("wasmplc-wasm-tool", join(server, p));
const runner = join(server, "wasmplc-wasm-tool");
for (const how of [["--unpack", "sysroot.pack"], ["--prepare", ...Object.values(FILES).filter((f) => f.endsWith(".wasm")), "wamrc.wasm"]]) {
  const r = await started(runner, how, { cwd: toolchain });
  say(r.code === 0, `the server's runner: ${how[0]}`, r.text);
}
const env = {
  PATH: process.env.PATH, HOME: work, SOURCE_DATE_EPOCH: "1767225600",
  WASMPLC_CC: join(server, "cc"), WASMPLC_IECF_BIN: join(server, "iecf"), WASMPLC_MPY_CROSS: join(server, "mpy-cross"), WASMPLC_WASM_OPT: join(server, "wasm-opt"),
  WASMPLC_MPY_EMBED_DIR: resolve(tools, "micropython_embed"),
};
const build = join(server, "wasmplc-build");
const examples = resolve(import.meta.dirname, "../wasmplc-build/examples");
// (demo_io, demo_globals and demo_py are parts of projects)
const st = readdirSync(examples).filter((f) => f.endsWith(".st") && !["demo_io.st", "demo_globals.st", "demo_py.st"].includes(f));
const PROGRAMS = [...st.map((f) => [f]), ["demo_py.st", "--config", "demo_py.wasmplc.json", "--py", "demo_py_super.py"]];
const made = [];
await all(PROGRAMS.map(([f, ...more]) => async () => {
  const out = join(work, "out", f.replace(".st", ".wasm"));
  const r = await started(build, ["st", f, "-o", out, "--compiler", "iecf", ...more], { cwd: examples, env });
  if (r.code === 0 && existsSync(out)) made.push(out);
  else say(false, `${f} builds`, r.text);
}));
say(made.length === PROGRAMS.length, `${made.length} example programs built, one with Python`);

const CONTROLLERS = ["esp32s3", "stm32f7_fpu", "stm32f7_vfp", "rp2040"];
const same = Object.fromEntries(CONTROLLERS.map((c) => [c, { programs: 0, bytes: 0 }]));
await all(made.flatMap((program) => CONTROLLERS.map((controller) => async () => {
  const outs = [];
  for (const [which, wamrc] of [["linux", resolve(linux)], ["wasm", join(toolchain, "wamrc.wasm")]]) {
    const folder = mkdtempSync(join(work, "out", `${which}-`));
    const out = join(folder, "program.aot");
    const r = await started(build, ["aot", program, "--aot-target", controller, "-o", out], { env: { ...env, WASMPLC_WAMRC_BIN: wamrc } });
    outs.push(r.code === 0 && existsSync(out) ? readFileSync(out) : r.text || "nothing");
  }
  const [theirs, ours] = outs;
  if (Buffer.isBuffer(theirs) && Buffer.isBuffer(ours) && theirs.equals(ours)) {
    same[controller].programs++;
    same[controller].bytes += ours.length;
  } else say(false, `${basename(program)} for ${controller}`, outs.map((o) => (Buffer.isBuffer(o) ? `${o.length} bytes` : o)).join("\n--- wamrc.wasm:\n"));
})));
for (const c of CONTROLLERS) say(same[c].programs === PROGRAMS.length, `${c}: ${same[c].programs} programs, ${same[c].bytes} bytes of code, the same`);

// ---- large modules, for each processor ----
await all(["micropython.wasm", "mpy-cross.wasm"].flatMap((name) => PROCESSORS.map((_, i) => async () => {
  const r = await started(process.execPath, [...process.execArgv, import.meta.filename, wasm, linux, tools, bin, `${name}:${i}`]);
  process.stdout.write(r.text);
  if (r.code) failures++;
})));

console.log(failures ? `\n${failures} failed` : "\nwamrc.wasm makes what the Linux wamrc makes");
process.exit(failures ? 1 : 0);
