#!/bin/sh
# A step of a workflow: runs a command, and when it fails says the end of its
# output on the run's page too, where it can be read without an account.
#
#   tools/ci-run.sh <command>...
log=$(mktemp)
{ "$@" 2>&1; echo $? > "$log.code"; } | tee "$log"
code=$(cat "$log.code")
[ "$code" = 0 ] || echo "::error title=$1::$(tail -n 40 "$log" | cut -c1-400 | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')"
exit "$code"
