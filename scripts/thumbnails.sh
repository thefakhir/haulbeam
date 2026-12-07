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
# of full size for a quick look), --aura KEY (the mutation on the variant, default ionized).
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
hero() { "$BLENDER" --background --factory-startup --python art/src/hero/hero_frame.py -- "$@" | grep -E '^hero_frame:' || true; }
need_blender() { [[ -x "$BLENDER" ]] || die "Blender not found at $BLENDER (see art/tools/README.md), or set HB_BLENDER."; }

case "$MODE" in
  probe)
    need_blender
    "$BLENDER" --background --factory-startup --python art/src/hero/hero_frame.py -- --probe >/dev/null \
      || die "the hero layout is off bible 8 (see art/renders/hero/hero_base.json)"
    echo "hero layout: matches bible 8 within the tolerance"
    exit 0
    ;;
  all)
    need_blender
    for shot in base aura icon; do
      info "hero_frame: $shot"
      hero --shot "$shot" --samples "$SAMPLES" --percent "$PERCENT" --aura "$AURA"
      [[ -f "art/renders/hero/hero_$shot.png" ]] || die "Blender did not write hero_$shot.png"
    done
    ;;
esac

args=()
[[ "$MODE" == fallback ]] && args+=(--fallback)
[[ -n "$INGAME" ]] && args+=(--ingame "$INGAME")
python3 -I tools/py/thumbnail_compose.py "${args[@]}"
