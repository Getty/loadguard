#!/bin/sh
# Run the bun:test suite in a TMPDIR of its own and fail when anything is
# left in it: no scratch directory survives a run (k28). helpers.ts is one
# module shared by every test file, so each file that makes scratch has to
# remove it itself; a file that forgets shows up here. Always the whole
# suite: a file whose tests are all filtered out never runs its afterAll.
# Exit: bun test's, or 1 for leftovers.
set -eu
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/lg-XXXXXX")
trap 'rm -rf "$tmp"' EXIT
rc=0
TMPDIR="$tmp" bun test ./ts/test/ || rc=$?
left=$(ls -A "$tmp")
if [ -n "$left" ]; then
    echo "bun test left scratch behind in \$TMPDIR:" >&2
    echo "$left" >&2
    exit 1
fi
[ "$rc" = 0 ] && echo "no scratch left behind"
exit "$rc"
