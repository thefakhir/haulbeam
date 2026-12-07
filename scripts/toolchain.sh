#!/usr/bin/env bash
# Toolchain helpers for the build, lint and test scripts. Source it; don't run it.
# Puts Rokit's tools (rojo, lune, stylua, selene) and the repo's node tools on PATH,
# and moves to the repo root so every relative path below means the same thing.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

export PATH="$HOME/.rokit/bin:$HB_ROOT/node_modules/.bin:$PATH"
cd "$HB_ROOT"

# need_tool NAME HINT : fail with a hint when a tool is missing.
need_tool() {
  command -v "$1" >/dev/null 2>&1 || die "$1 not found. $2"
}

need_node_deps() {
  [[ -x "$HB_ROOT/node_modules/.bin/rbxtsc" ]] || die "node packages are missing. Run scripts/bootstrap.sh."
}
