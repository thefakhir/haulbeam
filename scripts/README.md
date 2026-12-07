# scripts

Every build, check and publish step runs locally from here. There is no CI for now.

## Setup

1. Install [direnv](https://direnv.net/) and hook it into your shell.
2. Put the Roblox universe and place IDs in `.envrc` (they are not secret).
3. `cp .envrc.secrets.example .envrc.secrets`, fill in the API keys, and `chmod 600 .envrc.secrets`. This file is git-ignored.
4. `direnv allow` in the repo root. From then on the settings load whenever you `cd` into the repo, and `scripts/` is on your `PATH`.
5. Run `check-env.sh` to see which settings and keys are present. It never prints a value.

## Scripts

| Script | What it does |
|---|---|
| `lib.sh` | Shared helpers (`require_vars`, `die`, the secrets-ignored guard). Sourced by the others. |
| `check-env.sh` | Lists which IDs and keys are set. |
| `lib-cloud.sh` | Open Cloud helpers: a curl wrapper that retries on 429 and 5xx (honouring `retry-after`) and passes the API key from a private temp file, so it never shows on a command line or in output. Sourced by the cloud scripts. |
| `publish-test.sh [--dry-run] <place.rbxl>` | Publishes a place file to the TEST experience and prints the new version number. Needs `HB_TEST_UNIVERSE_ID`, `HB_TEST_PLACE_ID`, `TEST_PUBLISH`. |
| `smoke-test.sh [--dry-run] [--version N] <script.luau>` | Runs a Luau script in the TEST place with Luau Execution, prints its logs, and fails if the task fails or a log line says `SMOKE FAIL`. Same settings as above. `smoke/hello.luau` is the smallest example. |

`--dry-run` makes no network call: it checks the file, shows the request with the key as `<redacted>`, and lists any settings still missing. Use it before the experiences and keys exist.

Publish and smoke test together:

```sh
v="$(publish-test.sh build/place.rbxl)" && smoke-test.sh --version "$v" smoke/hello.luau
```

More scripts arrive with each slice (build, test, publish to TEST, upload assets, publish to PROD).
