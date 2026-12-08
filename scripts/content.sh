#!/usr/bin/env bash
# Validate content/ and generate the files built from it:
#   src/shared/content/generated.ts  (tools/codegen.ts, from content/*.json5)
#   src/shared/content/generatedZones.ts  (tools/codegen-zones.ts, from content/zones.json5)
#   src/shared/content/generatedRegistry.ts  (tools/codegen-registry.ts, from content/registry.json5)
#   src/shared/content/generatedExchange.ts  (tools/codegen-exchange.ts, from content/exchange.json5)
#   src/shared/content/generatedDrive.ts  (tools/codegen-drive.ts, from content/drive.json5)
#   src/shared/content/generatedFeed.ts  (tools/codegen-feed.ts, from content/feedTemplates.json5)
#   src/shared/content/generatedShop.ts  (tools/codegen-shop.ts, from content/shop.json5)
#   src/shared/content/generatedOnboarding.ts  (tools/codegen-onboarding.ts, from content/onboarding.json5)
#   src/shared/content/generatedBolt9.ts  (tools/codegen-bolt9.ts, from content/bolt9.json5)
#   asphalt.toml, src/shared/generated/art.ts  (tools/artgen.ts, from content/art.json5, the .glb
#     files, art/ids/ and content/generated/credits.json)
# Usage: content.sh           validate, then write the generated files (commit them)
#        content.sh --check   validate, then fail if a committed generated file is stale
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
info "codegen-registry ${args[*]:-}"
tsx tools/codegen-registry.ts "${args[@]}"
info "codegen-exchange ${args[*]:-}"
tsx tools/codegen-exchange.ts "${args[@]}"
info "codegen-drive ${args[*]:-}"
tsx tools/codegen-drive.ts "${args[@]}"
info "codegen-feed ${args[*]:-}"
tsx tools/codegen-feed.ts "${args[@]}"
info "codegen-shop ${args[*]:-}"
tsx tools/codegen-shop.ts "${args[@]}"
info "codegen-onboarding ${args[*]:-}"
tsx tools/codegen-onboarding.ts "${args[@]}"
info "codegen-bolt9 ${args[*]:-}"
tsx tools/codegen-bolt9.ts "${args[@]}"
info "artgen ${args[*]:-}"
mkdir -p src/shared/generated
tsx tools/artgen.ts "${args[@]}"
