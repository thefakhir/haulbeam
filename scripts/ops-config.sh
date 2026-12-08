#!/usr/bin/env bash
# Change the live config: Config_v1/flags, read by every game server at boot and every 5 minutes.
# Flag overrides and kill switches, minContentVersion (servers built from older content warn for
# 2 minutes, then send their players to a new server), the unfreeze list and the Daily Derelict
# anti-cheat thresholds. No code publish.
#
# Usage:
#   ops-config.sh [--dry-run] [--prod] [--no-bump] [--from FILE] show
#   ops-config.sh [--dry-run] [--prod] [--no-bump] [--from FILE] flag <name> on|off|default
#   ops-config.sh [--dry-run] [--prod] [--no-bump] [--from FILE] [--published] min-content-version <n>
#   ops-config.sh [--dry-run] [--prod] [--no-bump] [--from FILE] unfreeze <userId>
#   ops-config.sh [--dry-run] [--prod] [--no-bump] [--from FILE] unfreeze-remove <userId>
#   ops-config.sh [--dry-run] [--prod] [--no-bump] [--from FILE] anticheat <key> <n>|default
#
#   anticheat   a Daily Derelict anti-cheat threshold (floorRejectBp, floorSuspiciousBp,
#               speedFlagStuds, speedRejectStuds, heightStuds, graceSamples); defaults live in
#               content/bolt9.json5.
#
#   --prod      the PROD experience (default: TEST). A change asks you to type a confirmation.
#               Type it only after the user has approved this change in the session.
#   --dry-run   no network call: prints the requests it would send (key shown as <redacted>) and
#               the new value, computed from --from FILE (a saved value) or from an empty config.
#   --no-bump   skip the MessagingService "flags" message; servers then follow within 5 minutes
#               instead of within seconds.
#   --published needed to RAISE min-content-version: you confirm that a build with that
#               CONTENT_VERSION (or higher) is already published to the target. Without it a raise
#               is refused, because servers below the minimum (new ones too, if the published build
#               is older) warn their players and then send them away.
#
# Unfreeze tickets are Unix seconds; the game ignores a ticket older than 7 days, and every change
# drops such entries from the list. Unfreeze a player again if the ticket ran out before they
# joined.
#
# Needs: HB_TEST_UNIVERSE_ID (or HB_PROD_UNIVERSE_ID with --prod) in .envrc and OPS in
# .envrc.secrets. See .envrc.secrets.example for the scopes OPS needs.
#
# How a change is written:
#   1. GET the entry (404 means it does not exist yet: every server uses the content defaults).
#   2. tools/liveConfig.ts applies the change and checks the result (no unknown flag, no
#      minContentVersion above this checkout's CONTENT_VERSION, well-formed unfreeze entries).
#   3. PATCH the entry with the etag from step 1, so a change made in between is not overwritten.
#      After any failed write the entry is read again: if it already holds the new value the
#      write landed; otherwise nothing changed and the script stops. It never retries a write.
#   4. Publish "flags" to MessagingService so servers re-read now (failure here is only a warning).
#
# Request shapes (Open Cloud v2, https://create.roblox.com/docs/cloud/reference/features/storage
# and .../features/universes):
#   [DOC] GET   /cloud/v2/universes/{u}/data-stores/{store}/entries/{entry}
#               scope universe-datastores.objects:read; response DataStoreEntry {value, etag, ...}
#   [DOC] PATCH /cloud/v2/universes/{u}/data-stores/{store}/entries/{entry}?allowMissing=true
#               body DataStoreEntry {value, etag}; scope universe-datastores.objects:update
#               (allowMissing creates the entry when it is missing)
#   [DOC] POST  /cloud/v2/universes/{u}:publishMessage  body {topic, message}
#               scope universe-messaging-service:publish
#   [SEEN] the first PATCH to an experience whose Config_v1 data store does not exist yet is
#               refused with HTTP 403 "missing scope universe-datastores.control:create": creating
#               the data store needs that scope (listed for OPS in .envrc.secrets.example). Once
#               the store exists, PATCH allowMissing=true creates and updates the entry.
#   [ASSUMED] the reply to a stale etag is a 4xx (the docs do not name the status); the script
#               treats every failed write the same way (read again and compare).
#   [ASSUMED] a value written here reads back in game through GetAsync as the same table.
ORIG_PWD="$PWD"
source "$(dirname "$0")/toolchain.sh"
# toolchain.sh moves to the repo root, so later paths hang off HB_ROOT, never $0.
source "$HB_ROOT/scripts/lib-cloud.sh"

STORE="Config_v1"
ENTRY="flags"
TOPIC="flags"

