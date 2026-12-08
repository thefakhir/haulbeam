# @haulbeam/utc-schedule

Effective-dated slot schedules on the UTC clock. The weather uses it now; the KZ-4 exchange slots
can use it later.

- Time is cut into fixed slots: `slot = floor(unixSeconds / slotSeconds)`.
- Each slot gets one entry from a basis-point table (weights sum to 10,000), picked by
  `rollFromHash(hash32(prefix + slot))` from `@haulbeam/rng`. Every server and client that knows
  the time and the tables gets the same answer, with no messages between them.
- An entry holds for the first `windowSeconds` of its slot.
- A schedule is a list of versions, each with the Unix time it takes effect (`effectiveFrom`).
  The version in force at time `t` is the last one whose `effectiveFrom <= t`. A new table is
  added as a new version dated in the future, so a running server switches on its own.
- Rules replace the pick for slots that start exactly at given UTC hours, optionally only on given
  UTC weekdays (0 = Sunday ... 6 = Saturday). A rule names a fixed entry or re-picks from its own
  table with the same roll. The first matching rule wins.

```ts
import { slotAt, upcomingSlots, inWindow } from "@haulbeam/utc-schedule";

const now = slotAt(versions, t, "wx:");           // the slot containing t, with its pick
inWindow(now, t);                                 // inside the first windowSeconds of the slot
upcomingSlots(versions, t, "wx:", 3, (id) => id !== "clear", 72); // the next 3 non-clear slots
```

Content keeps `effectiveFrom` on a whole hour and `slotSeconds` a divisor of 3600, so slot
boundaries never straddle a version switch and rule hours always fall on a slot start.

Pure: no Roblox services and no task library, so it runs in Lune specs.
