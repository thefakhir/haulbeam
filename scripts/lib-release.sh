#!/usr/bin/env bash
# Release helpers: the spec record that test-file.sh --record writes and release-specs.sh and
# publish-prod.sh read. Source it after lib.sh; don't run it.
#
# The spec record is build/specs/<commit>.json (git-ignored):
#   {commit, results: {"<spec path>": [{result: "pass" | "fail", at}, ...]}}
# Results are appended in run order; the last one for a file is the one that counts.

SPEC_RECORD_DIR="$HB_ROOT/build/specs"

# spec_record_commit SPEC : prints the HEAD commit, or stops when a result for SPEC would not
# belong to it (uncommitted changes to tracked files, or SPEC not committed at HEAD).
spec_record_commit() {
  local spec="$1" commit
  command -v jq >/dev/null 2>&1 || die "jq is not installed (needed by --record)."
  commit="$(git -C "$HB_ROOT" rev-parse HEAD)" || die "not a git checkout; cannot record."
  if [[ -n "$(git -C "$HB_ROOT" status --porcelain --untracked-files=no)" ]]; then
    die "--record needs a clean checkout: tracked files have uncommitted changes, so the result would not belong to commit ${commit:0:12}. Commit or stash them, or run without --record."
  fi
  git -C "$HB_ROOT" cat-file -e "$commit:$spec" 2>/dev/null \
    || die "--record: $spec is not committed at ${commit:0:12}."
  printf '%s\n' "$commit"
}

# spec_record_add COMMIT SPEC RESULT : appends one result. Serialised with flock, so parallel
# runs on the same commit don't lose each other's results.
spec_record_add() {
  local commit="$1" spec="$2" result="$3" file
  mkdir -p "$SPEC_RECORD_DIR"
  file="$SPEC_RECORD_DIR/$commit.json"
  (
    if command -v flock >/dev/null 2>&1; then flock 9; fi
    if [[ ! -s "$file" ]]; then
      jq -n --arg c "$commit" '{commit: $c, results: {}}' >"$file.tmp"
    else
      cp "$file" "$file.tmp"
    fi
    jq --arg s "$spec" --arg r "$result" --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      '.results[$s] = ((.results[$s] // []) + [{result: $r, at: $at}])' "$file.tmp" >"$file.tmp2"
    mv "$file.tmp2" "$file"
    rm -f "$file.tmp"
  ) 9>"$SPEC_RECORD_DIR/.lock"
}
