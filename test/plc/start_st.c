/* Starts a Structured Text program compiled by iecf: the platform's side of
 * iecf's C (iecf's docs/c-output.md), as small as it can be. -DPROJECT is the
 * CONFIGURATION's name, and -include its header. For the tests here only. */
#define JOIN_(a, b) a##b
#define JOIN(a, b) JOIN_(a, b)
#define P(name) JOIN(PROJECT, name)
#define EXPORT(name) __attribute__((export_name(#name)))

static uint8_t inputs_[4096], outputs_[4096], markers_[4096];
static P(_t) plc;
static int64_t now;

EXPORT(inputs) uint8_t *inputs(void) { return inputs_; }
EXPORT(outputs) uint8_t *outputs(void) { return outputs_; }
EXPORT(fault) int fault(void) { return (int)plc.fault.code; }
EXPORT(init) void init(void) {
    plc.image = (iecf_image_t){inputs_, outputs_, markers_, sizeof inputs_, sizeof outputs_, sizeof markers_};
    P(_init)(&plc);
}
/* Every task once. */
EXPORT(scan) void scan(int milliseconds) {
    for (uint32_t i = 0; i < P(_task_count); i++) P(_tasks)[i].run(&plc, now);
    now += milliseconds * INT64_C(1000000);
}
