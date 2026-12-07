#!/usr/bin/env bash
# Upload the game's art to Roblox with asphalt and record the asset ids.
#
# Usage: assets-sync.sh            upload new or changed files, then regenerate the asset table
#        assets-sync.sh --dry-run  list what would be uploaded; no key, no network call for uploads
#        assets-sync.sh --poll     print the moderation state of every recorded id (read only)
#
# Needs: ASSETS (in .envrc.secrets; Open Cloud asset:read and asset:write, created by the account
# that owns both experiences, or LoadAssetAsync refuses the assets). --dry-run needs no key.
#
# What gets uploaded is exactly the list in content/art.json5 (asphalt.toml is generated from it).
# asphalt hashes each file and uploads only hashes it has not seen; it writes asphalt.lock.toml
# (hash -> id) and art/ids/{models,images}.luau (path -> id). This script then runs content.sh,
# which copies the ids into src/shared/generated/art.ts. Commit all three on a branch: an ids
# change goes through a PR like any other change (plan 3.5).
#
# Every upload sends expectedPrice 0 (asphalt --expected-price 0; checked in asphalt 2.0.2's
# source, src/web_api.rs: the value is sent as creationContext.expectedPrice). If Roblox ever
# charges for an upload, the call fails instead of spending Robux. asphalt backs off on HTTP 429
# (x-ratelimit-reset or exponential), but it does not read quotas, so this script reads the
# upload quota first. The key reaches asphalt through its ASPHALT_API_KEY environment variable,
# never the command line.
#
# A .glb cannot be updated in place: a changed mesh gets a new asset id, and the old id keeps
# working until the lockfile moves. Pending or rejected assets fall back in game (AssetLoader).
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"

usage() { echo "usage: $(basename "$0") [--dry-run | --poll]" >&2; exit 2; }
MODE=sync
case "${1:-}" in
  "") ;;
  --dry-run) MODE=dry ;;
  --poll) MODE=poll ;;
  *) usage ;;
esac
(($# <= 1)) || usage
need_tool asphalt "Run scripts/bootstrap.sh (asphalt is pinned in rokit.toml)."
[[ -f asphalt.toml ]] || die "asphalt.toml is missing; run scripts/content.sh."

# The creator id from asphalt.toml (the account that owns the uploads).
creator_id() { sed -n 's/^id = \([0-9][0-9]*\)$/\1/p' asphalt.toml | head -n 1; }

if [[ "$MODE" == dry ]]; then
  info "asphalt sync --dry-run (no key, nothing is uploaded)"
  # asphalt exits non-zero when anything would be uploaded; that is a report, not an error.
  if asphalt sync cloud --dry-run 2>&1; then
    echo "assets: every file in content/art.json5 has an asset id"
  else
    echo "assets: some files have no asset id yet (they use the fallback until assets-sync.sh runs)"
  fi
  exit 0
fi

guard_secrets_ignored
require_vars ASSETS
cloud_init
KEY="$(cloud_key_file ASSETS)"
TMP="$(cloud_tmpdir)"

if [[ "$MODE" == poll ]]; then
  ids=()
  for f in art/ids/models.luau art/ids/images.luau; do
    [[ -f "$f" ]] || continue
    while IFS= read -r line; do ids+=("$line"); done < <(grep -o '"[^"]*"\] = "rbxassetid://[0-9]*"' "$f" | sed 's/^"\([^"]*\)"\] = "rbxassetid:\/\/\([0-9]*\)"$/\2 \1/')
  done
  ((${#ids[@]})) || die "no asset ids recorded yet in art/ids/."
  mkdir -p build
  echo "[]" >"$TMP/states.json"
  pending=0
  for entry in "${ids[@]}"; do
    id="${entry%% *}"
    path="${entry#* }"
    if code="$(cloud_request "$KEY" "$TMP/asset.json" -- "$CLOUD_BASE/assets/v1/assets/$id?readMask=moderationResult,state")"; then
      state="$(jq -r '.moderationResult.moderationState // "Unknown"' "$TMP/asset.json")"
    else
      state="HTTP $code"
    fi
    [[ "$state" == "Approved" ]] || pending=$((pending + 1))
    printf '%-10s %-14s %s\n' "$state" "$id" "$path"
    jq --arg id "$id" --arg path "$path" --arg state "$state" '. += [{id: $id, path: $path, state: $state}]' \
      "$TMP/states.json" >"$TMP/states.next" && mv "$TMP/states.next" "$TMP/states.json"
  done
  jq --arg at "$(utc_now)" '{checkedAt: $at, assets: .}' "$TMP/states.json" >build/asset-states.json
  info "wrote build/asset-states.json; $pending of ${#ids[@]} not Approved yet"
  exit 0
fi

# Quota check before a batch (plan 3.5). A failed read is reported, not fatal: asphalt still
# backs off on 429.
uid="$(creator_id)"
is_uint "$uid" || die "no numeric creator id in asphalt.toml."
if code="$(cloud_request "$KEY" "$TMP/quota.json" -- "$CLOUD_BASE/cloud/v2/users/$uid/asset-quotas?maxPageSize=50")"; then
  info "upload quotas:"
  jq -r '.assetQuotas[]? | "  \(.assetType // "?") \(.quotaType // "?"): \(.usage // 0) of \(.capacity // "?") per \(.period // "?")"' \
    "$TMP/quota.json" >&2 || true
else
  info "could not read upload quotas (HTTP $code: $(cloud_error_summary "$TMP/quota.json")); continuing"
fi

info "asphalt sync (expected price 0)"
ASPHALT_API_KEY="$ASSETS" asphalt sync --expected-price 0 cloud
info "regenerating the asset table"
"$HB_ROOT/scripts/content.sh"
echo "assets synced. Commit asphalt.lock.toml, art/ids/ and src/shared/generated/art.ts."
