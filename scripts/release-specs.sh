#!/usr/bin/env bash
# List the spec files the release spec run still needs for a commit (default: HEAD).
#
# Usage: release-specs.sh [--commit <sha>]
#
# A spec counts when its last result recorded for that commit (test-file.sh --record, kept in
# the git-ignored build/specs/<commit>.json) is a pass. This script never runs a spec itself.
# Run the listed files one at a time, each with its own command, through the machine's test lock:
#   scripts/test-file.sh --record <spec file>
# then run this script again. publish-prod.sh refuses until the list is empty.
#
# Prints one "missing <file>" or "red <file>" line per spec that still needs a green result,
# then the command for each. Exit 0 when nothing is left, 1 otherwise.
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-release.sh"

usage() { echo "usage: $(basename "$0") [--commit <sha>]" >&2; exit 2; }

COMMIT_ARG="HEAD"
while (($#)); do
  case "$1" in
    --commit) [[ -n "${2:-}" ]] || usage; COMMIT_ARG="$2"; shift ;;
    -h | --help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
  shift
done

need_node_deps
need_tool tsx "Run scripts/bootstrap.sh."
COMMIT="$(git rev-parse --verify -q "$COMMIT_ARG^{commit}")" || die "not a commit: $COMMIT_ARG"

status=0
out="$(tsx tools/release.ts specs --commit "$COMMIT" --spec-record "$SPEC_RECORD_DIR/$COMMIT.json")" || status=$?
((status <= 1)) || die "tools/release.ts failed."
if [[ -n "$out" ]]; then
  printf '%s\n' "$out"
  echo
  echo "Run each, one command at a time:"
  while read -r _ file; do
    echo "  scripts/test-file.sh --record $file"
  done <<<"$out"
else
  echo "release spec run complete for ${COMMIT:0:12}."
fi
exit "$status"
