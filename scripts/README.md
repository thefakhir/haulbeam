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
| `build.sh` | Compiles with roblox-ts and builds `build/haulbeam.rbxl` with Rojo. `--xml` writes a readable `.rbxlx` instead. Next to the place file it writes `<file>.stamp` (the commit, whether the checkout had changes, untracked files included, and the file's sha256). |
| `lint.sh [path...]` | tsc and eslint for TypeScript; selene and `stylua --check` for hand-written Luau. With no path, lints files changed on this branch. |
| `test-file.sh <spec>` | Compiles the specs and runs one named file in Lune (`tests/specs/*.spec.ts` or `tests/lune/*.luau`), or in Node for build-time tools (`tests/node/*.test.ts`, with `node:test`), or in Python for the art tools (`tests/py/test_*.py`). Refuses to run with no file or with more than one. `--record` (first) also stores the result for the current commit in `build/specs/<commit>.json` (git-ignored) for the release spec run; it refuses on a checkout with uncommitted changes or untracked files that are not git-ignored. |
| `content.sh [--check]` | Validates `content/` (zod schemas and cross-file rules) and writes `src/shared/content/generated.ts`. `--check` writes nothing and fails if the generated file is stale; `build.sh` runs it first. |
| `check.sh [spec...]` | The pre-PR gate: `content.sh --check`, `tools/py/ref_rng.py --check`, `build.sh`, `lint.sh` on the files changed on this branch against `main`, then `test-file.sh` on each named spec file, one per run. When `art/` changed (or with `--all`) it also runs the art checks: palette, the family check scripts, licences, credits, the chevron texture, a report of art not yet uploaded, and the contact-sheet renders if Blender is installed. Ends with a pass/fail/skip table to paste into the PR body. Needs no keys. |
| `assets-sync.sh [--dry-run\|--poll]` | Uploads new or changed art (the `.glb` and `.png` files listed in `content/art.json5`) to Roblox with asphalt, always with an expected price of 0, then reruns `content.sh` so `src/shared/generated/art.ts` has the new ids. It reads the upload quota first. `--dry-run` lists what would upload; `--poll` reads each asset's moderation state into `build/asset-states.json`. Needs `ASSETS`. |
| `art-render.sh [--all\|--list]` | Renders contact sheets for art changed on this branch (or all of it) into `art/renders/` (git-ignored). Needs Blender (`art/tools/README.md`). |
| `art-rebuild.sh` | Fetches the vendor packs, reruns every Blender restyle, regenerates the manifests and compares triangles, bounds and slots with the committed `art/out/`. Slow; run it when restyle scripts or packs change. |
| `lib-cloud.sh` | Open Cloud helpers: a curl wrapper that retries on 429 and 5xx (honouring `retry-after`) and passes the API key from a private temp file, so it never shows on a command line or in output. Sourced by the cloud scripts. |
| `publish-test.sh [--dry-run] <place.rbxl>` | Publishes a place file to the TEST experience, prints the new version number and writes a build record, `build/releases/<commit>.json` (git-ignored: commit, place sha256, TEST version, and from `build.sh`'s stamp the commit the bytes came from and whether that checkout had changes; the smoke results are added by `smoke-test.sh`). It refuses a file whose stamp names another commit than `HEAD`; a file with no matching stamp is published but recorded as unstamped, which the PROD gate refuses. Needs `HB_TEST_UNIVERSE_ID`, `HB_TEST_PLACE_ID`, `TEST_PUBLISH`. |
| `smoke-test.sh [--dry-run] [--version N] <script.luau>` | Runs a Luau script in the TEST place with Luau Execution, prints its logs, and passes only if the task completes, a log line is exactly `SMOKE PASS`, no line says `SMOKE FAIL` and the script returns `true`. With `--version N` it adds the result to that version's build record, with the script file's git blob hash. Same settings as above. `smoke/hello.luau` is the smallest example; `smoke/bit32-golden.luau` checks `bit32` against golden vectors; `smoke/slice1.luau` checks the boot order and that a wreck spawns; `smoke/rng-golden.luau` (generated by `tools/py/ref_rng.py`) checks `packages/rng` against the golden vectors; `smoke/slice2.luau` checks profiles (a fixture through ProfileStore's Mock store, the forward-schema refusal, migrations), the DataStore rate limits, BotBuilder, 8 full docks within the part budget, income and the ledger.; `smoke/asset-probe.luau` records how uploaded models load (see `art/design/roblox-constraints.md`); `smoke/slice1b.luau` checks the art loaded, the Dock Ring lighting and set pieces; `smoke/slice9a.luau` checks the live config reader (parser, a scratch DataStore round trip, the fail-safe, self-retire timing and unfreeze on a Mock profile) without touching the live `Config_v1` entry. |
| `ops-config.sh [--dry-run] [--prod] [--no-bump] [--from FILE] [--published] <change>` | Changes the live config, `Config_v1/flags`, which every server reads at boot and every 5 minutes: `flag <name> on\|off\|default` (overrides and kill switches), `min-content-version <n>` (servers built with a lower `CONTENT_VERSION` in `src/shared/version.ts` warn their players for 2 minutes, then send them to a new server; it refuses a value above this checkout's `CONTENT_VERSION`, but it cannot see what is published, so a raise also needs `--published`, which you pass only after a build with that `CONTENT_VERSION` is live in the same experience; lowering needs no flag. Bump `CONTENT_VERSION` in a release whose older servers must stop running, for example after a content or save-format change they would get wrong), `unfreeze <userId>` and `unfreeze-remove <userId>` (lift a ledger freeze once; the game ignores a ticket older than 7 days and every change drops such entries, so unfreeze again if the player did not join in time), and `show`. It reads the entry, applies the change with `tools/liveConfig.ts`, writes it back with the entry's etag, then publishes a `flags` MessagingService message so servers re-read at once. Defaults to TEST; `--prod` targets PROD and asks for a typed confirmation, which the operator types only after the user approved the change. `--dry-run` prints the requests and the new value (computed from `--from FILE`, a saved value, or an empty config). Needs `HB_TEST_UNIVERSE_ID` (or `HB_PROD_UNIVERSE_ID`) and `OPS` (scopes in `.envrc.secrets.example`); without `OPS` it stops and says so. |

`--dry-run` makes no network call: it checks the file, shows the request with the key as `<redacted>`, and lists any settings still missing. Use it before the experiences and keys exist.

Publish and smoke test together:

```sh
v="$(publish-test.sh build/haulbeam.rbxl)" && smoke-test.sh --version "$v" smoke/hello.luau
```

More scripts arrive with later slices (release specs, publish to PROD).

## Release to PROD

PROD gets exactly the place file that passed in TEST, after the user approves the release.

1. From `main` after the merge: `build.sh`, then `publish-test.sh build/haulbeam.rbxl` and `smoke-test.sh --version N` for every script in `smoke/` (a script with a `-- release: optional` line near its top, like the one-time `asset-probe.luau`, is not required). Each result lands in `build/releases/<commit>.json`.
2. `release-specs.sh [--commit <sha>]` lists the spec files with no green result recorded for the commit. Run each one on its own, through the machine's test lock, with `test-file.sh --record <file>`, until the list is empty. It never runs a spec itself.
3. `publish-prod.sh [--dry-run] build/haulbeam.rbxl` refuses unless the build record for `HEAD` carries `build.sh`'s stamp (so its commit is the one the bytes were built from), was made from a clean checkout (untracked files count), has this file's sha256, has a last result of `pass` for every required smoke script run from the file as committed (its git blob hash), and the release spec run is complete and green (the checks are in `tools/release.ts`). Then it prints the PROD universe and place, the commit and the TEST version, and asks for a typed confirmation, `PROD <placeId> <commit>`. That confirmation stands for the user's approval: the operator types it only after the user has approved this release in the session. There is no `--yes`. The confirmation is read from `/dev/tty`, so the real run needs a real terminal (the user's, or a tmux pane); an agent's shell has none, and the script then stops before any request. `--dry-run` runs the same checks and prints the request without sending it or needing the key. Needs `HB_PROD_UNIVERSE_ID`, `HB_PROD_PLACE_ID`, `HB_TEST_PLACE_ID` and `PROD_PUBLISH` (scope in `.envrc.secrets.example`).

## Nightly audit

`audit.sh [--dry-run] [--prod] [--limit N] [--rate N] [--max-list N] [--seed N]` reads a sample of saved profiles (`Profiles_v1`, default 500) and reports both ledger invariants (small and large gaps, as the game classifies them, plus profiles whose balance or ledger is not a safe whole number, which count as large), drift, freezes, the Scrap balance distribution and the Scrap Gini. It lists the keys first, then reads the sample, never faster than `--rate` requests a minute (default and maximum 60), because Open Cloud shares the data store budget with the game servers. The report goes to `build/audit/<UTC time>-<TEST|PROD>.json` (git-ignored; it names the profiles that break an invariant), and a summary without keys is printed. `--from-dir DIR` analyses saved entries offline (try `tests/node/fixtures/audit`); those reports go to `build/audit/offline/`. The analysis is in `tools/audit.ts`. Needs `AUDIT` (read only; scopes in `.envrc.secrets.example`); for TEST it falls back to `OPS` and says so. Run it once a day; a missed day only delays the report.

Once a week, `python3 -I tools/py/econ_weekly.py [--target TEST|PROD]` turns that week's reports into `docs/economy/weekly/<target>-<YYYY-Www>.json` (aggregates only, no keys) with the signals that call for economy changes: the Scrap Gini rising, the median balance growing more than 3x in a week, or any large ledger violation. Commit the file on a branch and open a data PR, with any `content/economy.json5` change it calls for.

## Data erasure

`erase-player.sh [--prod] [--yes] <userId>` erases one player's saved data on request. Without `--yes` (or with `--dry-run`, which wins) it is a dry run that sends nothing and lists the exact keys it would delete (today `Profiles_v1/global/P_<userId>`, from `tools/erasure.ts`; a slice that adds a store holding user ids adds its keys there, with a spec). With `--yes` it reads each key, refuses while a game server holds the profile (the player would keep playing on data that is no longer saved), asks you to type `erase <userId> <TEST|PROD> <universeId>` (typed only after the user approved the erasure), reads each key and checks the session again (a failed read stops the run, and a key that is gone by then is not deleted), deletes, then reads each key again and reports it gone. A session counts as live for 15 minutes after its last save (ProfileStore itself waits 630 seconds). The real run needs a real terminal (the user's, or a tmux pane), because the confirmation is read from `/dev/tty`; from an agent's shell it stops before any request. It also needs both `HB_TEST_UNIVERSE_ID` and `HB_PROD_UNIVERSE_ID` and stops when they are equal, since `OPS` reaches both experiences. MemoryStore entries expire on their own within about 30 hours. Defaults to TEST. Needs `OPS` with `universe-datastores.objects:read` and `:delete` (`.envrc.secrets.example`).
