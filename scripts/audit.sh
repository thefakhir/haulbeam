#!/usr/bin/env bash
# Nightly audit of saved player profiles (Profiles_v1): both ledger invariants, drift, the Scrap
# balance distribution and the Scrap Gini. The operator runs it once a day; a missed day only
# delays the report. It only reads.
#
# Usage:
#   audit.sh [--dry-run] [--prod] [--limit N] [--rate N] [--max-list N] [--seed N]
#   audit.sh --from-dir DIR [--prod]        analyse saved entries offline (no network, no key)
#
#   --prod       the PROD experience (default: TEST). Needs the AUDIT key.
#   --limit N    profiles to sample (default 500, at most 500).
#   --rate N     requests per minute, listing included (default 60, at most 60). Open Cloud
#                DataStore calls share the experience's budget with the live game servers.
#   --max-list N stop listing after N keys (default 5000), then sample from those.
#   --seed N     seed for the sample (default: today's UTC date as yyyymmdd), so a run can be
#                repeated on the same keys.
#   --from-dir   DIR holds one P_<userId>.json per profile: the entry's value as saved
#                (the ProfileStore envelope {Data, MetaData, ...}).
#   --dry-run    no network call: prints the requests it would send (key shown as <redacted>).
#
# Writes the report to build/audit/<UTC time>-<TEST|PROD>.json (git-ignored; it lists the keys
# of profiles that break an invariant) and prints a short summary without keys. --from-dir
# reports go to build/audit/offline/ instead.
# tools/py/econ_weekly.py turns reports into the weekly economy data file.
#
# Keys: AUDIT (read-only; see .envrc.secrets.example). For TEST only, when AUDIT is not set,
# it falls back to OPS, which has the same read and list scopes on TEST, and says so.
#
# Request shapes (Open Cloud v2, https://create.roblox.com/docs/cloud/reference/features/storage):
#   [DOC] GET /cloud/v2/universes/{u}/data-stores/{store}/entries?maxPageSize=&pageToken=
#         scope universe-datastores.objects:list; response {dataStoreEntries: [{path, id}],
#         nextPageToken}
#   [SEEN on TEST, 2026-12-07] the unscoped list returns items like
#         {"id": "global/P_<userId>", "path": "universes/{u}/data-stores/{store}/scopes/global/entries/P_<userId>"},
#         so keys are taken from the path, and only the "global" scope (ProfileStore's) is kept.
#         maxPageSize=100 was accepted.
#   [DOC] GET /cloud/v2/universes/{u}/data-stores/{store}/scopes/{scope}/entries/{entry}
#         scope universe-datastores.objects:read; response DataStoreEntry {value, etag, ...}
ORIG_PWD="$PWD"
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"

STORE="Profiles_v1"
PAGE_SIZE=100

