#!/usr/bin/env bash
# Lint and typecheck. With paths, lints those files or folders; with none, lints the files
# changed on this branch (against main) plus uncommitted changes.
# Usage: lint.sh [path...]
#   .ts/.tsx -> eslint (plus a tsc typecheck of the project)
#   .luau/.lua (hand-written only) -> selene and stylua --check
source "$(dirname "$0")/toolchain.sh"
need_node_deps
need_tool selene "Run scripts/bootstrap.sh."
need_tool stylua "Run scripts/bootstrap.sh."

if (($#)); then
  for p in "$@"; do
    [[ -e "$p" ]] || die "no such path: $p"
  done
  mapfile -t files < <(for p in "$@"; do
    if [[ -d "$p" ]]; then find "$p" -type f; else echo "$p"; fi
  done)
else
  base="$(git merge-base HEAD main 2>/dev/null || git rev-parse HEAD)"
  mapfile -t files < <({
    git diff --name-only --diff-filter=d "$base"
    git ls-files --others --exclude-standard
  } | sort -u)
fi

ts=()
lua=()
for f in "${files[@]}"; do
  [[ -f "$f" ]] || continue
  f="${f#./}"
  case "$f" in
    out/* | out-test/* | include/* | build/* | node_modules/* | */node_modules/* | .git/*) continue ;;
    *.ts | *.tsx) ts+=("$f") ;;
    *.luau | *.lua) lua+=("$f") ;;
  esac
done

status=0
if ((${#ts[@]})); then
  info "tsc --noEmit (whole project)"
  # Own build-info file, so the typecheck never touches rbxtsc's incremental state in out-test/.
  tsc --noEmit -p tsconfig.spec.json --tsBuildInfoFile out-test/typecheck.tsbuildinfo || status=1
  info "eslint (${#ts[@]} files)"
  eslint "${ts[@]}" || status=1
fi
if ((${#lua[@]})); then
  info "selene (${#lua[@]} files)"
  selene "${lua[@]}" || status=1
  info "stylua --check"
  stylua --check "${lua[@]}" || status=1
fi
((${#ts[@]} + ${#lua[@]})) || info "nothing to lint"
exit "$status"
