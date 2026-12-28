#!/bin/sh
# The toolchain as it is released (RELEASES.md): dist/ as it is, with the
# licences of every tool in it.
#
#   tools/package-toolchain.sh <version> <out>    after ./build.sh
#
# Writes <out>/wasmplc-toolchain-<version>.tar.gz and <out>/SHA256SUMS. The same
# files give the same archive.
set -e
version=${1:?usage: tools/package-toolchain.sh <version> <out>}
out=$(mkdir -p "${2:?a folder}" && cd "$2" && pwd)
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
name=wasmplc-toolchain-$version
mkdir -p "$work/$name/licenses"
cp dist/* LICENSE-APACHE LICENSE-MIT "$work/$name/"
for tool in $(node -p 'Object.keys(JSON.parse(require("fs").readFileSync("dist/manifest.json", "utf8")).releases).join(" ")'); do
  cp -r "target/releases/$tool/licenses" "$work/$name/licenses/$tool"
done
for folder in "$PWD" "$HOME"; do
  ! grep -rlaF "$folder/" "$work/$name" || { echo "package-toolchain: these name folders of this machine" >&2; exit 1; }
done
chmod -R u=rwX,go=rX "$work/$name"
tar -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$(git log -1 --format=%ct)" -cf - "$name" | gzip -9n > "$out/$name.tar.gz"
(cd "$out" && sha256sum "$name.tar.gz" > SHA256SUMS)
ls -l "$out/$name.tar.gz"
