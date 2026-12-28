#!/bin/sh
# What a tool's workflow has left to do for this commit (README.md, "How a
# tool is released"), so that nothing is compiled twice. Prints
#
#   published    its release is there: nothing
#   <a number>   the run that has built and tested the same already: that
#                run's files are published
#   nothing      no such run: compile and test
#
#   tools/ci-built.sh <workflow file> <release>[/<file>] <artifact> <path>...
#
# With a file, "published" is that the release has that file: a tool built in
# parts, each a file (LLVM), has what is missing built and no more.
# With `-` for the release, only a run is looked for: the toolchain test runs at
# a change of this repository's code, whether or not its version is released.
# Such a run is a finished, successful one that still has its files (GitHub
# keeps them 90 days), of a commit where each <path> (all that the tool is made
# and tested from) and the workflow's BUILD are as they are in this one. Never
# a run of a pull request from a fork: anyone can open one, with any files.
# Needs every commit of the repository (actions/checkout:
# fetch-depth 0). GH_TOKEN is used when set.
set -e
workflow=${1:?usage: tools/ci-built.sh <workflow file> <release> <artifact> <path>...}
release=${2:?a release}
file=
case $release in */*) file=${release#*/} release=${release%%/*} ;; esac
artifact=${3:?an artifact}
shift 3
cd "$(dirname "$0")/.."
repository=https://api.github.com/repos/${GITHUB_REPOSITORY:-wasmplc/wasmplc-toolchain}
api=$repository/actions
ask() { # curl's options and an address
  if [ -n "$GH_TOKEN" ]; then curl -sSL -H "Authorization: Bearer $GH_TOKEN" "$@"; else curl -sSL "$@"; fi
}
get() { ask -f "$1"; }
said=$(mktemp)
trap 'rm -f "$said"' EXIT
answer=404
[ "$release" = - ] || answer=$(ask -o "$said" -w '%{http_code}' "$repository/releases/tags/$release")
case $answer in
  200)
    if [ -z "$file" ] || node -e '
      const [said, file] = process.argv.slice(1);
      process.exit(JSON.parse(require("fs").readFileSync(said, "utf8")).assets.some((a) => a.name === file) ? 0 : 1);' "$said" "$file"; then
      echo published
      exit
    fi ;;
  404) ;;
  *) echo "ci-built: GitHub answered $answer about $release" >&2; exit 1 ;;
esac
made_from() { # commit
  for p in "$@"; do [ "$p" = "$1" ] || git rev-parse -q --verify "$1:$p" || { echo "ci-built: no $p in $1" >&2; return 1; }; done
  git show "$1:.github/workflows/$workflow" | grep '^  \(BUILD\|VERSION\):'
}
here=$(made_from HEAD "$@")
runs=$(get "$api/workflows/$workflow/runs?status=success&per_page=100" | node -e '
  const { workflow_runs } = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const own = (r) => r.head_repository?.full_name === process.argv[1] && ["push", "pull_request"].includes(r.event);
  for (const r of workflow_runs.filter(own)) console.log(`${r.id}:${r.head_sha}`);' "${repository#*/repos/}")
for r in $runs; do
  # (a pull request merged as one new commit leaves its own on no branch)
  git cat-file -e "${r#*:}^{commit}" 2>/dev/null || git fetch -q origin "${r#*:}" 2>/dev/null || continue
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
