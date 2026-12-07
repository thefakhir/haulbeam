#!/usr/bin/env bash
# The pre-PR gate. Needs no keys and makes no network call.
# Usage: check.sh [spec...]
#
# Steps, in order; every step runs even if an earlier one fails, and a summary ends the output:
#   content   content.sh --check (zod validation and the codegen drift check)
#   rng-ref   tools/py/ref_rng.py --check (the golden vectors match the Python reference)
#   build     build.sh (rbxtsc, then rojo build -> build/haulbeam.rbxl)
#   lint      lint.sh on the files changed on this branch against main
#   spec      test.sh on each named spec file, one file per run
# With no spec files the spec step is skipped: name the spec files this branch touched.
# The summary carries step names, results and times only, so it can be pasted into a PR body.
source "$(dirname "$0")/toolchain.sh"

for s in "$@"; do
  [[ -f "$s" ]] || die "no such spec file: $s"
done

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

skip() {
  names+=("$1")
  results+=("skip")
  times+=("-")
}

step content "$HB_ROOT/scripts/content.sh" --check
if command -v python3 >/dev/null 2>&1; then
  step rng-ref python3 -I tools/py/ref_rng.py --check
else
  skip rng-ref
fi
step build "$HB_ROOT/scripts/build.sh"
step lint "$HB_ROOT/scripts/lint.sh"
if (($#)); then
  for s in "$@"; do
    step "spec ${s##*/}" "$HB_ROOT/scripts/test.sh" "$s"
  done
else
  skip spec
fi

echo
echo "| Step | Result | Time |"
echo "|---|---|---|"
for i in "${!names[@]}"; do
  echo "| ${names[$i]} | ${results[$i]} | ${times[$i]} |"
done
exit "$failed"
