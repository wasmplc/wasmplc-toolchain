#!/bin/sh
# Binaryen's npm package, at the version and the SHA-512 package-lock.json
# pins: `npm ci`, once per lockfile. Prints the package's folder.
set -e
HERE=$(cd "$(dirname "$0")/.." && pwd)
is_there() { cmp -s "$HERE/package-lock.json" "$HERE/node_modules/.installed"; }
if ! is_there; then
  # (the checker's and cc's wasm-opt passes run side by side)
  exec 9< "$HERE/package-lock.json"; flock 9
  is_there || { npm --prefix "$HERE" ci --silent --ignore-scripts --no-audit --no-fund >&2; cp "$HERE/package-lock.json" "$HERE/node_modules/.installed"; }
fi
echo "$HERE/node_modules/binaryen"
