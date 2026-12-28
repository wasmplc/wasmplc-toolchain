// A pack: many files in one, for the build in the browser to put in its file
// system at once (js/src/build.js's addPack). The layout:
//   "WPK1"  u32 n (little-endian)  n bytes of JSON: [[path, size], ...]
//   the files' bytes, one after another, in the index's order
//
//   node tools/pack.mjs <out.pack> <dir in the pack>=<directory on disk> ...
//   node tools/pack.mjs <out.pack> --sysroot <clang/sysroot.mjs's folder> <headers.inc>
//   node tools/pack.mjs <out.pack> --sources <this repository>
//
// --sysroot: cc's headers and libraries, at /cc, with the C++ headers of
// headers.inc (clang/gen.mjs: the checker's standard headers and all they
// include), so C++ compiles with exactly the headers the checker knows.
// --sources: the C wasmplc-build
// compiles beside a program, at /src/wasmplc-toolchain/wasmplc-build and
// /src/wasmplc-toolchain/modkit, the Python debugger's own tree too.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

export function pack(files) {
  const entries = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const index = Buffer.from(JSON.stringify(entries.map(([p, d]) => [p, d.length])));
  const head = Buffer.alloc(8);
  head.write("WPK1", 0, "latin1");
  head.writeUInt32LE(index.length, 4);
  return Buffer.concat([head, index, ...entries.map(([, d]) => Buffer.from(d))]);
}

// Every file under dir, keyed under prefix; skip(relative path) leaves one out.
export function tree(dir, prefix, skip = () => false, into = {}, rel = "") {
  for (const name of readdirSync(dir).sort()) {
    const r = rel ? `${rel}/${name}` : name;
    if (skip(r)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) tree(p, prefix, skip, into, r);
    else into[`${prefix}/${r}`] = readFileSync(p);
  }
  return into;
}

// cc's folder (clang/sysroot.mjs). Of libc++'s headers, only those the C++
// checker has: a build takes what the checker accepts, and no more is
// downloaded. libc++ itself and its headers whole are of cc's release.
function sysroot(dir, headersInc) {
  const kept = new Set([...readFileSync(headersInc, "utf8").matchAll(/^\s*\{"\/([^"]+)"/gm)].map(([, path]) => path));
  const cxx = "cc/sysroot/include/c++/";
  return Object.fromEntries(
    Object.entries(tree(dir, "cc", (r) => /(^|\/)lib(c\+\+|c\+\+abi)\.a$/.test(r))).filter(([path]) => !path.startsWith(cxx) || kept.has(path)),
  );
}

// The MicroPython trees a build compiles are made, not kept in git (`make -C
// wasmplc-toolchain/wasmplc-build/mpy`, and wasmplc-toolchain/wasmplc-build/mpy/debug for the debugger's): one not made
// is a pack that builds no Python, or none for the debugger - which is what
// wasmplc.com served on 2026-12-25 ("MicroPython embed sources not found at
// /src/wasmplc-toolchain/wasmplc-build/mpy/debug/micropython_embed"). Every folder
// with a Makefile under wasmplc-toolchain/wasmplc-build/mpy must have its tree made.
function embedTreesMade(mpy) {
  const missing = [mpy, ...readdirSync(mpy).map((name) => join(mpy, name))]
    .filter((dir) => statSync(dir).isDirectory() && existsSync(join(dir, "Makefile")))
    .filter((dir) => !existsSync(join(dir, "micropython_embed", "py")))
    .map((dir) => `${dir}/micropython_embed (make -C ${dir} MPY_DIR=<the pinned MicroPython>)`);
  if (missing.length) throw new Error(`pack --sources: not made:\n  ${missing.join("\n  ")}`);
}

function sources(repo) {
  const toolchain = join(repo, "wasmplc-build");
  embedTreesMade(join(toolchain, "mpy"));
  const own = {};
  for (const name of readdirSync(toolchain).sort())
    if (/\.[ch]$/.test(name)) own[`src/wasmplc-toolchain/wasmplc-build/${name}`] = readFileSync(join(toolchain, name));
  return {
    ...own,
    ...tree(join(toolchain, "mpy"), "src/wasmplc-toolchain/wasmplc-build/mpy", (r) => /(^|\/)build-embed$/.test(r)),
    ...tree(join(repo, "modkit/libm"), "src/wasmplc-toolchain/modkit/libm"),
    ...tree(join(repo, "modkit/printf"), "src/wasmplc-toolchain/modkit/printf"),
  };
}

// Run as a command (by any path to this file, a link too), not imported.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [out, ...rest] = process.argv.slice(2);
  let files;
  if (rest[0] === "--sysroot") files = sysroot(rest[1], rest[2]);
  else if (rest[0] === "--sources") files = sources(rest[1]);
  else {
    files = {};
    for (const arg of rest) {
      const [at, dir] = arg.split("=");
      tree(dir, at, () => false, files);
    }
  }
  const bytes = pack(files);
  writeFileSync(out, bytes);
  console.log(`${out}: ${Object.keys(files).length} files, ${bytes.length} bytes`);
}
