// A pack: many files in one, for a page to put in its file system at once. The
// layout:
//   "WPK1"  u32 n (little-endian)  n bytes of JSON: [[path, size], ...]
//   the files' bytes, one after another, in the index's order
//
//   node tools/pack.mjs <out.pack> <dir in the pack>=<directory on disk> ...
//   node tools/pack.mjs <out.pack> --sysroot <clang/sysroot.mjs's folder> <headers.inc>
//
// --sysroot: cc's headers and libraries, at /cc, with the C++ headers of
// headers.inc (clang/gen.mjs: the checker's standard headers and all they
// include), so C++ compiles with exactly the headers the checker knows.
import { readFileSync, readdirSync, statSync, writeFileSync, realpathSync } from "node:fs";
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

/** The files of a pack, by their paths. */
export function unpack(bytes) {
  const n = bytes.readUInt32LE(4);
  let at = 8 + n;
  const files = {};
  for (const [path, size] of JSON.parse(bytes.toString("utf8", 8, at))) files[path] = bytes.subarray(at, (at += size));
  return files;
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

// Run as a command (by any path to this file, a link too), not imported.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [out, ...rest] = process.argv.slice(2);
  let files;
  if (rest[0] === "--sysroot") files = sysroot(rest[1], rest[2]);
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
