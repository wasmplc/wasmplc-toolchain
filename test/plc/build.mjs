// Three small PLC programs, in Structured Text, C and Python, built by calling
// the tools one after another, as they come: what a test here needs to see that
// the tools work together. How a real project is built (its I/O, its tasks, the
// ABI of a runtime) is the engineering server's, not this repository's.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { availableParallelism, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runWasi } from "../../js/src/wasi.js";
import { tree, unpack } from "../../tools/pack.mjs";

const here = import.meta.dirname;
const own = (name) => readFileSync(join(here, name));

/** What a tool wrote, or an error with what it said. */
function run(module, name, args, files, output) {
  const r = runWasi(module, args, files, { root: true });
  const missing = output && !r.out[output];
  if (r.code !== 0 || missing) throw new Error(`${name} ${args.join(" ")}: ${r.code}\n${r.stdout}${r.stderr}`);
  return r.out;
}

// The WebAssembly that every runtime and wamrc take.
const TARGET = ["--target=wasm32-wasip1", "-mcpu=mvp", "-mbulk-memory", "-msign-ext", "-mmutable-globals", "-mnontrapping-fptoint", "-mmultivalue", "-DNDEBUG"];
const LINK = ["-mexec-model=reactor", "-Wl,--strip-all", "-Wl,--stack-first", "-Wl,-z,stack-size=32768"];
const EXCEPTIONS = ["-mexception-handling", "-mllvm", "-wasm-enable-sjlj", "-mllvm", "-wasm-use-legacy-eh=false"];
const VM = [...TARGET, ...EXCEPTIONS, "-Os", "-w", "-ffunction-sections", "-I.", "-Imicropython_embed"];

/** The VM's files, compiled: one share of them, in a process of its own. */
if (process.argv[2] === "--share") {
  const [cc, sysroot, vm, out, share, shares] = process.argv.slice(3);
  const module = new WebAssembly.Module(readFileSync(cc));
  const files = { ...unpack(readFileSync(sysroot)), ...vmFiles(vm) };
  vmSources(files).forEach((path, i) => {
    if (i % Number(shares) !== Number(share)) return;
    const object = `${path.replaceAll("/", "_")}.o`;
    writeFileSync(join(out, object), run(module, "cc", [...VM, "-c", path, "-o", "out.o"], files, "out.o")["out.o"]);
  });
  process.exit(0);
}
function vmFiles(vm) {
  return Object.fromEntries(Object.entries({ ...tree(join(vm, "micropython_embed"), "micropython_embed"), "mpconfigport.h": readFileSync(join(vm, "mpconfigport.h")) })
    .filter(([path]) => /\.[ch]$/.test(path)));
}
// (mphalport.c prints on a console: start_py.c has its own)
function vmSources(files) {
  return Object.keys(files).filter((path) => /^micropython_embed\/(py|port|shared)\/.*\.c$/.test(path) && basename(path) !== "mphalport.c").sort();
}

/** iecf's C for a Structured Text program, compiled with what starts it. */
export function structuredText(tools, name, text, flags = []) {
  const project = run(tools.iecf, "iecf", ["build", "-o", "out", ...flags, name], { [name]: text });
  const header = Object.keys(project).find((f) => f.endsWith(".h") && f !== "out/iecf.h");
  const stem = basename(header, ".h");
  return run(tools.cc, "cc", [...TARGET, ...LINK, "-O2", "-Iout", `-DPROJECT=${stem}`, "-include", `${stem}.h`, "start_st.c", `out/${stem}.c`, "-o", "program.wasm"],
    { ...tools.sysroot, ...project, "start_st.c": own("start_st.c") }, "program.wasm")["program.wasm"];
}

/**
 * The programs, built: {name, wasm, check}, where check(wasm) runs it and throws
 * when it does not compute what it must.
 * @param files the paths of cc, iecf, mpyCross, wasmOpt and the sysroot pack,
 *   and vm, the folder of MicroPython's C (micropython-vm.tar, unpacked)
 */
