#!/usr/bin/env bash
# Run a Luau script in the TEST place with Open Cloud Luau Execution and
# print its logs.
#
# Usage: smoke-test.sh [--dry-run] [--version N] <script.luau>
#
# Needs: HB_TEST_UNIVERSE_ID, HB_TEST_PLACE_ID (in .envrc) and TEST_PUBLISH
# (in .envrc.secrets; the key also needs Luau Execution read and write).
# With --version N the task runs against that place version (use the number
# publish-test.sh prints); without it, against the latest version (assumed).
#
# A smoke script passes only on positive proof: the task state is COMPLETE, a
# log line is exactly "SMOKE PASS", no log line contains "SMOKE FAIL", and the
# script's first return value is true. Every script in smoke/ follows this.
#
# Exit codes: 0 when all of the above hold; 1 otherwise (the task fails, is
# cancelled or times out, the logs cannot be read in full, the sentinel or the
# true return value is missing, or a line says "SMOKE FAIL"); 2 for bad usage.
#
# With --version N the result is added to the build record publish-test.sh
# wrote for that version (build/releases/<commit>.json), pass or fail.
#
# --dry-run checks the script file and settings, then prints the request it
# would send (method, URL, body fields, the key shown as <redacted>) without
# any network call.
#
# Sources:
#   Luau Execution reference: https://create.roblox.com/docs/cloud/reference/features/luau-execution
#   Rate limits:              https://create.roblox.com/docs/cloud/reference/rate-limits
#   Roblox's sample client:   https://github.com/Roblox/place-ci-cd-demo (scripts/python/luau_execution_task.py)
#
# Request shapes:
#   [DOC] create: POST https://apis.roblox.com/cloud/v2/universes/{u}/places/{p}/versions/{v}/luau-execution-session-tasks
#         or the same without /versions/{v}; JSON body {"script": "..."}; header x-api-key.
#         Scope universe.place.luau-execution-session:write. 5 creates per minute per key owner.
#   [DOC] task states QUEUED, PROCESSING, CANCELLED, COMPLETE, FAILED; error {code, message}
#         with codes SCRIPT_ERROR, DEADLINE_EXCEEDED, OUTPUT_SIZE_LIMIT_EXCEEDED, INTERNAL_ERROR.
#   [DOC] logs: .../tasks/{task_id}/logs returns luauExecutionSessionTaskLogs[].messages[]
#         and nextPageToken (send back as pageToken). Read scope :read or :write.
#   [DOC] limits: script up to 4 MB, 5 minute default timeout, 10 unfinished tasks per place
#         (more gives HTTP 429), 450 KB of logs kept.
#   [ASSUMED] without --version the task runs against the place's latest version; the
#         reference does not say which. Prefer passing --version.
#   [ASSUMED] the publish operation's revisionId is the {version_id} this API expects.
#   [ASSUMED] poll and logs URL = https://apis.roblox.com/cloud/v2/{path from the create
#         response} and .../logs. The reference lists only the
#         .../versions/{v}/luau-execution-sessions/{s}/tasks/{t} form for GET; Roblox's sample
#         client builds the URL from the returned path the same way we do.
#   [ASSUMED] we leave "timeout" out and take the 5 minute default (its string format is
#         not documented; the sample client does not set it either).
source "$(dirname "$0")/lib.sh"
source "$(dirname "$0")/lib-cloud.sh"

usage() { echo "usage: $(basename "$0") [--dry-run] [--version N] <script.luau>" >&2; exit 2; }

DRY=0
VERSION=""
FILE=""
while (($#)); do
  case "$1" in
    --dry-run) DRY=1 ;;
    --version) [[ $# -ge 2 ]] || usage; VERSION="$2"; shift ;;
    --version=*) VERSION="${1#--version=}" ;;
    -h|--help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) [[ -z "$FILE" ]] || usage; FILE="$1" ;;
  esac
  shift
done
[[ -n "$FILE" ]] || usage
[[ -z "$VERSION" ]] || is_uint "$VERSION" || die "--version must be a whole number."

