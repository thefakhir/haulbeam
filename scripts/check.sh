#!/usr/bin/env bash
# The pre-PR gate. Needs no keys and makes no network call.
# Usage: check.sh
#
# Steps, in order; every step runs even if an earlier one fails, and a summary ends the output:
#   build     build.sh (rbxtsc, then rojo build -> build/haulbeam.rbxl)
#   lint      lint.sh on the files changed on this branch against main (typecheck, eslint,
#             selene and stylua --check)
# Spec files are not run here: run the ones this branch touched with test.sh, one file per run.
# Later slices add steps (content validation, the codegen drift check and more).
# The summary carries step names, results and times only, so it can be pasted into a PR body.
source "$(dirname "$0")/toolchain.sh"

(($# == 0)) || die "check.sh takes no arguments; run spec files with test.sh, one file per run."

names=()
results=()
times=()
failed=0

# step NAME COMMAND... : run one step and record pass or fail with its time in seconds.
step() {
  local name="$1"
  shift
  local start=$SECONDS
  info "check: $name"
  if "$@"; then
    results+=("pass")
  else
    results+=("FAIL")
    failed=1
  fi
  names+=("$name")
  times+=("$((SECONDS - start))s")
}

step build "$HB_ROOT/scripts/build.sh"
step lint "$HB_ROOT/scripts/lint.sh"

echo
echo "| Step | Result | Time |"
echo "|---|---|---|"
for i in "${!names[@]}"; do
  echo "| ${names[$i]} | ${results[$i]} | ${times[$i]} |"
done
exit "$failed"
