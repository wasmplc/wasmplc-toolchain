#!/bin/sh
# MicroPython's VM, the C that wasmplc-build compiles into a program with
# Python: of MicroPython's release here, so it is always mpy-cross's version.
# Puts it in wasmplc-build/mpy/, where wasmplc-build looks for it (not in git).
#
#   tools/vm.sh
set -e
cd "$(dirname "$0")/.."
R=target/releases/micropython
tools/get-release.sh micropython "$R"
new=$(mktemp -d wasmplc-build/mpy/build-embed.XXXXXX)
trap 'rm -rf "$new"' EXIT
tar -xf "$R/micropython-vm.tar" -C "$new"
# Its generated tables are of the settings it was generated with.
for settings in mpconfigport.h debug/mpconfigport.h; do
  cmp -s "$new/$settings" "wasmplc-build/mpy/$settings" || {
    echo "vm: wasmplc-build/mpy/$settings is not the one MicroPython's release was made with: it needs another build of it (BUILD in .github/workflows/micropython.yml)" >&2
    exit 1
  }
done
for tree in micropython_embed debug/micropython_embed; do
  rm -rf "wasmplc-build/mpy/$tree"
  mv "$new/$tree" "wasmplc-build/mpy/$tree"
done
