#!/usr/bin/env bash
# Rebuild every art asset from the vendor packs and compare with the committed art/out.
# Needs no keys. Slow (Blender restyles, then every render): run it when the restyle scripts or
# the packs change, not before every PR.
#
# Usage: art-rebuild.sh
#
# Steps:
#   1. art/tools/fetch_vendor.py: fetch the packs listed in art/vendor.lock.json and check them
#      by sha256 (a pack without a recorded URL must be fetched by hand first).
#   2. Check that art/tools/blender is Blender 5.3.0 (by its version; check the download itself
#      against art/tools/blender-5.3.0.sha256 as art/tools/README.md says).
#   3. Run every family's restyle in Blender, then the manifests and art/src/assets_manifest.py.
#   4. Compare triangles, bounds and slots of every .glb with the copy before the rebuild
#      (art/tools/glb_stats.py --diff), and render everything (art-render.sh --all).
# The rebuilt files are left in art/out for review with git diff; nothing is committed.
source "$(dirname "$0")/toolchain.sh"

BLENDER="${HB_BLENDER:-$HB_ROOT/art/tools/blender/blender}"
[[ -x "$BLENDER" ]] || die "Blender not found at $BLENDER. Fetch Blender 5.3.0 as art/tools/README.md says."
version="$("$BLENDER" --background --factory-startup --version 2>/dev/null | head -n 1)"
[[ "$version" == "Blender 5.3.0"* ]] || die "expected Blender 5.3.0, found: $version"

info "vendor packs"
python3 -I art/tools/fetch_vendor.py

tmp="$(mktemp -d "${TMPDIR:-/tmp}/haulbeam-art.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT
python3 -I art/tools/glb_stats.py >"$tmp/before.json"

blend() { "$BLENDER" --background --factory-startup --python "$@"; }
info "restyle: robots"
blend art/src/robots/restyle.py
python3 -I art/src/robots/palette_models.py
python3 -I art/src/robots/manifest.py
info "restyle: ship-beam-props"
blend art/src/ship-beam-props/restyle.py
blend art/src/ship-beam-props/suit.py
python3 -I art/src/ship-beam-props/manifest.py
info "restyle: environment"
blend art/src/environment/restyle.py
blend art/src/environment/materials.py
"$(dirname "$BLENDER")/5.3/python/bin/python3.13" -I art/src/environment/sky.py
python3 -I art/src/environment/manifest.py
python3 -I art/src/ui/beam_chevron.py
python3 -I art/src/assets_manifest.py

python3 -I art/tools/glb_stats.py >"$tmp/after.json"
info "differences from the files before the rebuild:"
python3 -I art/tools/glb_stats.py --diff "$tmp/before.json" "$tmp/after.json" || true
"$HB_ROOT/scripts/art-render.sh" --all
echo "rebuild done; review art/out with git diff and the contact sheets in art/renders/"
