// iecf's command as WebAssembly against iecf's own release for Linux: the
// same C, the same words and the same exit code, for every test program in
// iecf's repository, in Node and (when it is named) in the server's runner.
//
//   node test/iecf-cli.mjs <iecf-cli.wasm> <native iecf> <iecf's sources> [<wasmplc-wasm-tool>]
//
// Each program is built as its .cycles file says, and once more with no
// extension, which many need: iecf then says what is wrong, and that is
// compared too.
import { closeSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WASI } from "node:wasi";

const [wasm, native, sources, runner] = process.argv.slice(2).map((p) => resolve(p));
if (!sources) {
  console.error("usage: node test/iecf-cli.mjs <iecf-cli.wasm> <native iecf> <iecf's sources> [<wasmplc-wasm-tool>]");
  process.exit(2);
}
const module = new WebAssembly.Module(readFileSync(wasm));
const work = mkdtempSync(join(tmpdir(), "iecf-cli-"));
process.on("exit", () => rmSync(work, { recursive: true, force: true }));

const spawned = (program, args, cwd) => {
  const r = spawnSync(program, args, { cwd, encoding: "utf8" });
  if (r.error) throw r.error;
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
};
const inNode = (args, cwd) => {
  const files = ["stdout", "stderr"].map((name) => join(work, name));
  const [stdout, stderr] = files.map((f) => openSync(f, "w"));
  const wasi = new WASI({ version: "preview1", args: ["iecf", ...args], preopens: { ".": cwd }, stdout, stderr, returnOnExit: true });
  let code;
  try {
    code = wasi.start(new WebAssembly.Instance(module, wasi.getImportObject()));
  } finally {
    closeSync(stdout);
    closeSync(stderr);
  }
  return { code, stdout: readFileSync(files[0], "utf8"), stderr: readFileSync(files[1], "utf8") };
};

const engines = { "native iecf": (args, cwd) => spawned(native, args, cwd), Node: inNode };
if (runner) {
  // Prepared once, as a server's is; beside a copy, so nothing is written
  // next to the file to be published.
  const tool = join(work, "iecf-cli.wasm");
  cpSync(wasm, tool);
  execFileSync(runner, ["--prepare", tool]);
  engines["the server's runner"] = (args, cwd) => spawned(runner, [tool, ...args], cwd);
}

const written = (folder) =>
  !existsSync(folder) ? {} : Object.fromEntries(readdirSync(folder).sort().map((f) => [f, readFileSync(join(folder, f), "latin1")]));

// A program's files and options, as iecf's harness reads them
// (harness/src/main.rs, case_options and case_sources).
const cases = join(sources, "harness/cases");
function options(name) {
  const flags = [];
  const extensions = [];
  for (const line of readFileSync(join(cases, `${name}.cycles`), "utf8").split("\n")) {
    const [word, a, b] = line.split(" #")[0].trim().split(/\s+/);
    if (word === "debug") flags.push("--debug");
    else if (word === "extension") extensions.push("--extension", a);
    else if (word === "dynamic-memory") flags.push("--dynamic-memory", a);
    else if (["gvl", "qualified-gvl", "library", "qualified-library"].includes(word)) flags.push(`--${word}`, `${a}=${b}`);
  }
  const more = existsSync(join(cases, `${name}.d`))
    ? readdirSync(join(cases, `${name}.d`)).filter((f) => f.endsWith(".st")).sort().map((f) => `${name}.d/${f}`)
    : [];
  return { flags, extensions, files: [`${name}.st`, ...more] };
}

const names = readdirSync(cases).filter((f) => f.endsWith(".st")).map((f) => f.slice(0, -3)).sort();
if (names.length === 0) throw new Error(`no test programs in ${cases}`);
let failures = 0;
let built = 0;
let refused = 0;
function compare(what, args, files) {
  const answers = Object.entries(engines).map(([engine, run], i) => {
    const cwd = join(work, `run${i}`);
    rmSync(cwd, { recursive: true, force: true });
    mkdirSync(cwd);
    for (const f of files) cpSync(join(cases, f), join(cwd, f), { recursive: true });
    return [engine, { ...run(args, cwd), written: written(join(cwd, "out")) }];
  });
  const [, expected] = answers[0];
  for (const [engine, answer] of answers.slice(1)) {
    const differs = ["code", "stdout", "stderr"].filter((k) => answer[k] !== expected[k]);
    for (const f of new Set([...Object.keys(expected.written), ...Object.keys(answer.written)]))
      if (expected.written[f] !== answer.written[f]) differs.push(f);
    if (differs.length > 0) {
      failures++;
      console.log(`FAIL  ${what}: ${engine} differs from the native iecf in ${differs.join(", ")}\n${answer.stderr.slice(0, 400)}`);
    }
  }
  return expected;
}

const version = compare("--version", ["--version"], []);
for (const name of names) {
  const { flags, extensions, files } = options(name);
  const all = [`${name}.st`, ...(existsSync(join(cases, `${name}.d`)) ? [`${name}.d`] : [])];
  const own = compare(name, ["build", "-o", "out", ...flags, ...extensions, ...files], all);
  if (own.code !== 0 || Object.keys(own.written).length === 0) {
    failures++;
    console.log(`FAIL  ${name}: the native iecf does not build it\n${(own.stdout + own.stderr).slice(0, 400)}`);
  } else built++;
  if (extensions.length > 0) {
    const without = compare(`${name} with no extension`, ["build", "-o", "out", ...flags, ...files], all);
    if (without.code !== 0) refused++;
  }
}
if (refused === 0) {
  failures++;
  console.log("FAIL  no program was refused: what iecf says of an error was not compared");
}
const where = Object.keys(engines).slice(1).join(" and ");
console.log(`${failures ? "FAIL " : "ok   "} ${version.stdout.trim()}: ${built} programs built and ${refused} refused, compared with the native iecf in ${where}`);
process.exit(failures ? 1 : 0);
