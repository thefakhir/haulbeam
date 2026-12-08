#!/usr/bin/env bash
# Shared helpers for the scripts in this folder. Source it; don't run it.
set -euo pipefail

# The repo root is always the folder above this script, never a value from the environment:
# `direnv exec <main checkout> scripts/...` run from a worktree loads the main checkout's .envrc,
# and an inherited HB_ROOT would then send build records and builds to the wrong checkout.
HB_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export HB_ROOT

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

# git_tree_dirty [DIR] : true when the checkout (default HB_ROOT) has uncommitted changes to
# tracked files, or untracked files that are not git-ignored (a new source file is compiled into
# the place even before it is added). Counts as dirty when git cannot answer.
git_tree_dirty() {
  local out
  out="$(git -C "${1:-$HB_ROOT}" status --porcelain --untracked-files=normal 2>/dev/null)" || return 0
  [[ -n "$out" ]]
}

# have_terminal : true when /dev/tty can be opened. A shell with no controlling terminal (an
# agent's shell, cron, CI) can list /dev/tty as readable and still fail to open it.
have_terminal() { (: </dev/tty) 2>/dev/null; }
