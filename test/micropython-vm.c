// The VM of a MicroPython build (micropython/build.sh, vm.tar) as a command,
// for test/micropython.mjs: runs one .mpy file. A program of WasmPLC starts
// the VM in its own way (wasmplc-build/src/py_tasks.rs); the VM is the same.
#include <stdio.h>
#include "py/stackctrl.h"
#include "port/micropython_embed.h"

// More than any program of the test uses: the collector is never run, as it
// cannot see what a running Python function holds (mpy/mpconfigport.h).
static char heap[16 << 20];
static unsigned char mpy[1 << 20];

int main(int argc, char **argv) {
    int top;
    FILE *f = argc == 2 ? fopen(argv[1], "rb") : NULL;
    if (!f) return 2;
    size_t n = fread(mpy, 1, sizeof(mpy), f);
    fclose(f);
    // Without a limit the first call is a stack overflow (MICROPY_STACK_CHECK).
    mp_stack_set_limit(512 << 10);
    mp_embed_init(heap, sizeof(heap), &top);
    mp_embed_exec_mpy(mpy, n);
    return 0;
}
