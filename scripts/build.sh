#!/usr/bin/env bash
# Compile the game with roblox-ts, then build the place file with Rojo.
# Usage: build.sh            -> build/haulbeam.rbxl
#        build.sh --xml      -> build/haulbeam.rbxlx (readable, for checking place properties)
# Next to the place file it writes <file>.stamp: the commit, whether the checkout had changes
# (untracked files included) and the file's sha256. publish-test.sh copies it into the build
# record, so the PROD gate knows which commit the bytes came from.
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"
source "$HB_ROOT/scripts/lib-release.sh"
need_node_deps
need_tool rojo "Run scripts/bootstrap.sh."

out="build/haulbeam.rbxl"
[[ "${1:-}" == "--xml" ]] && out="build/haulbeam.rbxlx"

# Taken before compiling: what the place file is built from.
stamp_commit="$(git rev-parse HEAD 2>/dev/null || true)"
stamp_dirty=true
if [[ -n "$stamp_commit" ]] && ! git_tree_dirty "$HB_ROOT"; then stamp_dirty=false; fi
rm -f "$out.stamp"

# Fail early if content/ changed without regenerating src/shared/content/generated.ts.
"$HB_ROOT/scripts/content.sh" --check

info "rbxtsc -p ."
rbxtsc -p .

mkdir -p build
info "rojo build -> $out"
rojo build default.project.json -o "$out"
build_stamp_write "$out" "$stamp_commit" "$stamp_dirty"
info "stamp -> $out.stamp: $(cat "$out.stamp")"
