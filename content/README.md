# content

Hand-authored game data (json5 and txt): tow constants, wreck types, bots, economy, docks, flags,
weight and training, and upgrades; later zones, weather and the rest.

| File | What it holds |
|---|---|
| `tow.json5` | Tow constants: beam length, lock tolerances, base tow speed, dock radius and distance, the minimum tow time factor, the path smoothness factor, the server's speed and mass clamps, and (slice 3) tension: rope length, tolerance, smoothing, the overload and release lines, the overload time and window, and the strain line. |
| `wrecks.json5` | Wreck types with their mass and spawn weight in basis points: `hull_fragment` (light), `debris_pipe_elbow` (medium) and `debris_tank_cracked` (heavy). |
| `training.json5` | Mass bands and the Beam Power a tow of each earns, the tow speed curve (pull = (basePower + Beam Power) / mass), and the Capacitor Rig: target hold, perfect and good windows, gains, cooldown, longest hold, per-minute cap and range. |
| `upgrades.json5` | Beam Length, Tow Speed, Tension Tolerance and Dock Pads (6 to 12): each level's cost in Scrap and the upgrade's total effect. |
| `bots.json5` | The bot models: family, rarity tier, name, counted feature, leg count, height and palette pair (the row the primitive fallback builds from; the id is also the mesh's art key), and the placeholder roll a docked wreck gets if the server has no roll for it. |
| `economy.json5` | Scrap per second by rarity (times the size and variant multipliers), the offline share and cap, and the bounds the economy simulation uses for terms later slices add. |
| `dock.json5` | Pads, storage cap, plot count, pad size, the server part budget for 8 full docks, and the client's idle, Lite and perf-report numbers. |
| `flags.json5` | Feature flag defaults (`debug.resetme`, `debug.grant`), the universes where debug commands may run (empty: nowhere) and the `/grant` limit. The live config (`Config_v1`, see `scripts/ops-config.sh`) can override any flag without a publish. |
| `art.json5` | Art to upload and use: each model (`.glb` under `art/out/`) and image (`.png`) by key, the account uploads go to, and which models each wreck type can look like. |
| `generated/credits.json` | Written by `art/src/assets_manifest.py` from `art/assets.json`; the attribution list the Settings > Credits page shows. Do not edit by hand. |
| `validate.ts` | Loads the files and validates them: shapes with the zod schemas in `tools/schema/`, then rules across fields and files (mass clamp order, wreck mass inside the clamp, unique ids, model and rarity references, even leg counts, the placeholder roll, a base rate above 0 for every tier, pad and storage bounds; slice 3: wreck spawn weights sum to exactly 10000, mass bands rise and cover the mass clamp, the speed curve starts at pull 0 and never falls, the fastest tow stays under the overspeed clamp, the hysteresis release sits below the overload line, the Capacitor windows and cap fit together, upgrade costs and values rise, all costs stay below 2^53, and Dock Pads stays within the simulated pad count) and the economy simulation, which fails if the largest reachable rate, balance, offline claim or any intermediate product reaches 2^53. |
| `rarities.json5` | Slice 4: rarity tiers (base roll table in bp), colours and looks (shell, pulse, PointLight, card frame). |
| `sizes.json5` | Slice 4: sizes (base roll table in bp) and their income multipliers in bp. Append only: order is the Registry bitmask. |
| `variants.json5` | Slice 4: variants (base roll table in bp), income multipliers in bp and paint. Append only. |
| `families.json5` | Slice 4: bot families shipped so far, with their base palette pair and counted feature. |
| `spawns.json5` | Slice 4: per zone and rarity tier, a bp table over the models that spawn there. |
| `registry.json5` | Slice 7: the Registry. One rewarded page per family (models only; the denominator, 25, is asserted against `bots.json5`), the reward thresholds in bp (a family's beam colour at 7500, the dock banner at 7500 overall), the stretch pages (sizes, variants: progress only, no reward field) and the cosmetics. `registry.ts` validates it (pages are families, the denominator, one beam colour per page and one banner, beam colours clear of the default cyan, strain amber and overload red); `tools/codegen-registry.ts` writes `src/shared/content/generatedRegistry.ts`. |
| `collection.ts` | Slice 4's cross-file rules: every bp table sums to 10,000, ids are unique, spawn tables list only models of their tier, every non-zero tier has a model table, siblings differ in their counted feature. A Node spec (`tests/node/collection.test.ts`) also checks the model pairs and rarity colours against `art/design/palette.json` and the look numbers against `art/design/rarity-looks.json`. |

`scripts/content.sh` validates everything and writes `src/shared/content/generated.ts`
(`tools/codegen.ts`) and `src/shared/content/generatedCollection.ts` (`tools/codegenCollection.ts`), which the game imports as `shared/content/generated` and `shared/content/generatedCollection`. Commit the generated
file with the content change. `scripts/content.sh --check` fails if it is stale, and
`scripts/build.sh` runs that check first. Zod and the codegen run only in Node at build time;
nothing zod-related ships to Roblox.

`scripts/content.sh` also runs `tools/artgen.ts`, which reads `art.json5`, the `.glb` files (slot
names, colours and bounds) and the ids asphalt wrote to `art/ids/`, and writes `asphalt.toml` and
`src/shared/generated/art.ts`. An asset with no id yet (not uploaded) gets id 0, and the game shows
its primitive fallback.
