#!/bin/sh
# Puts the toolchain together, in dist/: every tool from its release here
# (RELEASES.md), downloaded and checked. It compiles nothing.
#
#   ./build.sh          -> dist/<name>-<hash>.wasm|.pack|.tar, dist/manifest.json
#
# dist/ is THE layout: a browser and an engineering server both take their files
# by the manifest (tools/dist.mjs).
#
# A tool itself is built by its own folder's build.sh, in its own workflow.
set -e
cd "$(dirname "$0")"
R=target/releases
rm -rf dist && mkdir dist

# All at once; one that fails stops the build.
jobs=
for tool in iecf micropython wasm-opt cc wamrc rustc; do
  tools/get-release.sh "$tool" "$R/$tool" & jobs="$jobs $!"
done
for job in $jobs; do wait "$job"; done
node tools/dist.mjs "$R" dist
