#!/usr/bin/env bash
# Run the named spec files in Lune. Refuses to run with no file: name the specs you changed.
# Usage: test.sh tests/specs/foo.spec.ts [more spec files...]
#        test.sh tests/lune/bit32-golden.luau   (a standalone Lune check script)
#        test.sh tests/node/content.test.ts     (a Node spec for build-time tools, run with node:test)
# TypeScript specs are compiled first (tsconfig.spec.json -> out-test/), so results never
# come from stale output. Exits non-zero if any test fails.
source "$(dirname "$0")/toolchain.sh"

if (($# == 0)); then
  die "name the spec files to run, for example: scripts/test.sh tests/specs/formulas.spec.ts (running every spec at once is not allowed locally)"
fi
need_tool lune "Run scripts/bootstrap.sh."

specs=()
scripts=()
node_specs=()
for f in "$@"; do
  [[ -f "$f" ]] || die "no such file: $f"
  case "$f" in
    tests/specs/*.spec.ts | tests/specs/*.spec.tsx | ./tests/specs/*.spec.ts) specs+=("$f") ;;
    tests/lune/*.luau | ./tests/lune/*.luau) scripts+=("$f") ;;
    tests/node/*.test.ts | ./tests/node/*.test.ts) node_specs+=("$f") ;;
    *) die "not a spec file: $f (expected tests/specs/*.spec.ts, tests/lune/*.luau or tests/node/*.test.ts)" ;;
  esac
done

status=0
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
exit "$status"
