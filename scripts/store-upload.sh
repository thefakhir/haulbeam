#!/usr/bin/env bash
# Upload the store page images (experience icon, detail-page thumbnails, homepage thumbnails)
# through Open Cloud, then read each one back and fail if Roblox does not show what was sent.
#
# Usage: store-upload.sh [--dry-run] --target test|prod [--yes-prod] --dir DIR [--manifest FILE]
#   --target    the experience: test (Haulbeam-TEST) or prod (Haulbeam). Required.
#   --yes-prod  required with --target prod (also for --dry-run). Pass it only after the owner
#               approved changing the PROD store page.
#   --dir       the folder holding the PNG files the manifest names.
#   --manifest  the manifest (default store/manifest.json): the icon file, the ordered detail-page
#               thumbnails with alt text, and the 2-5 homepage thumbnails. File names are relative
#               to --dir and may use only letters, digits, '.', '_' and '-'.
#   --dry-run   no key and no network call: checks the manifest and the files and prints the
#               requests it would send, with the key shown as <redacted>.
#
# Needs (not --dry-run): ASSETS in .envrc.secrets with asset:read, asset:write,
# universe.thumbnail:read and universe.thumbnail:write on the experience (see
# .envrc.secrets.example), the place and universe ids in .envrc, and the creator user id in
# asphalt.toml (the account that owns the experiences; images are created under it).
#
# Steps:
#   1. Each icon and detail-page image is created as an Image asset (Open Use, expected price 0)
#      and the operation is polled until it is done. The asset id is cached in
#      build/store-upload-state.json (git-ignored) under the file's sha256, so a re-run uploads
#      only new or changed files. A cached id is checked first (GET); a missing one is uploaded
#      again, a Rejected one stops the run.
#   2. The place icon is set (Update Asset, updateMask=icon).
#   3. The detail-page list is replaced as a whole (updateMask=previews). The list before the
#      change is printed first, so it can be put back by hand.
#   4. Homepage thumbnails are uploaded through the Thumbnail Personalization API (they get
#      their own homepage thumbnail ids, cached per universe and sha256) and the active set is
#      updated (or created when the universe has none).
#   5. Read back: the icon, the ordered previews with alt text, and the active homepage set
#      (as a set: order does not matter there). Any difference fails the run.
#
# Request shapes (checked against the docs on 2026-12-09):
#   [DOC] POST  /assets/v1/assets  multipart: request (JSON: assetType Image, displayName,
#               description, creationContext {creator {userId}, assetPrivacy OpenUse,
#               expectedPrice 0}), fileContent (the PNG)  -> Operation
#   [DOC] GET   /assets/v1/operations/{id}  -> {done, response {assetId, moderationResult}}
#   [DOC] GET   /assets/v1/assets/{id}?readMask=...
#   [DOC] PATCH /assets/v1/assets/{placeId}?updateMask=icon     request {assetId, icon: "assets/N"}
#   [DOC] PATCH /assets/v1/assets/{placeId}?updateMask=previews request {assetId, previews: [{asset,
#               altText}]} (replaces the whole list)
#   [DOC] POST  /thumbnail-personalization-api/v1/universes/{u}/thumbnails/uploads  multipart files
#               -> {fileToOperationIdDict}
#   [DOC] GET   .../thumbnails/uploads/status?operationIds=X -> {uploadThumbnailStatusDict: {X:
#               {homepageThumbnailId, assetId, moderationStatus}}}; an operation is done once it
#               appears in the dict (the uploadStatus values 1 and 2 are not documented)
#   [DOC] GET   .../thumbnails  -> {homepageThumbnails: [...], nextCursor}
#   [DOC] GET   .../personalization?status=Active  -> {personalizedConfigs: [{id, thumbnails}]}
#   [DOC] POST  .../personalization/create {homepageThumbnailIds} or /update {id, homepageThumbnailIds}
#   The docs warn that the personalization calls can answer 200 without applying the change,
#   which is why the set is read back.
#   Seen on TEST (2026-12-09): every shape above worked as documented. Asset operations finished
#   within a few polls with moderationState Reviewing (Approved minutes later); homepage uploads
#   came back Approved; personalization/create applied at once. Not exercised yet: the /update
#   path (no active set existed) and a 200 that does not apply.
#
# The key never shows on a command line or in output (lib-cloud.sh). Creates (asset and
# homepage uploads) are not retried on 5xx: they may have landed. Their operation ids are saved
# right away, so a re-run resumes polling instead of uploading again.
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"

