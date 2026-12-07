# content

Hand-authored game data (json5 and txt): tow constants, wreck types, bots, economy, docks and
flags; later zones, weather and the rest.

| File | What it holds |
|---|---|
| `tow.json5` | Tow constants: beam length, lock tolerances, tow speed, dock radius and distance, the minimum tow time factor, the path smoothness factor, and the server's speed and mass clamps. |
| `wrecks.json5` | Wreck types. Slice 1 has one, `hull_fragment`. |
| `bots.json5` | Rarity tiers with their colours, bot models (the data row the primitive grammar builds from, and the mesh asset name) and the fixed placeholder rolls used until slice 4. |
| `economy.json5` | Scrap per second by rarity, the offline share and cap, and the bounds the economy simulation uses for terms later slices add. |
| `dock.json5` | Pads, storage cap, plot count, pad size, the server part budget for 8 full docks, and the client's idle, Lite and perf-report numbers. |
| `flags.json5` | Feature flag defaults (`debug.resetme`, `debug.grant`), the universes where debug commands may run (empty: nowhere) and the `/grant` limit. |
| `art.json5` | Art to upload and use: each model (`.glb` under `art/out/`) and image (`.png`) by key, the account uploads go to, and which models each wreck type can look like. |
| `generated/credits.json` | Written by `art/src/assets_manifest.py` from `art/assets.json`; the attribution list the Settings > Credits page shows. Do not edit by hand. |
| `validate.ts` | Loads the files and validates them: shapes with the zod schemas in `tools/schema/`, then rules across fields and files (mass clamp order, wreck mass inside the clamp, unique ids, model and rarity references, the 12-part budget, pad and storage bounds) and the economy simulation, which fails if the largest reachable rate, balance, offline claim or any intermediate product reaches 2^53. |

`scripts/content.sh` validates everything and writes `src/shared/content/generated.ts`
(`tools/codegen.ts`), which the game imports as `shared/content/generated`. Commit the generated
file with the content change. `scripts/content.sh --check` fails if it is stale, and
`scripts/build.sh` runs that check first. Zod and the codegen run only in Node at build time;
nothing zod-related ships to Roblox.

`scripts/content.sh` also runs `tools/artgen.ts`, which reads `art.json5`, the `.glb` files (slot
names, colours and bounds) and the ids asphalt wrote to `art/ids/`, and writes `asphalt.toml` and
`src/shared/generated/art.ts`. An asset with no id yet (not uploaded) gets id 0, and the game shows
its primitive fallback.
