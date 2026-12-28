#!/bin/sh
# The run of a workflow that has already built and tested what this commit
# would, so that it is not compiled again to be published: prints its id, or
# nothing when there is none.
#
#   tools/ci-built.sh <workflow file> <artifact> <path>...
#
# It is a finished, successful run of a push, which still has its files, of a
# commit where each <path> (all that the part is made and tested from) and the
# workflow's BUILD are as they are in this one. Needs every commit of the
# repository (actions/checkout: fetch-depth 0). GH_TOKEN is used when set.
set -e
workflow=${1:?usage: tools/ci-built.sh <workflow file> <artifact> <path>...}
artifact=${2:?an artifact}
shift 2
cd "$(dirname "$0")/.."
api=https://api.github.com/repos/${GITHUB_REPOSITORY:-wasmplc/wasmplc-toolchain}/actions
get() {
  if [ -n "$GH_TOKEN" ]; then curl -sSfL -H "Authorization: Bearer $GH_TOKEN" "$1"; else curl -sSfL "$1"; fi
}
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
