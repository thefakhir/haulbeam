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

More scripts arrive with each slice (build, test, publish to TEST, upload assets, publish to PROD).
