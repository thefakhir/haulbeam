#!/usr/bin/env bash
# Publish the next Daily Derelict courses: generate, solve and check each date's self-contained
# course spec with the secret salt (seed: the first 4 bytes of HMAC-SHA256(DAILY_SALT, date), so one
# day's seed does not reveal another's), then write it to the DataStore DailyCourses_v1/<yyyymmdd>
# through Open Cloud. Only dates with no entry are written, so a published day never changes.
# Run by the operator from main once a week (Monday) and on demand; nothing runs it on a timer.
#
# Usage: daily-publish.sh [--dry-run] --target test|prod [--days N] [--start YYYYMMDD]
#   --target   the experience: test (Haulbeam-TEST) or prod (Haulbeam). Required.
#   --days     how many dates from --start (default 9: a missed Monday leaves two days of slack
#              before servers fall back to a Practice Day)
#   --start    first date (default: today, UTC)
#   --dry-run  no key and no network call: generates with DAILY_SALT if it is set, otherwise
#              with the public test salt, and prints the requests it would send (key redacted)
#
# Needs (not --dry-run): DAILY_SALT and DAILY_PUBLISH in .envrc.secrets (see .envrc.secrets.example),
# HB_TEST_UNIVERSE_ID or HB_PROD_UNIVERSE_ID in .envrc, and a clean checkout of main (no changed
# or untracked files anywhere). The script runs build.sh itself, so the generator in out/ is the
# one compiled from this commit, and checks again that the build left the tree clean. --dry-run
# skips the branch, tree and build checks and uses whatever out/ holds.
#
# Secrecy: the salt reaches the generator only through its environment and is never printed.
# The generated specs stay in a private temp folder (mode 700) that is deleted on exit; output
# names dates and outcomes only, never course details (each course is secret until its day).
#
# Before any upload the script repeats the daily proof on these dates with the real salt: if
# any date fails to generate or decode, nothing is written and the script fails.
#
# Request shapes (Open Cloud v2, https://create.roblox.com/docs/cloud/reference/features/storage):
#   [DOC] GET  /cloud/v2/universes/{u}/data-stores/DailyCourses_v1/entries/{yyyymmdd}
#              scope universe-datastores.objects:read (as ops-config.sh uses it); 404 when absent
#   [DOC] POST /cloud/v2/universes/{u}/data-stores/DailyCourses_v1/entries (path checked on the
#              storage reference page on 2026-12-07)
#   [SEEN] the first create on an experience whose DailyCourses_v1 data store does not exist yet
#              is refused with HTTP 403 "missing scope universe-datastores.control:create" (TEST,
#              2026-12-09): creating the data store needs that scope on DAILY_PUBLISH too. The
#              GET of a missing entry in a missing store answers 404, as expected.
#   UNVERIFIED: the "id" query parameter naming the entry, the {"value": ...} body, the
#              universe-datastores.objects:create scope, and that a create of an existing entry
#              fails. The GET above runs first, so an existing date is skipped either way; any
#              non-2xx on the create is reported and the date is left as it was. Check these on
#              the first real run against TEST.
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"

STORE="DailyCourses_v1"
DAYS=9
START=""
TARGET=""
DRY=0

usage() { echo "usage: $(basename "$0") [--dry-run] --target test|prod [--days N] [--start YYYYMMDD]" >&2; exit 2; }
while (($#)); do
  case "$1" in
    --dry-run) DRY=1 ;;
    --target) TARGET="${2:-}"; shift ;;
    --days) DAYS="${2:-}"; shift ;;
    --start) START="${2:-}"; shift ;;
    *) usage ;;
  esac
  shift
done
[[ "$TARGET" == "test" || "$TARGET" == "prod" ]] || usage
is_uint "$DAYS" && ((DAYS >= 1 && DAYS <= 31)) || die "--days must be 1 to 31"
if [[ -n "$START" ]]; then
  [[ "$START" =~ ^[0-9]{8}$ ]] || die "--start must be YYYYMMDD"
  start_epoch="$(date -u -d "${START:0:4}-${START:4:2}-${START:6:2}" +%s)" || die "bad --start date"
else
  start_epoch="$(date -u +%s)"
fi
dates=()
for ((i = 0; i < DAYS; i++)); do
  dates+=("$(date -u -d "@$((start_epoch + i * 86400))" +%Y%m%d)")
done

if [[ "$TARGET" == "prod" ]]; then UNIVERSE_VAR="HB_PROD_UNIVERSE_ID"; else UNIVERSE_VAR="HB_TEST_UNIVERSE_ID"; fi
UNIVERSE="${!UNIVERSE_VAR:-}"

