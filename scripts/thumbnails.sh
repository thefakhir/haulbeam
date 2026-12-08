#!/usr/bin/env bash
# Render the hero frame in Blender and compose the store thumbnails and icon (bible 8).
# Outputs go to the git-ignored art/renders/: the thumbnails are uploaded by hand in Creator Hub
# at launch, never by a script, and they are not committed.
#
# Usage: thumbnails.sh                 render base, aura and icon, then compose and check
#        thumbnails.sh --probe         only check the hero layout against bible 8 (no render)
#        thumbnails.sh --compose       only compose from the renders already in art/renders/hero
#        thumbnails.sh --fallback      compose, using the contact-sheet renders for any missing
#                                      hero render (run art-render.sh first)
#        thumbnails.sh --ingame FILE   also compose thumbnail_c.png from a PhotoStage capture
# Options for the render: --samples N (Cycles samples, default 32), --percent P (render at P%
# of full size for a quick look; compose then marks the thumbnails "draft" in report.json and
# exits 1, so a quick look is never uploaded), --aura KEY (the mutation on the variant, default
# ionized).
#
# Writes art/renders/hero/hero_{base,aura,icon}.png (+ .json: where the subjects land on screen)
# and art/renders/thumbnails/{thumbnail_a,thumbnail_b,thumbnail_c,icon_512}.png + report.json.
# Blender runs headless on the CPU (art/tools/README.md); set HB_BLENDER to use another one.
# Needs no keys. Slow: a full run renders three Cycles frames.
source "$(dirname "$0")/toolchain.sh"

MODE=all
SAMPLES=32
PERCENT=100
AURA=ionized
INGAME=""
while (($#)); do
  case "$1" in
    --probe) MODE=probe ;;
    --compose) MODE=compose ;;
    --fallback) MODE=fallback ;;
    --ingame) INGAME="${2:-}"; [[ -f "$INGAME" ]] || die "--ingame needs a PNG file"; shift ;;
    --samples) SAMPLES="${2:-}"; shift ;;
    --percent) PERCENT="${2:-}"; shift ;;
    --aura) AURA="${2:-}"; shift ;;
    *) die "usage: $(basename "$0") [--probe | --compose | --fallback] [--ingame FILE] [--samples N] [--percent P] [--aura KEY]" ;;
  esac
  shift
done

BLENDER="${HB_BLENDER:-$HB_ROOT/art/tools/blender/blender}"
# Blender exits 0 after a Python error unless told otherwise; --python-exit-code makes a crash fail.
blender_hero() { "$BLENDER" --background --factory-startup --python-exit-code 1 --python art/src/hero/hero_frame.py -- "$@"; }
hero() {
  local log status
  log="$(mktemp)"
  status=0
  blender_hero "$@" >"$log" 2>&1 || status=$?
  grep -E '^hero_frame:' "$log" || true
  ((status == 0)) || { tail -20 "$log" >&2; rm -f "$log"; die "hero_frame.py failed ($*)"; }
  rm -f "$log"
}
need_blender() { [[ -x "$BLENDER" ]] || die "Blender not found at $BLENDER (see art/tools/README.md), or set HB_BLENDER."; }

case "$MODE" in
  probe)
    need_blender
    rm -f art/renders/hero/hero_base.json
    blender_hero --probe >/dev/null 2>&1 \
      || die "the hero layout is off bible 8, or the script failed (see art/renders/hero/hero_base.json)"
    [[ -f art/renders/hero/hero_base.json ]] || die "the probe wrote no art/renders/hero/hero_base.json"
    echo "hero layout: matches bible 8 within the tolerance"
    exit 0
    ;;
  all)
    need_blender
    for shot in base aura icon; do
      info "hero_frame: $shot"
      # A stale render from an earlier run must never stand in for this one.
      rm -f "art/renders/hero/hero_$shot.png" "art/renders/hero/hero_$shot.json"
      hero --shot "$shot" --samples "$SAMPLES" --percent "$PERCENT" --aura "$AURA"
      [[ -f "art/renders/hero/hero_$shot.png" ]] || die "Blender did not write hero_$shot.png"
    done
    ;;
esac

args=()
[[ "$MODE" == fallback ]] && args+=(--fallback)
[[ -n "$INGAME" ]] && args+=(--ingame "$INGAME")
python3 -I tools/py/thumbnail_compose.py "${args[@]}"
