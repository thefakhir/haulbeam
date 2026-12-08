#!/usr/bin/env bash
# Publish a place file to the TEST experience as a new published version.
#
# Usage: publish-test.sh [--dry-run] <place.rbxl|place.rbxlx>
#
# Needs: HB_TEST_UNIVERSE_ID, HB_TEST_PLACE_ID (in .envrc) and TEST_PUBLISH
# (in .envrc.secrets). On success it prints only the new version number on
# stdout, so you can chain it:  smoke-test.sh --version "$(publish-test.sh build/haulbeam.rbxl)" smoke/hello.luau
# Everything else goes to stderr. It also writes a local build record,
# build/releases/<commit>.json (git-ignored): commit, place sha256, TEST place
# and version; smoke-test.sh --version N adds its result to the same record.
# The commit and "dirty" come from build.sh's stamp (<file>.stamp); a file built
# from another commit than HEAD is refused, and a file with no matching stamp is
# recorded as dirty (fine for TEST; the PROD gate refuses it).
#
# --dry-run checks the file and settings, then prints the request it would
# send (method, URL, form fields, the key shown as <redacted>) without any
# network call. It works before the experience and keys exist.
#
# Sources:
#   Place publishing guide: https://create.roblox.com/docs/cloud/guides/usage-place-publishing
#   Assets API reference:   https://create.roblox.com/docs/cloud/reference/features/assets
#
# Request shapes:
#   [DOC] PATCH https://apis.roblox.com/assets/v1/assets/{placeId}, header x-api-key,
#         multipart form fields `request` (JSON text) and `fileContent` (the file).
#   [DOC] request = {"assetId": <placeId>, "assetType": "Place", "published": true};
#         without published=true the upload is saved but not published.
#   [DOC] content type: application/octet-stream for .rbxl, application/xml for .rbxlx.
#   [DOC] scope universe:publish on the universe; the key must belong to a user, not a group.
#   [DOC] response {"path": "operations/{operationId}"}; poll
#         GET https://apis.roblox.com/assets/v1/operations/{operationId} until done is true,
#         then read response.revisionId (the version number) or error {code, message}.
#   [ASSUMED] assetId sent as a JSON number, as in the guide's example (the
#         reference model types it as a string).
#   [ASSUMED] the published flag of the finished version is response.isPublished
#         (guide) or response.published (reference); we accept either.
#   [ASSUMED] polling every 2 s for up to 5 minutes is enough for a small place.
source "$(dirname "$0")/lib.sh"
source "$(dirname "$0")/lib-cloud.sh"
source "$(dirname "$0")/lib-release.sh"

usage() { echo "usage: $(basename "$0") [--dry-run] <place.rbxl|place.rbxlx>" >&2; exit 2; }

DRY=0
FILE=""
while (($#)); do
  case "$1" in
    --dry-run) DRY=1 ;;
    -h|--help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) [[ -z "$FILE" ]] || usage; FILE="$1" ;;
  esac
  shift
done
[[ -n "$FILE" ]] || usage

[[ -f "$FILE" ]] || die "place file not found: $FILE"
[[ -s "$FILE" ]] || die "place file is empty: $FILE"
case "$FILE" in
  *.rbxl) CTYPE="application/octet-stream" ;;
  *.rbxlx) CTYPE="application/xml" ;;
  *) die "place file must end in .rbxl or .rbxlx: $FILE" ;;
esac
command -v jq >/dev/null 2>&1 || die "jq is not installed."

# Which commit the bytes came from: build.sh's stamp next to the file. A file built from another
# commit than HEAD is refused, since its build record would be filed under the wrong commit.
read -r stamp_state stamp_detail <<<"$(build_stamp_status "$FILE")" || true
case "$stamp_state" in
  ok) STAMP_DIRTY="$stamp_detail"; STAMPED=true ;;
  other-commit) die "$(basename "$FILE") was built from commit ${stamp_detail:0:12}, but the checkout is at $(git -C "$HB_ROOT" rev-parse --short=12 HEAD). Run build.sh again (or check out that commit) first; nothing was sent." ;;
  *) STAMP_DIRTY=true; STAMPED=false; info "note: ${stamp_detail:-no build stamp}; the build record will not allow a PROD release." ;;
esac
[[ "$STAMPED" == "false" || "$STAMP_DIRTY" == "false" ]] || info "note: the file was built from a checkout with changes; the build record will not allow a PROD release."

POLL_EVERY="${HB_PUBLISH_POLL_EVERY:-2}"
POLL_LIMIT="${HB_PUBLISH_POLL_LIMIT:-300}"   # seconds

