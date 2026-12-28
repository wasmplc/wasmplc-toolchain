#!/bin/sh
# What a tool's workflow has left to do for this commit (README.md, "How a
# tool is released"), so that nothing is compiled twice. Prints
#
#   published    its release is there: nothing
#   <a number>   the run that has built and tested the same already: that
#                run's files are published
#   nothing      no such run: compile and test
#
#   tools/ci-built.sh <workflow file> <release> <artifact> <path>...
#
# Such a run is a finished, successful one of a push, which still has its
# files (GitHub keeps them 90 days), of a commit where each <path> (all that
# the tool is made and tested from) and the workflow's BUILD are as they are in
# this one. Needs every commit of the repository (actions/checkout:
# fetch-depth 0). GH_TOKEN is used when set.
set -e
workflow=${1:?usage: tools/ci-built.sh <workflow file> <release> <artifact> <path>...}
release=${2:?a release}
artifact=${3:?an artifact}
shift 3
cd "$(dirname "$0")/.."
repository=https://api.github.com/repos/${GITHUB_REPOSITORY:-wasmplc/wasmplc-toolchain}
api=$repository/actions
ask() { # curl's options and an address
  if [ -n "$GH_TOKEN" ]; then curl -sSL -H "Authorization: Bearer $GH_TOKEN" "$@"; else curl -sSL "$@"; fi
}
get() { ask -f "$1"; }
answer=$(ask -o /dev/null -w '%{http_code}' "$repository/releases/tags/$release")
case $answer in
  200) echo published; exit ;;
  404) ;;
  *) echo "ci-built: GitHub answered $answer about $release" >&2; exit 1 ;;
esac
made_from() { # commit
  for p in "$@"; do [ "$p" = "$1" ] || git rev-parse -q --verify "$1:$p" || { echo "ci-built: no $p in $1" >&2; return 1; }; done
  git show "$1:.github/workflows/$workflow" | grep '^  BUILD:'
}
here=$(made_from HEAD "$@")
runs=$(get "$api/workflows/$workflow/runs?status=success&event=push&per_page=50" | node -e '
  const { workflow_runs } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  for (const r of workflow_runs) console.log(`${r.id}:${r.head_sha}`);')
for r in $runs; do
  there=$(made_from "${r#*:}" "$@" 2>/dev/null) || continue
  [ "$there" = "$here" ] || continue
  # (one that itself took another run's files has none)
  has=$(get "$api/runs/${r%%:*}/artifacts" | node -e '
    const { artifacts } = JSON.parse(require("fs").readFileSync(0, "utf8"));
    console.log(artifacts.some((a) => a.name === process.argv[1] && !a.expired));' "$artifact")
  if [ "$has" = true ]; then
    echo "${r%%:*}"
    exit
  fi
done
