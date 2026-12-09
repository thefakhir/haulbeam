#!/usr/bin/env bash
# Create the cosmetic game passes through Open Cloud, with their icons, and print the passId
# lines to paste into content/shop.json5.
#
# Usage: game-passes.sh [--dry-run] --target test|prod [--yes-prod] --dir DIR [--manifest FILE]
#   --target    the experience: test (Haulbeam-TEST) or prod (Haulbeam). Required.
#   --yes-prod  required with --target prod (also for --dry-run). Pass it only after the owner
#               approved creating the passes on PROD (normally at launch, docs/game-passes.md).
#   --dir       the folder holding the pass icon PNGs.
#   --manifest  the manifest (default store/manifest.json); its "passes" object maps each pass key
#               to its icon file in --dir.
#   --dry-run   no key and no network call: checks the inputs and prints the requests, key
#               shown as <redacted>.
#
# Where each field comes from:
#   key, name        content/shop.json5 (key, displayName); the docs table's Name row must match
#   description      docs/game-passes.md, the Description row of the pass table (the longer
#                    store text; shop.json5's description is the in-game shop line)
#   price            docs/game-passes.md, the Suggested price row ("99 Robux")
#   icon             the manifest's "passes" object, a file in --dir (512x512 PNG, at most 5 MB)
# Every pass is created for sale (isForSale true) at that price; change prices on the Creator
# Dashboard later without a code change, as the shop reads the live price.
#
# The passes on the experience are listed first; a pass whose name already exists there is
# skipped and its existing id is printed instead. A pass whose passId in content/shop.json5 is
# already non-zero is skipped too. Nothing in the repo is edited: paste the printed lines,
# run content.sh, and open a PR (docs/game-passes.md, "Pasting the ids in").
#
# Needs (not --dry-run): ASSETS in .envrc.secrets with game-pass:read and game-pass:write on
# the experience, and the universe id in .envrc.
#
# Request shapes (https://create.roblox.com/docs/cloud/reference/features/game-passes, checked
# on 2026-12-09):
#   [DOC] GET  /game-passes/v1/universes/{u}/game-passes/creator?pageSize=50[&pageToken=T]
#              -> {gamePasses: [{gamePassId, name, ...}], nextPageToken}
#   [DOC] POST /game-passes/v1/universes/{u}/game-passes  multipart: name, description, price,
#              isForSale, imageFile  -> {gamePassId, name, iconAssetId, priceInformation, ...}
#   A create is not retried on 5xx (it may have landed); a re-run lists first and skips it.
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"

TARGET=""
YES_PROD=0
DRY=0
DIR=""
MANIFEST="$HB_ROOT/store/manifest.json"
DOC="$HB_ROOT/docs/game-passes.md"
SHOP="$HB_ROOT/content/shop.json5"

usage() { echo "usage: $(basename "$0") [--dry-run] --target test|prod [--yes-prod] --dir DIR [--manifest FILE]" >&2; exit 2; }
while (($#)); do
  case "$1" in
    --dry-run) DRY=1 ;;
    --target) TARGET="${2:-}"; shift ;;
    --yes-prod) YES_PROD=1 ;;
    --dir) DIR="${2:-}"; shift ;;
    --manifest) MANIFEST="${2:-}"; shift ;;
    *) usage ;;
  esac
  shift
done
[[ "$TARGET" == "test" || "$TARGET" == "prod" ]] || usage
[[ -n "$DIR" ]] || usage
if [[ "$TARGET" == "prod" ]] && ((!YES_PROD)); then
  die "--target prod creates passes players can buy; it needs --yes-prod (only after the owner approved it)."
fi
if [[ "$TARGET" == "prod" ]]; then UNIVERSE_VAR="HB_PROD_UNIVERSE_ID"; else UNIVERSE_VAR="HB_TEST_UNIVERSE_ID"; fi
UNIVERSE="${!UNIVERSE_VAR:-}"

cloud_need_tools
need_node_deps
[[ -d "$DIR" ]] || die "--dir $DIR is not a folder."
DIR="$(cd "$DIR" && pwd)"
jq -e '.passes | type == "object"' "$MANIFEST" >/dev/null 2>&1 || die "$MANIFEST has no \"passes\" object."

