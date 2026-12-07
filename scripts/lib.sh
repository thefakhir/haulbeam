#!/usr/bin/env bash
# Shared helpers for the scripts in this folder. Source it; don't run it.
set -euo pipefail

HB_ROOT="${HB_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"

die() { echo "error: $*" >&2; exit 1; }
info() { echo "==> $*" >&2; }

# require_vars NAME... : fail if any variable is unset or empty. Never prints values.
require_vars() {
  local missing=()
  for v in "$@"; do
    [[ -n "${!v:-}" ]] || missing+=("$v")
  done
  if ((${#missing[@]})); then
    die "missing: ${missing[*]}. Set IDs in .envrc and keys in .envrc.secrets, then run 'direnv allow'."
  fi
}

# Refuse to run if a secrets file would be committed.
guard_secrets_ignored() {
  git -C "$HB_ROOT" check-ignore -q .envrc.secrets \
    || die ".envrc.secrets is not git-ignored; fix .gitignore before continuing."
}
