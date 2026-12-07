# @haulbeam/seeded-chunk-grid

The Daily Derelict's chunk grids, pure and Roblox-free (it runs in Lune and on Roblox alike).

- `template.ts`: parses `content/chunks/*.txt` (the file format is documented at the top).
- `transform.ts`: mirror (`mx`), reverse (`rev`, entry and exit swap) and both (`revmx`).
- `lint.ts`: shape, 1-cell corridor gaps, laser windows (at least 6 steps on and off, a safe
  cell to wait in), towable caps (2 only in hard rooms, which have no lasers and at most 48 open
  cells), gate channels, and tags matching the cells.
- `rules.ts`: the tow-puzzle rules, one step at a time. The solver and the game server run the
  same function, so a published route is always accepted.
- `solve.ts`: shortest route over (player cell, object cells or held, time mod the laser cycle)
  with a bucket queue (costs 1 and 2) and a fixed tie-break; the laser margin is 2 steps; the
  skip check re-solves with each tagged mechanic switched off; geodesic floors.
- `generate.ts`: the 4-stage, 11-room plan, candidate pool (each template x transform x variant
  solved once), the search with rerolls, and the stitcher.
- `course.ts`: the self-contained course spec, its canonical text and `courseHash`, and the
  decoder that checks an untrusted spec end to end (no search).
- `route.ts`: route expansion into cell points with action markers (BOLT-9 walks these).

The solver and generator run only in Lune (`scripts/daily-proof.sh`, `scripts/daily-publish.sh`),
never on game servers. No `Map` or `Set` is iterated anywhere in the search.

Claims: solvable is proven by the solver; no skip is proven for orthogonal movement plus the
corridor-gap lint and the per-runner gap barriers. Par is an estimate (0.25 s per step).
