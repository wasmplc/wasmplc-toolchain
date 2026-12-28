// dist/, from the tools' releases and what build.sh made: each file named by
// its content, and manifest.json, by which a browser (js/src/) and a server
// (wasm-tool/src/named.rs) find them:
//
//   {format: 2,
//    releases: {tool: its release here},
//    checkers: {name: {file, size, sha256, identity}},
//    build: {files: {name: {file, size, sha256}}, identity},
//    rust: {files: {...}, identity}}
//
//   node tools/dist.mjs <releases> <build.sh's files> <out>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { identityOf } from "../js/src/identity.js";
import { stamped } from "./identity.mjs";

const [releases, made, out] = process.argv.slice(2);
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
for (const [name, tool, file, compiler] of [["iecf", "iecf", "iecf.wasm"], ["micropython", "micropython", "micropython.wasm"], ["clang", "cc", "checker.wasm", "clang"]]) {
  let bytes = released(tool, file);
  // (clang's: the version cc says it is, LLVM's own; the commit tells the fork)
  if (!identityOf(new WebAssembly.Module(bytes)))
    bytes = stamped(bytes, { compiler, version: release[tool].version.replace(/-wasmplc\.\d+$/, ""), commit: release[tool].commit.slice(0, 12) });
  checkers[name] = { ...put(name, "wasm", bytes), identity: identityOf(new WebAssembly.Module(bytes)) };
}

const files = {};
for (const name of ["wasmplc-build", "cc", "iecf", "mpy-cross", "mpy-cross-legacy", "wamrc", "wasm-opt", "wasm-opt-legacy"])
  // iecf's compiler beside its checker
  files[name] = put(name === "iecf" ? "iecf-cli" : name, "wasm", readFileSync(join(made, `${name}.wasm`)));
for (const name of ["sysroot", "sources", "objects"]) files[name] = put(name, "pack", readFileSync(join(made, `${name}.pack`)));

const of = (tool) => ({ compiler: tool, version: release[tool].version, commit: release[tool].commit });
const manifest = {
  format: 2,
  releases: Object.fromEntries(TOOLS.map((tool) => [tool, `${tool}-v${release[tool].version}-wasm-build${release[tool].build}`])),
  checkers,
  build: {
    files,
    identity: {
      cc: checkers.clang.identity,
      compiler: checkers.iecf.identity,
      micropython: release.micropython.commit,
      binaryen: release["wasm-opt"].version,
      wamrc: of("wamrc"),
      "wasmplc-toolchain": execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
    },
  },
  rust: {
    files: { rustc: put("rustc", "wasm", released("rustc", "rustc.wasm")), rust: put("rust", "pack", released("rustc", "rust.pack")) },
    identity: { ...of("rustc"), commit: release.rustc.commit.slice(0, 12) },
  },
};
writeFileSync(join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
for (const [name, c] of [...Object.entries(checkers), ...Object.entries(files), ...Object.entries(manifest.rust.files)])
  console.log(name.padEnd(16), String(c.size).padStart(9), "bytes ", c.file);
