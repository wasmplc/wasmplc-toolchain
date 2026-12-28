#!/bin/sh
# The toolchain test (RELEASES.md), whole: what build.sh has put in dist/, the
# released tools and this repository's own code, together. It compiles no tool.
#
#   test/toolchain.sh           after ./build.sh
#
# 1. test/toolchain.mjs: programs in every language, built in a page's kind of
#    engine and as a server builds them, run, and their results checked.
# 2. test/rustc.mjs: a Rust program, linked by cc, and run.
# 3. This repository's own tests, their compilers the released ones. Those of
#    wasmplc-build that need another repository (the Linux runtime's scan
#    engine, the server) run where that is, not here.
set -e
cd "$(dirname "$0")/.."
command -v cargo >/dev/null || PATH=$HOME/.cargo/bin:$PATH
[ -f dist/manifest.json ] || { echo "toolchain test: no dist/ - run ./build.sh first" >&2; exit 1; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
file() { node -p 'const m = JSON.parse(require("fs").readFileSync("dist/manifest.json", "utf8")); ({ ...m.build.files, ...m.rust.files })[process.argv[1]].file' "$1"; }

cargo build --quiet --locked --release -p wasmplc-toolchain --bin wasmplc-build -p wasmplc-wasm-tool --bin wasmplc-wasm-tool
node --no-warnings --experimental-wasm-exnref test/toolchain.mjs dist target/release

CC_WASM=dist/$(file cc) RUST_PACK=dist/$(file rust) node --no-warnings --experimental-wasm-exnref test/rustc.mjs "dist/$(file rustc)" "$(rustc --print sysroot)"

# A server's folder: the compilers are links to the runner.
mkdir "$work/bin"
cp -r dist "$work/toolchain"
cp target/release/wasmplc-build target/release/wasmplc-wasm-tool "$work/bin/"
for tool in cc iecf mpy-cross wasm-opt; do ln -s wasmplc-wasm-tool "$work/bin/$tool"; done
"$work/bin/wasmplc-wasm-tool" --unpack "$work/toolchain/$(file sysroot)"
"$work/bin/wasmplc-wasm-tool" --prepare $("$work/bin/wasmplc-wasm-tool" --compilers "$work/toolchain")
# wamrc as a command. In WebAssembly it has no processor of its own to ask. In a
# folder of its own, for the PATH: the others' has a cc, which is not the one
# Rust links this machine's programs with.
mkdir "$work/path"
cat > "$work/path/wamrc" <<END
#!/bin/sh
case " \$* " in *" --target="*) ;; *) set -- --target=$(uname -m | sed s/aarch64/aarch64v8/) "\$@" ;; esac
exec "$work/bin/wasmplc-wasm-tool" "$work/toolchain/$(file wamrc)" "\$@"
END
chmod +x "$work/path/wamrc"
here=$(for t in $(grep -L 'scan_engine\|scan_run\|server_dir\|repos_dir\|workbench_dir\|project_builds' wasmplc-build/tests/*.rs); do echo "--test $(basename "$t" .rs)"; done)
{
  PATH=$work/path:$PATH WASMPLC_CC=$work/bin/cc WASMPLC_IECF_BIN=$work/bin/iecf WASMPLC_MPY_CROSS=$work/bin/mpy-cross \
    WASMPLC_WASM_OPT=$work/bin/wasm-opt WASMPLC_WAMRC_BIN=$work/path/wamrc \
    sh -c 'cargo test --locked --no-fail-fast -p wasmplc-toolchain --lib "$@" -- --nocapture && cargo test --locked --no-fail-fast -p wasmplc-modkit -p wasmplc-wasm-tool -- --nocapture' tests $here 2>&1
  echo $? > "$work/code"
} | tee "$work/tests" | grep -E '^test |^test result|panicked|^error' || true
[ "$(cat "$work/code")" = 0 ] || { grep -A12 'panicked at' "$work/tests" | tail -60; echo "toolchain test: this repository's own tests failed" >&2; exit 1; }
# A test without its compiler says that it skips, and passes: here all are
# there but matiec, which is GPLv3 and neither built nor shipped here.
if grep -i 'skipped' "$work/tests" | grep -v matiec; then echo "toolchain test: a test had no compiler" >&2; exit 1; fi
echo "the toolchain test passed"
