#!/usr/bin/env bash
# Render preview images and contact sheets of art whose .glb changed, into the git-ignored
# art/renders/ (plan 1.10 art guards, 3.1 art runs). Blender runs headless on the CPU.
#
# Usage: art-render.sh            render the .glb files that changed since the last render here
#        art-render.sh --all      render every .glb
#        art-render.sh --list     print what would be rendered and stop
#
# "Changed" means: the .glb's sha256 differs from the stamp written after its last render here
# (art/renders/.stamps/<family>/<name>.sha256). So a branch renders each new or changed asset
# once, and a rerun with nothing changed renders nothing. Contact sheets:
#   art/renders/robots/_sheet.png, art/renders/ship-beam-props/_sheet.png (composite.py),
#   (robots also refresh the committed art/out/robots/silhouettes.json the silhouette lint reads)
#   art/renders/environment/_sheet.png
# Blender: art/tools/blender/blender (git-ignored; fetch it as art/tools/README.md says, and it is
# checked against art/tools/blender-5.3.0.sha256 when downloaded). Set HB_BLENDER to use another.
# Needs no keys.
source "$(dirname "$0")/toolchain.sh"

MODE=changed
case "${1:-}" in
  "") ;;
  --all) MODE=all ;;
  --list) MODE=list ;;
  *) die "usage: $(basename "$0") [--all | --list]" ;;
esac

BLENDER="${HB_BLENDER:-$HB_ROOT/art/tools/blender/blender}"
STAMPS="$HB_ROOT/art/renders/.stamps"

# changed_in FAMILY : names (without .glb) of the family's .glb files to render.
changed_in() {
  local fam="$1" f name sha stamp
  for f in "art/out/$fam"/*.glb; do
    [[ -f "$f" ]] || continue
    name="$(basename "$f" .glb)"
    if [[ "$MODE" == all ]]; then echo "$name"; continue; fi
    sha="$(file_sha256 "$f")"
    stamp="$STAMPS/$fam/$name.sha256"
    [[ -f "$stamp" && "$(cat "$stamp")" == "$sha" ]] || echo "$name"
  done
}

file_sha256() { sha256sum "$1" | cut -d' ' -f1; }

stamp_all() {
  local fam="$1"; shift
  mkdir -p "$STAMPS/$fam"
  for name in "$@"; do file_sha256 "art/out/$fam/$name.glb" >"$STAMPS/$fam/$name.sha256"; done
}

mapfile -t robots < <(changed_in robots)
mapfile -t props < <(changed_in ship-beam-props)
mapfile -t env < <(changed_in environment)
total=$((${#robots[@]} + ${#props[@]} + ${#env[@]}))
info "to render: ${#robots[@]} robots, ${#props[@]} ship-beam-props, ${#env[@]} environment"
if [[ "$MODE" == list ]]; then
  printf '  robots/%s\n' "${robots[@]}"
  printf '  ship-beam-props/%s\n' "${props[@]}"
  printf '  environment/%s\n' "${env[@]}"
  exit 0
fi
((total > 0)) || { echo "art renders: nothing changed"; exit 0; }
[[ -x "$BLENDER" ]] || die "Blender not found at $BLENDER (see art/tools/README.md), or set HB_BLENDER."

run_blender() { "$BLENDER" --background --factory-startup --python "$@" >/dev/null; }

if ((${#robots[@]})); then
  info "robots: ${robots[*]}"
  run_blender art/src/robots/render.py -- "${robots[@]}"
  python3 -I art/src/robots/sheet.py
  # The committed 64 px silhouettes the silhouette lint reads. --write needs every robot's masks,
  # so a checkout that has never rendered the others renders all of them once.
  if ! python3 -I art/tools/check_silhouettes.py --write >/dev/null 2>&1; then
    run_blender art/src/robots/render.py -- --masks
    python3 -I art/tools/check_silhouettes.py --write >/dev/null
  fi
  stamp_all robots "${robots[@]}"
fi
if ((${#props[@]})); then
  info "ship-beam-props: ${props[*]}"
  run_blender art/src/ship-beam-props/render.py -- "${props[@]}"
  python3 -I art/src/ship-beam-props/composite.py
  stamp_all ship-beam-props "${props[@]}"
fi
if ((${#env[@]})); then
  info "environment: ${env[*]}"
  only="$(IFS=,; echo "${env[*]}")"
  run_blender art/src/environment/render.py -- --only "$only"
  stamp_all environment "${env[@]}"
fi
echo "art renders: $total assets rendered; contact sheets are in art/renders/<family>/_sheet.png"
