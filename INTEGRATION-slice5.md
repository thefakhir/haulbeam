# Slice 5 logic: integration checklist

This branch builds the parts of slice 5 (zones and Relay Pads) that do not depend on slices 1b, 2
or 3. It branches from slice 1 and changes no slice 1 file except one hook in
`scripts/content.sh`. Every link to a later slice goes through a small interface in
`src/shared/zones/seams.ts`, and each interface has a default implementation that works now. The
steps below replace those defaults with the real services. Delete this file when the last step
lands.

## What is here

| Area | Files |
|---|---|
| Content | `content/zones.json5`: gates, fees, spawn tables in bp, mass bands, layout and Relay Pad prices |
| Validation and codegen | `tools/schema/zones.ts`, `content/zones.ts`, `tools/codegen-zones.ts` writing `src/shared/content/generatedZones.ts`; `scripts/content.sh` runs it in both modes |
| Pure logic | `src/shared/zones/`: `state.ts`, `gate.ts`, `relay.ts`, `layout.ts`, `spawn.ts`, `service.ts` (`ZoneLogic`), `remotes.ts`, `view.ts`, `seams.ts` |
| Client UI (not mounted yet) | `src/client/ui/ZoneGatePanel.ts`, `src/client/ui/RelayPadMarkers.ts`, `src/client/ui/zoneUiTheme.ts` |
| Lune specs | `tests/specs/zoneGate.spec.ts`, `zoneUnlock.spec.ts`, `relayClaim.spec.ts`, `zoneSpawn.spec.ts`, `zoneView.spec.ts` |
| Node spec | `tests/node/zones.test.ts` |

## Seams and their defaults

| Seam (`src/shared/zones/seams.ts`) | Default now | Real implementation | Slice |
|---|---|---|---|
| `ZoneProfilePort` (read state, write `zones`, write `relays`) | `InMemoryZoneProfiles` | ProfileStore wrapper | 2 |
| `ScrapSinkPort.spend(userId, SinkRequest)` | `InMemoryScrapLedger` | Ledger service (`packages/ledger`) | 2 |
| `ZoneAnalyticsPort` (`zone_unlock`, economy sinks) | `RecordingZoneAnalytics` | `src/server/services/Analytics.ts` | 2 (or with the remotes) |
| `ModelPicker.pick(family, roll)` | `FAMILY_PLACEHOLDER_PICKER` (returns the family id) | model table per family | 4, plus this slice's art |
| `ZoneStateSource` (client: current state and changes) | `StaticZoneStateSource` | replicated profile values | 2 |
| `ZoneUiTheme` (`src/client/ui/zoneUiTheme.ts`) | built from slice 1's `./theme` tokens | slice 1b's full theme | 1b |

`ZonePlayerState` uses the profile's own field names (`beamPower`, `scrap`, `zones`, `relays`), so a
loaded profile already has the right shape.

## Wiring steps

Do these in order after slices 1b, 2 and 3 have merged into the stack. After each step, run
`scripts/check.sh`, then the listed spec files one per `scripts/test-file.sh` command.

1. **Merge, then regenerate.**
   - `scripts/content.sh` will conflict if 1b, 2 or 3 also changed it. Keep their lines and the two `codegen-zones` lines.
   - Run `scripts/content.sh` and commit both generated files.
   - Specs: `tests/node/zones.test.ts`, `tests/node/content.test.ts`.

2. **Mass bands (slice 3).**
   - Slice 3 owns the mass-band table. Turn each zone's `massBand` into a reference to a slice 3 band id, or keep the numeric ranges and add a cross-check in `content/zones.ts` against slice 3's table.
   - Also check the ranges against slice 3's final `minWreckMass` and `maxWreckMass`. Rust Moon's ceiling (45) sits just under today's placeholder clamp of 50.
   - Spec: extend `tests/node/zones.test.ts` with a "band not in slice 3's table" rejection.

3. **Numbers (slices 2 and 3).**
   - Every gate, fee and relay price in `content/zones.json5` is a placeholder.
   - Tune them against slice 2's economy sim and slice 3's Beam Power gains. The first Relay Pad should be affordable at about minute 12.
   - Add the fees and prices to the 2^53 bound in `content/validate.ts`.
   - Spec: the economy-sim spec in `tests/node/content.test.ts`.

4. **Profile (slice 2).**
   - Add `zones: ZoneId[]` and `relays: ZoneId[]` to the `ProfileV1` template, both defaulting to `[]`. The starting zone needs no entry.
   - Implement `ZoneProfilePort` over the ProfileStore wrapper, and run the loaded lists through `normalizeZoneList` and `normalizeRelayList`.
   - Spec: a round trip through `ProfileStoreFake` in the profile spec. Re-run `zoneUnlock.spec.ts` with the real port.

5. **Ledger (slice 2).**
   - Add the sinks `zone_fee` and `relay` to the ledger's `SinkId`.
   - Implement `ScrapSinkPort.spend` as a ledger burn that returns `"frozen"` while the economy is frozen and `"no_profile"` before load.
   - It must not yield between its balance check and the burn, because `ZoneLogic` writes the zone or relay right after a `"spent"` answer.
   - Spec: the ledger invariant spec with one unlock and one relay purchase, and `zoneGate.spec.ts` against the real ledger.

6. **Remotes and the Zone service (server).**
   - Add `UnlockZone` and `BuyRelayPad` from `src/shared/zones/remotes.ts` to `CLIENT_REMOTES` in `src/shared/net/remotes.ts`. Both move Scrap, so they run under the per-player economy mutex.
   - Create `src/server/services/Zone.ts`. It builds one `ZoneLogic` from the real ports, connects the two remotes and tells the client the result through a server event.
   - Start it from `src/server/main.server.ts` after the profile service.
   - Spec: add both remotes to `tests/specs/remoteGuard.spec.ts` (malformed, flood, mutex). `zoneView.spec.ts` already covers parse and flood against the bare guard.

