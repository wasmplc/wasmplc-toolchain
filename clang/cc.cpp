// clang and lld's WebAssembly linker as one program, built to WebAssembly:
// the C and C++ compiler of every build, in a browser and on a server.
//
//   cc --target=wasm32-wasip1 -O2 -c program.c -o program.o
//   cc --target=wasm32-wasip1 program.c -o program.wasm
//
// The command line is clang's own: clang's driver reads it, and its steps -
// compiles (cc1) and the link (wasm-ld) - run one after another in this
// process, for WebAssembly starts no other. --driver-mode=g++ is clang++.
//
// It finds its headers and libraries where a clang installed at /cc does:
//
//   /cc/lib/clang/<version>   clang's own headers and compiler-rt
//   /cc/sysroot               wasi-libc and libc++ (unless --sysroot is given)
//
// Diagnostics go to stderr, the exit code is the failed step's.
#include "clang/Basic/Diagnostic.h"
#include "clang/Basic/DiagnosticOptions.h"
#include "clang/CodeGen/CodeGenAction.h"
#include "clang/Driver/Compilation.h"
#include "clang/Driver/Driver.h"
#include "clang/Frontend/CompilerInstance.h"
#include "clang/Frontend/CompilerInvocation.h"
#include "clang/Frontend/FrontendActions.h"
#include "clang/Frontend/TextDiagnosticBuffer.h"
#include "clang/Frontend/TextDiagnosticPrinter.h"
#include "lld/Common/Driver.h"
#include "llvm/Support/CommandLine.h"
#include "llvm/Support/Path.h"
#include "llvm/Support/TargetSelect.h"
#include "llvm/Support/VirtualFileSystem.h"
#include "llvm/Support/raw_ostream.h"

#include <cstdlib>
#include <cstring>
#include <memory>
#include <vector>

LLD_HAS_DRIVER(wasm)

using namespace clang;

namespace {

const char *const PROGRAM = "/cc/bin/clang";
const char *const SYSROOT = "--sysroot=/cc/sysroot";

std::unique_ptr<FrontendAction> actionFor(const FrontendOptions &options) {
  switch (options.ProgramAction) {
  case frontend::EmitObj: return std::make_unique<EmitObjAction>();
  case frontend::EmitAssembly: return std::make_unique<EmitAssemblyAction>();
  case frontend::EmitLLVM: return std::make_unique<EmitLLVMAction>();
  case frontend::EmitBC: return std::make_unique<EmitBCAction>();
  case frontend::ParseSyntaxOnly: return std::make_unique<SyntaxOnlyAction>();
  case frontend::PrintPreprocessedInput: return std::make_unique<PrintPreprocessedAction>();
  case frontend::RunPreprocessorOnly: return std::make_unique<PreprocessOnlyAction>();
  case frontend::GeneratePCH: return std::make_unique<GeneratePCHAction>();
  default: return nullptr;
  }
}

// One compile: clang's cc1, with the driver's arguments for it.
int compile(llvm::ArrayRef<const char *> args) {
  DiagnosticOptions argOpts;
  auto *argDiags = new TextDiagnosticBuffer;
  DiagnosticsEngine diags(DiagnosticIDs::create(), argOpts, argDiags);
  auto invocation = std::make_shared<CompilerInvocation>();
  bool ok = CompilerInvocation::CreateFromArgs(*invocation, args, diags, PROGRAM);

  CompilerInstance clang(std::move(invocation));
  clang.createVirtualFileSystem(llvm::vfs::getRealFileSystem(), argDiags);
  clang.createDiagnostics();
  argDiags->FlushDiagnostics(clang.getDiagnostics());
  if (!ok) {
    clang.getDiagnosticClient().finish();
    return 1;
  }
  // -mllvm's options, as cc1 itself gives them to LLVM: this compile's only.
  llvm::cl::ResetAllOptionOccurrences();
  if (!clang.getFrontendOpts().LLVMArgs.empty()) {
    std::vector<const char *> llvmArgs{"clang (LLVM option parsing)"};
    for (const auto &a : clang.getFrontendOpts().LLVMArgs)
      llvmArgs.push_back(a.c_str());
    llvm::cl::ParseCommandLineOptions(llvmArgs.size(), llvmArgs.data());
  }
  auto action = actionFor(clang.getFrontendOpts());
  if (!action) {
    llvm::errs() << "cc: error: this clang only preprocesses, checks and compiles\n";
    return 1;
  }
  ok = clang.ExecuteAction(*action);
  clang.getDiagnosticClient().finish();
  llvm::errs().flush();
  return ok && !clang.getDiagnostics().hasErrorOccurred() ? 0 : 1;
}

int link(std::vector<const char *> args) {
  args.insert(args.begin(), "wasm-ld");
  bool ok = lld::wasm::link(args, llvm::outs(), llvm::errs(), /*exitEarly=*/false, /*disableOutput=*/false);
  llvm::outs().flush();
  llvm::errs().flush();
  return ok ? 0 : 1;
}

} // namespace

int main(int argc, char **argv) {
  // The objects between a compile and its link go to the folder it is started
  // in: a program built to WebAssembly has no /tmp unless it is given one.
  setenv("TMPDIR", ".", /*overwrite=*/0);
  LLVMInitializeWebAssemblyTargetInfo();
  LLVMInitializeWebAssemblyTarget();
  LLVMInitializeWebAssemblyTargetMC();
  LLVMInitializeWebAssemblyAsmPrinter();
  LLVMInitializeWebAssemblyAsmParser();

  // --no-wasm-opt: clang runs a wasm-opt it finds over what it links, unasked.
  std::vector<const char *> args{PROGRAM, "--start-no-unused-arguments", SYSROOT, "--no-wasm-opt", "--end-no-unused-arguments"};
  args.insert(args.end(), argv + 1, argv + argc);

  DiagnosticOptions options;
  DiagnosticsEngine diags(DiagnosticIDs::create(), options, new TextDiagnosticPrinter(llvm::errs(), options));
  driver::Driver driver(PROGRAM, "wasm32-unknown-wasip1", diags, "clang", llvm::vfs::getRealFileSystem());
  std::unique_ptr<driver::Compilation> compilation(driver.BuildCompilation(args));
  if (!compilation || diags.hasErrorOccurred())
    return 1;
  // Which clang: wasmplc-build asks (modkit/src/wasm_cc.rs).
  if (compilation->getArgs().hasArg(options::OPT__version))
    llvm::outs() << "WasmPLC's LLVM " WASMPLC_LLVM "\n";
  // -### and the like: said, and nothing run.
  if (compilation->getArgs().hasArg(options::OPT__HASH_HASH_HASH)) {
    compilation->getJobs().Print(llvm::errs(), "\n", /*Quote=*/true);
    return 0;
  }

  int code = 0;
  for (const driver::Command &step : compilation->getJobs()) {
    const auto &given = step.getArguments();
    if (!given.empty() && !std::strcmp(given[0], "-cc1"))
      code = compile(llvm::ArrayRef<const char *>(given.begin() + 1, given.end()));
    else if (llvm::sys::path::stem(step.getExecutable()) == "wasm-ld")
      code = link(std::vector<const char *>(given.begin(), given.end()));
    else {
      llvm::errs() << "cc: error: no " << step.getExecutable() << " in this clang\n";
      code = 1;
    }
    if (code)
      break;
  }
  // The objects between a compile and its link.
  compilation->CleanupFileList(compilation->getTempFiles());
  return code;
}
