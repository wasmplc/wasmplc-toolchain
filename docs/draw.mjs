// The drawings of README.md, ARCHITECTURE.md and RELEASES.md:
//
//   node docs/draw.mjs      writes docs/<name>.svg, each of those below
//
// A drawing is columns of boxes, read from left to right, and the arrows
// between them. A box is [id, kind, name, a line under it, row]. (build.svg,
// which has rows and sizes, is drawn by hand in the same style.)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dirname;
const style = /<style>[\s\S]*?<\/style>/.exec(readFileSync(join(here, "build.svg"), "utf8"))[0];
const KIND = { src: "f-src", step: "f-bg s-edge", llvm: "f-heavybg s-heavy", file: "f-filebg", end: "f-lane s-edge" };
const NAME = { src: "b", step: "b", llvm: "b hv", file: "m f", end: "b" };
const HIGH = 44, ROW = 58, SIDE = 24, TOP = 108;
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const wide = (kind, name, under) => Math.max(name.length * (kind === "file" ? 8.3 : 7.9), (under ?? "").length * 6.7) + 28;

function draw(file, title, under, columns, arrows, { gap = 40 } = {}) {
  const at = new Map();
  let x = SIDE, rows = 0;
  const out = [];
  columns.forEach(({ head, boxes }, c) => {
    const w = Math.round(Math.max(...boxes.map(([, kind, name, line]) => wide(kind, name, line)), (head ?? "").length * 7.6));
    if (head) out.push(`<text x="${x}" y="90" class="d b">${esc(head)}</text>`);
    boxes.forEach(([id, kind, name, line, row], i) => {
      const y = TOP + (row ?? i) * ROW;
      rows = Math.max(rows, row ?? i);
      at.set(id, { x, w, y: y + HIGH / 2, before: c ? gap : 0 });
      out.push(`<rect x="${x}" y="${y}" width="${w}" height="${HIGH}" rx="8" class="${KIND[kind]}"/>`);
      out.push(`<text x="${x + 13}" y="${y + (line ? 19 : 27)}" class="${NAME[kind]}">${esc(name)}</text>`);
      if (line) out.push(`<text x="${x + 13}" y="${y + 35}" class="d">${esc(line)}</text>`);
    });
    x += w + (c < columns.length - 1 ? gap : 0);
  });
  // Along its own row to the gap before the box it goes to, and across there.
  // (`where` in that gap: half way; a label is written after the turn.)
  for (const [from, to, label, where = label ? 0.2 : 0.5] of arrows) {
    const a = at.get(from), b = at.get(to);
    if (!a || !b) throw new Error(`${file}: no box ${a ? to : from}`);
    const turn = b.x - b.before * (1 - where);
    out.push(`<path class="ln" d="M${a.x + a.w + 2} ${a.y}${a.y === b.y ? "" : `H${turn}V${b.y}`}H${b.x - 4}" marker-end="url(#a)"/>`);
    if (label) out.push(`<text x="${turn + 7}" y="${b.y - 7}" class="d b">${esc(label)}</text>`);
  }
  const width = Math.round(Math.max(x + SIDE, title.length * 12 + 48, under.length * 6.9 + 48));
  const height = TOP + rows * ROW + HIGH + 24;
  writeFileSync(join(here, `${file}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="${esc(title)}">
<!-- drawn by docs/draw.mjs: change it there -->
${style}
<defs><marker id="a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" class="f-dim"/></marker></defs>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="14" class="f-bg s-edge"/>
<text x="${SIDE}" y="38" class="t">${esc(title)}</text>
<text x="${SIDE}" y="62" class="d">${esc(under)}</text>
${out.join("\n")}
</svg>
`);
}

draw("toolchain", "The whole toolchain", "Each tool is built, tested and released alone. Then all are tested together, and released as one.", [
  { head: "Source, pinned", boxes: [["iecf", "src", "iecf"], ["mpy", "src", "MicroPython"], ["bin", "src", "Binaryen"], ["wamr", "src", "WAMR", "our fork"], ["llvm", "src", "LLVM", "our fork"], ["rust", "src", "Rust"]] },
  { head: "Compiled once", boxes: [["libs", "llvm", "LLVM's libraries", "for the three beside", 4]] },
  { head: "Tools, each a release", boxes: [
    ["t1", "file", "iecf", "Structured Text: compiler, checker"], ["t2", "file", "micropython", "Python: compiler, checker, VM"], ["t3", "file", "wasm-opt", "makes .wasm smaller and faster"],
    ["t4", "file", "wamrc", ".wasm to machine code"], ["t5", "file", "cc", "C and C++: compiler, linker, checker"], ["t6", "file", "rustc", "Rust: compiler, libraries, checker"]] },
  { head: "Together", boxes: [["all", "step", "build.sh", "and the toolchain test", 2.5]] },
  { head: "Released", boxes: [["rel", "file", "toolchain-v<version>", "the one full release", 2.5]] },
  { head: "Run by", boxes: [["srv", "end", "an engineering server", undefined, 2], ["web", "end", "a browser", "the same files", 3]] },
], [["iecf", "t1"], ["mpy", "t2"], ["bin", "t3"], ["wamr", "t4"], ["llvm", "libs"], ["libs", "t4"], ["libs", "t5"], ["libs", "t6"], ["rust", "t6"],
  ...["t1", "t2", "t3", "t4", "t5", "t6"].map((t) => [t, "all"]), ["all", "rel"], ["rel", "srv"], ["rel", "web"]], { gap: 40 });

draw("program", "How a program is built with them", "Whoever builds one calls the tools in turn. The last step is only for a controller's own machine code.", [
  { head: "A program's files", boxes: [["st", "src", "main.st", "Structured Text"], ["py", "src", "main.py", "Python"], ["c", "src", "main.c, main.cpp", "C and C++"], ["rs", "src", "main.rs", "Rust"]] },
  { head: "Compiled", boxes: [["iecf", "file", "iecf.wasm", "to C", 0], ["mpy", "file", "mpy-cross.wasm", "to bytecode, with the VM's C", 1], ["rustc", "file", "rustc.wasm", "to a library", 3]] },
  { head: "Compiled and linked", boxes: [["cc", "file", "cc.wasm", undefined, 2]] },
  { head: "Python, debug builds", boxes: [["opt", "file", "wasm-opt.wasm", undefined, 1]] },
  { head: "The program", boxes: [["out", "end", "program.wasm", undefined, 2]] },
  { head: "Machine code", boxes: [["wamrc", "file", "wamrc.wasm", undefined, 2]] },
  { boxes: [["aot", "end", "program.aot", "ESP32-S3, STM32F7, Pico", 2]] },
], [["st", "iecf"], ["py", "mpy"], ["c", "cc"], ["rs", "rustc"], ["iecf", "cc"], ["mpy", "cc"], ["rustc", "cc"], ["cc", "opt"], ["cc", "out"], ["opt", "out"], ["out", "wamrc"], ["wamrc", "aot"]], { gap: 40 });

draw("release", "How a tool is released", "Nothing is compiled twice: what a pull request built and tested is what merging it publishes.", [
  { boxes: [["pr", "src", "A pull request", "opened, changed or merged", 1]] },
  { boxes: [["there", "step", "Is this release", "published already?", 1]] },
  { boxes: [["stop", "end", "Stop", "nothing to do", 0], ["same", "step", "Has a run built and", "tested the same?", 1]] },
  { boxes: [["make", "step", "Compile, pack,", "run the tool test", 1], ["take", "step", "Take that run's files", undefined, 2]] },
  { boxes: [["bad", "end", "Nothing published", "the test fails", 0], ["merged", "file", "the tag and the release", "it passes, and is merged", 1], ["not", "file", "files kept 90 days", "it passes, not merged yet", 2]] },
], [["pr", "there"], ["there", "stop", "yes"], ["there", "same", "no"], ["same", "take", "yes"], ["same", "make", "no"], ["make", "bad"], ["make", "merged"], ["make", "not"], ["take", "merged", "", 0.25]], { gap: 54 });

/** A tool's part: its sources, its script, the files, the test. */
const part = (file, title, under, sources, [script, does], files, [test, compares], release) =>
  draw(file, title, `${under} Released, when its test passes, as ${release}.`, [
    { head: "Source", boxes: spread(sources, Math.max(sources.length, files.length)) },
    { head: "Built by", boxes: [["s", "step", script, does, (Math.max(sources.length, files.length) - 1) / 2]] },
    { head: "Files", boxes: spread(files, Math.max(sources.length, files.length)) },
    { head: "The tool test", boxes: [["t", "step", test, compares, (Math.max(sources.length, files.length) - 1) / 2]] },
  ], [...sources.map(([id]) => [id, "s"]), ...files.flatMap(([id]) => [["s", id], [id, "t"]])]);
const spread = (boxes, rows) => boxes.map((b, i) => [b[0], b[1], b[2], b[3], i + (rows - boxes.length) / 2]);

part("iecf", "iecf's part", "The compiler and the checker, from one source.",
  [["a", "src", "sources/iecf", "at a release"], ["b", "src", "Rust", "rust-toolchain.toml's"]], ["iecf/build.sh"],
  [["f", "file", "iecf.wasm", "compiler: Structured Text to C"], ["g", "file", "iecf-check.wasm", "checker: errors as one types"]],
  ["test/iecf.mjs, iecf-check.mjs", "the same C as iecf's own release"], "iecf-v<version>-wasm-build<n>");

part("micropython", "MicroPython's part", "All from one commit: the VM must fit the bytecode.",
  [["a", "src", "sources/micropython", "at a release"], ["b", "src", "wasi-sdk", "clang and the C library"]], ["micropython/build.sh"],
  [["f", "file", "mpy-cross.wasm", "compiler (-legacy: older browsers)"], ["g", "file", "micropython-check.wasm", "checker: errors as one types"], ["h", "file", "micropython-vm.tar", "the VM, which stays C"]],
  ["test/micropython.mjs", "as the native one; the VM runs it"], "micropython-v<version>-wasm-build<n>");

part("wasm-opt", "wasm-opt's part", "Binaryen's command, whole. A page and a server run the same file.",
  [["a", "src", "sources/binaryen", "at a release"], ["b", "src", "wasi-sdk", "clang and the C++ library"], ["c", "src", "our LLVM fork's sources", "the C++ exceptions' code"]], ["wasm-opt/build.sh"],
  [["f", "file", "wasm-opt.wasm", "server, and browsers"], ["g", "file", "wasm-opt-legacy.wasm", "older browsers"]],
  ["test/wasm-opt.mjs", "the same bytes as Binaryen's release"], "wasm-opt-v<version>-wasm-build<n>");

part("cc", "cc's part", "One compiler and one checker for C and C++.",
  [["a", "llvm", "LLVM's libraries", "archive 1 of their release"], ["b", "src", "wasi-sdk", "clang, the C and C++ libraries"]], ["clang/build.sh"],
  [["f", "file", "cc.wasm", "compiler and linker: clang, lld"], ["g", "file", "cc-check.wasm", "checker: clang's front end"], ["h", "file", "sysroot.tar, sysroot.pack", "headers and libraries: all; a build's"]],
  ["test/cc.mjs", "same bytes, same errors as LLVM's release"], "cc-v<version>-wasm-build<n>");

part("rustc", "rustc's part", "The compiler and the checker, each with its libraries. The checker makes no code: it has no LLVM.",
  [["a", "src", "sources/rust", "at a release"], ["b", "llvm", "LLVM's libraries", "archive 2, with threads"], ["c", "src", "Rust's own release", "the same version, compiles it"]], ["rust/build.sh"],
  [["f", "file", "rustc.wasm", "compiler"], ["g", "file", "rust.pack", "the libraries a program links"], ["h", "file", "rustc-check.wasm", "checker: errors as one types"], ["i", "file", "rust-check.pack", "the checker's library"]],
  ["test/rustc.mjs, rustc-check.mjs", "same object, same errors as Rust's release"], "rustc-v<version>-wasm-build<n>");

draw("wamrc", "wamrc's part", "No other build of our WAMR to compare with, so the test has a Linux one made. Released as wamrc-v<version>-wasm-build<n>.", [
  { head: "Source", boxes: [["l1", "llvm", "LLVM's libraries", "archive 1, WebAssembly"], ["w", "src", "WAMR, our fork", "sources/wasm-micro-runtime"], ["l3", "llvm", "LLVM's libraries", "archive 3, Linux"]] },
  { head: "Built by", boxes: [["b", "step", "wamrc/build.sh", undefined, 0.5], ["l", "step", "wamrc/linux.sh", undefined, 1.5]] },
  { head: "Files", boxes: [["f", "file", "wamrc.wasm", ".wasm to machine code", 0.5], ["n", "end", "a Linux wamrc", "for the test only", 1.5]] },
  { head: "The tool test", boxes: [["t", "step", "test/wamrc.mjs", "both make the same machine code", 1]] },
], [["l1", "b", "", 0.65], ["w", "b", "", 0.3], ["w", "l", "", 0.3], ["l3", "l", "", 0.65], ["b", "f"], ["l", "n"], ["f", "t"], ["n", "t"]]);

draw("llvm", "LLVM's part", "Libraries, not programs: compiled once a release, three ways side by side. Only the builds here download them.", [
  { head: "Source", boxes: [["f", "src", "LLVM, our fork", "with the ESP32's part", 1], ["s", "src", "wasi-sdk", "clang and the C++ library", 2]] },
  { head: "Built by", boxes: [["b", "step", "llvm/build.sh", "tested by test/llvm.mjs", 1.5]] },
  { head: "One release, three archives", boxes: [["a1", "llvm", "1: WebAssembly", "clang, lld, all processors", 1], ["a2", "llvm", "2: WebAssembly, threads", "LLVM, for Rust", 3], ["a3", "llvm", "3: Linux", "by the system's compiler", 4]] },
  { head: "Linked from it", boxes: [["cc", "file", "cc.wasm", "compiles C and C++", 0], ["ck", "file", "cc-check.wasm", "checks C and C++", 1], ["wa", "file", "wamrc.wasm", ".wasm to machine code", 2], ["ru", "file", "rustc.wasm", "compiles Rust", 3], ["li", "end", "a Linux wamrc", "for wamrc's test", 4]] },
], [["f", "b"], ["s", "b"], ["b", "a1"], ["b", "a2"], ["b", "a3"], ["a1", "cc"], ["a1", "ck"], ["a1", "wa"], ["a2", "ru"], ["a3", "li"]]);

draw("cc-inside", "Inside cc.wasm", "cc -O2 main.c -o main.wasm: what clang would start as other programs runs in the same process.", [
  { head: "It reads, at /cc", boxes: [["h", "src", "/cc/lib/clang, /cc/sysroot/include", "the headers", 0], ["m", "src", "main.c", undefined, 1], ["l", "src", "/cc/sysroot/lib", "the libraries", 2]] },
  { boxes: [["d", "step", "clang's driver", "reads the command line", 1]] },
  { boxes: [["c", "step", "compile", "clang", 1]] },
  { boxes: [["k", "step", "link", "lld", 1]] },
  { boxes: [["o", "file", "main.wasm", undefined, 1]] },
], [["m", "d"], ["d", "c"], ["h", "c"], ["c", "k"], ["l", "k"], ["k", "o"]]);

draw("toolchain-test", "How the toolchain is tested and released", "It compiles no tool: it takes their releases, all but LLVM's, which only the tools are linked from.", [
  { head: "Downloaded, hashes checked", boxes: [["r", "file", "the tools' releases", undefined, 1.5]] },
  { head: "Put together", boxes: [["b", "step", "build.sh", "into dist/", 1.5]] },
  { head: "The toolchain test (test/toolchain.mjs)", boxes: [["c", "step", "The checkers", "find an error, and none in what is right"], ["p", "step", "Programs in Structured Text, C, Python", "built, run, their results checked"], ["m", "step", "Their machine code", "for each controller"], ["u", "step", "A Rust program", "linked by cc, run, and checked"]] },
  { head: "When all pass, and VERSION is new", boxes: [["o", "file", "toolchain-v<version>", undefined, 1.5]] },
], [["r", "b"], ["b", "c"], ["b", "p"], ["b", "m"], ["b", "u"], ["c", "o"], ["p", "o"], ["m", "o"], ["u", "o"]]);

draw("llvm-fork", "One LLVM under three tools", "The source is released in the fork, by a tag; the compiled libraries are released here, once for all.", [
  { head: "The fork is", boxes: [["s", "src", "LLVM's release"], ["e", "src", "Espressif's part", "for the ESP32-S3"], ["o", "src", "our fixes"]] },
  { head: "In the fork: the source", boxes: [["t", "llvm", "llvmorg-22.1.8-wasmplc.1", "a tag", 1]] },
  { head: "Here: compiled", boxes: [["c", "llvm", "llvm-v22.1.8-wasmplc.1-wasm-build1", "three archives of libraries", 1]] },
  { head: "Linked from it", boxes: [["w", "file", "wamrc", ".wasm to machine code"], ["r", "file", "rustc", "Rust"], ["k", "file", "cc", "C and C++, and their checker"]] },
], [["s", "t"], ["e", "t"], ["o", "t"], ["t", "c"], ["c", "w"], ["c", "r"], ["c", "k"]]);
