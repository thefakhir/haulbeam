#!/usr/bin/env bash
# Run one spec file. Refuses to run with no file or with more than one: name a spec you changed,
# and run the next one with a separate command.
# Usage: test-file.sh tests/specs/foo.spec.ts
#        test-file.sh tests/lune/bit32-golden.luau   (a standalone Lune check script)
#        test-file.sh tests/node/content.test.ts     (a Node spec for build-time tools, run with node:test)
#        test-file.sh tests/py/test_check_licences.py (a Python spec for the art tools, run with unittest)
# TypeScript specs are compiled first (tsconfig.spec.json -> out-test/), so results never
# come from stale output. Exits non-zero if any test fails.
#
# --record (first argument) also stores the result for the current commit in
# build/specs/<commit>.json (git-ignored), for the release spec run (release-specs.sh). It refuses
# when there are uncommitted changes or untracked files that are not git-ignored, or when the spec
# file is not committed, because the result would not belong to the commit.
source "$(dirname "$0")/toolchain.sh"

RECORD=0
if [[ "${1:-}" == "--record" ]]; then RECORD=1; shift; fi

if (($# == 0)); then
  die "name the spec file to run, for example: scripts/test-file.sh tests/specs/formulas.spec.ts (running every spec at once is not allowed locally)"
fi
if (($# > 1)); then
  die "one spec file per run: got $#. Run each file with its own scripts/test-file.sh command."
fi

specs=()
scripts=()
node_specs=()
py_specs=()
for f in "$@"; do
  [[ -f "$f" ]] || die "no such file: $f"
  case "$f" in
    tests/specs/*.spec.ts | tests/specs/*.spec.tsx | ./tests/specs/*.spec.ts) specs+=("$f") ;;
    tests/lune/*.luau | ./tests/lune/*.luau) scripts+=("$f") ;;
    tests/node/*.test.ts | ./tests/node/*.test.ts) node_specs+=("$f") ;;
    tests/py/test_*.py | ./tests/py/test_*.py) py_specs+=("$f") ;;
    *) die "not a spec file: $f (expected tests/specs/*.spec.ts, tests/lune/*.luau, tests/node/*.test.ts or tests/py/test_*.py)" ;;
  esac
done

if ((RECORD)); then
  source "$HB_ROOT/scripts/lib-release.sh"
  REC_COMMIT="$(spec_record_commit "${1#./}")"
fi

status=0
if ((${#specs[@]} + ${#scripts[@]})); then
  need_tool lune "Run scripts/bootstrap.sh."
fi
if ((${#specs[@]})); then
  need_node_deps
  info "rbxtsc -p tsconfig.spec.json"
  rbxtsc -p tsconfig.spec.json --rojo test.project.json
  info "lune: ${specs[*]}"
  lune run tests/lune/runner.luau -- "${specs[@]}" || status=1
fi
for s in "${scripts[@]}"; do
  [[ "$s" == *"/runner.luau" || "$s" == *"/ts-import-shim.luau" ]] && die "$s is part of the harness, not a check"
  info "lune: $s"
  lune run "$s" || status=1
done
for n in "${node_specs[@]}"; do
  # Build-time Node code (content validation, codegen) runs in Node, not Lune.
  need_node_deps
  info "node --test: $n"
  node --import tsx --test "$n" || status=1
done
for py in "${py_specs[@]}"; do
  # Art tools are plain Python (standard library); -I keeps user site packages out.
  need_tool python3 "Install Python 3.11 or newer."
  info "python3 -I $py"
  python3 -I "$py" -v || status=1
done
if ((RECORD)); then
  # Recorded after the run; the check that the result belongs to HEAD happened before it.
  spec_record_add "$REC_COMMIT" "${1#./}" "$(if ((status)); then echo fail; else echo pass; fi)"
  info "recorded $(if ((status)); then echo fail; else echo pass; fi) for ${1#./} at ${REC_COMMIT:0:12}"
fi
exit "$status"
