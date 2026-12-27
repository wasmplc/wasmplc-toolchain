# Where the one LLVM and wasi-sdk are. Sourced, with TOOLCHAIN set to this
# repository's folder:
#   LLVM   the folder of the pinned LLVM: src/, host/ (table generators and
#          llvm-config, for this machine), wasm/, threads/
#   SDK    wasi-sdk, whose clang compiles LLVM and links every compiler
pin() { node -e "console.log(require('${TOOLCHAIN:?}/pins.json')$1)"; }
LLVM=$TOOLCHAIN/llvm/build/$(pin .llvm.revision | cut -c1-12)
SDK_VERSION=$(pin '["wasi-sdk"].version')
SDK=$TOOLCHAIN/llvm/build/sdk/wasi-sdk-$SDK_VERSION-x86_64-linux
SYSROOT=$SDK/share/wasi-sysroot
# What the C++ checker links: clang's front end, no code generator.
CHECKER_LIBS="clangFrontend clangDriver clangParse clangSema clangSerialization clangAST clangAnalysis clangEdit clangLex
  clangBasic clangAPINotes clangSupport LLVMSupport LLVMOption LLVMTargetParser LLVMFrontendOpenMP LLVMCore
  LLVMBitReader LLVMBitstreamReader LLVMProfileData LLVMDemangle LLVMRemarks LLVMMC LLVMFrontendHLSL
  LLVMWindowsDriver LLVMBinaryFormat LLVMTextAPI LLVMObject LLVMMCParser LLVMIRReader LLVMAsmParser
  LLVMFrontendOffloading LLVMFrontendAtomic clangOptions clangAnalysisLifetimeSafety LLVMFrontendDirective
  LLVMFrontendOpenACC clangASTMatchers"
# The processors one compiler generates code for, of those LLVM is built for:
# the others' libraries are not linked, and not_linked.cpp stands in for them.
CC_WITHOUT='ARM\|AArch64\|X86\|Xtensa'
WAMRC_WITHOUT='WebAssembly'
