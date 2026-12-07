# content

Hand-authored game data (json5 and txt): tow constants, wreck types, and later bots, zones,
economy and flags.

| File | What it holds |
|---|---|
| `tow.json5` | Tow constants: beam length, lock tolerances, tow speed, dock radius and distance, the minimum tow time factor, the path smoothness factor, and the server's speed and mass clamps. |
| `wrecks.json5` | Wreck types. Slice 1 has one, `hull_fragment`. |
| `validate.ts` | Loads the files and validates them: shapes with the zod schemas in `tools/schema/`, then rules across fields and files (mass clamp order, wreck mass inside the clamp, unique ids). |

`scripts/content.sh` validates everything and writes `src/shared/content/generated.ts`
(`tools/codegen.ts`), which the game imports as `shared/content/generated`. Commit the generated
file with the content change. `scripts/content.sh --check` fails if it is stale, and
`scripts/build.sh` runs that check first. Zod and the codegen run only in Node at build time;
nothing zod-related ships to Roblox.