if ((DRY)); then
  missing=()
  for v in HB_TEST_UNIVERSE_ID HB_TEST_PLACE_ID TEST_PUBLISH; do
    [[ -n "${!v:-}" ]] || missing+=("$v")
  done
  place="${HB_TEST_PLACE_ID:-}"
  if [[ -n "$place" ]] && ! is_uint "$place"; then die "HB_TEST_PLACE_ID must be digits only."; fi
  [[ -n "$place" ]] || place="{HB_TEST_PLACE_ID}"
  if is_uint "$place"; then
    request_json="$(jq -cn --argjson id "$place" '{assetId: $id, assetType: "Place", published: true}')"
  else
    request_json='{"assetId": {HB_TEST_PLACE_ID}, "assetType": "Place", "published": true}'
  fi
  size="$(wc -c <"$FILE" | tr -d ' ')"
  echo "DRY RUN: no request is sent."
  echo "PATCH $CLOUD_BASE/assets/v1/assets/$place"
  echo "  header  x-api-key: $(redact_key)"
  echo "  form    request=$request_json"
  echo "  form    fileContent=@$(basename "$FILE");type=$CTYPE ($size bytes)"
  echo "then GET $CLOUD_BASE/assets/v1/operations/{operationId} every ${POLL_EVERY}s, up to ${POLL_LIMIT}s, until done=true"
  echo "then print response.revisionId"
  echo "then write build/releases/<commit>.json (commit, place sha256 $(file_sha256 "$FILE"), TEST version, dirty $STAMP_DIRTY, stamped $STAMPED)"
  if ((${#missing[@]})); then
    echo "pending: ${missing[*]} not set (needed for a real run)."
  else
    echo "settings: all present."
  fi
  exit 0
fi

guard_secrets_ignored
require_vars HB_TEST_UNIVERSE_ID HB_TEST_PLACE_ID TEST_PUBLISH
is_uint "$HB_TEST_UNIVERSE_ID" || die "HB_TEST_UNIVERSE_ID must be digits only."
is_uint "$HB_TEST_PLACE_ID" || die "HB_TEST_PLACE_ID must be digits only."

cloud_init
KEY="$(cloud_key_file TEST_PUBLISH)"
TMP="$(cloud_tmpdir)"
request_json="$(jq -cn --argjson id "$HB_TEST_PLACE_ID" '{assetId: $id, assetType: "Place", published: true}')"

info "uploading $(basename "$FILE") to TEST place $HB_TEST_PLACE_ID"
# No 5xx retry: a 5xx after the upload landed would publish a second version.
if ! code="$(cloud_request --no-retry-5xx "$KEY" "$TMP/upload.json" \
    -X PATCH \
    --form-string "request=$request_json" \
    -F "fileContent=@\"$FILE\";type=$CTYPE" \
    -- "$CLOUD_BASE/assets/v1/assets/$HB_TEST_PLACE_ID")"; then
  echo "upload failed: HTTP $code: $(cloud_error_summary "$TMP/upload.json")" >&2
  exit 1
fi

op_path="$(jq -r '.path // empty' "$TMP/upload.json")"
[[ "$op_path" =~ ^operations/[A-Za-z0-9_-]+$ ]] || die "unexpected upload response (no operations/ path): $(cloud_error_summary "$TMP/upload.json")"
info "accepted as $op_path; waiting for it to finish"

waited=0
while :; do
  if ! code="$(cloud_request "$KEY" "$TMP/op.json" -- "$CLOUD_BASE/assets/v1/$op_path")"; then
    echo "operation poll failed: HTTP $code: $(cloud_error_summary "$TMP/op.json")" >&2
    exit 1
  fi
  if [[ "$(jq -r '.done // false' "$TMP/op.json")" == "true" ]]; then break; fi
  ((waited >= POLL_LIMIT)) && die "publish still not done after ${POLL_LIMIT}s ($op_path)."
  sleep "$POLL_EVERY"
  waited=$((waited + POLL_EVERY))
done

if jq -e '.error' "$TMP/op.json" >/dev/null 2>&1; then
  echo "publish failed: $(jq -r '[.error.code // empty, .error.message // empty] | map(tostring) | join(": ")' "$TMP/op.json")" >&2
  exit 1
fi

version="$(jq -r '.response.revisionId // empty' "$TMP/op.json")"
is_uint "$version" || die "publish finished but no numeric response.revisionId was returned."
published="$(jq -r '.response | if has("isPublished") then .isPublished else (.published // false) end' "$TMP/op.json")"
[[ "$published" == "true" ]] || die "version $version was saved but is not published (check the key has universe:publish)."

info "published TEST place $HB_TEST_PLACE_ID version $version"
record="$(build_record_write "$FILE" "$HB_TEST_PLACE_ID" "$version" "$STAMP_DIRTY" "$STAMPED")"
info "build record: ${record#"$HB_ROOT"/}"
printf '%s\n' "$version"
