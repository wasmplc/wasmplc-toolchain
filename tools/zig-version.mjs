// The zig every compiler here is built with, and every program compiled
// with: the version the module kit pins (modkit/src/wasm_cc.rs,
// ZIG_VERSION), which wasmplc-build refuses any other than. Read from
// there, so it is written once: pins.json named it again until 2026-12-26,
// when the module kit came to this repository.
//
//   node tools/zig-version.mjs        prints it
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export function zigVersion() {
  const source = readFileSync(new URL("../modkit/src/wasm_cc.rs", import.meta.url), "utf8");
  const said = /^pub const ZIG_VERSION: &str = "(.*)";$/m.exec(source);
  if (!said) throw new Error("modkit/src/wasm_cc.rs names no ZIG_VERSION");
  return said[1];
}

// Run as a command (by any path to this file, a link too), not imported.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(zigVersion());
