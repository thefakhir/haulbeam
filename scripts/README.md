# scripts

Every build, check and publish step runs locally from here. There is no CI for now.

## Setup

1. Install [direnv](https://direnv.net/) and hook it into your shell.
2. Put the Roblox universe and place IDs in `.envrc` (they are not secret).
3. `cp .envrc.secrets.example .envrc.secrets`, fill in the API keys, and `chmod 600 .envrc.secrets`. This file is git-ignored.
4. `direnv allow` in the repo root. From then on the settings load whenever you `cd` into the repo, and `scripts/` is on your `PATH`.
5. Run `check-env.sh` to see which settings and keys are present. It never prints a value.

## Tools

Install [Rokit](https://github.com/rojo-rbx/rokit) for your user, and Node.js 20 or newer with pnpm (or corepack). Then run `bootstrap.sh`.

## Scripts

| Script | What it does |
|---|---|
| `lib.sh` | Shared helpers (`require_vars`, `die`, the secrets-ignored guard). Sourced by the others. |
| `check-env.sh` | Lists which IDs and keys are set. |
| `toolchain.sh` | Puts Rokit and node tools on `PATH` and moves to the repo root. Sourced by the build, lint and test scripts. |
| `bootstrap.sh` | Installs the pinned tools (`rokit install`) and node packages (`pnpm install --frozen-lockfile`). |
| `build.sh` | Compiles with roblox-ts and builds `build/haulbeam.rbxl` with Rojo. `--xml` writes a readable `.rbxlx` instead. |
| `lint.sh [path...]` | tsc and eslint for TypeScript; selene and `stylua --check` for hand-written Luau. With no path, lints files changed on this branch. |
| `test.sh <spec...>` | Compiles the specs and runs only the named files in Lune (`tests/specs/*.spec.ts` or `tests/lune/*.luau`), or in Node for build-time tools (`tests/node/*.test.ts`, with `node:test`). Refuses to run with no file. |
| `content.sh [--check]` | Validates `content/` (zod schemas and cross-file rules) and writes `src/shared/content/generated.ts`. `--check` writes nothing and fails if the generated file is stale; `build.sh` runs it first. |
| `check.sh [spec...]` | The pre-PR gate: `content.sh --check`, `tools/py/ref_rng.py --check`, `build.sh`, `lint.sh` on the files changed on this branch against `main`, then `test.sh` on each named spec file, one per run. Ends with a pass/fail/skip table to paste into the PR body. Needs no keys. |
| `lib-cloud.sh` | Open Cloud helpers: a curl wrapper that retries on 429 and 5xx (honouring `retry-after`) and passes the API key from a private temp file, so it never shows on a command line or in output. Sourced by the cloud scripts. |
| `publish-test.sh [--dry-run] <place.rbxl>` | Publishes a place file to the TEST experience and prints the new version number. Needs `HB_TEST_UNIVERSE_ID`, `HB_TEST_PLACE_ID`, `TEST_PUBLISH`. |
| `smoke-test.sh [--dry-run] [--version N] <script.luau>` | Runs a Luau script in the TEST place with Luau Execution, prints its logs, and fails if the task fails or a log line says `SMOKE FAIL`. Same settings as above. `smoke/hello.luau` is the smallest example; `smoke/slice1.luau` checks the boot order and that a wreck spawns. |

`--dry-run` makes no network call: it checks the file, shows the request with the key as `<redacted>`, and lists any settings still missing. Use it before the experiences and keys exist.

Publish and smoke test together:

```sh
v="$(publish-test.sh build/haulbeam.rbxl)" && smoke-test.sh --version "$v" smoke/hello.luau
```

More scripts arrive with each slice (build, test, publish to TEST, upload assets, publish to PROD).
