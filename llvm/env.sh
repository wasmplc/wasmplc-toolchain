# Where the one LLVM and wasi-sdk are. Sourced, with TOOLCHAIN set to this
# repository's folder:
#   LLVM   the folder of the pinned LLVM: src/, host/ (table generators and
#          llvm-config, for this machine), wasm/, threads/
#   SDK    wasi-sdk, whose clang compiles LLVM and links every compiler
# One language for every build: the order `ls` names LLVM's libraries in is the
# order they are linked in, and it is another in another language.
export LC_ALL=C.UTF-8
LLVM_REVISION=$("${TOOLCHAIN:?}/tools/source.sh" --pin llvm-project)
LLVM=$TOOLCHAIN/llvm/build/$(echo "$LLVM_REVISION" | cut -c1-12)
# wasi-sdk's release and its archive's SHA-256: pinned here.
SDK_VERSION=29.0
SDK_SHA256=87d1d1a2879d139cdc624b968efad3d4a97b8078cdff95e63ac88ecafd1a0171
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
