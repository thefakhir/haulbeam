# content

Hand-authored game data (json5 and txt): tow constants, wreck types, and later bots, zones,
economy and flags.

| File | What it holds |
|---|---|
| `tow.json5` | Tow constants: beam length, lock tolerances, tow speed, dock radius and distance, the minimum tow time factor, the path smoothness factor, and the server's speed and mass clamps. |
| `wrecks.json5` | Wreck types. Slice 1 has one, `hull_fragment`. |
| `art.json5` | Art to upload and use: each model (`.glb` under `art/out/`) and image (`.png`) by key, the account uploads go to, and which models each wreck type can look like. |
| `generated/credits.json` | Written by `art/src/assets_manifest.py` from `art/assets.json`; the attribution list the Settings > Credits page shows. Do not edit by hand. |
| `validate.ts` | Loads the files and validates them: shapes with the zod schemas in `tools/schema/`, then rules across fields and files (mass clamp order, wreck mass inside the clamp, unique ids). |

`scripts/content.sh` validates everything and writes `src/shared/content/generated.ts`
(`tools/codegen.ts`), which the game imports as `shared/content/generated`. Commit the generated
file with the content change. `scripts/content.sh --check` fails if it is stale, and
`scripts/build.sh` runs that check first. Zod and the codegen run only in Node at build time;
nothing zod-related ships to Roblox.

`scripts/content.sh` also runs `tools/artgen.ts`, which reads `art.json5`, the `.glb` files (slot
names, colours and bounds) and the ids asphalt wrote to `art/ids/`, and writes `asphalt.toml` and
`src/shared/generated/art.ts`. An asset with no id yet (not uploaded) gets id 0, and the game shows
its primitive fallback.
