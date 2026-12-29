#!/bin/sh
# MicroPython's checker: MicroPython's own compiler (the parser and
# compiler of mpy-cross, sources/micropython) built to WebAssembly
# as a checker only. It compiles one file exactly as the build's mpy-cross
# does and writes nothing: exit 0 when it compiles, 1 with MicroPython's
# error (file, line, message) on stderr.
#
#   micropython/build.sh OUT     -> OUT/micropython-check.wasm,
#                                   OUT/identity.json,
#                                   OUT/mpy-cross.wasm (the whole mpy-cross,
#                                   for the build in the browser and on the
#                                   server, exnref),
#                                   OUT/mpy-cross-legacy.wasm (the same, in
#                                   the legacy exception form, for a browser
#                                   without exnref),
#                                   OUT/native/mpy-cross (the build's tool,
#                                   for the tests), and
#                                   OUT/vm.tar (the VM's C, for programs)
#
# The VM is made here too, from the same commit: a program's bytecode is
# mpy-cross's and the VM that runs it is compiled into the program, so the two
# are one release and cannot be of two versions. It is C, generated with this
# folder's configuration (vm/mpconfigport.h, and vm/debug/'s
# for the debugger); cc compiles it.
#
# The compiler is wasi-sdk's clang (tools/wasi-sdk.sh).
#
# Left out of mpy-cross, as no program built here runs native code: the native-code emitters (x64, x86, ARM, Xtensa, RISC-V, for
# @micropython.native and @micropython.viper, which therefore stay errors)
# and the .mpy writer. Both take 416 KB to 166 KB.
#
# Two choices for a checker that compiles one file per fresh instance:
# - setjmp/longjmp (MicroPython's exceptions) are wasm exceptions, compiled
#   in the LEGACY form (try/catch/delegate), which every browser with
#   exceptions runs - Safari from 15.2, where Wasm 3.0's exnref came only in
#   18.4, and an iPhone on iOS 17 could build nothing (2026-12-24). The
#   checker stays in it. mpy-cross is ALSO made in the exnref form from it,
#   by wasm-opt --emit-exnref: the only form Wasmtime runs (the engineering
#   server), and what a browser that has exnref is
#   given (the Workbench's build.ts asks the browser);
# - the collector never frees (gccollect_wasm.c): a stack scan cannot see
#   pointers held in Wasm locals, and a program that outgrows the heap is a
#   clean MemoryError.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
. "$HERE/../tools/wasm-features.sh"
WASM_OPT="$HERE/../tools/wasm-opt-pinned.sh"
FEATURES="$WASM_FEATURES_GENERIC --enable-exception-handling"
OUT=$(mkdir -p "$1" && cd "$1" && pwd)
CC="$("$HERE/../tools/wasi-sdk.sh")/bin/clang --target=wasm32-wasip1"
MPY_DIR=$("$HERE/../tools/source.sh" micropython)

# The native mpy-cross first, into OUT: its generated headers (qstrs,
# version, root pointers) do not depend on the CPU, and its objects name
# the sources to build.
# The day in its banner is the commit's, not today's (py/makeversionhdr.py
# takes SOURCE_DATE_EPOCH): mpy-cross.wasm says "MicroPython <tag> on <day>",
# and with the day of the build it was another file each day - and so were
# what it compiles, from one commit.
SOURCE_DATE_EPOCH=$(git -C "$MPY_DIR" log -1 --format=%ct)
export SOURCE_DATE_EPOCH
# Its version is the source's own word (py/mpconfig.h), not `git describe`'s:
# without the tags, which a fetch of the pinned commit alone does not bring,
# that is the commit's hash, and the files then said they were MicroPython
# 0fd6c573ea. As many digits of the hash everywhere, for the same reason.
MICROPY_GIT_TAG=v$(sed -n 's/^#define MICROPY_VERSION_\(MAJOR\|MINOR\|MICRO\) //p' "$MPY_DIR/py/mpconfig.h" | paste -sd.)
grep -q '^#define MICROPY_VERSION_PRERELEASE 0' "$MPY_DIR/py/mpconfig.h" || MICROPY_GIT_TAG=$MICROPY_GIT_TAG-preview
MICROPY_GIT_HASH=$(git -C "$MPY_DIR" rev-parse HEAD | cut -c1-9)
export MICROPY_GIT_TAG MICROPY_GIT_HASH
make -s -C "$MPY_DIR/mpy-cross" BUILD="$OUT/native" PROG=mpy-cross -j"$(nproc)" >/dev/null

