#!/usr/bin/env bash
# Shared Open Cloud helpers. Source it after lib.sh; don't run it.
#
# What this gives you:
#   cloud_init                check curl and jq, make a private temp folder
#   cloud_need_tools          fail early if curl or jq is missing
#   cloud_key_file VAR        write the API key held in $VAR to a private temp
#                             file (mode 600) as an "x-api-key: ..." header line
#   cloud_request ...         curl with retries on 429 and 5xx
#   redact_key                print "<redacted>" in place of any key
#
# The key never appears on a command line or in output: curl reads the header
# from the file with -H @file, and the file is deleted when the script exits.
#
# Retries follow the rate-limit guide:
#   https://create.roblox.com/docs/cloud/reference/rate-limits
#   "When rate limited, check the retry-after response header as a guideline
#   for when to retry. If there is no retry-after response header present,
#   implement an exponential backoff retry strategy."  [DOC]
#
# Caution: retrying a write (place upload, task create) after a 5xx can
# create a second place version or a second task if the first one actually
# went through. Callers pass --no-retry-5xx for those requests; 429 is still
# retried, since a 429 means the request was refused.
#
# We never use curl --verbose (it prints request headers, including the key),
# never use --location (a redirect would resend the key to another host) and
# never use set -x in scripts that source this file.

CLOUD_BASE="${CLOUD_BASE:-https://apis.roblox.com}"
CLOUD_MAX_TRIES="${CLOUD_MAX_TRIES:-5}"
CLOUD_MAX_WAIT="${CLOUD_MAX_WAIT:-60}"   # cap on any single wait, in seconds

_CLOUD_TMP=""
_cloud_cleanup() { [[ -n "$_CLOUD_TMP" && -d "$_CLOUD_TMP" ]] && rm -rf "$_CLOUD_TMP"; return 0; }
trap _cloud_cleanup EXIT

# cloud_init : create the private temp folder. Call it once, in the main
# shell (not inside $(...)), before any other cloud_* function.
cloud_init() {
  cloud_need_tools
  if [[ -z "$_CLOUD_TMP" ]]; then
    _CLOUD_TMP="$(umask 077 && mktemp -d "${TMPDIR:-/tmp}/haulbeam-cloud.XXXXXX")"
  fi
}

cloud_tmpdir() {
  [[ -n "$_CLOUD_TMP" && -d "$_CLOUD_TMP" ]] || die "call cloud_init first."
  printf '%s\n' "$_CLOUD_TMP"
}

cloud_need_tools() {
  command -v curl >/dev/null 2>&1 || die "curl is not installed."
  command -v jq >/dev/null 2>&1 || die "jq is not installed (sudo-free option: download the static jq binary to ~/.local/bin)."
}

# is_uint VALUE : true if VALUE is a non-empty string of digits.
is_uint() { [[ "${1:-}" =~ ^[0-9]+$ ]]; }

# redact_key : the text shown wherever a key would go.
redact_key() { printf '%s' '<redacted>'; }

# cloud_key_file VAR : prints the path of a mode-600 header file for the key in $VAR.
cloud_key_file() {
  local var="$1" dir file
  [[ -n "${!var:-}" ]] || die "$var is empty."
  dir="$(cloud_tmpdir)"
  file="$dir/key-$var.hdr"
  (umask 077 && printf 'x-api-key: %s\n' "${!var}" >"$file")
  chmod 600 "$file"
  printf '%s\n' "$file"
}

# _retry_after HEADER_FILE : prints whole seconds from a retry-after header, or nothing.
_retry_after() {
  local v
  v="$(grep -i '^retry-after:' "$1" 2>/dev/null | tail -n 1 | cut -d: -f2- | tr -d ' \r\t')" || true
  if is_uint "$v"; then
    ((v > CLOUD_MAX_WAIT)) && v="$CLOUD_MAX_WAIT"
    printf '%s' "$v"
  fi
}

# cloud_request [--no-retry-5xx] KEYFILE OUTFILE CURL_ARGS... -- URL
#   Runs curl with the key header, writes the response body to OUTFILE and
#   prints the final HTTP status code on stdout. Returns 0 for 2xx, 1 otherwise.
#   Pass the method and body with CURL_ARGS (for example -X POST --data-binary @f).
cloud_request() {
  local retry_5xx=1
  if [[ "${1:-}" == "--no-retry-5xx" ]]; then retry_5xx=0; shift; fi
  local keyfile="$1" out="$2"; shift 2
  local args=()
  while (($#)) && [[ "$1" != "--" ]]; do args+=("$1"); shift; done
  [[ "${1:-}" == "--" ]] || die "cloud_request: missing -- before the URL."
  local url="$2"
  local dir hdr code try=1 wait backoff=1
  dir="$(cloud_tmpdir)"
  hdr="$dir/resp.hdr"

  while :; do
    code="$(curl --silent --show-error --proto '=https' \
      --connect-timeout 20 --max-time 600 \
      -H @"$keyfile" -D "$hdr" -o "$out" -w '%{http_code}' \
      "${args[@]}" "$url")" || code="000"

    if [[ "$code" =~ ^2 ]]; then printf '%s\n' "$code"; return 0; fi

    local retryable=0
    if [[ "$code" == "429" ]]; then retryable=1
    elif [[ "$code" =~ ^5 || "$code" == "000" ]] && ((retry_5xx)); then retryable=1
    fi
    if ((!retryable || try >= CLOUD_MAX_TRIES)); then
      printf '%s\n' "$code"; return 1
    fi

    wait="$(_retry_after "$hdr")"
    if [[ -z "$wait" ]]; then
      wait="$backoff"
      backoff=$((backoff * 2)); ((backoff > CLOUD_MAX_WAIT)) && backoff="$CLOUD_MAX_WAIT"
    fi
    info "HTTP $code from ${url%%\?*}; retry $try/$((CLOUD_MAX_TRIES - 1)) in ${wait}s"
    sleep "$wait"
    try=$((try + 1))
  done
}

# cloud_error_summary FILE : one-line summary of an error body, safe to print.
cloud_error_summary() {
  local f="$1"
  if [[ ! -s "$f" ]]; then echo "(empty response)"; return 0; fi
  if jq -e . "$f" >/dev/null 2>&1; then
    jq -r '[.code // .error.code // empty, .message // .error.message // empty] | map(tostring) | join(": ")' "$f" | head -c 500
  else
    head -c 300 "$f" | tr -cd '[:print:]\n'
  fi
  echo
}