usage() {
  sed -n '8,13p' "$HB_ROOT/scripts/ops-config.sh" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

DRY=0
PROD=0
BUMP=1
PUBLISHED=0
FROM=""
words=()
while (($#)); do
  case "$1" in
    --dry-run) DRY=1 ;;
    --prod) PROD=1 ;;
    --no-bump) BUMP=0 ;;
    --published) PUBLISHED=1 ;;
    --from)
      [[ -n "${2:-}" ]] || usage
      FROM="$2"
      [[ "$FROM" == /* ]] || FROM="$ORIG_PWD/$FROM"
      shift
      ;;
    -h | --help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) words+=("$1") ;;
  esac
  shift
done
((${#words[@]})) || usage
CMD="${words[0]}"
case "$CMD" in
  show | flag | min-content-version | unfreeze | unfreeze-remove | anticheat) ;;
  *) echo "unknown command: $CMD" >&2; usage ;;
esac
[[ -z "$FROM" || -f "$FROM" ]] || die "--from file not found: $FROM"
((DRY)) || [[ -z "$FROM" ]] || die "--from is only for --dry-run."

need_node_deps
need_tool tsx "Run scripts/bootstrap.sh."
cloud_need_tools

if ((PROD)); then
  UVAR="HB_PROD_UNIVERSE_ID"; TARGET="PROD"
else
  UVAR="HB_TEST_UNIVERSE_ID"; TARGET="TEST"
fi
UNIVERSE="${!UVAR:-}"
[[ -z "$UNIVERSE" ]] || is_uint "$UNIVERSE" || die "$UVAR must be digits only."

entry_url() { printf '%s/cloud/v2/universes/%s/data-stores/%s/entries/%s' "$CLOUD_BASE" "$1" "$STORE" "$ENTRY"; }
publish_url() { printf '%s/cloud/v2/universes/%s:publishMessage' "$CLOUD_BASE" "$1"; }

# run_edit CURRENT_JSON_FILE OUT_FILE : applies the change words to the current value.
run_edit() {
  local extra=()
  ((PUBLISHED)) && extra+=(--confirm-raise)
  tsx tools/liveConfig.ts edit "${words[@]}" --now "$(date -u +%s)" "${extra[@]}" <"$1" >"$2" || exit 1
  local before after
  before="$(jq -r '(if type == "object" then .minContentVersion else null end) // 0' "$1")"
  after="$(jq -r '.minContentVersion // 0' "$2")"
  if [[ "$CMD" == "min-content-version" ]] && ((after > before)); then
    echo "note: every $TARGET server built with a CONTENT_VERSION below ${words[1]} warns its players, then sends them away. Raise it only after a build with CONTENT_VERSION ${words[1]} or higher is published to $TARGET, or new servers retire too." >&2
  fi
}

# ----- Dry run: no key, no network -----
if ((DRY)); then
  u="$UNIVERSE"
  [[ -n "$u" ]] || u="{$UVAR}"
  scratch="$(umask 077 && mktemp -d "${TMPDIR:-/tmp}/haulbeam-ops.XXXXXX")"
  trap 'rm -rf "$scratch"' EXIT
  if [[ -n "$FROM" ]]; then
    jq -e . "$FROM" >/dev/null 2>&1 || die "--from is not JSON: $FROM"
    jq -c 'if type == "object" and has("value") and has("etag") then .value else . end' "$FROM" >"$scratch/current.json"
    src="from $(basename "$FROM")"
  else
    echo "null" >"$scratch/current.json"
    src="an empty config (the entry does not exist)"
  fi
  echo "DRY RUN ($TARGET): no request is sent."
  echo "GET $(entry_url "$u")"
  echo "  header  x-api-key: $(redact_key)"
  if [[ "$CMD" == "show" ]]; then
    echo "then print the stored value:"
    tsx tools/liveConfig.ts show <"$scratch/current.json" | sed 's/^/  /'
  else
    run_edit "$scratch/current.json" "$scratch/next.json"
    if ((PROD)); then echo "then ask for the typed confirmation: PROD $u"; fi
    echo "PATCH $(entry_url "$u")?allowMissing=true"
    echo "  header  x-api-key: $(redact_key)"
    echo "  header  content-type: application/json"
    echo "  body    {\"value\": <below>, \"etag\": <etag from the GET, when the entry exists>}"
    echo "  value (computed $src):"
    jq . "$scratch/next.json" | sed 's/^/    /'
    if ((BUMP)); then
      echo "POST $(publish_url "$u")"
      echo "  header  x-api-key: $(redact_key)"
      echo "  body    $(jq -cn --arg t "$TOPIC" --arg m "rev $(jq -r .rev "$scratch/next.json")" '{topic: $t, message: $m}')"
    fi
  fi
  missing=()
  for v in "$UVAR" OPS; do [[ -n "${!v:-}" ]] || missing+=("$v"); done
  if ((${#missing[@]})); then
    echo "pending: ${missing[*]} not set (needed for a real run)."
  else
    echo "settings: all present."
  fi
  exit 0
fi

# ----- Real run -----
guard_secrets_ignored
if [[ -z "${OPS:-}" ]]; then
  die "OPS is not set. Create an Open Cloud API key with the scopes listed for OPS in .envrc.secrets.example, put it in .envrc.secrets as OPS, run 'direnv allow', then check with check-env.sh. Until then use --dry-run."
fi
require_vars "$UVAR" OPS

cloud_init
KEY="$(cloud_key_file OPS)"
TMP="$(cloud_tmpdir)"
URL="$(entry_url "$UNIVERSE")"

# read_entry OUT : GET into OUT; prints "present" or "absent"; exits on any other answer.
read_entry() {
  local out="$1" code
  if code="$(cloud_request "$KEY" "$out" -- "$URL")"; then
    echo present
  elif [[ "$code" == "404" ]]; then
    echo absent
  else
    die "reading $STORE/$ENTRY failed: HTTP $code: $(cloud_error_summary "$out")"
  fi
}

state="$(read_entry "$TMP/get.json")"
if [[ "$state" == "present" ]]; then
  jq -c '.value' "$TMP/get.json" >"$TMP/current.json"
  etag="$(jq -r '.etag // empty' "$TMP/get.json")"
else
  echo "null" >"$TMP/current.json"
  etag=""
fi

if [[ "$CMD" == "show" ]]; then
  info "$TARGET universe $UNIVERSE, $STORE/$ENTRY"
  tsx tools/liveConfig.ts show <"$TMP/current.json"
  exit 0
fi

run_edit "$TMP/current.json" "$TMP/next.json"
echo "new value for $TARGET $STORE/$ENTRY:" >&2
jq . "$TMP/next.json" >&2

if ((PROD)); then
  # Opening /dev/tty fails without a controlling terminal even when the file looks readable.
  (: </dev/tty) 2>/dev/null || die "PROD needs a typed confirmation from a terminal; nothing was written."
  expected="PROD $UNIVERSE"
  printf 'This changes the live config of every PROD server. Type "%s" to continue: ' "$expected" >/dev/tty
  IFS= read -r typed </dev/tty || typed=""
  [[ "$typed" == "$expected" ]] || die "confirmation did not match; nothing was written."
fi

if [[ -n "$etag" ]]; then
  jq -c --arg etag "$etag" '{value: ., etag: $etag}' "$TMP/next.json" >"$TMP/body.json"
else
  jq -c '{value: .}' "$TMP/next.json" >"$TMP/body.json"
fi

# No 5xx retry on the write; see step 3 above.
if code="$(cloud_request --no-retry-5xx "$KEY" "$TMP/patch.json" -X PATCH \
    -H "content-type: application/json" --data-binary @"$TMP/body.json" \
    -- "$URL?allowMissing=true")"; then
  info "wrote $TARGET $STORE/$ENTRY (rev $(jq -r .rev "$TMP/next.json"))"
else
  summary="$(cloud_error_summary "$TMP/patch.json")"
  info "write answered HTTP $code ($summary); reading the entry again to see whether it landed"
  after="$(read_entry "$TMP/after.json")"
  if [[ "$after" == "present" ]] && [[ "$(jq -S '.value' "$TMP/after.json")" == "$(jq -S . "$TMP/next.json")" ]]; then
    info "the write landed"
  else
    die "the write did not land (HTTP $code: $summary). If the entry changed since it was read, run the command again."
  fi
fi

if ((BUMP)); then
  jq -cn --arg t "$TOPIC" --arg m "rev $(jq -r .rev "$TMP/next.json")" '{topic: $t, message: $m}' >"$TMP/bump.json"
  if code="$(cloud_request "$KEY" "$TMP/bump-out.json" -X POST \
      -H "content-type: application/json" --data-binary @"$TMP/bump.json" \
      -- "$(publish_url "$UNIVERSE")")"; then
    info "asked every $TARGET server to read it now (MessagingService \"$TOPIC\")"
  else
    echo "warning: the MessagingService bump failed (HTTP $code: $(cloud_error_summary "$TMP/bump-out.json")); servers still follow within 5 minutes." >&2
  fi
else
  info "no bump: servers follow within 5 minutes"
fi