usage() {
  sed -n '7,8p' "$HB_ROOT/scripts/audit.sh" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

DRY=0
PROD=0
LIMIT=500
RATE=60
MAX_LIST=5000
SEED="$(date -u +%Y%m%d)"
FROM_DIR=""
while (($#)); do
  case "$1" in
    --dry-run) DRY=1 ;;
    --prod) PROD=1 ;;
    --limit | --rate | --max-list | --seed)
      is_uint "${2:-}" || die "$1 needs a whole number."
      case "$1" in
        --limit) LIMIT="$2" ;;
        --rate) RATE="$2" ;;
        --max-list) MAX_LIST="$2" ;;
        --seed) SEED="$2" ;;
      esac
      shift
      ;;
    --from-dir)
      [[ -n "${2:-}" ]] || usage
      FROM_DIR="$2"
      [[ "$FROM_DIR" == /* ]] || FROM_DIR="$ORIG_PWD/$FROM_DIR"
      shift
      ;;
    -h | --help) usage ;;
    *) echo "unknown argument: $1" >&2; usage ;;
  esac
  shift
done
((LIMIT >= 1 && LIMIT <= 500)) || die "--limit must be 1 to 500."
((RATE >= 1 && RATE <= 60)) || die "--rate must be 1 to 60 requests per minute."
((MAX_LIST >= 1)) || die "--max-list must be at least 1."
[[ -z "$FROM_DIR" || -d "$FROM_DIR" ]] || die "--from-dir is not a folder: $FROM_DIR"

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

list_url() { printf '%s/cloud/v2/universes/%s/data-stores/%s/entries?maxPageSize=%s' "$CLOUD_BASE" "$1" "$STORE" "$PAGE_SIZE"; }
entry_url() { printf '%s/cloud/v2/universes/%s/data-stores/%s/scopes/global/entries/%s' "$CLOUD_BASE" "$1" "$STORE" "$2"; }
# Seconds between requests, so the run never goes above RATE per minute.
INTERVAL="$(awk -v r="$RATE" 'BEGIN { printf "%.3f", 60 / r }')"

# write_report DIR LISTED COMPLETE OUTDIR : analyse DIR, save the report, print the summary.
write_report() {
  local dir="$1" listed="$2" complete="$3" outdir="$4" u="${UNIVERSE:-0}" out
  mkdir -p "$outdir"
  out="$outdir/$(date -u +%Y%m%dT%H%M%SZ)-$TARGET.json"
  tsx tools/audit.ts report --dir "$dir" --target "$TARGET" --universe "$u" --listed "$listed" \
    --list-complete "$complete" >"$out.tmp"
  mv "$out.tmp" "$out"
  tsx tools/audit.ts summary <"$out"
  info "report: ${out#"$HB_ROOT"/}"
}

# ----- Offline: analyse saved entries -----
if [[ -n "$FROM_DIR" ]]; then
  n="$(find "$FROM_DIR" -maxdepth 1 -name 'P_*.json' | wc -l | tr -d ' ')"
  info "offline: analysing $n saved entries from $(basename "$FROM_DIR") (no network)"
  # Kept apart from the real reports, so econ_weekly.py never reads a fixture as TEST data.
  write_report "$FROM_DIR" "$n" true "$HB_ROOT/build/audit/offline"
  exit 0
fi

# ----- Dry run: no key, no network -----
if ((DRY)); then
  u="$UNIVERSE"
  [[ -n "$u" ]] || u="{$UVAR}"
  echo "DRY RUN ($TARGET): no request is sent."
  echo "every request at least ${INTERVAL}s after the one before (at most $RATE a minute)"
  echo "GET $(list_url "$u")[&pageToken=<nextPageToken>]"
  echo "  header  x-api-key: $(redact_key)"
  echo "  repeat until there is no nextPageToken or $MAX_LIST keys are listed; keep keys P_<userId>"
  echo "then pick up to $LIMIT keys with seed $SEED (tools/audit.ts sample)"
  echo "GET $(entry_url "$u" "P_<userId>")   (once per sampled key)"
  echo "  header  x-api-key: $(redact_key)"
  echo "then write build/audit/<UTC time>-$TARGET.json (tools/audit.ts report) and print its summary"
  most=$(((MAX_LIST + PAGE_SIZE - 1) / PAGE_SIZE + LIMIT))
  echo "at most $most requests (not counting retries after HTTP 429), so at most about $(((most + RATE - 1) / RATE)) min"
  if [[ -n "${AUDIT:-}" ]]; then
    echo "key: AUDIT"
  elif ((!PROD)) && [[ -n "${OPS:-}" ]]; then
    echo "key: OPS (AUDIT is not set; OPS can read and list TEST)"
  else
    echo "pending: AUDIT not set (needed for a real run$(((PROD)) || echo "; OPS would do for TEST"))."
  fi
  [[ -n "$UNIVERSE" ]] || echo "pending: $UVAR not set."
  exit 0
fi

# ----- Real run (read only) -----
guard_secrets_ignored
require_vars "$UVAR"
if [[ -n "${AUDIT:-}" ]]; then
  KEYVAR="AUDIT"
elif ((!PROD)) && [[ -n "${OPS:-}" ]]; then
  KEYVAR="OPS"
  echo "note: AUDIT is not set; using OPS, which can read and list the TEST data stores. Create the read-only AUDIT key before auditing PROD." >&2
else
  die "AUDIT is not set. Create a read-only Open Cloud API key with the scopes listed for AUDIT in .envrc.secrets.example, put it in .envrc.secrets, run 'direnv allow', then check with check-env.sh.$(((PROD)) || echo " For TEST, OPS also works.") Until then use --dry-run or --from-dir."
fi

cloud_init
KEY="$(cloud_key_file "$KEYVAR")"
TMP="$(cloud_tmpdir)"
mkdir -p "$TMP/entries"
requests=0

# pace : wait so this request starts at least INTERVAL seconds after the previous one. Call it in
# the main shell right before each request (a $(...) subshell would lose the count).
pace() {
  if ((requests > 0)); then sleep "$INTERVAL"; fi
  requests=$((requests + 1))
}

info "$TARGET universe $UNIVERSE: listing $STORE (at most $RATE requests a minute)"
: >"$TMP/keys.txt"
token=""
complete=true
while :; do
  url="$(list_url "$UNIVERSE")"
  [[ -z "$token" ]] || url="$url&pageToken=$(jq -rn --arg t "$token" '$t | @uri')"
  pace
  if ! code="$(cloud_request "$KEY" "$TMP/page.json" -- "$url")"; then
    die "listing $STORE failed: HTTP $code: $(cloud_error_summary "$TMP/page.json")"
  fi
  # Keep entries of the "global" scope (ProfileStore's) and take the key from the path.
  jq -r '.dataStoreEntries // [] | .[]
    | if (.path // "") != "" then (.path | select(test("/scopes/global/entries/")) | split("/") | last)
      else (.id // "" | select(startswith("global/")) | ltrimstr("global/")) end' \
    "$TMP/page.json" >>"$TMP/keys.txt"
  token="$(jq -r '.nextPageToken // empty' "$TMP/page.json")"
  listed="$(grep -c '^P_' "$TMP/keys.txt" || true)"
  [[ -n "$token" ]] || break
  if (($(wc -l <"$TMP/keys.txt") >= MAX_LIST)); then complete=false; break; fi
done
info "listed $listed profile keys$([[ "$complete" == true ]] || echo " (stopped at --max-list $MAX_LIST)")"

tsx tools/audit.ts sample --limit "$LIMIT" --seed "$SEED" <"$TMP/keys.txt" >"$TMP/sample.txt"
total="$(wc -l <"$TMP/sample.txt" | tr -d ' ')"
info "reading $total sampled profiles (about $(((total + RATE - 1) / RATE)) min)"
i=0
while IFS= read -r key; do
  i=$((i + 1))
  pace
  if code="$(cloud_request "$KEY" "$TMP/get.json" -- "$(entry_url "$UNIVERSE" "$key")")"; then
    # The value is the saved table; if it ever comes back as JSON text, decode it.
    jq '.value | if type == "string" then (fromjson? // .) else . end' "$TMP/get.json" >"$TMP/entries/$key.json"
  elif [[ "$code" == "404" ]]; then
    continue # deleted since it was listed
  else
    die "reading a profile failed: HTTP $code: $(cloud_error_summary "$TMP/get.json")"
  fi
  ((i % 50)) || info "read $i/$total"
done <"$TMP/sample.txt"

write_report "$TMP/entries" "$listed" "$complete" "$HB_ROOT/build/audit"
