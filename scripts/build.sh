#!/usr/bin/env bash
# Compile the game with roblox-ts, then build the place file with Rojo.
# Usage: build.sh            -> build/haulbeam.rbxl
#        build.sh --xml      -> build/haulbeam.rbxlx (readable, for checking place properties)
source "$(dirname "$0")/toolchain.sh"
need_node_deps
need_tool rojo "Run scripts/bootstrap.sh."

out="build/haulbeam.rbxl"
[[ "${1:-}" == "--xml" ]] && out="build/haulbeam.rbxlx"

# Fail early if content/ changed without regenerating src/shared/content/generated.ts.
"$HB_ROOT/scripts/content.sh" --check

info "rbxtsc -p ."
rbxtsc -p .

mkdir -p build
info "rojo build -> $out"
rojo build default.project.json -o "$out"
