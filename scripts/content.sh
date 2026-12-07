#!/usr/bin/env bash
# Validate content/ and generate src/shared/content/generated.ts and generatedZones.ts from it.
# Usage: content.sh           validate, then write the generated files (commit them)
#        content.sh --check   validate, then fail if the committed generated file is stale
# Node only (zod, tsx); nothing here runs in Roblox. Needs no keys.
source "$(dirname "$0")/toolchain.sh"
need_node_deps
need_tool tsx "Run scripts/bootstrap.sh."

case "${1:-}" in
  "") args=() ;;
  --check) args=(--check) ;;
  *) die "unknown argument: $1 (expected nothing or --check)" ;;
esac

info "tsc -p tsconfig.tools.json"
tsc -p tsconfig.tools.json
info "codegen ${args[*]:-}"
tsx tools/codegen.ts "${args[@]}"
info "codegen-zones ${args[*]:-}"
tsx tools/codegen-zones.ts "${args[@]}"
