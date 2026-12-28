// Every checker in dist/ against the compiler its build uses: the same
// identity, and the same verdict on the same text.
//   node test/run.mjs            (after ./build.sh)
//   IECF_BIN   the build's iecf (default sources/iecf/target/release/iecf)
import { readFileSync, existsSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { identityOf, sameCompiler } from "../js/src/identity.js";
import { checkMicroPython } from "../js/src/micropython.js";
import { checkC } from "../js/src/c.js";
import { checkCpp } from "../js/src/cpp.js";
import { runWasi } from "../js/src/wasi.js";

const root = new URL("..", import.meta.url).pathname;
const manifest = JSON.parse(readFileSync(join(root, "dist/manifest.json"), "utf8"));
const micropythonPin = execFileSync(join(root, "tools/source.sh"), ["--pin", "micropython"], { encoding: "utf8" }).trim();
const modules = {};
for (const [name, entry] of Object.entries(manifest.checkers)) {
  modules[name] = new WebAssembly.Module(readFileSync(join(root, "dist", entry.file)));
  assert.deepEqual(identityOf(modules[name]), entry.identity, `${name}: the identity inside is the manifest's`);
}
let failures = 0;
const ok = (what) => console.log(`ok    ${what}`);
const fail = (what) => {
  failures++;
  console.log(`FAIL  ${what}`);
};

// The matching rule.
assert.ok(sameCompiler({ compiler: "clang", version: "0.17.1" }, { compiler: "clang", version: "0.17.1" }));
assert.ok(!sameCompiler({ compiler: "clang", version: "0.17.1" }, { compiler: "clang", version: "0.17.0" }));
assert.ok(!sameCompiler({ compiler: "clang", version: "0.17.1" }, { compiler: "iecf", version: "0.17.1" }));
assert.ok(sameCompiler({ compiler: "iecf", version: "0.0.1", commit: "b82f0f1a1eb6" }, { compiler: "iecf", version: "0.0.1" }));
assert.ok(sameCompiler({ compiler: "m", version: "1", commit: "06bcfd5b7" }, { compiler: "m", version: "1", commit: "06bcfd5b74c6" }));
assert.ok(!sameCompiler({ compiler: "m", version: "1", commit: "06bcfd5b7" }, { compiler: "m", version: "1", commit: "16bcfd5b7" }));
assert.ok(!sameCompiler(null, { compiler: "m", version: "1" }));
ok("matching: version always, commit when both have one, short matches full");

// --- Structured Text: the identity is `iecf --version`'s.
const iecfBin = process.env.IECF_BIN ?? join(root, "sources/iecf/target/release/iecf");
if (existsSync(iecfBin)) {
  const v = execFileSync(iecfBin, ["--version"], { encoding: "utf8" }).trim().split(" ").pop();
  const [version, commit] = v.split("+");
  sameCompiler(identityOf(modules.iecf), { compiler: "iecf", version, commit })
    ? ok(`iecf: identity matches the build's iecf ${v}`)
    : fail(`iecf: identity ${JSON.stringify(identityOf(modules.iecf))} vs the build's ${v}`);
} else {
  console.log(`skip  iecf: no ${iecfBin} to compare the identity with`);
}
const iecfTest = spawnSync(process.execPath, [join(root, "test/iecf.mjs"), join(root, "dist", manifest.checkers.iecf.file)], { encoding: "utf8" });
iecfTest.status === 0 ? ok("iecf: " + iecfTest.stdout.trim()) : fail("iecf: " + iecfTest.stderr);

// --- MicroPython: the build's mpy-cross, at the same commit, gives the
// same verdict and the same error on the same line.
const mpyCross = join(root, "target/checkers/micropython/native/mpy-cross");
const mpyVersion = execFileSync(mpyCross, ["--version"], { encoding: "utf8" }); // MicroPython v1.29.0 on ...
const tag = /MicroPython v(\S+)/.exec(mpyVersion)[1];
const server = { compiler: "micropython", version: tag.replace(/\.g[0-9a-f]+(-dirty)?$/, ""), commit: /MICROPY_GIT_HASH "([0-9a-f]+)/.exec(readFileSync(join(root, "target/checkers/micropython/native/genhdr/mpversion.h"), "utf8"))?.[1] };
sameCompiler(identityOf(modules.micropython), server)
  ? ok(`micropython: identity matches the build's mpy-cross ${tag}`)
  : fail(`micropython: identity ${JSON.stringify(identityOf(modules.micropython))} vs ${JSON.stringify(server)}`);
assert.ok(server.commit && micropythonPin.startsWith(server.commit), "mpy-cross is at the pinned commit");

const py = {
  "good.py": 'IO = {"start": "%IX0.0"}\n\ndef scan(io):\n    io.motor = io.start and not io.stop\n',
  "syntax.py": "def scan(io):\n    x = = 1\n",
  "colon.py": "def scan(io)\n    pass\n",
  "indent.py": "def scan(io):\n    x = 1\n        y = 2\n",
  "return.py": "x = 1\nreturn x\n",
  "break.py": "def scan():\n    break\n",
  "assign.py": "def scan():\n    1 = x\n",
  "nonlocal.py": "def scan():\n    nonlocal q\n",
  "dup.py": "def f(a, a):\n    pass\n",
  "fstring.py": 'def scan():\n    x = f"{1 +}"\n',
  "keyword.py": "def scan():\n    f(a=1, 2)\n",
  "unicode.py": 'name = "ünïcode"\ndef scan():\n    return name\n',
  "big.py": Array.from({ length: 1500 }, (_, i) => `def f${i}(a, b):\n    return a * ${i} + b\n`).join(""),
};
const dir = mkdtempSync(join(tmpdir(), "checkers-"));
for (const [name, text] of Object.entries(py)) {
  writeFileSync(join(dir, "main.py"), text);
  const native = spawnSync(mpyCross, ["-s", "main.py", "-o", join(dir, "main.mpy"), "main.py"], { cwd: dir, encoding: "utf8" });
  const nativeLast = native.status === 0 ? "ok" : native.stderr.trim().split("\n").slice(-2).join(" | ");
  const t = performance.now();
  const d = checkMicroPython(modules.micropython, text);
  const ms = performance.now() - t;
  const wasmLast = d.length === 0 ? "ok" : `File "${d[0].file}", line ${d[0].line} ... ${d[0].message}`;
  const nativeLine = /line (\d+)/.exec(nativeLast)?.[1];
  const same = d.length === 0 ? nativeLast === "ok" : nativeLast.endsWith(d[0].message) && Number(nativeLine) === d[0].line;
  same ? ok(`micropython: ${name.padEnd(12)} ${ms.toFixed(1).padStart(6)} ms  ${wasmLast}`) : fail(`micropython: ${name}: build says ${nativeLast}, checker says ${wasmLast}`);
}
// Native code is left out on purpose (micropython/build.sh): still an error.
for (const deco of ["native", "viper"]) {
  const d = checkMicroPython(modules.micropython, `@micropython.${deco}\ndef scan():\n    pass\n`);
  d.length === 1 && d[0].line === 1 ? ok(`micropython: @micropython.${deco} is an error (${d[0].message})`) : fail(`micropython: @micropython.${deco}`);
}

// --- C and C++: one checker, clang's front end, of the same LLVM as cc. What
// it says is compared with LLVM's own clang in test/cc.mjs.
const cc = new WebAssembly.Module(readFileSync(join(root, "dist", manifest.build.files.cc.file)));
const said = runWasi(cc, ["--version"], {}).stdout;
const clang = { compiler: "clang", version: /^clang version (\S+)/m.exec(said)?.[1], commit: /^WasmPLC's LLVM (\S+)/m.exec(said)?.[1] };
clang.version && clang.commit && sameCompiler(identityOf(modules.clang), clang)
  ? ok(`clang: identity matches the build's cc ${clang.version}`)
  : fail(`clang: identity ${JSON.stringify(identityOf(modules.clang))} vs ${JSON.stringify(clang)}`);
for (const [name, check, good, bad] of [
  ["c", checkC, "#include <stdint.h>\nuint32_t n;\nvoid scan(void) { n++; }\n", "int scan(void) { return nope; }\n"],
  ["cpp", checkCpp, "#include <array>\nstd::array<int, 2> a{1, 2};\nint scan() { return a[0]; }\n", "int scan() { return nope; }\n"],
]) {
  const [none, one] = [good, bad].map((text) => check(modules.clang, { [`main.${name}`]: text }));
  none.length === 0 && one.length === 1 && one[0].line === 1 && /undeclared identifier 'nope'/.test(one[0].message)
    ? ok(`${name}: a good program, and one with an error`)
    : fail(`${name}: ${JSON.stringify([none, one])}`);
}

console.log(failures ? `\n${failures} failed` : "\nall checkers agree with their build compilers");
process.exit(failures ? 1 : 0);
