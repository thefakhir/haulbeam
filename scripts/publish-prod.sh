#!/usr/bin/env bash
# Promote the exact place file that passed in TEST to the PROD experience.
#
# Usage: publish-prod.sh [--dry-run] <place.rbxl|place.rbxlx>
#
# It refuses (exit 1) unless all of these hold for the checkout's HEAD commit:
#   - build/releases/<commit>.json exists (publish-test.sh wrote it), carries build.sh's stamp
#     (so its commit is the one the bytes were built from), was built from a clean checkout
#     (untracked files count), is for HB_TEST_PLACE_ID, and its placeSha256 is this file's sha256;
#   - every required smoke script of the commit (smoke/*.luau, except those with a
#     "-- release: optional" line near the top) last ran "pass" against that TEST version, from
#     the file as committed (its git blob hash matches);
#   - the release spec run is complete and green: release-specs.sh lists nothing.
# The checks live in tools/release.ts and also run with --dry-run, so a refusal shows without
# any key.
#
# Then it prints the PROD universe and place, the commit and the TEST version, and asks you to
# type a confirmation. That confirmation stands for the user's approval: type it only after the
# user has approved this release in the session, never on your own judgement. There is no --yes.
# The confirmation is read from /dev/tty, so the real run needs a real terminal (the user's, or a
# tmux pane); from a shell without one it stops before any request.
#
# Needs: HB_PROD_UNIVERSE_ID, HB_PROD_PLACE_ID, HB_TEST_PLACE_ID (in .envrc) and PROD_PUBLISH
# (in .envrc.secrets; see .envrc.secrets.example for its scope). On success it prints only the
# new PROD version number on stdout and adds {placeId, version, at} to the record's "prod" list.
#
# --dry-run runs the checks, then prints the request it would send (key shown as <redacted>)
# without any network call. It never needs PROD_PUBLISH.
#
# Request shapes: the same Assets API publish as publish-test.sh (see the sources listed there):
#   [DOC] PATCH https://apis.roblox.com/assets/v1/assets/{placeId}, multipart fields `request`
#         {"assetId": <placeId>, "assetType": "Place", "published": true} and `fileContent`;
#         scope universe:publish on the PROD universe; poll GET /assets/v1/operations/{id}
#         until done, then read response.revisionId.
ORIG_PWD="$PWD"
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"
source "$HB_ROOT/scripts/lib-release.sh"

usage() { echo "usage: $(basename "$0") [--dry-run] <place.rbxl|place.rbxlx>" >&2; exit 2; }

DRY=0
FILE=""
while (($#)); do
  case "$1" in
    --dry-run) DRY=1 ;;
    --yes | -y) die "there is no --yes: the typed confirmation stands for the user's approval." ;;
    -h | --help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) [[ -z "$FILE" ]] || usage; FILE="$1" ;;
  esac
  shift
