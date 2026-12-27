#!/bin/sh
# llvm-config for the LLVM built with threads (llvm/build.sh threads), which
# has none of its own: this machine's llvm-config, from the same source,
# copied into a layout whose lib/ is the WebAssembly build's - so it names
# and checks those libraries - with the answers that differ for WASI
# rewritten. rustc_llvm's build script reads it (LLVM_CONFIG).
TOOLCHAIN=$(cd "$(dirname "$0")/.." && pwd)
. "$TOOLCHAIN/llvm/env.sh"
P=$LLVM/llvm-config
if [ ! -x "$P/bin/llvm-config" ]; then
  mkdir -p "$P/bin"
  cp "$LLVM/host/bin/llvm-config" "$P/bin/"
  ln -sfn ../threads/lib "$P/lib"
  ln -sfn ../threads/include "$P/include"
fi
case " $* " in
  *" --host-target "*) echo wasm32-unknown-wasip1-threads ;;
  *" --cxxflags "*)
    "$P/bin/llvm-config" "$@" | sed "s#-I[^ ]*/llvm-config/include#-I$LLVM/src/llvm/include -I$LLVM/threads/include#; s# -D_GNU_SOURCE##; s# -D_GLIBCXX_USE_CXX11_ABI=1##" ;;
  *" --system-libs "*)
    # what cc.wasm links besides LLVM, for WASI's
    "$P/bin/llvm-config" "$@" | sed 's#-lrt -ldl -lm#-lwasi-emulated-mman -ldl#' ;;
  *) exec "$P/bin/llvm-config" "$@" ;;
esac
