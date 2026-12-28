#!/bin/sh
# An archive of llvm/package.sh, unpacked into a folder as llvm/build.sh would
# have left it there. Both archives go into one folder, or one alone.
#
#   llvm/unpack.sh <archive> <folder>
set -e
archive=${1:?usage: llvm/unpack.sh <archive> <folder>}
mkdir -p "${2:?a folder}"
into=$(cd "$2" && pwd -P)
# (the build for Linux is not wasi-sdk's)
SDK=
case $archive in *-linux.tar.gz) ;; *) SDK=$("$(dirname "$0")/../tools/wasi-sdk.sh"); SDK=$(cd "$SDK" && pwd -P) ;; esac
tar -xzf "$archive" -C "$into" --strip-components 1
find "$into" -name '*.cmake' -exec sed -i "s#@LLVM@#$into#g; s#@SDK@#$SDK#g" {} +
