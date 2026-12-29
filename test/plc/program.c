/* A program in C, with the C library: a PI controller, its recipes sorted. */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static struct { float level; float setpoint; } in;
static struct { float valve; int alarms; char text[32]; } out;
static float integral;

__attribute__((export_name("inputs"))) void *inputs(void) { return &in; }
__attribute__((export_name("outputs"))) void *outputs(void) { return &out; }
static int by_size(const void *a, const void *b) { return *(const int *)a - *(const int *)b; }

__attribute__((export_name("init"))) void init(void) {
    int recipe[] = {30, 10, 20};
    qsort(recipe, 3, sizeof recipe[0], by_size);
    in.setpoint = (float)recipe[1];
}
__attribute__((export_name("scan"))) void scan(int milliseconds) {
    float error = in.setpoint - in.level;
    integral += error * (float)milliseconds / 1000.0f;
    out.valve = fminf(100.0f, fmaxf(0.0f, 2.0f * error + integral));
    out.alarms += fabsf(error) > 15.0f;
    snprintf(out.text, sizeof out.text, "valve %.1f", (double)out.valve);
}
