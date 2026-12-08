#!/usr/bin/env bash
# The pre-PR gate. Needs no keys and makes no network call.
# Usage: check.sh [--all] [spec...]
#
# Steps, in order; every step runs even if an earlier one fails, and a summary ends the output:
#   content        content.sh --check (zod validation; the codegen and art-table drift checks)
#   rng-ref        tools/py/ref_rng.py --check (the golden vectors match the Python reference)
#   build          build.sh (rbxtsc, then rojo build -> build/haulbeam.rbxl)
#   lint           lint.sh on the files changed on this branch against main
#   daily-proof    daily-proof.sh: the Daily Derelict generator over the next 60 dates and 1,000
#                  seeds under the public test salt; fails on any fallback (after build: it runs
#                  the compiled generator)
#   art-palette    art/tools/check_palette.py (bible hexes, contrast, delta E, fog, slot names)
#   art-bible      the bible section 9 checks on the committed .glb files, one script per family
#   art-silhouette art/tools/check_silhouettes.py (cross-family IoU at 64 px, on the committed
#                  silhouettes; fails when a robot's silhouette is missing or older than its .glb)
#   art-looks      art/src/robots/rarity_looks.py --check (the rarity looks file is up to date)
#   art-licences   art/tools/check_licences.py (every shipped or uploaded file has an allowed licence)
#   art-credits    CREDITS.md, credits.json, assets.json and ASSETS.md are up to date
#   art-chevron    the generated beam chevron image is up to date
#   art-decals     the generated rarity frames and family emblems are up to date
#   assets-ids     asphalt sync --dry-run: REPORT ONLY, never fails (missing ids use the fallback)
#   art-renders    art-render.sh: renders and contact sheets of changed .glb files into the
#                  git-ignored art/renders/ (skipped with a note when Blender is not installed)
#   spec           test-file.sh on each named spec file, one file per run
# The art steps run only when art/, content/art.json5, asphalt.toml, CREDITS.md or
# content/generated/credits.json changed against main (committed, staged or untracked);
# --all runs every step.
# With no spec files the spec step is skipped: name the spec files this branch touched.
# The summary carries step names, results and times only, so it can be pasted into a PR body.
source "$(dirname "$0")/toolchain.sh"

ALL=0
if [[ "${1:-}" == "--all" ]]; then ALL=1; shift; fi
for s in "$@"; do
  [[ -f "$s" ]] || die "no such spec file: $s"
done

# art_changed : true when this branch changes art (against main, plus uncommitted changes).
art_changed() {
  ((ALL)) && return 0
  local base="" ref
  for ref in main origin/main; do
    if git rev-parse --verify -q "$ref^{commit}" >/dev/null; then base="$(git merge-base HEAD "$ref")"; break; fi
  done
  [[ -n "$base" ]] || return 0 # no main to compare with: run the art steps
  # Collect the list first: `grep -q` would exit at the first match, git would then die of
  # SIGPIPE, and with pipefail the whole test would read as "no art changed".
  local changed
  changed="$(git diff --name-only "$base"; git ls-files --others --exclude-standard)"
  grep -E '^(art/|content/art\.json5|asphalt\.toml|asphalt\.lock\.toml|CREDITS\.md|content/generated/credits\.json)' \
    <<<"$changed" >/dev/null
}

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
# A missing python3 fails this step; it is never skipped.
step rng-ref python3 -I tools/py/ref_rng.py --check
step build "$HB_ROOT/scripts/build.sh"
step lint "$HB_ROOT/scripts/lint.sh"
step daily-proof "$HB_ROOT/scripts/daily-proof.sh"
if art_changed; then
  step art-palette python3 -I art/tools/check_palette.py
  step art-bible bash -c 'python3 -I art/src/robots/check_robots.py --no-write >/dev/null && python3 -I art/src/ship-beam-props/verify.py >/dev/null && python3 -I art/src/environment/check.py >/dev/null'
  step art-silhouette python3 -I art/tools/check_silhouettes.py
  step art-looks python3 -I art/src/robots/rarity_looks.py --check
  step art-licences python3 -I art/tools/check_licences.py
  step art-credits python3 -I art/src/assets_manifest.py --check
  step art-chevron python3 -I art/src/ui/beam_chevron.py --check
  step art-decals python3 -I art/src/ui/decals.py --check
  # Report only: a missing id is not a failure (the fallback covers it).
  step assets-ids "$HB_ROOT/scripts/assets-sync.sh" --dry-run
  if [[ -x "${HB_BLENDER:-$HB_ROOT/art/tools/blender/blender}" ]]; then
    step art-renders "$HB_ROOT/scripts/art-render.sh"
  else
    info "art-renders: Blender is not installed (art/tools/README.md); contact sheets were not rendered"
    skip art-renders
  fi
else
  for n in art-palette art-bible art-silhouette art-looks art-licences art-credits art-chevron art-decals assets-ids art-renders; do skip "$n"; done
fi
if (($#)); then
  for s in "$@"; do
    step "spec ${s##*/}" "$HB_ROOT/scripts/test-file.sh" "$s"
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
