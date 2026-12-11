# Day-1 checks

Facts the first slices depend on, checked on 7 Dec 2026 on Linux (x86_64); items 4-9 updated on
12 Dec 2026 from what the later slices did on the TEST experience.
Status is one of **verified**, **verified on TEST** (shown working on the TEST experience; PROD
is set up at launch with `docs/launch-runbook.md`), **open** (not shown either way) or **failed**.

| # | Fact | Status |
|---|---|---|
| 1 | Rojo 7.7.1 and the latest Lune install through Rokit on Linux | verified |
| 2 | `@rbxts/types` and `@rbxts/compiler-types` versions that work with roblox-ts 3.0.0 | verified, with a caveat |
| 3 | Lune runs rbxtsc output through an import shim | verified (hard gate passed) |
| 4 | `bit32` gives the same results in Lune and on Roblox | verified (Lune and TEST) |
| 5 | The two experiences can be created on the Creator Hub website | verified (both exist; their ids are in `.envrc`) |
| 6 | Publishing with `universe:publish` to a place in a private experience, and limiting the key to one experience | publishing verified on TEST; the key limit is set at key creation, not tested by a refused call |
| 7 | Whether server scripts run during a Luau Execution task | verified on TEST |
| 8 | Open Cloud DataStore scope names, per-datastore restriction, and a create-if-absent write | scope names and create-if-absent verified on TEST; per-store restriction open |
| 9 | An uploaded image returns an id usable as a texture, and how long moderation takes | id and texture use verified on TEST; moderation time not measured |

## 1. Rojo and Lune through Rokit

Rokit 1.2.0 installed for the user (into the home folder, no sudo). `rokit.toml` pins:

| Tool | Version |
|---|---|
| rojo | 7.7.1 |
| lune | 0.11.2 (latest release on 7 Dec 2026) |
| stylua | 2.6.0 |
| selene | 0.33.0 |

`rokit install` installed all four, and each reports its version (`rojo --version` prints
`Rojo 7.7.1`, `lune --version` prints `lune 0.11.2`). Rokit's tool shims only work inside a
folder with a `rokit.toml`, so run them from the repo; `scripts/toolchain.sh` puts them on `PATH`.

## 2. Type package versions

npm metadata on 7 Dec 2026:

- `roblox-ts` `latest` is 3.0.0 (published 12 Sep 2024). It depends on `typescript` **=5.5.3**
  exactly, so the repo pins TypeScript 5.5.3 for the editor, `tsc` and ESLint too.
- `@rbxts/compiler-types` has a `compiler-3.0.0` tag pointing at **3.0.0-types.0**. This is
  the version `create-roblox-ts` installs for compiler 3.0.0. Pinned.
- `@rbxts/types` has no link to a compiler version: `create-roblox-ts` installs its `latest`,
  which is **1.0.964** (2 Dec 2026). Pinned.

Caveat found by typechecking each version with TypeScript 5.5.3 and compiler-types 3.0.0-types.0:

- 1.0.813 (14 Oct 2024) is the newest `@rbxts/types` that typechecks with no errors at all.
- From 1.0.816 on, there are errors inside the package's own `.d.ts` files. In 1.0.964 there
  are 14: 12 in `include/selector.d.ts` (type features that TypeScript 5.5.3 rejects), and 2 in
  `generated/None.d.ts` (a generic that fails its `Instance` constraint, and a `CollectionHandle`
  type that compiler-types 3.0.0 does not define).
- `rbxtsc` reports diagnostics only for our own source files, so the build is clean either way.

Decision: keep 1.0.964 (two years of newer Roblox API types, which later slices need) and set
`skipLibCheck` in `tsconfig.json` so `tsc` agrees with `rbxtsc`. The evidence is a clean
`rbxtsc` build and a clean `tsc --noEmit` over a server file that uses `@rbxts/services`.
Avoid the selector-string APIs and `CollectionService:CreateCollection` until the types and
the compiler line up again; if a newer roblox-ts ships, re-check this.

