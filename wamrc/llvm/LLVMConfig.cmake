# What WAMR's CMakeLists.txt asks of LLVM (find_package): its headers and the
# settings it was compiled with. LLVM's own file for this also names each
# library, with folders of LLVM's sources that our release of it does not have
# (llvm/package.sh); the libraries are linked by build.sh and linux.sh.
#
#   -DLLVM_DIR=<this folder> -DLLVM_BUILT=<llvm/build/<revision>/wasm or linux>
file(READ "${LLVM_BUILT}/lib/cmake/llvm/LLVMConfig.cmake" own)
foreach(name LLVM_PACKAGE_VERSION LLVM_DEFINITIONS)
  if(NOT own MATCHES "\nset\\(${name} \"?([^\")]*)\"?\\)")
    message(FATAL_ERROR "no ${name} in ${LLVM_BUILT}/lib/cmake/llvm/LLVMConfig.cmake")
  endif()
  set(${name} "${CMAKE_MATCH_1}")
endforeach()
# (as LLVM's file does: one string, a list to add_definitions)
separate_arguments(LLVM_DEFINITIONS)
set(LLVM_INCLUDE_DIRS "${LLVM_BUILT}/../src/llvm/include" "${LLVM_BUILT}/include")
