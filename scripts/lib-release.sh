#!/usr/bin/env bash
# Release helpers: the spec record that test-file.sh --record writes and release-specs.sh and
# publish-prod.sh read, and the build stamp that build.sh writes and publish-test.sh reads.
# Source it after lib.sh (and after lib-cloud.sh for the build stamp functions); don't run it.
#
# The spec record is build/specs/<commit>.json (git-ignored):
#   {commit, results: {"<spec path>": [{result: "pass" | "fail", at}, ...]}}
# Results are appended in run order; the last one for a file is the one that counts.

SPEC_RECORD_DIR="$HB_ROOT/build/specs"

# spec_record_commit SPEC : prints the HEAD commit, or stops when a result for SPEC would not
# belong to it (uncommitted changes, untracked files that are not ignored, or SPEC not committed
# at HEAD).
spec_record_commit() {
  local spec="$1" commit
  command -v jq >/dev/null 2>&1 || die "jq is not installed (needed by --record)."
  commit="$(git -C "$HB_ROOT" rev-parse HEAD)" || die "not a git checkout; cannot record."
  if git_tree_dirty "$HB_ROOT"; then
    die "--record needs a clean checkout: there are uncommitted changes or untracked files that are not git-ignored, so the result would not belong to commit ${commit:0:12}. Commit, stash or remove them, or run without --record."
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

# ----- Build stamp -----
# build.sh writes <place file>.stamp next to the place file:
#   {"commit": "<sha or empty>", "dirty": true | false, "sha256": "<place file sha256>"}
# "dirty" is taken before compiling and again after the build (untracked files count), so the
# stamp says which commit the bytes came from. publish-test.sh copies it into the build record,
# and the PROD gate refuses a record without it.

# build_stamp_write PLACE COMMIT DIRTY : writes PLACE.stamp. COMMIT and DIRTY were taken before
# the build; the stamp is marked dirty if HEAD moved or the tree changed while it ran.
build_stamp_write() {
  local place="$1" commit="$2" dirty="$3" sha
  if [[ -z "$commit" || "$(git -C "$HB_ROOT" rev-parse HEAD 2>/dev/null || true)" != "$commit" ]] || git_tree_dirty "$HB_ROOT"; then
    dirty=true
  fi
  sha="$(file_sha256 "$place")"
  printf '{"commit": "%s", "dirty": %s, "sha256": "%s"}\n' "$commit" "$dirty" "$sha" >"$place.stamp.tmp"
  mv "$place.stamp.tmp" "$place.stamp"
}

# build_stamp_status PLACE : prints one line about PLACE.stamp against PLACE and HEAD:
#   "ok <dirty>"            the stamp matches the file and HEAD; <dirty> is true or false
#   "other-commit <sha>"    the file was built from another commit than HEAD
#   "unstamped <reason>"    no stamp, an unreadable one, or one for other bytes
build_stamp_status() {
  local place="$1" stamp="$1.stamp" commit dirty sha head
  if [[ ! -s "$stamp" ]]; then echo "unstamped no $(basename "$stamp") (build it with build.sh)"; return 0; fi
  if ! jq -e '(.commit | type) == "string" and (.dirty | type) == "boolean" and (.sha256 | type) == "string"' "$stamp" >/dev/null 2>&1; then
    echo "unstamped $(basename "$stamp") is not a build stamp"; return 0
  fi
  commit="$(jq -r '.commit' "$stamp")"
  dirty="$(jq -r '.dirty' "$stamp")"
  sha="$(jq -r '.sha256' "$stamp")"
  if [[ "$sha" != "$(file_sha256 "$place")" ]]; then
    echo "unstamped $(basename "$stamp") is for other bytes (the file changed after build.sh)"; return 0
  fi
  head="$(git -C "$HB_ROOT" rev-parse HEAD 2>/dev/null || true)"
  if [[ "$commit" != "$head" ]]; then echo "other-commit ${commit:-unknown}"; return 0; fi
  echo "ok $dirty"
}
