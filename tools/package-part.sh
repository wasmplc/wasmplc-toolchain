#!/bin/sh
# One tool's files as its release here has them (RELEASES.md): packed with a
# manifest that names each by its hash, and the licences.
#
#   tools/package-part.sh <part> <version> <build> <out> <file>...
#
# <part> is its submodule's name in sources/, or <part>=<submodule> where the
# two differ (wasm-opt=binaryen); <version> the tool's own, <build>
# which build of it this is, from 1. Writes
# <out>/<part>-<version>-wasm-build<build>.tar.gz and <out>/SHA256SUMS. The same files give the same archive.
set -e
part=${1:?usage: tools/package-part.sh <part> <version> <build> <out> <file>...}
version=${2:?a version}
build=${3:?a build number}
out=$(mkdir -p "${4:?a folder}" && cd "$4" && pwd)
shift 4
[ $# -gt 0 ] || { echo "package-part: no files" >&2; exit 1; }
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
submodule=${part#*=}
part=${part%%=*}
source=$TOOLCHAIN/sources/$submodule
# LLVM is a pin with nothing checked out: its licence is with what was built of
# it, or with the release that was unpacked there (llvm/get.sh).
[ "$submodule" != llvm-project ] || source=
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
name=$part-$version-wasm-build$build
mkdir -p "$work/$name/licenses"
for f in "$@"; do
  # A file that names a folder of the machine that built it is not given out.
  for folder in "$TOOLCHAIN" "$HOME"; do
    ! grep -qaF "$folder/" "$f" || {
      echo "package-part: $f names folders of this machine:" >&2
      grep -aoE "$folder/[A-Za-z0-9_./+-]*" "$f" | sort -u | head -20 >&2
      exit 1
    }
  done
  cp "$f" "$work/$name/"
done
cp "$TOOLCHAIN/LICENSE-APACHE" "$TOOLCHAIN/LICENSE-MIT" "$work/$name/"
if [ -n "$source" ]; then
  for f in "$source"/LICENSE* "$source"/COPYING* "$source"/ATTRIBUTIONS*; do
    [ ! -f "$f" ] || cp "$f" "$work/$name/licenses/$part-$(basename "$f")"
  done
  made=$(git -C "$source" log -1 --format=%ct)
else
  made=$(git -C "$TOOLCHAIN" log -1 --format=%ct)
fi
# LLVM is in wamrc and rustc too.
case $submodule in llvm-project | wasm-micro-runtime | rust)
  . "$TOOLCHAIN/llvm/env.sh"
  licence=$LLVM/licenses/llvm-LICENSE.TXT
  [ -f "$licence" ] || licence=$LLVM/src/llvm/LICENSE.TXT
  cp "$licence" "$work/$name/licenses/llvm-LICENSE.TXT" ;;
esac
# The C library is in every file, Rust's own library in those rustc makes.
cp -r "$TOOLCHAIN/tools/licenses/wasi-libc" "$work/$name/licenses/"
[ -z "$source" ] || [ ! -f "$source/Cargo.toml" ] || cp "$(cd "$TOOLCHAIN" && rustc --print sysroot)/share/doc/rust/COPYRIGHT-library.html" "$work/$name/licenses/rust-COPYRIGHT-library.html"
# rustc's own notice names every crate that is in it.
[ "$submodule" != rust ] || cp "$(cd "$TOOLCHAIN" && rustc --print sysroot)/share/doc/rust/COPYRIGHT.html" "$work/$name/licenses/rust-COPYRIGHT.html"
node -e '
  const { readFileSync, writeFileSync } = require("fs");
  const { basename, join } = require("path");
  const [folder, name, version, build, source, commit, toolchain, ...files] = process.argv.slice(1);
  const of = (f) => {
    const bytes = readFileSync(f);
    return { size: bytes.length, sha256: require("crypto").createHash("sha256").update(bytes).digest("hex") };
  };
  writeFileSync(join(folder, "manifest.json"), JSON.stringify({ name, version, build: Number(build), source, commit, "wasmplc-toolchain": toolchain,
    files: Object.fromEntries(files.map((f) => [basename(f), of(f)])) }, null, 2) + "\n");
' "$work/$name" "$part" "$version" "$build" "$(git -C "$TOOLCHAIN" config -f .gitmodules "submodule.$submodule.url")" \
  "$("$TOOLCHAIN/tools/source.sh" --pin "$submodule")" "$(git -C "$TOOLCHAIN" rev-parse HEAD)" "$@"
chmod -R u=rwX,go=rX "$work/$name"
tar -C "$work" --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$made" -cf - "$name" \
  | gzip -9n > "$out/$name.tar.gz"
(cd "$out" && sha256sum "$name.tar.gz" > SHA256SUMS)
ls -l "$out/$name.tar.gz"