TARGET=""
YES_PROD=0
DRY=0
DIR=""
MANIFEST="$HB_ROOT/store/manifest.json"
STATE="$HB_ROOT/build/store-upload-state.json"
POLL_TRIES="${STORE_POLL_TRIES:-30}"   # operation polls, 2 s apart
READBACK_TRIES="${STORE_READBACK_TRIES:-6}"   # homepage read-backs, 10 s apart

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
  die "--target prod changes the live store page; it needs --yes-prod (only after the owner approved it)."
fi
if [[ "$TARGET" == "prod" ]]; then
  UNIVERSE_VAR="HB_PROD_UNIVERSE_ID"; PLACE_VAR="HB_PROD_PLACE_ID"
else
  UNIVERSE_VAR="HB_TEST_UNIVERSE_ID"; PLACE_VAR="HB_TEST_PLACE_ID"
fi
UNIVERSE="${!UNIVERSE_VAR:-}"
PLACE="${!PLACE_VAR:-}"

cloud_need_tools
[[ -d "$DIR" ]] || die "--dir $DIR is not a folder."
DIR="$(cd "$DIR" && pwd)"
[[ -f "$MANIFEST" ]] || die "no manifest at $MANIFEST."
jq -e . "$MANIFEST" >/dev/null 2>&1 || die "$MANIFEST is not valid JSON."

# ----- Manifest and file checks (also in --dry-run) -----

# png_size FILE : prints "W H" from the PNG header, or fails.
png_size() {
  local sig w h
  sig="$(od -An -tx1 -N8 "$1" | tr -d ' \n')"
  [[ "$sig" == "89504e470d0a1a0a" ]] || return 1
  w="$(od -An -tu4 --endian=big -j16 -N4 "$1" | tr -d ' ')"
  h="$(od -An -tu4 --endian=big -j20 -N4 "$1" | tr -d ' ')"
  printf '%s %s\n' "$w" "$h"
}

# check_file NAME : the file exists in DIR, has a safe name and is a PNG.
check_file() {
  local name="$1"
  [[ "$name" =~ ^[A-Za-z0-9._-]+\.png$ ]] || die "manifest file name '$name' must be a .png with only letters, digits, '.', '_' and '-'."
  [[ -f "$DIR/$name" ]] || die "$name is not in $DIR."
  png_size "$DIR/$name" >/dev/null || die "$name is not a PNG."
}

