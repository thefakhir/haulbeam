# content

Hand-authored game data (json5 and txt): tow constants, wreck types, and later bots, zones,
economy and flags.

| File | What it holds |
|---|---|
| `tow.json5` | Tow constants: beam length, lock tolerances, tow speed, dock radius and distance, the minimum tow time factor, the path smoothness factor, and the server's speed and mass clamps. |
| `wrecks.json5` | Wreck types. Slice 1 has one, `hull_fragment`. |
| `rarities.json5` | Slice 4: rarity tiers (base roll table in bp), colours and looks (shell, pulse, PointLight, card frame). |
| `sizes.json5` | Slice 4: sizes (base roll table in bp) and their income multipliers in bp. Append only: order is the Registry bitmask. |
| `variants.json5` | Slice 4: variants (base roll table in bp), income multipliers in bp and paint. Append only. |
| `families.json5` | Slice 4: bot families shipped so far, with their base palette pair and counted feature. |
| `bots.json5` | Slice 4: bot models (id = mesh id), each with family, rarity tier, name, palette pair and counted feature. |
| `spawns.json5` | Slice 4: per zone and rarity tier, a bp table over the models that spawn there. |
| `collection.ts` | Slice 4's cross-file rules: every bp table sums to 10,000, ids are unique, spawn tables list only models of their tier, every non-zero tier has a model table, siblings differ in their counted feature. |
| `validate.ts` | Loads the files and validates them: shapes with the zod schemas in `tools/schema/`, then rules across fields and files (mass clamp order, wreck mass inside the clamp, unique ids). |

`scripts/content.sh` validates everything and writes `src/shared/content/generated.ts`
(`tools/codegen.ts`) and `src/shared/content/generatedCollection.ts` (`tools/codegenCollection.ts`), which the game imports as `shared/content/generated`. Commit the generated
file with the content change. `scripts/content.sh --check` fails if it is stale, and
`scripts/build.sh` runs that check first. Zod and the codegen run only in Node at build time;
nothing zod-related ships to Roblox.
