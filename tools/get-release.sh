#!/bin/sh
# A tool's release of this repository, at the tool's pin (RELEASES.md),
# downloaded, checked and unpacked: for a test that needs another tool.
# (LLVM's libraries are llvm/get.sh's.)
#
#   tools/get-release.sh iecf|micropython|wasm-opt|cc <folder>
set -e
tool=${1:?usage: tools/get-release.sh iecf|micropython|wasm-opt|cc <folder>}
into=$(mkdir -p "${2:?a folder}" && cd "$2" && pwd)
cd "$(dirname "$0")/.."
# Its submodule, and how the tool's project names its releases.
case $tool in
  iecf | micropython) submodule=$tool tag='v' ;;
  wasm-opt) submodule=binaryen tag='version_' ;;
  cc) submodule=llvm-project tag='llvmorg-' ;;
  *) echo "get-release: no $tool" >&2; exit 1 ;;
esac
commit=$(tools/source.sh --pin "$submodule")
version=$(git ls-remote --tags "$(git config -f .gitmodules "submodule.$submodule.url")" "$tag*" \
  | sed -n "s|^$commit	refs/tags/$tag\([0-9][0-9a-z.-]*\)\(\^{}\)\?$|\1|p" | head -1)
[ -n "$version" ] || { echo "get-release: sources/$submodule ($commit) is no release of $tool" >&2; exit 1; }
name=$tool-$version-wasm-build$(sed -n 's/^  BUILD: //p' ".github/workflows/$tool.yml")
from=https://github.com/wasmplc/wasmplc-toolchain/releases/download/$tool-v${name#"$tool-"}
echo "$name" >&2
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
curl -sSfL --remote-name-all "$from/$name.tar.gz" "$from/SHA256SUMS"
sha256sum --check --quiet SHA256SUMS
tar -xzf "$name.tar.gz" -C "$into" --strip-components 1
