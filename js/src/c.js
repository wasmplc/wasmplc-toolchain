// C's checker: clang's front end, of the same LLVM as the build's cc
// (clang/check.cpp), for a program without a C library. C++'s is the same file
// (cpp.js). Each check runs in a fresh instance.
//
//   import { checkC } from "@wasmplc/toolchain/c";
//   checkC(module, { "main.c": text, "plc.h": header });   // -> [{ file, line, column, severity, message }]

import { runWasi } from "./wasi.js";

const LINE = /^(.+?):(\d+):(\d+): (fatal error|error|warning): (.*)$/;

/**
 * @param {WebAssembly.Module} module the compiled checker
 * @param {Record<string, string>} files the program's files
 * @param {{ main?: string, options?: string[] }} [how] the file to check
 *   (main.c by default) and compiler options (-D, -I, -std)
 */
export function checkC(module, files, { main = "main.c", options = [] } = {}) {
  const { code, stderr } = runWasi(module, [...options, main], files);
  return diagnosticsFrom(stderr, code, main);
}

/** clang-style `file:line:column: error: message` lines, as clang
 * prints them; a failed run with none becomes one error on the main file. */
export function diagnosticsFrom(stderr, code, main) {
  const diagnostics = [];
  for (const line of stderr.split("\n")) {
    const m = LINE.exec(line);
    if (m) {
      diagnostics.push({ file: m[1], line: Number(m[2]), column: Number(m[3]), severity: m[4] === "warning" ? "warning" : "error", message: m[5] });
    }
  }
  if (code !== 0 && !diagnostics.some((d) => d.severity === "error")) {
    diagnostics.push({ file: main, line: 1, column: 1, severity: "error", message: stderr.trim() || "The checker stopped." });
  }
  return diagnostics;
}