ICON="$(jq -r '.icon // empty' "$MANIFEST")"
[[ -n "$ICON" ]] || die "the manifest has no icon."
mapfile -t PREVIEW_FILES < <(jq -r '.previews[]?.file' "$MANIFEST")
mapfile -t HOME_FILES < <(jq -r '.homepage[]?' "$MANIFEST")
((${#PREVIEW_FILES[@]} >= 1 && ${#PREVIEW_FILES[@]} <= 10)) || die "the manifest needs 1 to 10 previews (Roblox allows up to 10 images or videos)."
((${#HOME_FILES[@]} >= 2 && ${#HOME_FILES[@]} <= 5)) || die "the manifest needs 2 to 5 homepage thumbnails (personalization starts at 2; the API takes up to 5)."
jq -e '[.previews[] | (.altText | type == "string" and length > 0)] | all' "$MANIFEST" >/dev/null \
  || die "every preview needs a non-empty altText."
[[ "$(jq '[.homepage[]] | length == (unique | length)' "$MANIFEST")" == true ]] || die "the homepage list names a file twice."

check_file "$ICON"
read -r iw ih < <(png_size "$DIR/$ICON")
((iw == ih && iw >= 512)) || die "the icon must be square and at least 512x512 ($ICON is ${iw}x${ih})."
for f in "${PREVIEW_FILES[@]}"; do check_file "$f"; done
for f in "${HOME_FILES[@]}"; do
  check_file "$f"
  read -r w h < <(png_size "$DIR/$f")
  ((w <= 1920 && h <= 1080)) || die "homepage thumbnail $f is ${w}x${h}; Roblox asks for at most 1920x1080."
  (($(wc -c <"$DIR/$f") < 3 * 1024 * 1024)) || die "homepage thumbnail $f is over 3 MB."
done

# The creator of the image assets: the user in asphalt.toml (assets-sync.sh uses the same).
CREATOR="$(sed -n 's/^id = \([0-9][0-9]*\)$/\1/p' asphalt.toml | head -n 1)"
is_uint "$CREATOR" || die "no numeric creator id in asphalt.toml."
grep -q '^type = "user"$' asphalt.toml || die "asphalt.toml's creator is not a user; this script creates images under a user."

# Image assets needed (icon + previews), deduplicated by file name.
mapfile -t ASSET_FILES < <(printf '%s\n' "$ICON" "${PREVIEW_FILES[@]}" | awk '!seen[$0]++')

# ----- State file -----
mkdir -p "$(dirname "$STATE")"
[[ -f "$STATE" ]] || echo '{"images": {}, "homepage": {}}' >"$STATE"
jq -e '.images and .homepage' "$STATE" >/dev/null 2>&1 || die "$STATE is not a state file this script wrote; move it away to start over."

state_set() { # state_set JQ_FILTER [jq args...]
  local filter="$1"; shift
  jq "$@" "$filter" "$STATE" >"$STATE.tmp" && mv "$STATE.tmp" "$STATE"
}

declare -A SHA
for f in "${ASSET_FILES[@]}" "${HOME_FILES[@]}"; do SHA["$f"]="$(file_sha256 "$DIR/$f")"; done

ASSETS_URL="$CLOUD_BASE/assets/v1/assets"
TP_URL="$CLOUD_BASE/thumbnail-personalization-api/v1/universes/$UNIVERSE"

# ----- Dry run -----
if ((DRY)); then
  info "dry run: target $TARGET, place ${PLACE:-<$PLACE_VAR missing>}, universe ${UNIVERSE:-<$UNIVERSE_VAR missing>}, key $(redact_key)"
  info "manifest $MANIFEST, images from $DIR"
  for f in "${ASSET_FILES[@]}"; do
    cached="$(jq -r --arg s "${SHA[$f]}" '.images[$s].assetId // empty' "$STATE")"
    if [[ -n "$cached" ]]; then
      echo "  GET   $ASSETS_URL/$cached?readMask=moderationResult  ($f, cached; uploaded again only if gone)"
    else
      echo "  POST  $ASSETS_URL  multipart request={assetType: Image, displayName: \"Haulbeam ${f%.png}\", creationContext: {creator: {userId: $CREATOR}, assetPrivacy: OpenUse, expectedPrice: 0}} fileContent=@$f"
      echo "  GET   $CLOUD_BASE/assets/v1/operations/<operationId>  (poll until done)"
    fi
  done
  echo "  GET   $ASSETS_URL/${PLACE:-<place>}?readMask=icon,previews  (print the current icon and list)"
  echo "  PATCH $ASSETS_URL/${PLACE:-<place>}?updateMask=icon  request={assetId: ${PLACE:-<place>}, icon: \"assets/<id of $ICON>\"}"
  echo "  PATCH $ASSETS_URL/${PLACE:-<place>}?updateMask=previews  request={assetId: ${PLACE:-<place>}, previews: ["
  jq -r '.previews[] | "          {asset: \"assets/<id of \(.file)>\", altText: \(.altText | @json)}"' "$MANIFEST"
  echo "        ]}"
  echo "  GET   $TP_URL/thumbnails  (check cached homepage thumbnail ids)"
  for f in "${HOME_FILES[@]}"; do
    cached="$(jq -r --arg u "${UNIVERSE:-none}" --arg s "${SHA[$f]}" '.homepage[$u][$s].homepageThumbnailId // empty' "$STATE")"
    if [[ -n "$cached" ]]; then
      echo "  (homepage $f: cached id $cached)"
    else
      echo "  POST  $TP_URL/thumbnails/uploads  multipart files=@$f"
      echo "  GET   $TP_URL/thumbnails/uploads/status?operationIds=<operationId>  (poll)"
    fi
  done
  echo "  GET   $TP_URL/personalization?status=Active"
  echo "  POST  $TP_URL/personalization/update  {id: <active config id>, homepageThumbnailIds: [${#HOME_FILES[@]} ids]}  (or /create when none is active)"
  echo "  GET   $ASSETS_URL/${PLACE:-<place>}?readMask=icon,previews and $TP_URL/personalization?status=Active  (read back)"
  missing=()
  [[ -n "$UNIVERSE" ]] || missing+=("$UNIVERSE_VAR")
  [[ -n "$PLACE" ]] || missing+=("$PLACE_VAR")
  [[ -n "${ASSETS:-}" ]] || missing+=("ASSETS")
  ((${#missing[@]})) && info "still missing for a real run: ${missing[*]}"
  exit 0
fi

# ----- Real run -----
guard_secrets_ignored
require_vars ASSETS "$UNIVERSE_VAR" "$PLACE_VAR"
cloud_init
KEY="$(cloud_key_file ASSETS)"
TMP="$(cloud_tmpdir)"
info "target $TARGET: place $PLACE, universe $UNIVERSE"

# poll_operation OPERATION_ID OUTFILE : polls an assets operation until done; fails on error or timeout.
poll_operation() {
  local op="$1" out="$2" i code
  for ((i = 1; i <= POLL_TRIES; i++)); do
    if code="$(cloud_request "$KEY" "$out" -- "$CLOUD_BASE/assets/v1/operations/$op")"; then
      if [[ "$(jq -r '.done // false' "$out")" == true ]]; then
        if jq -e '.error' "$out" >/dev/null 2>&1; then
          echo "operation $op failed: $(jq -r '.error.message // .error.code' "$out")" >&2
          return 1
        fi
        return 0
      fi
    else
      echo "operation $op: HTTP $code ($(cloud_error_summary "$out"))" >&2
      return 1
    fi
    sleep 2
  done
  echo "operation $op not done after $POLL_TRIES polls; run again to resume." >&2
  return 1
}

# operation_id FILE : the operation id from a create/update response.
operation_id() { jq -r '.operationId // (.path // "" | sub("^operations/"; "")) // empty' "$1"; }

declare -A ASSET_ID MOD_STATE
# 1. Image assets.
for f in "${ASSET_FILES[@]}"; do
  sha="${SHA[$f]}"
  id="$(jq -r --arg s "$sha" '.images[$s].assetId // empty' "$STATE")"
  if [[ -n "$id" ]]; then
    if code="$(cloud_request "$KEY" "$TMP/asset.json" -- "$ASSETS_URL/$id?readMask=moderationResult")"; then
      state="$(jq -r '.moderationResult.moderationState // "Unknown"' "$TMP/asset.json")"
      [[ "$state" == "Rejected" ]] && die "$f (asset $id) was rejected by moderation; replace the image."
      ASSET_ID["$f"]="$id"; MOD_STATE["$f"]="$state"
      echo "image $f: cached asset $id ($state)"
      continue
    elif [[ "$code" != "404" ]]; then
      die "could not read asset $id for $f (HTTP $code: $(cloud_error_summary "$TMP/asset.json"))."
    fi
    info "$f: cached asset $id is gone; uploading again"
    state_set 'del(.images[$s])' --arg s "$sha"
  fi
  op="$(jq -r --arg s "$sha" '.pendingImages[$s] // empty' "$STATE")"
  if [[ -z "$op" ]]; then
    stage="$TMP/upload"; mkdir -p "$stage"; cp "$DIR/$f" "$stage/$f"
    jq -n --arg name "Haulbeam ${f%.png}" --arg uid "$CREATOR" \
      '{assetType: "Image", displayName: $name, description: "Haulbeam store page image",
        creationContext: {creator: {userId: $uid}, assetPrivacy: "OpenUse", expectedPrice: 0}}' >"$TMP/request.json"
    if ! code="$(cloud_request --no-retry-5xx "$KEY" "$TMP/create.json" -X POST \
        -F "request=<$TMP/request.json;type=application/json" -F "fileContent=@$stage/$f;type=image/png" \
        -- "$ASSETS_URL")"; then
      die "upload of $f failed (HTTP $code: $(cloud_error_summary "$TMP/create.json"))."
    fi
    op="$(operation_id "$TMP/create.json")"
    [[ -n "$op" ]] || die "upload of $f answered without an operation id."
    state_set '.pendingImages[$s] = $op' --arg s "$sha" --arg op "$op"
  else
    info "$f: resuming operation $op"
  fi
  poll_operation "$op" "$TMP/op.json" || die "upload of $f did not finish."
  id="$(jq -r '.response.assetId // empty' "$TMP/op.json")"
  is_uint "$id" || die "operation $op for $f has no asset id."
  state="$(jq -r '.response.moderationResult.moderationState // "Unknown"' "$TMP/op.json")"
  state_set '.images[$s] = {assetId: $id, file: $f, uploadedAt: $at} | del(.pendingImages[$s])' \
    --arg s "$sha" --arg id "$id" --arg f "$f" --arg at "$(utc_now)"
  ASSET_ID["$f"]="$id"; MOD_STATE["$f"]="$state"
  echo "image $f: uploaded as asset $id ($state)"
done

# update_place MASK REQUEST_FILE : Update Asset on the place; polls the operation when not done.
update_place() {
  local mask="$1" req="$2" code op
  if ! code="$(cloud_request "$KEY" "$TMP/update.json" -X PATCH \
      -F "request=<$req;type=application/json" -- "$ASSETS_URL/$PLACE?updateMask=$mask")"; then
    die "updateMask=$mask failed (HTTP $code: $(cloud_error_summary "$TMP/update.json"))."
  fi
  if jq -e 'has("done") and .done == false' "$TMP/update.json" >/dev/null 2>&1; then
    op="$(operation_id "$TMP/update.json")"
    [[ -n "$op" ]] && { poll_operation "$op" "$TMP/op.json" || die "updateMask=$mask did not finish."; }
  fi
  return 0
}

read_place() { # read_place OUTFILE
  local code
  code="$(cloud_request "$KEY" "$1" -- "$ASSETS_URL/$PLACE?readMask=icon,previews")" \
    || die "could not read the place (HTTP $code: $(cloud_error_summary "$1"))."
}

# Normalised forms for comparing: the icon's asset id, and [{id, altText}] for the previews.
ICON_NORM='(.icon // "") | (capture("(?<n>[0-9]+)$").n // "")'
PREV_NORM='[(.previews // [])[] | {id: ((.asset // "") | (capture("(?<n>[0-9]+)$").n // "")), altText: (.altText // "")}]'

read_place "$TMP/before.json"
echo "before: icon $(jq -r "$ICON_NORM" "$TMP/before.json"), previews $(jq -c "$PREV_NORM | map(.id)" "$TMP/before.json")"
jq -c "{icon: ($ICON_NORM), previews: ($PREV_NORM)}" "$TMP/before.json" >"$(dirname "$STATE")/store-upload-before-$TARGET-$(date -u +%Y%m%dT%H%M%SZ).json"

# 2. Icon.
jq -n --arg p "$PLACE" --arg a "assets/${ASSET_ID[$ICON]}" '{assetId: $p, icon: $a}' >"$TMP/icon-req.json"
update_place icon "$TMP/icon-req.json"
echo "icon: set to asset ${ASSET_ID[$ICON]}"

# 3. Previews (the whole ordered list).
ids_json="$(for f in "${PREVIEW_FILES[@]}"; do printf '%s\t%s\n' "$f" "${ASSET_ID[$f]}"; done \
  | jq -R -s 'split("\n") | map(select(length > 0) | split("\t") | {(.[0]): .[1]}) | add')"
jq --arg p "$PLACE" --argjson ids "$ids_json" \
  '{assetId: $p, previews: [.previews[] | {asset: ("assets/" + $ids[.file]), altText: .altText}]}' \
  "$MANIFEST" >"$TMP/prev-req.json"
WANT_PREVIEWS="$(jq -c '[.previews[] | {id: (.asset | sub("^assets/"; "")), altText}]' "$TMP/prev-req.json")"
update_place previews "$TMP/prev-req.json"
echo "previews: set ${#PREVIEW_FILES[@]} images"

# 4. Homepage thumbnails.
list_homepage() { # list_homepage OUTFILE : all homepage thumbnails, every page, as one array
  local out="$1" cursor="" code page="$TMP/hp-page.json"
  echo '[]' >"$out"
  while :; do
    local url="$TP_URL/thumbnails?limit=50"
    [[ -n "$cursor" ]] && url+="&nextCursor=$(jq -rn --arg c "$cursor" '$c | @uri')"
    code="$(cloud_request "$KEY" "$page" -- "$url")" \
      || die "could not list homepage thumbnails (HTTP $code: $(cloud_error_summary "$page"))."
    jq -s '.[0] + (.[1].homepageThumbnails // [])' "$out" "$page" >"$out.tmp" && mv "$out.tmp" "$out"
    cursor="$(jq -r '.nextCursor // empty' "$page")"
    [[ -n "$cursor" ]] || break
  done
}

list_homepage "$TMP/hp-all.json"
declare -A HP_ID
for f in "${HOME_FILES[@]}"; do
  sha="${SHA[$f]}"
  id="$(jq -r --arg u "$UNIVERSE" --arg s "$sha" '.homepage[$u][$s].homepageThumbnailId // empty' "$STATE")"
  if [[ -n "$id" ]]; then
    if jq -e --arg id "$id" 'any(.[]; .homepageThumbnailId == $id)' "$TMP/hp-all.json" >/dev/null; then
      st="$(jq -r --arg id "$id" '.[] | select(.homepageThumbnailId == $id) | .moderationStatus' "$TMP/hp-all.json")"
      [[ "$st" == "Rejected" ]] && die "homepage thumbnail $f ($id) was rejected by moderation; replace the image."
      HP_ID["$f"]="$id"
      echo "homepage $f: cached thumbnail $id ($st)"
      continue
    fi
    info "$f: cached homepage thumbnail $id is gone; uploading again"
    state_set 'del(.homepage[$u][$s])' --arg u "$UNIVERSE" --arg s "$sha"
  fi
  op="$(jq -r --arg u "$UNIVERSE" --arg s "$sha" '.pendingHomepage[$u][$s] // empty' "$STATE")"
  if [[ -z "$op" ]]; then
    stage="$TMP/upload"; mkdir -p "$stage"; cp "$DIR/$f" "$stage/$f"
    if ! code="$(cloud_request --no-retry-5xx "$KEY" "$TMP/hp-up.json" -X POST \
        -F "files=@$stage/$f;type=image/png" -- "$TP_URL/thumbnails/uploads")"; then
      die "homepage upload of $f failed (HTTP $code: $(cloud_error_summary "$TMP/hp-up.json"))."
    fi
    op="$(jq -r '(.fileToOperationIdDict // {}) | to_entries | .[0].value // empty' "$TMP/hp-up.json")"
    [[ -n "$op" ]] || die "homepage upload of $f answered without an operation id."
    state_set '.pendingHomepage[$u][$s] = $op' --arg u "$UNIVERSE" --arg s "$sha" --arg op "$op"
  else
    info "$f: resuming homepage operation $op"
  fi
  id=""
  for ((i = 1; i <= POLL_TRIES; i++)); do
    if code="$(cloud_request "$KEY" "$TMP/hp-st.json" -- "$TP_URL/thumbnails/uploads/status?operationIds=$(jq -rn --arg o "$op" '$o | @uri')")"; then
      id="$(jq -r --arg o "$op" '(.uploadThumbnailStatusDict // {})[$o].homepageThumbnailId // empty' "$TMP/hp-st.json")"
      [[ -n "$id" ]] && break
    else
      die "homepage status for $f: HTTP $code ($(cloud_error_summary "$TMP/hp-st.json"))."
    fi
    sleep 2
  done
  [[ -n "$id" ]] || die "homepage upload of $f not processed after $POLL_TRIES polls; run again to resume."
  st="$(jq -r --arg o "$op" '.uploadThumbnailStatusDict[$o].moderationStatus // "Unknown"' "$TMP/hp-st.json")"
  hp_asset="$(jq -r --arg o "$op" '.uploadThumbnailStatusDict[$o].assetId // empty' "$TMP/hp-st.json")"
  state_set '.homepage[$u][$s] = {homepageThumbnailId: $id, assetId: $a, file: $f, uploadedAt: $at} | del(.pendingHomepage[$u][$s])' \
    --arg u "$UNIVERSE" --arg s "$sha" --arg id "$id" --arg a "$hp_asset" --arg f "$f" --arg at "$(utc_now)"
  HP_ID["$f"]="$id"
  echo "homepage $f: uploaded as thumbnail $id (asset ${hp_asset:-?}, $st)"
done
WANT_HP="$(for f in "${HOME_FILES[@]}"; do echo "${HP_ID[$f]}"; done | jq -R -s -c 'split("\n") | map(select(length > 0)) | sort')"

active_set() { # active_set OUTFILE : prints the active config's id and its active thumbnail ids (sorted JSON)
  local code
  code="$(cloud_request "$KEY" "$1" -- "$TP_URL/personalization?status=Active")" \
    || die "could not read the active homepage set (HTTP $code: $(cloud_error_summary "$1"))."
}
ACTIVE_IDS='[(.personalizedConfigs // [])[0].thumbnails[]? | select((.personalizedThumbnailStatus // "Active") == "Active") | .homepageThumbnailId] | sort'

active_set "$TMP/active.json"
cfg="$(jq -r '(.personalizedConfigs // [])[0].id // empty' "$TMP/active.json")"
have="$(jq -c "$ACTIVE_IDS" "$TMP/active.json")"
echo "homepage before: config ${cfg:-none}, active $have"
if [[ "$have" == "$WANT_HP" ]]; then
  echo "homepage: the active set already matches"
else
  jq -n --argjson ids "$WANT_HP" --arg id "$cfg" \
    'if $id == "" then {homepageThumbnailIds: $ids} else {id: $id, homepageThumbnailIds: $ids} end' >"$TMP/hp-set.json"
  if [[ -n "$cfg" ]]; then verb=update; else verb=create; fi
  if ! code="$(cloud_request "$KEY" "$TMP/hp-set-resp.json" -X POST -H "Content-Type: application/json" \
      --data-binary @"$TMP/hp-set.json" -- "$TP_URL/personalization/$verb")"; then
    die "personalization/$verb failed (HTTP $code: $(cloud_error_summary "$TMP/hp-set-resp.json"))."
  fi
  echo "homepage: personalization/$verb answered HTTP $code"
fi

# 5. Read back.
fail=0
read_place "$TMP/after.json"
got_icon="$(jq -r "$ICON_NORM" "$TMP/after.json")"
if [[ "$got_icon" == "${ASSET_ID[$ICON]}" ]]; then
  echo "read back icon: OK (asset $got_icon, ${MOD_STATE[$ICON]:-?})"
else
  echo "read back icon: MISMATCH (want ${ASSET_ID[$ICON]}, Roblox shows ${got_icon:-none})"; fail=1
fi
got_prev="$(jq -c "$PREV_NORM" "$TMP/after.json")"
if [[ "$got_prev" == "$WANT_PREVIEWS" ]]; then
  echo "read back previews: OK, in order:"
  for f in "${PREVIEW_FILES[@]}"; do echo "  ${ASSET_ID[$f]}  ${MOD_STATE[$f]:-?}  $f"; done
else
  echo "read back previews: MISMATCH"; echo "  want $WANT_PREVIEWS"; echo "  got  $got_prev"; fail=1
fi
hp_ok=0
for ((i = 1; i <= READBACK_TRIES; i++)); do
  active_set "$TMP/active.json"
  have="$(jq -c "$ACTIVE_IDS" "$TMP/active.json")"
  if [[ "$have" == "$WANT_HP" ]]; then hp_ok=1; break; fi
  ((i < READBACK_TRIES)) && sleep 10
done
list_homepage "$TMP/hp-all.json"
if ((hp_ok)); then
  echo "read back homepage: OK, active set (config $(jq -r '.personalizedConfigs[0].id' "$TMP/active.json")):"
else
  echo "read back homepage: MISMATCH (want $WANT_HP, active $have)"; fail=1
fi
pending=0
for f in "${HOME_FILES[@]}"; do
  st="$(jq -r --arg id "${HP_ID[$f]}" '[.[] | select(.homepageThumbnailId == $id)][0] | "\(.moderationStatus // "?") \(.homepageThumbnailStatus // "?")"' "$TMP/hp-all.json")"
  [[ "$st" == Approved* ]] || pending=1
  echo "  ${HP_ID[$f]}  $st  $f"
done
if ((!hp_ok && pending)); then
  echo "note: some homepage thumbnails are not Approved yet; the set may apply only after moderation. Run again later (nothing is uploaded twice)."
fi
((fail)) && die "the store page does not match the manifest (see above)."
echo "store page on $TARGET matches the manifest."
