# Launch runbook: PROD go-live

The steps to take Haulbeam live on the PROD experience, in order. Each step says who does it
(the experience owner on the website, or the operator from a terminal in the repo) and how to
check it worked. Every script is in `scripts/` (see `scripts/README.md`); none needs CI.

Rules that hold throughout:

- PROD gets exactly the place file that passed on TEST (`publish-prod.sh` enforces it).
- Every PROD write (publish, live config, game passes, store page, daily courses) happens only
  after the owner approved that change. Run each one with `--dry-run` first.
- Keys live in `.envrc.secrets` and are never printed, pasted into chat or committed.
  `check-env.sh` lists which are set without showing a value.

## 0. Before the day

| # | Step | Who | Done when |
|---|---|---|---|
| 0.1 | Merge the open launch PRs into `main`, including the daily-publish scope fix (the `DAILY_PUBLISH` key also needs `universe-datastores.control:create`). | owner | `git log origin/main` shows them; no launch PR is open |
| 0.2 | Account: email verified, 2-step verification on, ID verification done if the features you use need it (selling passes, private servers, audience settings). | owner | Creator Hub shows no warning on the account |
| 0.3 | The PROD experience exists, and `HB_PROD_UNIVERSE_ID` and `HB_PROD_PLACE_ID` are in `.envrc`. | owner | `check-env.sh` shows both set |

## 1. Keys

Create each key on the Creator Hub credentials page under the owner's account. Scopes are listed
in `.envrc.secrets.example`; restrict each key to the experiences named there.

| Key | Needed for | PROD step |
|---|---|---|
| `PROD_PUBLISH` | `publish-prod.sh` | new key, `universe:publish`, PROD experience only |
| `OPS` | `ops-config.sh --prod`, `erase-player.sh --prod` | add the PROD experience to the existing key with the same scopes |
| `ASSETS` | `store-upload.sh`, `game-passes.sh` | add the PROD experience with the same scopes |
| `DAILY_PUBLISH` | `daily-publish.sh --target prod` | add the PROD experience (read, create and `control:create`) |
| `AUDIT` | `audit.sh --prod` (read only) | new key; until it exists the audit runs on TEST only |

Then `direnv allow` and `check-env.sh`: every name above shows as set.

## 2. Experience settings (owner, Creator Hub, PROD experience)

| # | Setting | Value |
|---|---|---|
| 2.1 | Max players | 8 (it cannot be set from the place file) |
| 2.2 | Studio access to API services | On, so Studio on the PROD place can read data stores. Debug commands stay off there: they run only on TEST or on an unpublished place. |
| 2.3 | Name and description | The prepared store text (the images are listed in `store/manifest.json`). The description links the full credits (`CREDITS.md` on the public repo): the game itself shows the CC BY credits without links (Settings > Credits). |
| 2.4 | Maturity questionnaire | Answered truthfully; expect the lowest rating |
| 2.5 | Audience and access | Set as decided for launch; read the current Creator Hub rules for new experiences |
| 2.6 | Genre, devices | All devices on (the UI is checked on phone sizes) |
| 2.7 | Private servers | On, lowest monthly price the page allows (`docs/game-passes.md`) |
| 2.8 | Badge | Create the BOLT-9 badge if it is part of launch, then put its id in `content/bolt9.json5` (`badgeId`, 0 awards nothing) in a PR |

## 3. Game passes

1. `game-passes.sh --dry-run --target prod --dir <icon folder>`: read the requests.
2. With the owner's approval: `game-passes.sh --target prod --yes-prod --dir <icon folder>`.
   It prints the `passId` lines.
3. Paste them into `content/shop.json5`, run `content.sh`, then `check.sh` with
   `tests/specs/shop.spec.ts`, and merge the change through a PR.
4. On TEST the shop now reads the PROD passes' prices. Test the wear path there with
   `/passgrant`, not by buying (a pass belongs to one experience).

Price reads that fail are retried and the button shows `...` until Roblox answers; `OFF SALE`
means Roblox said the pass is not for sale. A pass still showing `...` after a minute in PROD
means the price reads keep failing: check the pass id and its sale setting.

## 4. Data before the first player