done
[[ -n "$FILE" ]] || usage
# toolchain.sh moved to the repo root; a relative path means the caller's folder.
[[ "$FILE" == /* ]] || FILE="$ORIG_PWD/$FILE"

[[ -f "$FILE" ]] || die "place file not found: $FILE"
[[ -s "$FILE" ]] || die "place file is empty: $FILE"
case "$FILE" in
  *.rbxl) CTYPE="application/octet-stream" ;;
  *.rbxlx) CTYPE="application/xml" ;;
  *) die "place file must end in .rbxl or .rbxlx: $FILE" ;;
esac
cloud_need_tools
need_node_deps
need_tool tsx "Run scripts/bootstrap.sh."

COMMIT="$(git rev-parse HEAD)" || die "not a git checkout."
SHA="$(file_sha256 "$FILE")"
RECORD="$BUILD_RECORD_DIR/$COMMIT.json"
if [[ -n "${HB_TEST_PLACE_ID:-}" ]]; then
  is_uint "$HB_TEST_PLACE_ID" || die "HB_TEST_PLACE_ID must be digits only."
fi

# ----- The gate: same in --dry-run and for real -----
info "checking ${COMMIT:0:12} against its TEST build record and the release spec run"
gate_status=0
tsx tools/release.ts gate --commit "$COMMIT" --sha256 "$SHA" --build-record "$RECORD" \
  --spec-record "$SPEC_RECORD_DIR/$COMMIT.json" --test-place "${HB_TEST_PLACE_ID:-}" || gate_status=$?
if ((gate_status == 1)); then
  echo "refused: nothing was sent to PROD." >&2
  exit 1
fi
((gate_status == 0)) || die "tools/release.ts failed; nothing was sent to PROD."
TEST_VERSION="$(jq -r '.testVersion' "$RECORD")"

POLL_EVERY="${HB_PUBLISH_POLL_EVERY:-2}"
POLL_LIMIT="${HB_PUBLISH_POLL_LIMIT:-300}" # seconds

if ((DRY)); then
  missing=()
  for v in HB_PROD_UNIVERSE_ID HB_PROD_PLACE_ID HB_TEST_PLACE_ID PROD_PUBLISH; do
    [[ -n "${!v:-}" ]] || missing+=("$v")
  done
  place="${HB_PROD_PLACE_ID:-}"
  if [[ -n "$place" ]] && ! is_uint "$place"; then die "HB_PROD_PLACE_ID must be digits only."; fi
  if [[ -n "$place" ]]; then
    request_json="$(jq -cn --argjson id "$place" '{assetId: $id, assetType: "Place", published: true}')"
  else
    place="{HB_PROD_PLACE_ID}"
    request_json='{"assetId": {HB_PROD_PLACE_ID}, "assetType": "Place", "published": true}'
  fi
  echo "DRY RUN: no request is sent."
  echo "release: commit ${COMMIT:0:12}, TEST version $TEST_VERSION, place sha256 $SHA"
  echo "then ask for the typed confirmation: PROD $place ${COMMIT:0:12}"
  echo "PATCH $CLOUD_BASE/assets/v1/assets/$place"
  echo "  header  x-api-key: $(redact_key)"
  echo "  form    request=$request_json"
  echo "  form    fileContent=@$(basename "$FILE");type=$CTYPE ($(wc -c <"$FILE" | tr -d ' ') bytes)"
  echo "then GET $CLOUD_BASE/assets/v1/operations/{operationId} every ${POLL_EVERY}s, up to ${POLL_LIMIT}s, until done=true"
  echo "then print response.revisionId and add it to build/releases/${COMMIT}.json under \"prod\""
  if ((${#missing[@]})); then
    echo "pending: ${missing[*]} not set (needed for a real run)."
  else
    echo "settings: all present."
  fi
  exit 0
fi

# ----- Real run -----
guard_secrets_ignored
if [[ -z "${PROD_PUBLISH:-}" ]]; then
  die "PROD_PUBLISH is not set. Create an Open Cloud API key with the scope listed for PROD_PUBLISH in .envrc.secrets.example, put it in .envrc.secrets, run 'direnv allow', then check with check-env.sh. Until then use --dry-run. Nothing was sent."
fi
require_vars HB_PROD_UNIVERSE_ID HB_PROD_PLACE_ID HB_TEST_UNIVERSE_ID HB_TEST_PLACE_ID PROD_PUBLISH
is_uint "$HB_PROD_UNIVERSE_ID" || die "HB_PROD_UNIVERSE_ID must be digits only."
is_uint "$HB_PROD_PLACE_ID" || die "HB_PROD_PLACE_ID must be digits only."
[[ "$HB_PROD_UNIVERSE_ID" != "$HB_TEST_UNIVERSE_ID" ]] || die "HB_PROD_UNIVERSE_ID equals HB_TEST_UNIVERSE_ID; check .envrc."
[[ "$HB_PROD_PLACE_ID" != "$HB_TEST_PLACE_ID" ]] || die "HB_PROD_PLACE_ID equals HB_TEST_PLACE_ID; check .envrc."

echo "About to publish to PROD:" >&2
echo "  universe      $HB_PROD_UNIVERSE_ID" >&2
echo "  place         $HB_PROD_PLACE_ID" >&2
echo "  commit        $COMMIT" >&2
echo "  TEST version  $TEST_VERSION (place $HB_TEST_PLACE_ID)" >&2
echo "  file          $(basename "$FILE"), sha256 $SHA" >&2
have_terminal || die "PROD needs a typed confirmation from a terminal, and /dev/tty cannot be opened here (an agent's shell has none). Run it in the user's terminal or a tmux pane; nothing was sent."
expected="PROD $HB_PROD_PLACE_ID ${COMMIT:0:12}"
printf 'Type only after the user approved this release in the session. Type "%s" to publish: ' "$expected" >/dev/tty
IFS= read -r typed </dev/tty || typed=""
[[ "$typed" == "$expected" ]] || die "confirmation did not match; nothing was sent."

cloud_init
KEY="$(cloud_key_file PROD_PUBLISH)"
TMP="$(cloud_tmpdir)"
request_json="$(jq -cn --argjson id "$HB_PROD_PLACE_ID" '{assetId: $id, assetType: "Place", published: true}')"

info "uploading $(basename "$FILE") to PROD place $HB_PROD_PLACE_ID"
# No 5xx retry: a 5xx after the upload landed would publish a second version.
if ! code="$(cloud_request --no-retry-5xx "$KEY" "$TMP/upload.json" \
  -X PATCH \
  --form-string "request=$request_json" \
  -F "fileContent=@\"$FILE\";type=$CTYPE" \
  -- "$CLOUD_BASE/assets/v1/assets/$HB_PROD_PLACE_ID")"; then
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
  ((waited >= POLL_LIMIT)) && die "publish still not done after ${POLL_LIMIT}s ($op_path); check the PROD place's version history before running again."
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
[[ "$published" == "true" ]] || die "version $version was saved but is not published (check the key has universe:publish on PROD)."

jq --argjson p "$HB_PROD_PLACE_ID" --argjson v "$version" --arg at "$(utc_now)" \
  '.prod = ((.prod // []) + [{placeId: $p, version: $v, at: $at}])' "$RECORD" >"$RECORD.tmp"
mv "$RECORD.tmp" "$RECORD"
info "published PROD place $HB_PROD_PLACE_ID version $version (commit ${COMMIT:0:12}); recorded in ${RECORD#"$HB_ROOT"/}"
printf '%s\n' "$version"
