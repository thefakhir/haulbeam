# Art licences

Haulbeam's code is MIT (`LICENSE` at the repo root). The art in `art/` is not all ours, so it
carries the licences of its sources. This file says which licence covers what.

## What covers what

| Files | Licence |
|---|---|
| `art/out/**` built from a CC0 pack (Kenney, Quaternius, KayKit, ambientCG, CC0 Poly Pizza models) | The sources are **CC0 1.0** (public domain dedication). Our changes are under the repo's MIT licence. |
| `art/out/robots/driftling_wisp.glb`, `art/out/robots/driftling_jelly.glb`, `art/out/robots/kz4.glb` (built from CC BY 3.0 Poly Pizza models) | The sources are **CC BY 3.0**: keep the attribution lines from `CREDITS.md` when you reuse these files. Our changes are under the repo's MIT licence. |
| `art/out/**` marked "original work (procedural, this repo)" in `art/assets.json` (skies, procedural set pieces, the beam chevron) | **MIT**, like the rest of the repo. |
| `art/src/**`, `art/tools/*.py` (restyle, check, render and manifest scripts) | **MIT**, like the rest of the code. |
| `art/tools/fonts/**` (Michroma, Titillium Web) | **SIL Open Font License 1.1** (`OFL.txt` next to each font). Used for renders and mockups; never uploaded to Roblox. |
| `art/design/**` (the bible, palette and constraints) | **MIT**, like the code. |

`art/assets.json` is the exact record: for every exported file its sha256, the packs it was
built from, their licences, and where each licence was read. `art/ASSETS.md` is the same list
for people. `art/tools/check_licences.py` (run by `scripts/check.sh`) fails if a file has no
entry, a changed hash, a licence outside CC0, CC BY 3.0/4.0 and our own work, or a CC BY
source without its author, URLs and attribution text.

## Licence texts of the packs

`art/vendor/` (the raw packs) is not committed; `art/tools/fetch_vendor.py` fetches and checks
it from `art/vendor.lock.json`. The licence files that came inside the packs are kept in
`art/licences/<pack>/`. For packs whose licence is stated only on a web page (ambientCG, Poly
Pizza), the page and licence URL are in `art/assets.json` and `art/vendor.lock.json`:

- ambientCG: CC0 1.0, https://docs.ambientcg.com/license/
- Poly Pizza models: CC0 1.0 or CC BY 3.0 as listed per model in `art/assets.json`
