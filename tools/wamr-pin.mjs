// WAMR's pin: wasmplc-core's (deps.txt), where every runtime takes it from.
// The wamrc built here compiles for those runtimes, so it is that WAMR and
// no other - pins.json named a WAMR of its own until 2026-12-26, and the two
// had parted (.9 here, .10 in core).
//
//   node tools/wamr-pin.mjs tag|revision      prints it
//   CORE_DIR   the wasmplc-core checkout (default ../wasmplc-core)
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export function wamrPin() {
  const core = process.env.CORE_DIR || new URL("../../wasmplc-core", import.meta.url).pathname;
  const line = readFileSync(join(core, "deps.txt"), "utf8").split("\n").find((l) => /^wamr\s/.test(l));
  if (!line) throw new Error(`${core}/deps.txt pins no wamr`);
  const [, tag, revision] = line.trim().split(/\s+/);
  return { tag, revision };
}

// Run as a command (by any path to this file, a link too), not imported.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(wamrPin()[process.argv[2] ?? "tag"]);