need_tool lune "Run scripts/bootstrap.sh."

missing=()
[[ -n "$UNIVERSE" ]] || missing+=("$UNIVERSE_VAR")
[[ -n "${DAILY_SALT:-}" ]] || missing+=("DAILY_SALT")
[[ -n "${DAILY_PUBLISH:-}" ]] || missing+=("DAILY_PUBLISH")
if ((!DRY)) && ((${#missing[@]})); then
  die "missing: ${missing[*]} (see .envrc.secrets.example). Use --dry-run to check everything else."
fi
if ((!DRY)); then
  branch="$(git rev-parse --abbrev-ref HEAD)"
  [[ "$branch" == "main" ]] || die "run from main (on $branch): a published course must come from merged templates."
  [[ -z "$(git status --porcelain)" ]] || die "the checkout has changed or untracked files; publish from a clean main."
  # A published day never changes, so the generator must be the one compiled from this commit.
  info "building from $(git rev-parse --short HEAD) so out/ matches the commit"
  "$HB_ROOT/scripts/build.sh" || die "build.sh failed; nothing was written."
  [[ -z "$(git status --porcelain)" ]] || die "build.sh changed tracked files (stale generated code?); commit them on main first."
fi
[[ -f out/packages/seeded-chunk-grid/src/init.luau ]] || die "out/ has no compiled generator; run scripts/build.sh first."

cloud_init
SPECS="$(cloud_tmpdir)/specs"
(umask 077 && mkdir -p "$SPECS")

salt_args=()
if [[ -n "${DAILY_SALT:-}" ]]; then
  info "generating ${#dates[@]} dates with DAILY_SALT (output names dates only)"
else
  info "generating ${#dates[@]} dates with the PUBLIC TEST SALT (dry run; these are not real courses)"
  salt_args=(--test-salt)
fi
# The real-salt proof: every date must generate and decode, or nothing is written.
if ! lune run tools/lune/daily.luau -- publish "${salt_args[@]}" --out "$SPECS" "${dates[@]}"; then
  die "the proof failed for at least one date above; nothing was written. Run daily-proof.sh and fix the pool."
fi

entry_url() { printf '%s/cloud/v2/universes/%s/data-stores/%s/entries/%s' "$CLOUD_BASE" "$UNIVERSE" "$STORE" "$1"; }
create_url() { printf '%s/cloud/v2/universes/%s/data-stores/%s/entries?id=%s' "$CLOUD_BASE" "$UNIVERSE" "$STORE" "$1"; }

if ((DRY)); then
  info "dry run: target $TARGET, universe ${UNIVERSE:-<$UNIVERSE_VAR missing>}, key $(redact_key)"
  for d in "${dates[@]}"; do
    size="$(wc -c <"$SPECS/$d.json")"
    echo "  GET  $(entry_url "$d")  (skip the date if it exists)"
    echo "  POST $(create_url "$d")  body {\"value\": <spec, ${size} bytes>}"
  done
  ((${#missing[@]})) && info "still missing for a real run: ${missing[*]}"
  exit 0
fi

KEY="$(cloud_key_file DAILY_PUBLISH)"
written=0
skipped=0
failed=0
for d in "${dates[@]}"; do
  out="$(cloud_tmpdir)/get-$d.json"
  code="$(cloud_request "$KEY" "$out" -- "$(entry_url "$d")")" || true
  if [[ "$code" =~ ^2 ]]; then
    echo "$d: already published (left as it is)"
    skipped=$((skipped + 1))
    continue
  fi
  if [[ "$code" != "404" ]]; then
    echo "$d: could not read the entry (HTTP $code: $(cloud_error_summary "$out")); not written"
    failed=$((failed + 1))
    continue
  fi
  body="$(cloud_tmpdir)/body-$d.json"
  (umask 077 && jq -n --rawfile v "$SPECS/$d.json" '{value: $v}' >"$body")
  out="$(cloud_tmpdir)/post-$d.json"
  # A create is not retried on 5xx: it may have landed. The next run reads it back and skips.
  if code="$(cloud_request --no-retry-5xx "$KEY" "$out" -X POST -H "Content-Type: application/json" \
    --data-binary @"$body" -- "$(create_url "$d")")"; then
    echo "$d: published"
    written=$((written + 1))
  else
    echo "$d: not written (HTTP $code: $(cloud_error_summary "$out"))"
    failed=$((failed + 1))
  fi
done
info "$TARGET: $written published, $skipped already there, $failed failed"
((failed == 0))