mkdir -p "$OUT/cfg" "$OUT/obj"
sed -E 's/^#define (MICROPY_EMIT_(X64|X86|THUMB|INLINE_THUMB|ARM|XTENSA|INLINE_XTENSA|XTENSAWIN|RV32|INLINE_RV32|NATIVE_DEBUG)) +\(1\)/#define \1 (0)/' \
  "$MPY_DIR/mpy-cross/mpconfigport.h" > "$OUT/cfg/mpconfigport.h"
grep -q '^#define MICROPY_EMIT_X64 (0)' "$OUT/cfg/mpconfigport.h" || { echo "mpconfigport.h changed: the emitters were not switched off"; exit 1; }

FLAGS="-mexception-handling -Os -mllvm -wasm-enable-sjlj -mllvm -wasm-use-legacy-eh=true"
# --no-wasm-opt: clang runs a wasm-opt it finds on PATH, unasked; the pinned
# one after each link is the only one.
LINK="-mexception-handling -Os --no-wasm-opt -Wl,--strip-all"
LIBS="-lsetjmp -lm"
CFLAGS="$FLAGS -std=gnu99 -DNDEBUG -DMICROPY_PERSISTENT_CODE_SAVE_FILE=1 -fdata-sections -ffunction-sections -Wno-everything
  -I$OUT/cfg -I$MPY_DIR/mpy-cross -I$OUT/native -I$MPY_DIR"
for o in "$OUT"/native/py/*.o; do
  n=$(basename "${o%.o}")
  $CC $CFLAGS -c "$MPY_DIR/py/$n.c" -o "$OUT/obj/$n.o" &
done
wait
$CC $CFLAGS -c "$HERE/check.c" -o "$OUT/obj/check_main.o"
$CC $CFLAGS -c "$HERE/gccollect_wasm.c" -o "$OUT/obj/gccollect_wasm.o"
$CC $LINK "$OUT"/obj/*.o -o "$OUT/micropython-check.wasm" $LIBS
"$WASM_OPT" -Oz $FEATURES "$OUT/micropython-check.wasm" -o "$OUT/micropython-check.wasm"

# The whole mpy-cross, for the build in the browser (js/src/build.js): its
# own main.c and configuration, every emitter and the .mpy writer, with the
# checker's two choices above. WASI is none of the systems mpy-cross
# writes files on by default: MICROPY_PERSISTENT_CODE_SAVE_FILE says it does.
mkdir -p "$OUT/full"
FULL="$FLAGS -std=gnu99 -DNDEBUG -DMICROPY_PERSISTENT_CODE_SAVE_FILE=1 -Wno-everything -I$MPY_DIR/mpy-cross -I$OUT/native -I$MPY_DIR"
for o in "$OUT"/native/py/*.o; do
  n=$(basename "${o%.o}")
  $CC $FULL -c "$MPY_DIR/py/$n.c" -o "$OUT/full/$n.o" &
done
wait
$CC $FULL -c "$MPY_DIR/mpy-cross/main.c" -o "$OUT/full/main.o"
cp "$OUT/obj/gccollect_wasm.o" "$OUT/full/"
$CC $LINK "$OUT"/full/*.o -o "$OUT/mpy-cross-legacy.wasm" $LIBS
"$WASM_OPT" -Oz $FEATURES "$OUT/mpy-cross-legacy.wasm" -o "$OUT/mpy-cross-legacy.wasm"
"$WASM_OPT" $FEATURES --emit-exnref "$OUT/mpy-cross-legacy.wasm" -o "$OUT/mpy-cross.wasm"

# The compiler it is: MicroPython's version, as `mpy-cross --version` gives it,
# and its commit.
printf '{"compiler":"micropython","version":"%s","commit":"%s"}\n' "${MICROPY_GIT_TAG#v}" "$MICROPY_GIT_HASH" > "$OUT/identity.json"
node "$HERE/../tools/identity.mjs" "$OUT/micropython-check.wasm" "$OUT/identity.json" "$OUT/micropython-check.wasm"

# The VM's C, with the configurations it was generated for.
rm -rf "$OUT/vm" "$OUT/vm-build" && mkdir -p "$OUT/vm/debug" "$OUT/vm-build"
MPY=$HERE/vm
make -s -C "$MPY" MPY_DIR="$MPY_DIR" BUILD="$OUT/vm-build/plain" PACKAGE_DIR="$OUT/vm/micropython_embed" >/dev/null
make -s -C "$MPY/debug" MPY_DIR="$MPY_DIR" BUILD="$OUT/vm-build/debug" PACKAGE_DIR="$OUT/vm/debug/micropython_embed" >/dev/null
cp "$MPY/mpconfigport.h" "$OUT/vm/"
cp "$MPY/debug/mpconfigport.h" "$OUT/vm/debug/"
chmod -R u=rwX,go=rX "$OUT/vm"
tar -C "$OUT/vm" --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$SOURCE_DATE_EPOCH" -cf "$OUT/vm.tar" .
