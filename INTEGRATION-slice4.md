# Slice 4 integration checklist

Branch `slice-4/logic-early` builds the parts of slice 4 (Collection) that do not depend on
slices 1b, 2 or 3: content tables, the server-side spawn roll, the size and variant income terms,
the reveal payload, odds-viewer data, rarity look plans, and the reveal card and odds viewer UI.
It was branched from `slice-1/walking-skeleton`. Nothing here is wired into Boot, Spawn, Dock or
the client entry yet. This file lists every wiring step left, in the order to do them, with the
seam each one plugs into and the spec to add when it lands. Delete this file when the list is done.

## What is already on this branch

| Area | Files |
|---|---|
| Content | `content/{rarities,sizes,variants,families,bots,spawns}.json5`, rules in `content/collection.ts` |
| Schema and codegen | `tools/schema/collection.ts`, `tools/codegenCollection.ts` -> `src/shared/content/generatedCollection.ts` |
| Pure logic (Lune-tested) | `src/shared/collection/`: `catalog`, `tables`, `roll`, `rollBook`, `income`, `bot`, `reveal`, `odds`, `looks`, `analytics`, `index` |
| Server | `src/server/services/Collection.ts` (roll at spawn, take at dock, discard on expiry) |
| Client UI | `src/client/ui/RevealCard.ts`, `src/client/ui/OddsViewer.ts`, `src/client/ui/collectionTheme.ts` |
| Specs | `tests/specs/{collectionContent,collectionRoll,collectionIncome,revealPayload,oddsViewer}.spec.ts`, `tests/node/collection.test.ts` |

Small edits to shared slice-1 files (expect merge conflicts with slices 2, 3 and 5 here, all
mechanical): `tools/schema/content.ts` (spreads `collectionShape`), `content/validate.ts` (adds
`COLLECTION_FILES` and calls `collectionChecks`), `tools/codegen.ts` (writes and checks two
generated modules), `content/README.md` (file table).

## Known collisions with the parallel branches (as of this commit)

Checked read-only against the work in progress on `slice-2/fleet-earns` (commit `bed3b4a` plus
uncommitted files) and `slice-5/logic-early` (commit `d165383`). Re-check them at merge time.

