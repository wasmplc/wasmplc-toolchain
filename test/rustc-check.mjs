// rustc-check.wasm (rust/build.sh) checking programs, as in a browser: run by
// runWasiThreads (js/src/wasi.js), with its own library at "/".
//
//   node test/rustc-check.mjs <folder> <native sysroot>
//
// <folder>: rust/build.sh's, with rustc-check.wasm and rust-check.pack;
// <native sysroot>: the installed Rust of rust-toolchain.toml's release. Each
// program must get the errors and warnings that Rust's own release gives when
// it BUILDS it: the same words, codes and places.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { identityOf } from "../js/src/identity.js";
import { newFs, runWasiThreads } from "../js/src/wasi.js";
import { unpack } from "../tools/pack.mjs";

const [folder, nativeSysroot] = process.argv.slice(2);
const rustc = readFileSync(join(folder, "rustc-check.wasm"));
const sysroot = unpack(readFileSync(join(folder, "rust-check.pack")));

const HEAD = "#![no_std]\n#[panic_handler]\nfn panic(_: &core::panic::PanicInfo) -> ! { loop {} }\n";
const fn = (body) => `#[unsafe(no_mangle)]\npub extern "C" fn scan() {\n    ${body}\n}\n`;
const PROGRAMS = {
  "a right one": fn("for i in (0..10).rev().step_by(2) { if i > 3 { break } } let _ = [3, 1].iter().max();"),
  "a core::arch one": fn("let _ = core::arch::wasm32::memory_size(0);"),
  "a wrong type": fn('let _x: u8 = "x";'),
  "an unknown name": fn("nothing();"),
  "a syntax error": fn("let x = ;"),
  "a borrow": fn("let mut v = [1, 2]; let a = &v; v[0] = 3; let _ = a[0];"),
  "a moved value": `struct P;\n${fn("let p = P; drop(p); drop(p);")}`,
  "an index out of range": fn("let v = [1, 2]; let _ = v[5];"),
  "an overflow": fn("let _x: u8 = 255 + 1;"),
  "a division by zero": fn("let _ = 1 / 0;"),
  "a constant that overflows": `const N: usize = 1 - 2;\n${fn("let _ = [0u8; N];")}`,
  "an unused variable": fn("let mut x = 1;"),
  "std, which there is not": `use std::vec::Vec;\n${fn("")}`,
  "a method core has not": fn("let _ = 1.5f32.sin_cos_tan();"),
};
const ARGS = ["--target", "wasm32-unknown-unknown", "--crate-type", "lib", "--edition=2024", "--error-format=json", "-Ctarget-cpu=mvp",
  "-Ctarget-feature=+bulk-memory,+sign-ext,+mutable-globals,+nontrapping-fptoint,+multivalue"];

let failed = false;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `  ${detail}` : ""}`);
  failed ||= !ok;
};
/** What each message says and where; not the last ones, which count the others. */
const said = (stderr) => stderr.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l))
  .filter((m) => m.spans.length)
  .map((m) => [m.level, m.code?.code, m.message, ...m.spans.map((s) => `${s.file_name}:${s.line_start}:${s.column_start}-${s.line_end}:${s.column_end} ${s.label ?? ""}`)].join(" | "));

const identity = identityOf(new WebAssembly.Module(rustc));
const native = execFileSync(join(nativeSysroot, "bin/rustc"), ["-vV"], { encoding: "utf8" });
check("which rustc it is, inside it", identity?.compiler === "rustc" && native.includes(`release: ${identity.version}\n`) && native.includes(`commit-hash: ${identity.commit}`), JSON.stringify(identity));

const work = mkdtempSync(join(tmpdir(), "rustc-check-"));
let errors = 0;
for (const [name, body] of Object.entries(PROGRAMS)) {
  const text = HEAD + body;
  const fs = newFs();
  fs.files.set("program.rs", new TextEncoder().encode(text));
  const t = performance.now();
  const r = await runWasiThreads(rustc, [...ARGS, "--emit=metadata=/program.rmeta", "program.rs"], sysroot, {
    fs,
    root: true,
    name: "/bin/rustc",
    links: { "bin/rustc": "../lib" },
    env: { RUSTC_ICE: "0" },
  });
  const ms = (performance.now() - t).toFixed(0);
  writeFileSync(join(work, "program.rs"), text);
  const n = spawnSync(join(nativeSysroot, "bin/rustc"), [...ARGS, "--emit=obj=program.o", "program.rs"], { cwd: work, encoding: "utf8" });
  const [mine, native] = [said(r.stderr), said(n.stderr)];
  const same = (r.code === 0) === (n.status === 0) && JSON.stringify(mine) === JSON.stringify(native);
  errors += r.code ? 1 : 0;
  check(name, same, same ? `${ms} ms, ${mine[0] ?? "nothing to say"}`
    : `\n  checker, code ${r.code}:\n    ${mine.join("\n    ") || r.stderr.slice(0, 600)}\n  native, code ${n.status}:\n    ${native.join("\n    ") || n.stderr.slice(0, 600)}`);
}
rmSync(work, { recursive: true, force: true });
// (so that two that both fail to start are not taken for the same)
check("wrong programs refused, right ones not", errors === 11, `${errors} refused`);
process.exit(failed ? 1 : 0);
