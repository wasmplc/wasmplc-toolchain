# Generates MicroPython's embed-port C sources into micropython_embed/,
# using THIS directory's mpconfigport.h (the qstr tables and generated
# headers depend on the config, so the tree must be generated with the
# production one).
#
# micropython/build.sh runs it, for MicroPython's release.
#
# The checkout is the submodule sources/micropython, at a release.
MICROPYTHON_TOP = $(MPY_DIR)
include $(MPY_DIR)/ports/embed/embed.mk
