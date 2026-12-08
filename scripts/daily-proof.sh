#!/usr/bin/env bash
# The Daily Derelict proof: runs the course generator (packages/seeded-chunk-grid, compiled into
# out/ by build.sh) in Lune under the public test salt. Needs no keys and makes no network call.
# Usage: daily-proof.sh                    the next 60 UTC dates and 1,000 seeds; fails on any
#                                          fallback, template lint error, unusable template,
#                                          undecodable spec, or a stale fallback course
#        daily-proof.sh --pool             per-template report: par of every transform and
#                                          variant, why any was left out, solve times
#        daily-proof.sh --write-fallback   regenerate src/server/daily/fallbackCourse.ts
# check.sh runs it after build. Run build.sh first when calling it on its own.
source "$(dirname "$0")/toolchain.sh"
need_tool lune "Run scripts/bootstrap.sh."
[[ -f out/packages/seeded-chunk-grid/src/init.luau ]] || die "out/ has no compiled generator; run scripts/build.sh first."

case "${1:-}" in
  "") exec lune run tools/lune/daily.luau -- proof ;;
  --pool) exec lune run tools/lune/daily.luau -- pool ;;
  --write-fallback) exec lune run tools/lune/daily.luau -- fallback --write ;;
  *) die "unknown argument: $1 (expected nothing, --pool or --write-fallback)" ;;
esac
