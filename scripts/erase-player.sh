#!/usr/bin/env bash
# Erase one player's saved data on request (right to erasure).
#
# Usage: erase-player.sh [--prod] [--yes] <userId>
#
#   With no --yes it is a dry run: no network call; it prints the keys it would delete and the
#   requests (key shown as <redacted>). Use it to check the user id first.
#   --yes   act: read each key, refuse while a game server holds the profile, ask you to type the
#           user id, target and universe, read each key again and check the session again, delete
#           only what is still there, then read again to show the data is gone.
#   --dry-run  force the dry run, even with --yes.
#   --prod  the PROD experience (default: TEST). The typed confirmation names the target (TEST or
#           PROD) and its universe; type it only after the user has approved this erasure in the
#           session.
#
# The real run needs a real terminal (the user's, or a tmux pane): the confirmation is read from
# /dev/tty, and from a shell without one (an agent's shell) it stops before any request.
#
# What it deletes comes from tools/erasure.ts (today Profiles_v1/global/P_<userId>; a slice that
# adds a store holding a user id adds its keys there). MemoryStore entries expire by themselves
# within about 30 hours. Keys are exact; nothing is deleted by prefix.
#
# Needs: HB_TEST_UNIVERSE_ID and HB_PROD_UNIVERSE_ID in .envrc (both, for either target: the run
# stops when they are equal, since OPS covers both universes) and OPS in .envrc.secrets with the
# read and delete scopes listed in .envrc.secrets.example.
#
# Request shapes (Open Cloud v2, https://create.roblox.com/docs/cloud/reference/features/storage):
#   [DOC] GET    /cloud/v2/universes/{u}/data-stores/{store}/scopes/{scope}/entries/{entry}
#                scope universe-datastores.objects:read
#   [DOC] DELETE /cloud/v2/universes/{u}/data-stores/{store}/scopes/{scope}/entries/{entry}
#                scope universe-datastores.objects:delete
#   [ASSUMED] like the v1 API, a delete leaves a tombstone and Roblox removes the entry and its
#                old versions for good after 30 days; until then a GET answers 404 or shows
#                state DELETED. Both count as gone here.
#   [SEEN on TEST, 2026-12-07] the entries path with /scopes/global/ answers reads for
#                Profiles_v1 (scripts/audit.sh uses it).
source "$(dirname "$0")/toolchain.sh"
source "$HB_ROOT/scripts/lib-cloud.sh"

usage() {
  sed -n '4p' "$HB_ROOT/scripts/erase-player.sh" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

ACT=0
DRYFLAG=0
PROD=0
USER_ARG=""
while (($#)); do
  case "$1" in
    --yes) ACT=1 ;;
    --prod) PROD=1 ;;
    --dry-run) DRYFLAG=1 ;;
    -h | --help) usage ;;
    -*) echo "unknown option: $1" >&2; usage ;;
    *) [[ -z "$USER_ARG" ]] || usage; USER_ARG="$1" ;;
  esac
  shift
done
[[ -n "$USER_ARG" ]] || usage
# --dry-run wins over --yes, in either order.
((!DRYFLAG)) || ACT=0

need_node_deps
need_tool tsx "Run scripts/bootstrap.sh."
cloud_need_tools

