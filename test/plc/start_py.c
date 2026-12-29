/* Starts a program in Python: MicroPython's VM, and the bytecode mpy-cross made
 * of program.py, in program.mpy.h. For the tests here only. */
#include "py/runtime.h"
#include "py/stackctrl.h"
#include "port/micropython_embed.h"
#include "program.mpy.h"

static char heap[256 << 10];

/* What Python prints: these programs print nothing. */
void mp_hal_stdout_tx_strn_cooked(const char *text, size_t n) { (void)text; (void)n; }

__attribute__((export_name("init"))) void init(void) {
    int top;
    mp_stack_set_limit(24 << 10);
    mp_embed_init(heap, sizeof heap, &top);
    mp_embed_exec_mpy(program_mpy, sizeof program_mpy);
}
/* What scan(x) returns; not a number when it raised. */
__attribute__((export_name("scan"))) double scan(int x) {
    nlr_buf_t back;
    int top;
    mp_stack_set_top(&top);
    if (nlr_push(&back) != 0) return __builtin_nan("");
    mp_obj_t answer = mp_call_function_1(mp_load_global(qstr_from_str("scan")), mp_obj_new_int(x));
    double number = mp_obj_get_float(answer);
    nlr_pop();
    return number;
}
