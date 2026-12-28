// The folder cc.wasm finds its headers and libraries in (/cc, cc.cpp), as a
// clang installed there has them:
//
//   lib/clang/<version>/include   clang's own headers, of our LLVM fork
//   lib/clang/<version>/lib/...   compiler-rt, wasi-sdk's
//   sysroot/include, sysroot/lib  wasi-libc and libc++, wasi-sdk's
//
//   node clang/sysroot.mjs <LLVM folder> <wasi-sdk folder> <out>
//
// Two things are left out: clang's headers for other processors, GPUs and
// OpenCL, and what links only for more than wasm32-wasip1.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const [llvm, sdk, out] = process.argv.slice(2);
const FOREIGN = /intrin|avx|sse|amx|arm|altivec|htm|hexagon|riscv|sifive|msa|lasx|lsx|loongson|s390|vec|mma|x86|cet|cldemote|keylocker|ppc|cuda|hip|opencl|openmp|nvptx|spir|cpuid|mm3dnow|mm_malloc|amo\.h|ptrauth|module\.modulemap|^llvm_libc|^amdgpu|^gpu|hlsl|zos|yvals|ammintrin|velintrin/;

const define = (name) => new RegExp(`^#define ${name} (\\d+)$`, "m").exec(readFileSync(join(llvm, "wasm/include/llvm/Config/llvm-config.h"), "utf8"))[1];
const major = define("LLVM_VERSION_MAJOR");
rmSync(out, { recursive: true, force: true });

const own = join(out, "lib/clang", major);
mkdirSync(join(own, "include"), { recursive: true });
const headers = join(llvm, "src/clang/lib/Headers");
for (const e of readdirSync(headers, { withFileTypes: true }))
  if (e.isFile() && e.name.endsWith(".h") && !FOREIGN.test(e.name)) cpSync(join(headers, e.name), join(own, "include", e.name));
const [theirs] = readdirSync(join(sdk, "lib/clang"));
const builtins = "wasm32-unknown-wasip1/libclang_rt.builtins.a";
cpSync(join(sdk, "lib/clang", theirs, "lib", builtins), join(own, "lib", builtins));

const from = join(sdk, "share/wasi-sysroot");
const T = "wasm32-wasip1";
// libc++'s headers, in the target's folder there, go where every target looks
// (there, include/c++/v1 is an empty folder that only says the version).
cpSync(join(from, "include", T), join(out, "sysroot/include", T), { recursive: true, filter: (p) => p !== join(from, "include", T, "c++") });
cpSync(join(from, "include", T, "c++"), join(out, "sysroot/include/c++"), { recursive: true });
cpSync(join(from, "lib", T), join(out, "sysroot/lib", T), { recursive: true, filter: (p) => !/\.so$|\/llvm-lto$|\.json$|libc\+\+experimental\.a$/.test(p) });
