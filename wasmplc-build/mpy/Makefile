# Generates MicroPython's embed-port C sources into micropython_embed/,
# using THIS directory's mpconfigport.h (the qstr tables and generated
# headers depend on the config, so the tree must be generated with the
# production one).
#
# micropython/build.sh runs it, for MicroPython's release; tools/vm.sh puts the
# release's tree here.
#
# The checkout is the submodule sources/micropython, at a release; the
# generated tree is gitignored (3 MB of generated C, reproducible).
MICROPYTHON_TOP = $(MPY_DIR)
include $(MPY_DIR)/ports/embed/embed.mk