# The passes from content/shop.json5 (JSON5, so node's json5 reads it): key, displayName, passId.
SHOP_JSON="$(node -e '
  const JSON5 = require("json5"), fs = require("fs");
  const shop = JSON5.parse(fs.readFileSync(process.argv[1], "utf8"));
  process.stdout.write(JSON.stringify(shop.passes.map(p => ({key: p.key, name: p.displayName, passId: p.passId}))));
' "$SHOP")" || die "could not read $SHOP."

# The pass table in docs/game-passes.md: the header row names the passes; rows are keyed by
# their first cell. Prints {key: {name, price, description}} using the "`key` in content" row.
DOC_JSON="$(awk -F'|' '
  function trim(s) { gsub(/^[ \t]+|[ \t]+$/, "", s); return s }
  /^\| Field \|/ { intable = 1; next }
  intable && /^\|---/ { next }
  intable && /^\|/ {
    row = trim($2); gsub(/`/, "", row)
    for (i = 3; i < NF; i++) { cell = trim($i); gsub(/`/, "", cell); printf "%s\t%d\t%s\n", row, i - 2, cell }
    next
  }
  intable { exit }
' "$DOC" | jq -R -s '
  split("\n") | map(select(length > 0) | split("\t") | {row: .[0], col: .[1], val: .[2]})
  | group_by(.col)
  | map(map({(.row): .val}) | add)
  | map({(.["key in content"]): {name: .Name, price: (.["Suggested price"] // "" | capture("^(?<n>[0-9]+) Robux$").n // null), description: .Description}})
  | add')" || die "could not read the pass table in $DOC."

mapfile -t KEYS < <(jq -r '.[].key' <<<"$SHOP_JSON")
((${#KEYS[@]})) || die "no passes in $SHOP."
declare -A NAME DESC PRICE ICON CUR_ID
for k in "${KEYS[@]}"; do
  NAME["$k"]="$(jq -r --arg k "$k" '.[] | select(.key == $k) | .name' <<<"$SHOP_JSON")"
  CUR_ID["$k"]="$(jq -r --arg k "$k" '.[] | select(.key == $k) | .passId' <<<"$SHOP_JSON")"
  doc_name="$(jq -r --arg k "$k" '.[$k].name // empty' <<<"$DOC_JSON")"
  [[ "$doc_name" == "${NAME[$k]}" ]] || die "$k: the docs table names it '${doc_name:-<missing>}', content/shop.json5 '${NAME[$k]}'."
  DESC["$k"]="$(jq -r --arg k "$k" '.[$k].description // empty' <<<"$DOC_JSON")"
  [[ -n "${DESC[$k]}" ]] || die "$k: no Description in the docs table."
  ((${#DESC[$k]} <= 1000)) || die "$k: the description is over 1,000 characters."
  PRICE["$k"]="$(jq -r --arg k "$k" '.[$k].price // empty' <<<"$DOC_JSON")"
  is_uint "${PRICE[$k]}" || die "$k: the Suggested price in the docs table is not '<number> Robux'."
  ICON["$k"]="$(jq -r --arg k "$k" '.passes[$k] // empty' "$MANIFEST")"
  [[ "${ICON[$k]}" =~ ^[A-Za-z0-9._-]+\.png$ ]] || die "$k: the manifest's passes entry must name a .png with a plain file name."
  [[ -f "$DIR/${ICON[$k]}" ]] || die "$k: ${ICON[$k]} is not in $DIR."
  (($(wc -c <"$DIR/${ICON[$k]}") <= 5 * 1024 * 1024)) || die "$k: ${ICON[$k]} is over 5 MB."
done

GP_URL="$CLOUD_BASE/game-passes/v1/universes/${UNIVERSE:-<$UNIVERSE_VAR>}/game-passes"

if ((DRY)); then
  info "dry run: target $TARGET, universe ${UNIVERSE:-<$UNIVERSE_VAR missing>}, key $(redact_key)"
  echo "  GET  $GP_URL/creator?pageSize=50  (every page; skip names that exist)"
  for k in "${KEYS[@]}"; do
    if [[ "${CUR_ID[$k]}" != "0" ]]; then
      echo "  ($k: content/shop.json5 already has passId ${CUR_ID[$k]}; skipped)"
      continue
    fi
    echo "  POST $GP_URL  multipart:"
    echo "       name=${NAME[$k]}"
    echo "       description=${DESC[$k]}"
    echo "       price=${PRICE[$k]}  isForSale=true  imageFile=@${ICON[$k]}"
  done
  echo "then paste into content/shop.json5:"
  for k in "${KEYS[@]}"; do echo "  $k: passId: <new id>,"; done
  missing=()
  [[ -n "$UNIVERSE" ]] || missing+=("$UNIVERSE_VAR")
  [[ -n "${ASSETS:-}" ]] || missing+=("ASSETS")
  ((${#missing[@]})) && info "still missing for a real run: ${missing[*]}"
  exit 0
fi

guard_secrets_ignored
require_vars ASSETS "$UNIVERSE_VAR"
cloud_init
KEY="$(cloud_key_file ASSETS)"
TMP="$(cloud_tmpdir)"

# List every pass on the experience.
echo '[]' >"$TMP/all.json"
token=""
while :; do
  url="$GP_URL/creator?pageSize=50"
  [[ -n "$token" ]] && url+="&pageToken=$(jq -rn --arg t "$token" '$t | @uri')"
  code="$(cloud_request "$KEY" "$TMP/page.json" -- "$url")" \
    || die "could not list the game passes (HTTP $code: $(cloud_error_summary "$TMP/page.json"))."
  jq -s '.[0] + (.[1].gamePasses // [])' "$TMP/all.json" "$TMP/page.json" >"$TMP/all.next" && mv "$TMP/all.next" "$TMP/all.json"
  token="$(jq -r '.nextPageToken // empty' "$TMP/page.json")"
  [[ -n "$token" ]] || break
done
info "the experience has $(jq length "$TMP/all.json") game passes"

declare -A NEW_ID
for k in "${KEYS[@]}"; do
  if [[ "${CUR_ID[$k]}" != "0" ]]; then
    echo "$k: content/shop.json5 already has passId ${CUR_ID[$k]}; skipped"
    NEW_ID["$k"]="${CUR_ID[$k]}"
    continue
  fi
  existing="$(jq -r --arg n "${NAME[$k]}" '[.[] | select(.name == $n) | .gamePassId | tostring] | join(" ")' "$TMP/all.json")"
  if [[ -n "$existing" ]]; then
    [[ "$existing" == *" "* ]] && die "$k: more than one pass is named '${NAME[$k]}' ($existing); fix it on the dashboard."
    echo "$k: a pass named '${NAME[$k]}' exists ($existing); skipped"
    NEW_ID["$k"]="$existing"
    continue
  fi
  stage="$TMP/upload"; mkdir -p "$stage"; cp "$DIR/${ICON[$k]}" "$stage/${ICON[$k]}"
  if ! code="$(cloud_request --no-retry-5xx "$KEY" "$TMP/create.json" -X POST \
      --form-string "name=${NAME[$k]}" --form-string "description=${DESC[$k]}" \
      --form-string "price=${PRICE[$k]}" --form-string "isForSale=true" \
      -F "imageFile=@$stage/${ICON[$k]};type=image/png" -- "$GP_URL")"; then
    die "$k: create failed (HTTP $code: $(cloud_error_summary "$TMP/create.json")). Run again: passes already made are skipped."
  fi
  id="$(jq -r '.gamePassId // empty' "$TMP/create.json")"
  is_uint "$id" || die "$k: the create answered without a gamePassId."
  NEW_ID["$k"]="$id"
  echo "$k: created pass $id ('${NAME[$k]}', $(jq -r '.priceInformation.defaultPriceInRobux // "?"' "$TMP/create.json") Robux, for sale $(jq -r '.isForSale' "$TMP/create.json"), icon asset $(jq -r '.iconAssetId // "?"' "$TMP/create.json"))"
done

echo "paste into content/shop.json5 (target $TARGET), then run scripts/content.sh:"
for k in "${KEYS[@]}"; do echo "  $k: passId: ${NEW_ID[$k]},"; done