[[ -f "$FILE" ]] || die "script not found: $FILE"
[[ -s "$FILE" ]] || die "script is empty: $FILE"
size="$(wc -c <"$FILE" | tr -d ' ')"
((size <= 4000000)) || die "script is $size bytes; Luau Execution allows up to 4 MB."
command -v jq >/dev/null 2>&1 || die "jq is not installed."

POLL_EVERY="${HB_SMOKE_POLL_EVERY:-3}"
POLL_LIMIT="${HB_SMOKE_POLL_LIMIT:-420}"   # seconds; tasks time out at 5 minutes, plus queue time
LOG_PAGE_LIMIT=50

task_url() {  # task_url UNIVERSE PLACE [VERSION]
  local u="$1" p="$2" v="${3:-}"
  if [[ -n "$v" ]]; then
    printf '%s/cloud/v2/universes/%s/places/%s/versions/%s/luau-execution-session-tasks' "$CLOUD_BASE" "$u" "$p" "$v"
  else
    printf '%s/cloud/v2/universes/%s/places/%s/luau-execution-session-tasks' "$CLOUD_BASE" "$u" "$p"
  fi
}

if ((DRY)); then
  missing=()
  for v in HB_TEST_UNIVERSE_ID HB_TEST_PLACE_ID TEST_PUBLISH; do
    [[ -n "${!v:-}" ]] || missing+=("$v")
  done
  for v in HB_TEST_UNIVERSE_ID HB_TEST_PLACE_ID; do
    if [[ -n "${!v:-}" ]] && ! is_uint "${!v}"; then die "$v must be digits only."; fi
  done
  u="${HB_TEST_UNIVERSE_ID:-}"; [[ -n "$u" ]] || u='{HB_TEST_UNIVERSE_ID}'
  p="${HB_TEST_PLACE_ID:-}"; [[ -n "$p" ]] || p='{HB_TEST_PLACE_ID}'
  echo "DRY RUN: no request is sent."
  echo "POST $(task_url "$u" "$p" "$VERSION")"
  echo "  header  x-api-key: $(redact_key)"
  echo "  header  content-type: application/json"
  echo "  body    {\"script\": <contents of $(basename "$FILE"), $size bytes>}"
  echo "then GET $CLOUD_BASE/cloud/v2/{task path} every ${POLL_EVERY}s, up to ${POLL_LIMIT}s, until state is COMPLETE, FAILED or CANCELLED"
  echo "then GET $CLOUD_BASE/cloud/v2/{task path}/logs (following nextPageToken, up to $LOG_PAGE_LIMIT pages) and print every message"
  echo "pass only if the state is COMPLETE, a log line is exactly \"SMOKE PASS\", no line contains \"SMOKE FAIL\" and output.results[0] is true"
  if [[ -n "$VERSION" ]]; then
    echo "then add the result to the build record for TEST version $VERSION (build/releases/<commit>.json)"
  fi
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
jq -n --rawfile s "$FILE" '{script: $s}' >"$TMP/body.json"

info "creating Luau Execution task from $(basename "$FILE") on TEST place $HB_TEST_PLACE_ID${VERSION:+ version $VERSION}"
# No 5xx retry: a 5xx after the task was created would start a second task.
if ! code="$(cloud_request --no-retry-5xx "$KEY" "$TMP/task.json" \
    -X POST -H 'content-type: application/json' --data-binary @"$TMP/body.json" \
    -- "$(task_url "$HB_TEST_UNIVERSE_ID" "$HB_TEST_PLACE_ID" "$VERSION")")"; then
  echo "task create failed: HTTP $code: $(cloud_error_summary "$TMP/task.json")" >&2
  exit 1
fi

task_path="$(jq -r '.path // empty' "$TMP/task.json")"
[[ "$task_path" =~ ^universes/[0-9]+/places/[0-9]+/[A-Za-z0-9/_-]+$ ]] \
  || die "unexpected task create response (no task path): $(cloud_error_summary "$TMP/task.json")"
info "task $task_path"

