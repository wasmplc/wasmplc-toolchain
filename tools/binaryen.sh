#!/bin/sh
# Binaryen's library for the browser, binaryen.js: the npm package's index.js
# (tools/npm.sh), of the version the native build's wasm-opt is, or a program
# differs. One file with its WebAssembly inside, made by Binaryen's own
# release; taken as it is, not built here: Binaryen needs C++ exceptions,
# which wasi-sdk's libraries do not have.
#
#   tools/binaryen.sh <out.js>
set -e
cp "$("$(dirname "$0")/npm.sh")/index.js" "$1"
