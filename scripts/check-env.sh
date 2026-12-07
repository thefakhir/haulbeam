#!/usr/bin/env bash
# Report which Haulbeam settings and keys are set, without printing any secret.
# Usage: check-env.sh
source "$(dirname "$0")/lib.sh"
guard_secrets_ignored

status() { if [[ -n "${!1:-}" ]]; then echo "  [x] $1"; else echo "  [ ] $1"; fi; }

echo "IDs (.envrc):"
for v in HB_TEST_UNIVERSE_ID HB_TEST_PLACE_ID HB_PROD_UNIVERSE_ID HB_PROD_PLACE_ID; do status "$v"; done
echo "Keys (.envrc.secrets):"
for v in TEST_PUBLISH ASSETS PROD_PUBLISH DAILY_PUBLISH AUDIT OPS DAILY_SALT; do status "$v"; done
[[ -f "$HB_ROOT/.envrc.secrets" ]] || echo "note: .envrc.secrets does not exist yet (copy .envrc.secrets.example)."