state="$(jq -r '.state // "QUEUED"' "$TMP/task.json")"
waited=0
while [[ "$state" == "QUEUED" || "$state" == "PROCESSING" ]]; do
  if ((waited >= POLL_LIMIT)); then
    echo "task still $state after ${POLL_LIMIT}s; giving up" >&2
    state="TIMEOUT"
    break
  fi
  sleep "$POLL_EVERY"
  waited=$((waited + POLL_EVERY))
  if ! code="$(cloud_request "$KEY" "$TMP/task.json" -- "$CLOUD_BASE/cloud/v2/$task_path")"; then
    echo "task poll failed: HTTP $code: $(cloud_error_summary "$TMP/task.json")" >&2
    exit 1
  fi
  state="$(jq -r '.state // "QUEUED"' "$TMP/task.json")"
done
info "task state: $state"

# Fetch every page of logs before deciding the result, so a failure still shows them.
: >"$TMP/logs.txt"
logs_ok=1
page_token=""
for _ in $(seq 1 "$LOG_PAGE_LIMIT"); do
  url="$CLOUD_BASE/cloud/v2/$task_path/logs"
  [[ -z "$page_token" ]] || url="$url?pageToken=$(jq -rn --arg t "$page_token" '$t|@uri')"
  if ! code="$(cloud_request "$KEY" "$TMP/logs.json" -- "$url")"; then
    echo "could not read logs: HTTP $code: $(cloud_error_summary "$TMP/logs.json")" >&2
    logs_ok=0
    break
  fi
  jq -r '.luauExecutionSessionTaskLogs[]?.messages[]?' "$TMP/logs.json" >>"$TMP/logs.txt"
  page_token="$(jq -r '.nextPageToken // empty' "$TMP/logs.json")"
  [[ -n "$page_token" ]] || break
done
if ((logs_ok)) && [[ -n "$page_token" ]]; then
  echo "logs still had more pages after $LOG_PAGE_LIMIT; the rest were not read" >&2
  logs_ok=0
fi

echo "----- task logs -----"
cat "$TMP/logs.txt"
echo "---------------------"

if [[ "$state" == "COMPLETE" ]]; then
  results="$(jq -c '.output.results // []' "$TMP/task.json" 2>/dev/null)" || results="(unreadable)"
  echo "return values: $results"
fi

fail=0
if [[ "$state" != "COMPLETE" ]]; then
  fail=1
  if jq -e '.error' "$TMP/task.json" >/dev/null 2>&1; then
    echo "task $state: $(jq -r '[.error.code // empty, .error.message // empty] | map(tostring) | join(": ")' "$TMP/task.json")" >&2
  else
    echo "task ended in state $state" >&2
  fi
fi
# A message can hold several lines; grep checks each line. Carriage returns are dropped first.
tr -d '\r' <"$TMP/logs.txt" >"$TMP/logs.clean.txt"
if grep -q 'SMOKE FAIL' "$TMP/logs.clean.txt"; then
  echo "smoke test reported SMOKE FAIL" >&2
  fail=1
fi
if ((!logs_ok)); then
  echo "logs could not be read in full, so the SMOKE PASS and SMOKE FAIL lines could not be checked" >&2
  fail=1
elif ! grep -qx 'SMOKE PASS' "$TMP/logs.clean.txt"; then
  echo "no log line is exactly \"SMOKE PASS\"" >&2
  fail=1
fi
if [[ "$state" == "COMPLETE" ]] && ! jq -e '.output.results[0] == true' "$TMP/task.json" >/dev/null 2>&1; then
  echo "the script's first return value is not true" >&2
  fail=1
fi

if [[ -n "$VERSION" ]]; then
  record="$(build_record_find "$HB_TEST_PLACE_ID" "$VERSION")"
  if [[ -n "$record" ]]; then
    build_record_add_smoke "$record" "$(basename "$FILE")" "$(if ((fail)); then echo fail; else echo pass; fi)" "$state" \
      "$(git hash-object -- "$FILE" 2>/dev/null || true)"
    info "smoke result added to ${record#"$HB_ROOT"/}"
  else
    info "no build record for TEST version $VERSION; the result was not recorded"
  fi
else
  info "no --version given; the result was not added to a build record"
fi

if ((fail)); then exit 1; fi
echo "smoke test passed"
