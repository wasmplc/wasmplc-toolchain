#!/bin/sh
# One tool's files as its release here has them (RELEASES.md): packed with a
# manifest that names each by its hash, and the licences.
#
#   tools/package-part.sh <part> <version> <out> <file>...
#
# <part> is its submodule's name in sources/. Writes <out>/<part>-<version>.tar.gz
# and <out>/SHA256SUMS. The same files give the same archive.
set -e
part=${1:?usage: tools/package-part.sh <part> <version> <out> <file>...}
version=${2:?a version}
out=$(mkdir -p "${3:?a folder}" && cd "$3" && pwd)
shift 3
[ $# -gt 0 ] || { echo "package-part: no files" >&2; exit 1; }
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
source=$TOOLCHAIN/sources/$part
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
name=$part-$version
mkdir -p "$work/$name/licenses"
for f in "$@"; do
  # A file that names a folder of the machine that built it is not given out.
  for folder in "$TOOLCHAIN" "$HOME"; do
    ! grep -qaF "$folder/" "$f" || { echo "package-part: $f has the path $folder in it" >&2; exit 1; }
  done
  cp "$f" "$work/$name/"
done
cp "$TOOLCHAIN/LICENSE-APACHE" "$TOOLCHAIN/LICENSE-MIT" "$work/$name/"
for f in "$source"/LICENSE* "$source"/COPYING*; do
  [ ! -f "$f" ] || cp "$f" "$work/$name/licenses/$part-$(basename "$f")"
done
# Rust's own library is in every file rustc makes.
cp "$(cd "$TOOLCHAIN" && rustc --print sysroot)/share/doc/rust/COPYRIGHT-library.html" "$work/$name/licenses/rust-COPYRIGHT-library.html"
node -e '
  const { readFileSync, writeFileSync } = require("fs");
  const { basename, join } = require("path");
  const [folder, name, version, source, commit, toolchain, ...files] = process.argv.slice(1);
  const of = (f) => {
    const bytes = readFileSync(f);
    return { size: bytes.length, sha256: require("crypto").createHash("sha256").update(bytes).digest("hex") };
  };
  writeFileSync(join(folder, "manifest.json"), JSON.stringify({ name, version, source, commit, "wasmplc-toolchain": toolchain,
    files: Object.fromEntries(files.map((f) => [basename(f), of(f)])) }, null, 2) + "\n");
' "$work/$name" "$part" "$version" "$(git -C "$TOOLCHAIN" config -f .gitmodules "submodule.$part.url")" \
  "$(git -C "$source" rev-parse HEAD)" "$(git -C "$TOOLCHAIN" rev-parse HEAD)" "$@"
chmod -R u=rwX,go=rX "$work/$name"
tar -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$(git -C "$source" log -1 --format=%ct)" -cf - "$name" \
  | gzip -9n > "$out/$name.tar.gz"
(cd "$out" && sha256sum "$name.tar.gz" > SHA256SUMS)
ls -l "$out/$name.tar.gz"