## 3. Lune runs rbxtsc output (hard gate)

**Passed.** No fallback harness was needed.

- Specs live in `tests/specs/*.spec.ts`. They compile with `tsconfig.spec.json` into `out-test/`,
  laid out by `test.project.json`. The game build (`tsconfig.json`, `default.project.json`) never
  includes them.
- `tests/lune/ts-import-shim.luau` reads the Rojo project and builds fake instances over the
  files on disk (folders, ModuleScripts, `init` files, pnpm symlinks under `node_modules/@rbxts`),
  lazily. It loads the stock roblox-ts `RuntimeLib` with a stub `RunService` and a stub
  `Promise` that errors on use, so `TS.import`, `TS.instanceof` and `TS.try` are the real ones.
  Services, members and requires that are not emulated raise an error instead of passing.
  Loading `@rbxts/services` through the pnpm symlink was also tried from a scratch script: it
  resolves and loads, `ReplicatedStorage` comes back as the project's instance, and asking for
  `Players` raises the "not emulated" error.
- `tests/lune/runner.luau` runs the named spec files and exits 1 if any test fails, 2 with no files.

Evidence: `scripts/test-file.sh tests/specs/formulas.spec.ts` passes 6 tests. The spec imports a
workspace package through the `@haulbeam/rng` path alias (an `index.ts` module that itself has a
relative import), a module from `src/shared`, and uses `instanceof` and try/catch. A spec with
a wrong assertion was run once to confirm the runner then exits 1.

## 4. bit32 golden vectors

`smoke/bit32-golden.luau` is plain Luau with no requires, so the same file can run in Lune and
as a Luau Execution task on Roblox. It holds 23 vectors with expected values computed
separately with 32-bit unsigned arithmetic in Python: inputs at or above 2^31, negative inputs,
inputs at or above 2^32, shifts of 32 or more, negative shift amounts, `arshift` sign fill,
rotates, a 32x32 multiply split into 16-bit halves, and FNV-1a over three strings.

Lune 0.11.2: 23 passed, 0 failed (`scripts/test-file.sh tests/lune/bit32-golden.luau`).
Roblox: the same file passes as a Luau Execution task on TEST (`smoke-test.sh smoke/bit32-golden.luau`,
part of every release smoke run). The file prints a "SMOKE FAIL: ..." line for each wrong
vector and "SMOKE PASS" when all match, and returns true only then; the runner passes the task
only if it sees "SMOKE PASS", no "SMOKE FAIL" and a return value of true.

## 5–9. On the TEST experience

- **5.** Both experiences exist, created on the Creator Hub website; their universe and place ids
  are in `.envrc`.
- **6.** `publish-test.sh` publishes to the private TEST experience with a `universe:publish` key
  (every slice since slice 1). The key was created for the TEST experience only; no call was made
  to show that it is refused elsewhere. The PROD key is a separate one (`docs/launch-runbook.md`).
- **7.** Server scripts run during a Luau Execution task: `smoke/slice1.luau` checks the boot
  order the server scripts set up, and every slice smoke since depends on it.
- **8.** The scope names are in `.envrc.secrets.example`. `ops-config.sh` writes `Config_v1` on
  TEST; the first write to an experience also needs `universe-datastores.control:create`.
  `daily-publish.sh` is create-only by design (a published date never changes). Whether Creator Hub can restrict a key to one
  data store is still open.
- **9.** Images and models uploaded with `assets-sync.sh` return ids that load in the game (the
  ids are in `art/ids/`; `smoke/slice1b.luau` checks the art loaded). Moderation time was not
  measured; `assets-sync.sh --poll` reads each asset's state.

Also checked:

- **Max players** cannot be set in the Rojo project: `Players.MaxPlayers` is read-only and is
  not saved in place files. Set the server size to 8 in the experience settings (a launch step in
  `docs/launch-runbook.md`).
- `Lighting.Technology = Future` builds into the place (checked in an `.rbxlx` build).