mapfile -t TARGETS < <(tsx tools/erasure.ts targets "$USER_ARG") || true
((${#TARGETS[@]})) || die "no targets: the user id must be a positive whole number with no leading zero."
USER_ID="$USER_ARG"

if ((PROD)); then
  UVAR="HB_PROD_UNIVERSE_ID"; TARGET="PROD"
else
  UVAR="HB_TEST_UNIVERSE_ID"; TARGET="TEST"
fi
UNIVERSE="${!UVAR:-}"
[[ -z "$UNIVERSE" ]] || is_uint "$UNIVERSE" || die "$UVAR must be digits only."

entry_url() { printf '%s/cloud/v2/universes/%s/data-stores/%s/scopes/%s/entries/%s' "$CLOUD_BASE" "$1" "$2" "$3" "$4"; }

confirm_text() { echo "erase $USER_ID $TARGET ${UNIVERSE:-{$UVAR\}}"; }

# How long after its last save a held session counts as live (tools/erasure.ts).
WINDOW_MIN="$(($(tsx tools/erasure.ts window) / 60))"

# ----- Dry run (the default): no key, no network -----
if ((!ACT)); then
  u="$UNIVERSE"
  [[ -n "$u" ]] || u="{$UVAR}"
  echo "DRY RUN ($TARGET): no request is sent. Add --yes to act."
  echo "user $USER_ID: ${#TARGETS[@]} key(s) to erase"
  for t in "${TARGETS[@]}"; do
    IFS=$'\t' read -r store scope key <<<"$t"
    echo "  $store / $scope / $key"
  done
  for t in "${TARGETS[@]}"; do
    IFS=$'\t' read -r store scope key <<<"$t"
    echo "GET $(entry_url "$u" "$store" "$scope" "$key")"
    echo "  header  x-api-key: $(redact_key)"
  done
  echo "then refuse if a game server holds the profile (MetaData.ActiveSession saved in the last $WINDOW_MIN minutes)"
  echo "then ask for the typed confirmation: $(confirm_text)"
  echo "then GET each key again and check the session once more; stop if that GET fails"
  for t in "${TARGETS[@]}"; do
    IFS=$'\t' read -r store scope key <<<"$t"
    echo "DELETE $(entry_url "$u" "$store" "$scope" "$key")   (only if both GETs found it)"
    echo "  header  x-api-key: $(redact_key)"
  done
  echo "then GET each key again and report it gone (404 or state DELETED)"
  missing=()
  for v in HB_TEST_UNIVERSE_ID HB_PROD_UNIVERSE_ID OPS; do [[ -n "${!v:-}" ]] || missing+=("$v"); done
  if ((${#missing[@]})); then
    echo "pending: ${missing[*]} not set (needed for a real run)."
  else
    echo "settings: present (OPS also needs universe-datastores.objects:delete; see .envrc.secrets.example)."
  fi
  exit 0
fi

# ----- Real run -----
guard_secrets_ignored
if [[ -z "${OPS:-}" ]]; then
  die "OPS is not set. Create an Open Cloud API key with the scopes listed for erase-player.sh in .envrc.secrets.example, put it in .envrc.secrets as OPS, run 'direnv allow', then check with check-env.sh. Until then run without --yes. Nothing was deleted."
fi
require_vars HB_TEST_UNIVERSE_ID HB_PROD_UNIVERSE_ID OPS
is_uint "$HB_TEST_UNIVERSE_ID" || die "HB_TEST_UNIVERSE_ID must be digits only."
is_uint "$HB_PROD_UNIVERSE_ID" || die "HB_PROD_UNIVERSE_ID must be digits only."
# OPS reaches both universes, so a wrong id here would erase in the other experience.
[[ "$HB_TEST_UNIVERSE_ID" != "$HB_PROD_UNIVERSE_ID" ]] || die "HB_TEST_UNIVERSE_ID equals HB_PROD_UNIVERSE_ID; check .envrc. Nothing was read or deleted."
have_terminal || die "erasure needs a typed confirmation, and /dev/tty cannot be opened here (an agent's shell has none). Run it in the user's terminal or a tmux pane; nothing was read or deleted."

cloud_init
KEY="$(cloud_key_file OPS)"
TMP="$(cloud_tmpdir)"

# read_state STORE SCOPE KEY : prints present, absent or deleted; stops on any other answer.
read_state() {
  local code
  if code="$(cloud_request "$KEY" "$TMP/get.json" -- "$(entry_url "$UNIVERSE" "$1" "$2" "$3")")"; then
    if [[ "$(jq -r '.state // empty' "$TMP/get.json")" == "DELETED" ]]; then echo deleted; else echo present; fi
  elif [[ "$code" == "404" ]]; then
    echo absent
  else
    die "reading $1/$2/$3 failed: HTTP $code: $(cloud_error_summary "$TMP/get.json")"
  fi
}

# check_session STORE : after read_state found the entry, stop if a game server holds the profile.
# ProfileStore 1.0.3 (read in its source): a holder saves at least every 300 s and sets
# MetaData.LastUpdate on each save; after a delete its saves fail on the missing entry, so the
# player would keep playing on data that is no longer saved, and the next join starts a new profile.
check_session() {
  [[ "$1" == "Profiles_v1" ]] || return 0
  local session
  jq '.value | if type == "string" then (fromjson? // .) else . end' "$TMP/get.json" >"$TMP/value.json" \
    || die "could not read the entry value of $1; nothing more was deleted."
  session="$(tsx tools/erasure.ts session --now "$(date -u +%s)" <"$TMP/value.json")" \
    || die "could not tell whether a game server holds the profile; nothing more was deleted."
  rm -f "$TMP/value.json"
  case "$session" in
    none) ;;
    stale) echo "note: the profile is marked as held by a server that has not saved for over $WINDOW_MIN minutes; treating it as closed." >&2 ;;
    *) die "a game server holds this profile right now (saved in the last $WINDOW_MIN minutes). Ask the player to leave the game, wait $WINDOW_MIN minutes and run again. Nothing more was deleted." ;;
  esac
}

present=()
for t in "${TARGETS[@]}"; do
  IFS=$'\t' read -r store scope key <<<"$t"
  state="$(read_state "$store" "$scope" "$key")" || exit 1
  echo "$TARGET $store/$scope/$key: $state" >&2
  [[ "$state" == "present" ]] || continue
  check_session "$store"
  present+=("$t")
done
rm -f "$TMP/get.json"

if ((${#present[@]} == 0)); then
  echo "nothing to erase: no data for user $USER_ID in $TARGET."
  exit 0
fi

expected="$(confirm_text)"
printf 'This deletes %s key(s) for user %s in %s (universe %s). Type "%s" to continue: ' "${#present[@]}" "$USER_ID" "$TARGET" "$UNIVERSE" "$expected" >/dev/tty
IFS= read -r typed </dev/tty || typed=""
[[ "$typed" == "$expected" ]] || die "confirmation did not match; nothing was deleted."

for t in "${present[@]}"; do
  IFS=$'\t' read -r store scope key <<<"$t"
  # The prompt may have waited a while: read again right before deleting. A failed read stops
  # the run (read_state's die only leaves the $(...) subshell, hence the explicit exit), and a
  # key that is no longer there is not deleted.
  state="$(read_state "$store" "$scope" "$key")" || exit 1
  if [[ "$state" != "present" ]]; then
    echo "$store/$scope/$key is now $state; not deleting it." >&2
    continue
  fi
  check_session "$store"
  # A delete is safe to retry (deleting a deleted entry changes nothing), so 5xx is retried.
  if ! code="$(cloud_request "$KEY" "$TMP/del.json" -X DELETE -- "$(entry_url "$UNIVERSE" "$store" "$scope" "$key")")"; then
    if [[ "$code" == "403" ]]; then
      die "deleting $store/$scope/$key was refused (HTTP 403): the OPS key needs universe-datastores.objects:delete on $TARGET (see .envrc.secrets.example). Keys deleted so far are listed above."
    fi
    [[ "$code" == "404" ]] || die "deleting $store/$scope/$key failed: HTTP $code: $(cloud_error_summary "$TMP/del.json")"
  fi
  echo "deleted $store/$scope/$key" >&2
done

failed=0
for t in "${TARGETS[@]}"; do
  IFS=$'\t' read -r store scope key <<<"$t"
  state="$(read_state "$store" "$scope" "$key")" || exit 1
  if [[ "$state" == "present" ]]; then
    echo "STILL PRESENT: $store/$scope/$key" >&2
    failed=1
  else
    echo "gone: $store/$scope/$key ($state)" >&2
  fi
done
rm -f "$TMP/get.json"
((failed == 0)) || die "some data is still present; run again, and check whether a server wrote it back."
echo "erased: no data left for user $USER_ID in $TARGET."