| Collision | Slice 2 or 5 has | This branch has | Resolution (recommended) |
|---|---|---|---|
| `content/bots.json5` (add/add) | slice 2: `rarities` (C/U/R/E/L, name, colour), one model row (`heightStuds`, `legs`, `trimHex`, `meshAsset`) and `placeholder` rolls | `models`: 10 rows with `family`, `rarity`, `feature` and the palette pair | Merge into one file: keep slice 2's per-model build fields (`heightStuds`, `legs`, `trimHex`, `meshAsset`), add this branch's `rarity` and `feature`, and add the 9 other models. Move the rarity tiers to `content/rarities.json5` (this branch's has the weights and looks). Delete `placeholder` once step 3 below lands. |
| Rarity tables | slice 2: `RARITIES` and `RarityId` in `generated.ts` | `RARITIES` and `RarityId` in `generatedCollection.ts` (same ids, C/U/R/E/L) | Keep one. This branch's has the roll weights and looks, so slice 2's imports move to `generatedCollection`. |
| `BOT_MODELS` and `BotModel` | slice 2: `BotModelId`, a record keyed by id | `ModelId`, an array in content order | Keep one generated table and give it both forms (the array for roll and table order, the record for lookups). `catalog.modelOf` already gives the lookup. |
| Rarity per bot | slice 2: `placeholder.rarity` suggests rarity is rolled per bot | rarity is a column of the model (the profile's `Bot` has no rarity field; "Rust Scuttler" is always Common) | Keep rarity on the model. Slice 2's income reads `modelOf(bot.model).rarity`. |
| Legs in the primitive fallback | slice 2's grammar builds 8 + legs parts, so at most 4 legs fit in 12 | `scuttler_platebug` (6 legs, matching its mesh), `scuttler_hexcrawler` (8), `scuttler_kingclaw` (6 and a claw) | Cap the fallback at 4 legs and show the count another way (leg thickness or a marker part), or count leg pairs. The meshes keep their real leg count. |
| `baseByRarity` | slice 2: C 1, U 3, R 8, E 20, L 60 Scrap/s | size terms down to 0.6x | 1 x 0.6 floors to 0 Scrap/s for a Tiny Common. Raise the bases, or round differently in slice 2's formula. Add a validate rule that no bot earns 0/s. |
| Families and spawn tables | slice 5: family ids are singular (`scuttler`), and `zones.json5` `spawnTable` picks a **family** by bp, with a `ModelPicker.pick(family, roll)` seam for slice 4 | family ids are plural (`scuttlers`, matching `art/design/palette.json`), and `spawns.json5` picks a **rarity tier**, then a model of that tier in the zone | Pick one id spelling (plural matches the art palette). Pick one roll order. This branch's order (tier, then model) keeps the rarity odds a direct table, as the odds viewer and the bp rules want. Slice 5's family weights then become each zone's model list per tier. The other order also works: implement `ModelPicker` as a per-family, per-tier table and derive the rarity odds for the viewer. Do not keep both. |
| Zone id | slice 5: `dock_ring` | `dock_ring` | Same. Unify the types `SpawnZoneId` and `ZoneId`. |
| `tools/schema/content.ts`, `content/validate.ts`, `tools/codegen.ts`, `content/README.md` | slices 1b, 2 and 5 each add keys, files and checks | one spread, one call, two generated outputs | Mechanical: keep every side's lines. |

## Slice 4 work that is not on this branch

- The art: six new restyled models (3 per family), the per-model palette check in
  `check_palette.py`, and the silhouette lint as a `check.sh` step.
- `decals.py` with the 5 rarity frames and the family emblems. The reveal card draws its frame
  from UI primitives until those exist.
- The smoke test: BotBuilder builds every model within 12 objects.
- All wiring below. Nothing calls `Collection.start` or `rollAtSpawn` yet, so the built place
  does not roll anything until steps 1 and 2 are done.

## Seams (typed interfaces with a default)

| Seam | Where | Default | Real implementation comes from |
|---|---|---|---|
| `RollTableSource.tablesFor({zone, now})` | `shared/collection/tables.ts` | `baseRollTableSource`: base tables from content | slice 5 (more zones, content only), slice 6 (effective-dated and boosted), slice 8 (tutorial roll with label), slice 12 (Bonus Storm) |
| `RollSeedSource.nextSeed()` | `shared/collection/roll.ts` | `createSeedSource(secret)`, secret from `Random` in `Collection.start` | stays; specs pass a fixed secret |
| `BaseRateSource.baseRateFor(rarity)` | `shared/collection/income.ts` | `PLACEHOLDER_BASE_RATES` (10/25/60/150/400, ASSUMED) | slice 2's `baseByRarity` in `content/economy.json5` |
| `LiteModeSource.isLite()` | `shared/collection/looks.ts` | `LITE_OFF` | slice 1b Settings toggle plus slice 2 FPS auto-detect |
| `PulseBudget` (one per client) | `shared/collection/looks.ts` | `new PulseBudget()` (40) | one shared client instance; slice 6 mutation pulses use the same one |
| `CollectionAnalytics` | `shared/collection/analytics.ts` | `NO_COLLECTION_ANALYTICS` | `server/services/Analytics.ts` |
| `CardTheme` | `client/ui/collectionTheme.ts` | built from slice 1's `client/ui/theme.ts` | slice 1b's full bible-6 theme |
| `RevealCardProps.portrait(slot)` | `client/ui/RevealCard.ts` | empty | slice 7's cached ViewportFrame, or slice 2's BotBuilder clone |
| `toBotFields(roll)` / `fromBotFields` | `shared/collection/bot.ts` | maps a roll to the profile `Bot` fields (model, size in bp, muts, variant) | used by slice 2's reboot path |

## Wiring steps

### With slice 2 (fleet earns)

1. **Boot.** In `server/services/Boot.ts`, call `Collection.start()` before `Spawn.start()`.
   Pass `{ tables }` only when a non-base `RollTableSource` exists.
2. **Roll at spawn.** In `server/services/Spawn.ts`, right after `wrecks().spawn()`, call
   `Collection.rollAtSpawn(entry.id, "dock_ring", serverClock.now())`. In the expiry loop, call
   `Collection.discardRoll(id)` for each id from `removeExpired()`.
   - Do **not** write the roll into the WreckFeed, and do not seed it from `DriftSpec.seed`. That
     seed is published to clients (`shared/tow/contract.ts`), so a client could predict Prototypes.
     If the wreck should look bigger by size before it docks, publish the size id only, and
     decide that on purpose.
   - Spec to add: extend `tests/specs/wreckSpawn.spec.ts` (or add `spawnRoll.spec.ts`) so that
     every live wreck has exactly one roll and expired wrecks have none. Drive it with
     `SpawnRollBook` and the fake clock.
3. **Reboot to Bot.** In slice 2's Dock and reboot path, on an accepted `DockClaim`, call
   `Collection.takeRoll(wreckId)` and write `toBotFields(roll)` into the new `Bot`. That replaces
   slice 2's fixed placeholder rolls. If the result is `undefined` (a wreck spawned before the
   service started), use the placeholder (Common `scuttler_rustback`, `standard` size and variant).
   - Spec to add: a profile spec that docks a rolled wreck and finds `model`, `size` (bp) and
     `variant` on the stored `Bot`, with `botsMinted` incremented.
4. **Income.** In slice 2's Income service, use the size and variant terms in the formula
   `rate = baseByRarity x size x (1 + mutations) x variantMult x (1 + 0.15 x coreShards)`.
   Either call `collectionTermsBp(roll)` and `applyBp`, or fold `sizeTermBp` and `variantTermBp`
   into slice 2's own rounding. **Slice 2 owns the rounding order.** These helpers floor once, at
   the end. Implement `BaseRateSource` over `baseByRarity` and drop `PLACEHOLDER_BASE_RATES`.
   Watch out: with integer Scrap, a small base times Tiny (0.6x) floors to 0, so `baseByRarity`
   must be large enough. The validate step should assert that no bot earns 0/s.
   - Spec to add: income spec cases for Tiny, Colossal and Prototype, and the economy sim's 2^53
     bound with the largest collection term, 44,000 bp (Colossal x Prototype). Slice 6 adds the
     mutation term on top.
5. **Reveal remote.** Add a server-to-client RemoteEvent named `REVEAL_REMOTE_NAME`
   (`"BotReveal"`, in `shared/collection/reveal.ts`) next to the tow remotes (`shared/tow/contract.ts`
   and `RemoteGuard.createRemotes`). It needs no parser or rate, because clients only receive it.
   After the reboot, fire
   `buildRevealPayload({ id: botUid, roll, ratePerSecond, firstOfModel })` to the owner.
   - Spec to add: the server-side builder is covered by `revealPayload.spec.ts`. Add a smoke step
     that docks a wreck and receives a payload that `parseRevealPayload` accepts.
6. **Client reveal.** On the client, listen to `BotReveal`. Run `parseRevealPayload` (and drop the
   event when it returns undefined), then `revealCardView`, then
   `createRevealCard(screenGui, { view })`. Time it to bible 6.6: parts snap in over 1.2 s, eyes
   at 1.4 s, then mount the card at 1.6 s.
7. **Analytics.** Implement `CollectionAnalytics` in `server/services/Analytics.ts`. `revealSeen`
   logs funnel step 4 (`reveal_seen`) and `rareDocked` logs step 6 (`rare_docked`). Call
   `reportReveal(analytics, roll)` where step 5 fires the reveal. "Rare docked" is read as Rare or
   better (ASSUMED; change `isRareOrBetter` if the funnel means something else).
   - Spec to add: the funnel-order spec (slice 8) covers the order. For now, add one case: a
     Legendary dock fires both events once.

### With slice 1b (art pipeline) and slice 2's BotBuilder

8. **Model templates.** Look up each bot's mesh template by `model` id. The ids equal the
   `art/out/robots/<id>.glb` names, through slice 2's `TemplateSource` and AssetLoader. Six ids
   have no mesh yet: `scuttler_skitterjaw`, `scuttler_hexcrawler`, `scuttler_kingclaw`,
   `walker_plodder`, `walker_hopper` and `walker_tripod`. Those six fall back to the primitive
   grammar, keyed by family and `feature`.
9. **Size, paint and rarity look on the built bot.**
   - Scale the template by `sizeOf(size).multiplierBp / 10000`.
   - Paint the Primary and Secondary slots with `resolvePaint(variantOf(v).paint.primary, model)`
     and `resolvePaint(variantOf(v).paint.secondary, model)`. Chrome sets `metallic`; Prototype
     adds `stripeHex` and `glowHex`.
   - Apply `rarityLookPlan(rarity, lite.isLite())`: multiply the Glow slot's brightness by
     `eyeBrightness`, give Epic one shell at `shellOpacity`, give Legendary a pulse only if
     `pulseBudget.tryAcquire()` succeeds (release it when the bot streams out), and add a
     PointLight only when `pointLight` is true (it is never true in Lite).
   - Spec to add: the slice 4 smoke test, "BotBuilder builds every model within 12 objects, from
     meshes or the fallback".
10. **Theme.** Pass a `CardTheme` built from slice 1b's theme into `createRevealCard` and
    `createOddsViewer`, or point `DEFAULT_CARD_THEME` at it. Nothing else in these components
    reads the theme.
11. **Odds viewer mount.** Add a HUD button (slice 1b's HUD) that opens
    `createOddsViewer(gui, { data: oddsViewerData(source.tablesFor({ zone, now })) })`, where
    `source` is the same `RollTableSource` the server uses. The base tables are shared content,
    so client and server compute the same rows. When slice 6 makes the tables time-dependent,
    call `update(...)` at each weather slot boundary.
    - Spec to add: none beyond `oddsViewer.spec.ts`, which already asserts that the viewer rows
      equal the roller's tables.
12. **Palette cross-check.** Once `art/` is in the repo (slice 1b):
    - Add a Node spec asserting that the rarity hexes in `content/rarities.json5` equal
      `art/design/palette.json` `rarity`.
    - Assert that the four existing models' pairs in `content/bots.json5` equal
      `palette.json` `families.<family>.models`.
    - Extend `check_palette.py` to the per-model pairs, either reading `content/bots.json5` or
      writing the six new pairs into `palette.json`. Keep one source of truth.

### With slice 3 (weight and training)

13. **Mass.** If size should change a wreck's mass or mass band, read the roll at `TowLock` with
    `Collection` (add a `peekRoll(wreckId)` there if needed, through `SpawnRollBook.peek`) and
    scale the mass by the size multiplier before setting AlignPosition limits. Not decided by the
    plan, so it is left out here.
    - Spec to add: tension and lock specs with a Colossal wreck.

### With later slices (for reference)

14. **Slice 5:** add Ice Belt and Rust Moon rows to `content/spawns.json5` and the 15 models to
    `content/families.json5` and `content/bots.json5`. The checks in `content/collection.ts`
    already cover them. Unify `SpawnZoneId` with slice 5's `ZoneId`.
15. **Slice 6:** add a `"muts"` attribute roll (`attributeRoll(seed, "muts")`). Domain separation
    keeps the existing rolls unchanged. Boosted tables come through `RollTableSource`, and
    `toBotFields` fills `muts`.
16. **Slice 7:** compute the Registry bitmasks with `sizeBit` and `variantBit`. Sizes and variants
    are append-only (the content comments say so).
    The profile stores `Bot.size` as the multiplier in bp, and `fromBotFields` reads it back
    through `sizeIdFromBp` (validate refuses two sizes with the same multiplier). Retuning a size's
    multiplier would orphan stored bots, so it needs a migration. The alternative is to store the
    size id in the profile instead of the bp; decide this before the profile schema ships.
17. **Slice 8:** the tutorial `RollTableSource` returns forced tables with
    `label: "Tutorial bonus"`. The odds viewer shows that label.

## Values that are assumptions, not plan

The plan fixes these values: Tiny 0.6x, Colossal 2.2x, Chrome 1.1, Inverted 1.2, Prototype 2.0
at 1 in 500 (20 bp), the bible's rarity colours, and the four base mesh ids. Every other value
below is a first pass, and economy tuning should revisit it:

- Rarity weights: 6000/2500/1100/350/50.
- Middle sizes and their weights: Small 0.8, Large 1.3, Huge 1.7.
- Chrome and Inverted weights: 500 and 300.
- One model per tier per family, with 50/50 picks inside a tier.
- Six new model ids, their names and features, and their palette pairs. The pairs were picked
  inside bible 2.6's hue and lightness limits and checked for sibling ΔE76 >= 20, but not yet
  by `check_palette.py`.
- The placeholder base rates.
- "Rare docked" means Rare or better.
- The seed source: a 32-bit per-server secret hashed with a counter. It is good enough for v1,
  but a determined client could recover it from several of its own reveals (see `roll.ts`).

## Commands

Each command goes through the machine lock, and each spec file runs in its own command:

```
scripts/check.sh
scripts/test-file.sh tests/specs/collectionContent.spec.ts
scripts/test-file.sh tests/specs/collectionRoll.spec.ts
scripts/test-file.sh tests/specs/collectionIncome.spec.ts
scripts/test-file.sh tests/specs/revealPayload.spec.ts
scripts/test-file.sh tests/specs/oddsViewer.spec.ts
scripts/test-file.sh tests/node/collection.test.ts
scripts/test-file.sh tests/node/content.test.ts
scripts/test-file.sh tests/specs/content.spec.ts
```
