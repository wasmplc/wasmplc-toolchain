// dist/, from the tools' releases: each file named by its content, and
// manifest.json, by which a browser and a server find them:
//
//   {format: 2,
//    releases: {tool: its release here},
//    checkers: {the tool it checks for, <name>-check.wasm: {file, size, sha256, identity}},
//    build: {files: {name: {file, size, sha256}}, identity},
//    rust: {files: {...}, identity}}
//
//   node tools/dist.mjs <releases> <out>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { identityOf } from "../js/src/identity.js";

const [releases, out] = process.argv.slice(2);
const TOOLS = ["cc", "iecf", "micropython", "rustc", "wamrc", "wasm-opt"];
const release = Object.fromEntries(TOOLS.map((tool) => [tool, JSON.parse(readFileSync(join(releases, tool, "manifest.json"), "utf8"))]));

/** The bytes in dist/, under a name that says what they are. */
function put(stem, ending, bytes) {
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const file = `${stem}-${sha256.slice(0, 12)}.${ending}`;
  writeFileSync(join(out, file), bytes);
  return { file, size: bytes.length, sha256 };
}
/** A release's file, which must be the one its manifest names. */
function released(tool, file) {
  const bytes = readFileSync(join(releases, tool, file));
  const { sha256 } = release[tool].files[file];
  if (createHash("sha256").update(bytes).digest("hex") !== sha256) throw new Error(`dist: ${file} is not that of ${tool}'s release`);
  return bytes;
}

const checkers = {};
for (const name of ["iecf", "micropython", "cc", "rustc"]) {
  const bytes = released(name, `${name}-check.wasm`);
  checkers[name] = { ...put(`${name}-check`, "wasm", bytes), identity: identityOf(new WebAssembly.Module(bytes)) };
}

const files = {};
for (const [name, tool, file] of [
  ["cc", "cc", "cc.wasm"],
  ["iecf", "iecf", "iecf.wasm"],
  ["mpy-cross", "micropython", "mpy-cross.wasm"],
  ["mpy-cross-legacy", "micropython", "mpy-cross-legacy.wasm"],
  ["wamrc", "wamrc", "wamrc.wasm"],
  ["wasm-opt", "wasm-opt", "wasm-opt.wasm"],
  ["wasm-opt-legacy", "wasm-opt", "wasm-opt-legacy.wasm"],
  ["sysroot", "cc", "sysroot.pack"],
  ["micropython-vm", "micropython", "micropython-vm.tar"],
]) {
  const [stem, ending] = file.split(".");
  files[name] = put(stem, ending, released(tool, file));
}

const of = (tool) => ({ compiler: tool, version: release[tool].version, commit: release[tool].commit });
const manifest = {
  format: 2,
  releases: Object.fromEntries(TOOLS.map((tool) => [tool, `${tool}-v${release[tool].version}-wasm-build${release[tool].build}`])),
  checkers,
  build: {
    files,
    identity: {
      cc: checkers.cc.identity,
      compiler: checkers.iecf.identity,
      micropython: release.micropython.commit,
      binaryen: release["wasm-opt"].version,
      wamrc: of("wamrc"),
      "wasmplc-toolchain": execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    },
  },
  rust: {
    files: {
      rustc: put("rustc", "wasm", released("rustc", "rustc.wasm")),
      rust: put("rust", "pack", released("rustc", "rust.pack")),
      // the library of the checker, rustc-check
      "rust-check": put("rust-check", "pack", released("rustc", "rust-check.pack")),
    },
    identity: { ...of("rustc"), commit: release.rustc.commit.slice(0, 12) },
  },
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
for (const [name, c] of [...Object.entries(checkers).map(([n, c]) => [`${n}-check`, c]), ...Object.entries(files), ...Object.entries(manifest.rust.files)])
  console.log(name.padEnd(16), String(c.size).padStart(9), "bytes ", c.file);
