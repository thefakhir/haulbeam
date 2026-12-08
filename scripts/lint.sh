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
  # Compare against main, or origin/main in a clone without a local main. Never fall back to
  # HEAD: that diff is empty, and the lint would pass without checking anything.
  base=""
  for ref in main origin/main; do
    if git rev-parse --verify -q "$ref^{commit}" >/dev/null; then
      base="$(git merge-base HEAD "$ref")" || die "no common history with $ref."
      break
    fi
  done
  [[ -n "$base" ]] || die "no main or origin/main branch to compare against. Fetch main (git fetch origin main:main) or name the paths to lint."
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
    art/ids/*) continue ;; # written by asphalt (scripts/assets-sync.sh)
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

# Properties a game script may not write (they need the PluginOrOpenCloud capability). Luau
# Execution smoke runs have that capability, so only this check catches them before a real join.
info "plugin-only property writes in src/"
if grep -rnE '\.(LevelOfDetail)[[:space:]]*=[^=]' src/; then
  echo "error: game scripts cannot write these properties; set them in a project file or drop them" >&2
  status=1
fi
# The daily solver and generator must give the same result everywhere: no Map or Set iteration
# (key-value destructuring loops, pairs, forEach) in packages/seeded-chunk-grid.
info "no Map or Set iteration in packages/seeded-chunk-grid"
if grep -rnE 'for \(const \[|pairs\(|\.forEach\(' packages/seeded-chunk-grid/src; then
  echo "error: iterate arrays by index in the daily generator (Map and Set order is not fixed)" >&2
  status=1
fi
exit "$status"
