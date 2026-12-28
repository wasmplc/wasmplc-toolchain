// A small program that links from LLVM as cc and wamrc do (test/llvm.mjs):
//
//   llvm-test program.c program.wasm   clang compiles C, lld links it
//   llvm-test                          one function as assembly for each
//                                      processor, on stdout
//
// With LINUX it is the second alone, for the processors wamrc makes code for.
// With THREADS it is the second alone, for WebAssembly, by several threads at
// once, as rustc generates code.
#include "llvm/AsmParser/Parser.h"
#include "llvm/IR/LegacyPassManager.h"
#include "llvm/IR/Module.h"
#include "llvm/MC/TargetRegistry.h"
#include "llvm/Support/SourceMgr.h"
#include "llvm/Support/TargetSelect.h"
#include "llvm/Support/raw_ostream.h"
#include "llvm/Target/TargetMachine.h"
#include "llvm/Target/TargetOptions.h"
#include <optional>
#include <string>
#include <vector>

static const char *const IR = "define i32 @weighted(i32 %a, i32 %b) {\n"
                              "  %m = mul i32 %a, 1000003\n"
                              "  %s = add i32 %m, %b\n"
                              "  ret i32 %s\n"
                              "}\n";

static std::string assembly(const char *triple, const char *cpu) {
  llvm::LLVMContext context;
  llvm::SMDiagnostic parsed;
  auto module = llvm::parseAssemblyString(IR, parsed, context);
  if (!module)
    return "no module: " + parsed.getMessage().str();
  llvm::Triple t(triple);
  std::string error;
  const llvm::Target *target = llvm::TargetRegistry::lookupTarget(t, error);
  if (!target)
    return "no target: " + error;
  std::unique_ptr<llvm::TargetMachine> machine(target->createTargetMachine(t, cpu, "", llvm::TargetOptions(), std::nullopt));
  module->setTargetTriple(t);
  module->setDataLayout(machine->createDataLayout());
  llvm::SmallString<4096> text;
  llvm::raw_svector_ostream out(text);
  llvm::legacy::PassManager passes;
  if (machine->addPassesToEmitFile(passes, out, nullptr, llvm::CodeGenFileType::AssemblyFile))
    return "no assembly for it";
  passes.run(*module);
  return std::string(text);
}

#ifdef THREADS
#include <thread>

int main() {
  LLVMInitializeWebAssemblyTargetInfo();
  LLVMInitializeWebAssemblyTarget();
  LLVMInitializeWebAssemblyTargetMC();
  LLVMInitializeWebAssemblyAsmPrinter();
  std::vector<std::string> texts(4);
  std::vector<std::thread> threads;
  for (auto &text : texts)
    threads.emplace_back([&text] { text = assembly("wasm32-unknown-unknown", "generic"); });
  for (auto &t : threads)
    t.join();
  for (const auto &text : texts)
    if (text != texts[0]) {
      llvm::errs() << "two threads made different code\n";
      return 1;
    }
  llvm::outs() << "== wasm32\n" << texts[0];
  llvm::outs().flush();
  return 0;
}
#elif defined(LINUX)
int main() {
  llvm::InitializeAllTargetInfos();
  llvm::InitializeAllTargets();
  llvm::InitializeAllTargetMCs();
  llvm::InitializeAllAsmPrinters();
  const char *const processors[][2] = {{"thumbv7em-none-eabihf", "cortex-m7"}, {"thumbv6m-none-eabi", "cortex-m0plus"},
      {"xtensa-none-elf", "esp32s3"}, {"aarch64-unknown-linux-gnu", ""}, {"x86_64-unknown-linux-gnu", ""}};
  for (const auto &p : processors)
    llvm::outs() << "== " << p[0] << "\n" << assembly(p[0], p[1]);
  llvm::outs().flush();
  return 0;
}
#else
#include "clang/Basic/DiagnosticOptions.h"
#include "clang/CodeGen/CodeGenAction.h"
#include "clang/Frontend/CompilerInstance.h"
#include "clang/Frontend/CompilerInvocation.h"
#include "clang/Frontend/TextDiagnosticPrinter.h"
#include "lld/Common/Driver.h"

LLD_HAS_DRIVER(wasm)

static bool compile(const char *source, const char *object) {
  const char *args[] = {"-triple", "wasm32-unknown-unknown", "-emit-obj", "-O2", "-o", object, "-x", "c", source};
  clang::DiagnosticOptions options;
  clang::DiagnosticsEngine diags(clang::DiagnosticIDs::create(), options, new clang::TextDiagnosticPrinter(llvm::errs(), options));
  auto invocation = std::make_shared<clang::CompilerInvocation>();
  if (!clang::CompilerInvocation::CreateFromArgs(*invocation, args, diags, "clang"))
    return false;
  clang::CompilerInstance clang(std::move(invocation));
  clang.createVirtualFileSystem();
  clang.createDiagnostics();
  clang::EmitObjAction action;
  return clang.ExecuteAction(action);
}

int main(int argc, char **argv) {
  // Every processor this LLVM is built for (llvm/build.sh).
  llvm::InitializeAllTargetInfos();
  llvm::InitializeAllTargets();
  llvm::InitializeAllTargetMCs();
  llvm::InitializeAllAsmPrinters();
  llvm::InitializeAllAsmParsers();
  if (argc == 3) {
    const char *link[] = {"wasm-ld", "--no-entry", "--export-all", "program.o", "-o", argv[2]};
    return compile(argv[1], "program.o") && lld::wasm::link(link, llvm::outs(), llvm::errs(), false, false) ? 0 : 1;
  }
  const char *const processors[][2] = {
      {"wasm32-unknown-unknown", "generic"}, {"thumbv7em-none-eabihf", "cortex-m7"}, {"thumbv6m-none-eabi", "cortex-m0plus"},
      {"xtensa-none-elf", "esp32s3"},        {"aarch64-unknown-linux-gnu", ""},      {"x86_64-unknown-linux-gnu", ""}};
  for (const auto &p : processors)
    llvm::outs() << "== " << p[0] << "\n" << assembly(p[0], p[1]);
  llvm::outs().flush();
  return 0;
}
#endif
