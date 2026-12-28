// The checker of C and C++: clang's front end, of the same LLVM as cc
// (cc.cpp), parsing and type-checking one file with the options a build
// compiles it with, and no code generator. Diagnostics go to stderr as
// `file:line:column: error: message`; exit 0 when there is no error, 1
// otherwise, 2 for a wrong call.
//
//   check [-D/-I/-std options] file.c     C: freestanding, no C library
//   check [-D/-I/-std options] file.cpp   C++20, no exceptions, no RTTI
//   check --make-pch out.pch [options] header.h   precompiles a C++ header
//
// The last form is for a program's leading #include <...> lines: kept,
// precompiled, between checks (js/src/cpp.js), a check passes the result
// with -include-pch and parses no standard header again.
//
// The standard headers it carries (headers.txt, headers-c.txt) are built in
// and served from memory under /cc, where cc finds them, so the checker needs
// no files besides the program's own.
#include "clang/Basic/Diagnostic.h"
#include "clang/Basic/DiagnosticOptions.h"
#include "clang/Driver/Compilation.h"
#include "clang/Driver/Driver.h"
#include "clang/Frontend/CompilerInstance.h"
#include "clang/Frontend/CompilerInvocation.h"
#include "clang/Frontend/FrontendActions.h"
#include "clang/Frontend/TextDiagnosticBuffer.h"
#include "clang/Frontend/TextDiagnosticPrinter.h"
#include "llvm/Support/MemoryBuffer.h"
#include "llvm/Support/VirtualFileSystem.h"
#include "llvm/Support/raw_ostream.h"

#include <cstdio>
#include <cstring>
#include <memory>
#include <vector>

using namespace clang;

namespace {

const char *const PROGRAM = "/cc/bin/clang";
const char *const C[] = {"--target=wasm32-unknown-unknown", "-ffreestanding"};
const char *const CXX[] = {"--target=wasm32-wasip1", "-std=c++20", "-fno-exceptions", "-fno-rtti"};

// The built-in headers: a table of {path, offset, size} into one blob, each
// header followed by the NUL the lexer stops at.
struct Header {
  const char *path;
  unsigned offset, size;
};
const Header headers[] = {
#include "headers.inc"
};
const char blob[] = {
#embed "headers.bin"
};

bool ends(const char *s, const char *with) {
  size_t n = std::strlen(s), m = std::strlen(with);
  return n >= m && !std::strcmp(s + n - m, with);
}

} // namespace

int main(int argc, char **argv) {
  if (argc < 2) {
    std::fputs("usage: check [options] file.c|file.cpp\n", stderr);
    return 2;
  }
  bool pch = std::strcmp(argv[1], "--make-pch") == 0;
  if (pch && argc < 4) {
    std::fputs("usage: check --make-pch out.pch [options] header.h\n", stderr);
    return 2;
  }
  const char *file = argv[argc - 1];
  bool c = !pch && ends(file, ".c");

  // The program's files from the real file system (WASI), the headers from
  // memory over it.
  auto memory = llvm::makeIntrusiveRefCnt<llvm::vfs::InMemoryFileSystem>();
  for (const Header &h : headers)
    memory->addFile(h.path, 0, llvm::MemoryBuffer::getMemBuffer(llvm::StringRef(blob + h.offset, h.size), h.path));
  auto files = llvm::makeIntrusiveRefCnt<llvm::vfs::OverlayFileSystem>(llvm::vfs::getRealFileSystem());
  files->pushOverlay(memory);

  // The options as cc's own driver makes them of the command line.
  std::vector<const char *> line{PROGRAM, "--sysroot=/cc/sysroot", "-fsyntax-only", "-fno-caret-diagnostics"};
  if (c)
    line.insert(line.end(), std::begin(C), std::end(C));
  else
    line.insert(line.end(), std::begin(CXX), std::end(CXX));
  line.insert(line.end(), argv + (pch ? 3 : 1), argv + argc - 1);
  line.insert(line.end(), {"-x", pch ? "c++-header" : c ? "c" : "c++", file});
  DiagnosticOptions options;
  DiagnosticsEngine driverDiags(DiagnosticIDs::create(), options, new TextDiagnosticPrinter(llvm::errs(), options));
  driver::Driver driver(PROGRAM, "wasm32-unknown-wasip1", driverDiags, "clang", files);
  driver.setCheckInputsExist(false);
  std::unique_ptr<driver::Compilation> compilation(driver.BuildCompilation(line));
  if (!compilation || driverDiags.hasErrorOccurred() || compilation->getJobs().size() != 1)
    return 2;
  const auto &given = compilation->getJobs().begin()->getArguments();
  std::vector<const char *> args(given.begin() + 1, given.end()); // after -cc1
  if (pch) // (before the input, which comes last)
    args.insert(args.end() - 1, {"-emit-pch", "-o", argv[2]});

  DiagnosticOptions argOpts;
  auto *argDiags = new TextDiagnosticBuffer;
  DiagnosticsEngine diags(DiagnosticIDs::create(), argOpts, argDiags);
  auto invocation = std::make_shared<CompilerInvocation>();
  bool ok = CompilerInvocation::CreateFromArgs(*invocation, args, diags, PROGRAM);

  CompilerInstance clang(std::move(invocation));
  clang.createVirtualFileSystem(files, argDiags);
  clang.createDiagnostics();
  argDiags->FlushDiagnostics(clang.getDiagnostics());
  if (!ok) {
    clang.getDiagnosticClient().finish();
    return 2;
  }
  if (pch) {
    GeneratePCHAction action;
    ok = clang.ExecuteAction(action);
  } else {
    SyntaxOnlyAction action;
    ok = clang.ExecuteAction(action);
  }
  clang.getDiagnosticClient().finish();
  llvm::errs().flush();
  return ok && !clang.getDiagnostics().hasErrorOccurred() ? 0 : 1;
}