export async function programs(files) {
  const module = (path) => new WebAssembly.Module(readFileSync(path));
  const tools = { cc: module(files.cc), iecf: module(files.iecf), sysroot: unpack(readFileSync(files.sysroot)) };
  const made = [
    { name: "Structured Text", wasm: structuredText(tools, "program.st", own("program.st")), check: checkSt },
    {
      name: "C", check: checkC,
      wasm: run(tools.cc, "cc", [...TARGET, ...LINK, "-O2", "program.c", "-o", "program.wasm"], { ...tools.sysroot, "program.c": own("program.c") }, "program.wasm")["program.wasm"],
    },
  ];
  // Python: its bytecode, and the VM that runs it.
  const mpy = run(module(files.mpyCross), "mpy-cross", ["-s", "program.py", "-o", "program.mpy", "program.py"], { "program.py": own("program.py") }, "program.mpy")["program.mpy"];
  const work = mkdtempSync(join(tmpdir(), "plc-"));
  try {
    mkdirSync(join(work, "o"));
    const shares = Math.max(1, Math.min(6, availableParallelism()));
    await Promise.all(Array.from({ length: shares }, (_, i) => new Promise((done, failed) => {
      const p = spawn(process.execPath, [...process.execArgv, import.meta.filename, "--share", files.cc, files.sysroot, files.vm, join(work, "o"), i, shares], { stdio: "inherit" });
      p.on("close", (code) => (code === 0 ? done() : failed(new Error("MicroPython's VM does not compile"))));
    })));
    const objects = Object.fromEntries(readdirSync(join(work, "o")).map((f) => [f, readFileSync(join(work, "o", f))]));
    const linked = run(tools.cc, "cc", [...VM, ...LINK, "-Wl,--gc-sections", "start_py.c", ...Object.keys(objects), "-lsetjmp", "-lm", "-o", "program.wasm"],
      { ...tools.sysroot, ...vmFiles(files.vm), ...objects, "start_py.c": own("start_py.c"), "program.mpy.h": `static const unsigned char program_mpy[] = {${[...mpy].join()}};\n` }, "program.wasm")["program.wasm"];
    const wasm = run(module(files.wasmOpt), "wasm-opt", ["--enable-bulk-memory", "--enable-sign-ext", "--enable-mutable-globals", "--enable-nontrapping-float-to-int",
      "--enable-multivalue", "--enable-exception-handling", "--enable-reference-types", "-Os", "program.wasm", "-o", "small.wasm"], { "program.wasm": linked }, "small.wasm")["small.wasm"];
    made.push({ name: "Python", wasm, check: checkPy });
  } finally {
    rmSync(work, { recursive: true });
  }
  return made;
}

function started(wasm) {
  const nothing = new Proxy({}, { get: () => () => 0 });
  const x = new WebAssembly.Instance(new WebAssembly.Module(wasm), { wasi_snapshot_preview1: nothing }).exports;
  x._initialize?.();
  x.init();
  return x;
}
const equal = (what, is, wanted) => {
  if (typeof wanted === "string" ? is !== wanted : !(Math.abs(is - wanted) < 1e-4)) throw new Error(`${what} is ${is}, not ${wanted}`);
};
const at = (x, address) => new DataView(x.memory.buffer, address);

function checkSt(wasm) {
  const x = started(wasm);
  const inputs = at(x, x.inputs());
  inputs.setUint8(0, 1); // start
  inputs.setInt16(2, 100, true); // level
  for (let i = 0; i < 5; i++) x.scan(10);
  equal("motor, before the timer's 50 ms", at(x, x.outputs()).getUint8(0), 0);
  for (let i = 0; i < 5; i++) x.scan(10);
  const outputs = at(x, x.outputs());
  equal("motor, after them", outputs.getUint8(0), 1);
  equal("count", outputs.getInt16(2, true), 10);
  equal("average", outputs.getFloat32(4, true), 100 * (1 - 0.75 ** 10));
  equal("length of 'count 10'", outputs.getInt16(8, true), 8);
  equal("fault", x.fault(), 0);
}
function checkC(wasm) {
  const x = started(wasm);
  at(x, x.inputs()).setFloat32(0, 12, true); // level, where the setpoint is 20
  for (let i = 0; i < 10; i++) x.scan(100);
  const outputs = at(x, x.outputs());
  equal("valve", outputs.getFloat32(0, true), 24);
  equal("alarms", outputs.getInt32(4, true), 0);
  equal("text", String.fromCharCode(...new Uint8Array(x.memory.buffer, x.outputs() + 8, 10)), "valve 24.0");
}
function checkPy(wasm) {
  const x = started(wasm);
  equal("scan(8)", x.scan(8), 2);
  equal("scan(4)", x.scan(4), 3);
  equal("scan(-1), an exception caught", x.scan(-1), -1);
  equal("scan(-1) again", x.scan(-1), -2);
  equal("scan(20)", x.scan(20), 8);
}

/** The machine code of a program for a controller, and that it is for that processor. */
export const CONTROLLERS = {
  "ESP32-S3": { machine: 94, args: ["--target=xtensa", "--cpu=esp32s3", "--size-level=0"] },
  STM32F7: { machine: 40, args: ["--target=thumbv7em", "--cpu=cortex-m7", "--target-abi=eabihf", "--cpu-features=+fp-armv8d16sp,-fp64"] },
  "Raspberry Pi Pico": { machine: 40, args: ["--target=thumbv6m", "--cpu=cortex-m0plus", "--target-abi=eabi"] },
};
export function machineCode(wamrc, wasm, { machine, args }) {
  const aot = Buffer.from(run(wamrc, "wamrc", [...args, "-o", "program.aot", "program.wasm"], { "program.wasm": wasm }, "program.aot")["program.aot"]);
  // The file's head: its magic and version, then a first section with ELF's machine number.
  if (aot.toString("latin1", 0, 4) !== "\0aot" || aot.readUInt16LE(22) !== machine) throw new Error(`not machine code of processor ${machine}: ${aot.toString("hex", 0, 32)}`);
  return aot;
}