7. **Analytics.**
   - Implement `ZoneAnalyticsPort` in `Analytics.ts`: a `zone_unlock` progression event, plus economy sink events for `zone_fee` and `relay`.
   - Widen `logTowReject` to take `RelayRejectReason` (a superset of `TowRejectReason`).
   - No Lune spec, because these are Roblox API calls; check the event names in the smoke run.

8. **Relay docking on the server (`src/server/services/Dock.ts`, `handleClaim`).** Slice 3 may also edit this file.
   - Today `handleClaim` calls `validateDockClaim` with `DOCK_BAY` from `World.ts`. Before that call, run `pickClaimTarget(wreckPosition, DOCK_BAY, profile)`:
     - `"dock"`: keep the existing `validateDockClaim` call.
     - `"relay"`: call `ZoneLogic.checkRelayClaim` once instead. It runs slice 1's validator on the pad's bay and adds the claim-time sample to the track.
     - `"none"`: keep the existing call, which answers `not_in_bay` (soft).
   - For relay refusals, use `isSoftRelayReject` (in `relay.ts`) where the dock path uses `isSoftReject`. Slice 1's function only takes slice 1's reasons.
   - On acceptance, both paths run the same `finishTow`, `removeWreck` and (after slice 2) reboot into a Bot. Docking on a pad charges no Scrap.
   - Spec: a relay case in a Dock handler spec, if slice 2 or 3 adds one. Otherwise `relayClaim.spec.ts` covers the rules.

9. **Relay docking on the client (`src/client/controllers/TowInput.ts`).**
   - Today the client fires `DockClaim` only while the wreck is inside the `DockBay` part. Relay docking needs the client to fire it inside an owned pad too.
   - Add `|| inOwnedRelayPad(pos, source.current())` from `relay.ts`, reading the same `ZoneStateSource` as step 14. Keep the existing repeat interval.
   - Spec: `relayClaim.spec.ts` covers `inOwnedRelayPad`.

10. **Per-zone spawners (`src/server/services/Spawn.ts`).**
    - Replace the single Dock Ring `WreckTable` with one per `spawnerConfigs()`, taking `targetWrecks` and `intervalSeconds` from each config.
    - Each `WreckTable` numbers its own wrecks `w1`, `w2`, and so on, so two tables would issue the same ids. Give the tables a shared id source, or keep one table with per-entry spawn rules. Ids must still match `^w%d+$` (`isWreckId`).
    - At spawn, call `rollZoneWreck(zone, rng)`, then `ModelPicker.pick`, then slice 4's rarity, size and variant rolls. Use the rolled mass for slice 3's tow limits.
    - Carry `config.massBand` and the zone into `tow_overload{zone, massBand}`.
    - Spec: per-zone cases in `tests/specs/wreckSpawn.spec.ts`. `zoneSpawn.spec.ts` already checks that Dock Ring still equals `DOCK_RING_SPAWN`.

11. **Model picker (slice 4 and this slice's art).**
    - Implement `ModelPicker` over the model table: per family, a bp table of models.
    - In `content/zones.ts`, check that every family in a spawn table has at least one model.
    - Spec: a "every zone's families resolve to models" case in `zoneSpawn.spec.ts`.

12. **Zone access and world (slice 1b's `AssetLoader` and world build).**
    - Build each zone at its `layout.origin`. Put the set pieces near `landmarkPoint` and a gate structure at `gateVolume`. Draw `pad_relay` (with its primitive fallback) at `relayPadBay` for owned pads.
    - Enforce access on the server. Every few ticks, `zoneAt(characterPosition)` must be a zone the player has (`hasZone`); otherwise send them back to `arrivalPoint` of a zone they have.
    - The client draws the gate barrier. Per-player collision is not needed for the check.
    - Spec: add a small pure `canEnter(state, position)` helper beside `layout.ts`, with its spec, when this is wired.

13. **ZoneLook (slice 1b).** On the client, call `zoneAt(characterPosition)`, throttled, and swap the look when the zone changes. Ice Belt and Rust Moon look values come with this slice's art.

14. **Client UI.**
    - Implement `ZoneStateSource` from the values slice 2 replicates (Scrap, Beam Power, zones, relays).
    - In `src/client/main.client.ts`, mount:
      - `mountZoneGatePanel(screenGui, source, fireUnlock)`, shown near a gate;
      - `mountRelayPadMarkers(workspaceFolder, playerGui, source, fireBuy)`.
    - Both components take a `ZoneUiTheme` (`src/client/ui/zoneUiTheme.ts`). Its default reads today's `./theme`; when slice 1b's theme lands, change only that file.
    - Spec: `zoneView.spec.ts` covers all the wording and rules. Check that the buttons work in the TEST play-through.

15. **Later: Decommission (W1).** It resets `zones` to the starting zone and keeps `relays`. The relay check already refuses a pad whose zone is closed (`zone_locked`), so nothing changes here.

## Not in this branch

These parts of slice 5 still to come:
- the art: 15 new bot models, `pad_relay`, the Ice Belt and Rust Moon set pieces, surfaces, skies and lighting;
- the smoke checks: BotBuilder builds all 25 models, and the zone look swaps on entry;
- the `zone_unlock` event wiring (step 7);
- a run of the two client components in Roblox: they compile and lint, but have never been mounted, so button input on the Relay Pad cards is untested.
