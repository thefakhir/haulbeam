#!/usr/bin/env bash
# Install the pinned toolchain: Rokit tools from rokit.toml, then node packages from pnpm-lock.yaml.
# Usage: bootstrap.sh
# Rokit itself must already be installed for your user (see scripts/README.md).
source "$(dirname "$0")/toolchain.sh"

need_tool rokit "Install Rokit first: https://github.com/rojo-rbx/rokit#installation"
need_tool node "Install Node.js 20 or newer."

info "rokit install (rojo, lune, stylua, selene)"
# The tools and versions are pinned in rokit.toml, which is reviewed like any other code.
rokit install --no-trust-check

info "pnpm install"
if command -v pnpm >/dev/null 2>&1; then
  pnpm install --frozen-lockfile
else
  corepack pnpm install --frozen-lockfile
fi

info "versions"
rojo --version
lune --version
stylua --version
selene --version
echo "roblox-ts $(rbxtsc --version 2>/dev/null || echo '?')"
