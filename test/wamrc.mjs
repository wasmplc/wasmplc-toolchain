// wamrc's tool test (RELEASES.md): the machine code wamrc.wasm makes against
// that of a Linux wamrc of the same WAMR and the same LLVM (wamrc/linux.sh):
// the same bytes.
//
//   node --experimental-wasm-exnref test/wamrc.mjs <wamrc.wasm> <the Linux wamrc> <tools>
//
// <tools>: a folder with the releases of cc, iecf, micropython and wasm-opt
// (tools/get-release.sh), all in one, and micropython-vm.tar unpacked in it.
//
// - Programs for the controllers: those of test/plc/, and iecf's own test
//   programs, each compiled for each controller.
// - Two large modules, for each processor.
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runWasi } from "../js/src/wasi.js";
import { unpack } from "../tools/pack.mjs";
import { CONTROLLERS, programs, structuredText } from "./plc/build.mjs";

const [wasm, linux, tools, one] = process.argv.slice(2);
if (!tools) {
  console.error("usage: node test/wamrc.mjs <wamrc.wasm> <the Linux wamrc> <tools>");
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

// ---- programs, for each controller ----
const cases = resolve(import.meta.dirname, "../sources/iecf/harness/cases");
const file = (name) => join(tools, name);
const made = await programs({ cc: file("cc.wasm"), sysroot: file("sysroot.pack"), iecf: file("iecf-cli.wasm"), mpyCross: file("mpy-cross.wasm"), wasmOpt: file("wasm-opt.wasm"), vm: tools });
for (const { name, wasm: program, check } of made) check(program), say(true, `${name}: built, and runs`);
// Of iecf's: every tenth that is one file with no options.
const compilers = { cc: new WebAssembly.Module(readFileSync(file("cc.wasm"))), iecf: new WebAssembly.Module(readFileSync(file("iecf-cli.wasm"))), sysroot: unpack(readFileSync(file("sysroot.pack"))) };
const plain = readdirSync(cases).filter((f) => f.endsWith(".st") && !readdirSync(cases).includes(f.replace(".st", ".d"))
  && !/^(debug|extension|dynamic-memory|(qualified-)?(gvl|library))\b/m.test(readFileSync(join(cases, f.replace(".st", ".cycles")), "utf8"))).sort();
for (const f of plain.filter((_, i) => i % 10 === 0)) made.push({ name: f, wasm: structuredText(compilers, f, readFileSync(join(cases, f), "utf8")) });
if (made.length < 13) say(false, "iecf's test programs", `only ${made.length - 3} are there`);
const module = new WebAssembly.Module(readFileSync(wasm));
for (const [controller, { args }] of Object.entries(CONTROLLERS)) {
  let bytes = 0;
  const differ = [];
  for (const { name, wasm: program } of made) {
    const call = [...args, "-o", "out.aot", "in.wasm"];
    writeFileSync(join(work, "in.wasm"), program);
    rmSync(join(work, "out.aot"), { force: true });
    const theirs = spawnSync(resolve(linux), call, { cwd: work, encoding: "utf8" });
    const mine = runWasi(module, call, { "in.wasm": program });
    const ours = mine.out["out.aot"];
    if (theirs.status === 0 && ours && readFileSync(join(work, "out.aot")).equals(Buffer.from(ours))) bytes += ours.length;
    else differ.push(`${name}: ${theirs.status} ${theirs.stderr} / ${mine.code} ${mine.stderr}`);
  }
  say(!differ.length, `${controller}: ${made.length - differ.length} programs, ${bytes} bytes of code, the same`, differ.join("\n"));
}

// ---- large modules, for each processor ----
await all(["micropython.wasm", "mpy-cross.wasm"].flatMap((name) => PROCESSORS.map((_, i) => async () => {
  const r = await started(process.execPath, [...process.execArgv, import.meta.filename, wasm, linux, tools, `${name}:${i}`]);
  process.stdout.write(r.text);
  if (r.code) failures++;
})));

console.log(failures ? `\n${failures} failed` : "\nwamrc.wasm makes what the Linux wamrc makes");
process.exit(failures ? 1 : 0);
