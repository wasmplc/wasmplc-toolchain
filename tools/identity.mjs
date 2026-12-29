// Writes a checker's identity into it: a `checker.identity` custom section
// holding `{compiler, version, commit?}` as JSON, appended to the module.
//   node tools/identity.mjs iecf-check.wasm identity.json out.wasm
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const leb = (n) => {
  const bytes = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    bytes.push(b);
  } while (n);
  return Buffer.from(bytes);
};

export function stamped(module, identity) {
  identity = { ...identity };
  for (const key of Object.keys(identity)) {
    if (!["compiler", "version", "commit"].includes(key)) throw new Error(`identity: unknown field '${key}'`);
  }
  if (!identity.compiler || !identity.version) throw new Error("identity: compiler and version are required");
  if (identity.commit === "" || identity.commit === "unknown") delete identity.commit;
  if (WebAssembly.Module.customSections(new WebAssembly.Module(module), "checker.identity").length) throw new Error("identity: it already has one");
  const name = Buffer.from("checker.identity");
  const payload = Buffer.from(JSON.stringify(identity));
  const body = Buffer.concat([leb(name.length), name, payload]);
  return Buffer.concat([module, Buffer.from([0]), leb(body.length), body]);
}

// Run as a command, not imported.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [input, identityFile, output] = process.argv.slice(2);
  writeFileSync(output, stamped(readFileSync(input), JSON.parse(readFileSync(identityFile, "utf8"))));
}