| # | Step | Check |
|---|---|---|
| 4.1 | `ops-config.sh --prod show`, then (in a real terminal, it asks for a typed confirmation) seed `Config_v1/flags` with any launch overrides (`ops-config.sh --prod flag <name> on\|off`). An empty entry is valid: servers use the defaults in `content/flags.json5`. | `show` prints the value you expect |
| 4.2 | If the Daily Derelict opens at launch: `daily-publish.sh --dry-run --target prod`, then the real run. At least the next 9 days must be published before `daily.enabled` is turned on. | the output lists each date as written or already there |
| 4.3 | Leave `daily.enabled` off until 4.2 is done; it is the kill switch and the go/no-go switch. | `ops-config.sh --prod show` |

## 5. Release

From a clean checkout of `main` (no changes, no untracked files):

1. `build.sh`
2. `publish-test.sh build/haulbeam.rbxl` (prints the TEST version `N`).
3. `smoke-test.sh --version N smoke/<file>.luau` for every file in `smoke/`, one at a time.
4. A short play test on TEST: join, tow, dock, every menu, Settings > Credits, the shop.
5. `release-specs.sh`, then `test-file.sh --record <spec>` for each file it lists, one per
   command, until it lists nothing.
6. `publish-prod.sh --dry-run build/haulbeam.rbxl`: every check passes.
7. With the owner's approval, in a real terminal: `publish-prod.sh build/haulbeam.rbxl`, type
   the confirmation it asks for. It prints the PROD version.

## 6. Store page and trailer

1. `store-upload.sh --dry-run --target prod --dir <image folder>`, then the real run with
   `--yes-prod` after approval. It reads the icon, thumbnails and alt text back and says which
   images are still in moderation.
2. Upload the trailer on the experience's page in Creator Hub (videos are not uploaded by a
   script). Check that it plays on the public page.
3. Check the public page logged out: name, description, icon, thumbnails, trailer, credits link.

## 7. Right after going live (owner, in a PROD server)

| # | Check | Pass if |
|---|---|---|
| 7.1 | Join from the public page | The character appears after the world is built; towing works |
| 7.2 | Type `/resetme` and `/grant 100` in chat | Nothing happens (debug commands do not exist in PROD) |
| 7.3 | Open the PROD place in Studio and type the same commands in a play test | Nothing happens there either |
| 7.4 | Settings > Credits | The three CC BY lines and the open-licence list, with no web addresses |
| 7.5 | Shop | Both passes show a price (not `...`, not `COMING SOON`) |
| 7.6 | First real purchase of a pass (owner or a tester) | A "Thanks" toast at once, then "unlocked" when the server confirms. Note the seconds between them. If it never unlocks within about two minutes, the server log says the purchase was not confirmed yet; rejoining grants it. Record the time: how fast Roblox confirms an in-game purchase has not been measured before launch. |
| 7.7 | Developer Console (F9) > Server log | No repeated errors or warnings from `[Haulbeam]` |

## 8. Running it

| When | What |
|---|---|
| Daily | `audit.sh --prod` (needs `AUDIT`); read the summary for ledger gaps and freezes |
| Daily | Creator Hub analytics: errors, crashes, sessions |
| Weekly | `daily-publish.sh --target prod` so at least 9 days stay published; `python3 -I tools/py/econ_weekly.py --target PROD` |
| Weekly publish | The release steps in section 5, then "Migrate to latest update" on the PROD place so old servers move over |
| While uploads wait | `assets-sync.sh --poll` until every id is approved |
| On request | `erase-player.sh --prod <userId>` (dry run first, real run in a real terminal) |
| On a ledger freeze | `ops-config.sh --prod unfreeze <userId>` after checking the audit |

## 9. When something goes wrong

- **A feature misbehaves:** turn its flag off live (`ops-config.sh --prod flag <name> off`).
  Kill switches: `daily.enabled`, `exchange.enabled`, `rareFeed.enabled`, `photoStage`.
  Servers follow within 5 minutes, at once if the messaging bump goes through.
- **A release is bad:** in Creator Hub, restore the previous place version from the place's
  version history, then publish a fixed build through section 5. Raise
  `min-content-version` only when old servers must stop (see `scripts/README.md`).
- **Purchases do not unlock:** read the server log for "not confirmed" lines. Nothing is ever
  taken away; a rejoin re-checks ownership. If Roblox never confirms, check the pass id in
  `content/shop.json5` against the PROD experience's passes.
- **A key leaked:** revoke it on the credentials page at once, create a new one, update
  `.envrc.secrets`.
