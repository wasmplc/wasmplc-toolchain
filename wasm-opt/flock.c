// WASI has no file locks. Binaryen takes one around the file its fuzzer's
// statistics go to (src/support/file_lock.h), which it writes only when
// BINARYEN_FUZZ_STATS is set, and does not look at the answer.
#include <errno.h>

int flock(int fd, int operation) {
  (void)fd;
  (void)operation;
  errno = ENOSYS;
  return -1;
}
