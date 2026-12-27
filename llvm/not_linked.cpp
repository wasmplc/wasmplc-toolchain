// LLVM is built once, for every processor cc and wamrc need, and both start
// every processor LLVM was built for. A processor one of them generates no
// code for has nothing to start: these stand in for it, and its libraries
// are left out of the link (env.sh: CC_WITHOUT, WAMRC_WITHOUT) - over 20 MB
// in cc.wasm.
#define NOT_LINKED(P)                                  \
  extern "C" void LLVMInitialize##P##TargetInfo() {}   \
  extern "C" void LLVMInitialize##P##Target() {}       \
  extern "C" void LLVMInitialize##P##TargetMC() {}     \
  extern "C" void LLVMInitialize##P##AsmPrinter() {}   \
  extern "C" void LLVMInitialize##P##AsmParser() {}    \
  extern "C" void LLVMInitialize##P##Disassembler() {}
#ifdef WAMRC
NOT_LINKED(WebAssembly)
#else
NOT_LINKED(ARM)
NOT_LINKED(AArch64)
NOT_LINKED(X86)
NOT_LINKED(Xtensa)
#endif
