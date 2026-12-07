# art/tools

Small tools for the art pipeline. All Python here uses the standard library only; run it with
`python3 -I` from the repo root.

| Tool | What it does |
|---|---|
| `check_palette.py` | Checks `art/design/palette.json` against the rules in `art/design/BIBLE.md`. |
| `check_licences.py` | Checks that every file under `art/out/` and every file asphalt uploads comes from a source in `art/assets.json` with an allowed licence, and that CC-BY sources carry their attribution. Run by `scripts/check.sh`. |
| `vendor_lock.py` | Rebuilds `art/vendor.lock.json` from the local `art/vendor/` folder (download sha256, size, URL and the files we use). |
| `fetch_vendor.py` | Downloads the packs listed in `art/vendor.lock.json` into `art/vendor/`, checking every sha256. `--check` only verifies a folder that is already there. Packs whose site offers no direct link have no URL in the lock; fetch those by hand from the page it lists. |
| `glb_stats.py` | Triangles, bounds and slots of every .glb under `art/out/`, as JSON; `--diff a b` compares two such files. Used by `scripts/art-rebuild.sh`. |
| `blender_smoke.py` | Makes a cube with an emissive material, exports a .glb and renders a PNG with Cycles on the CPU: a quick check that a Blender install works (`blender --background --factory-startup --python art/tools/blender_smoke.py -- OUT_DIR`). |
| `fonts/` | Michroma and Titillium Web (SIL OFL 1.1, licence text next to each). Used for renders and UI mockups only; they are not uploaded. |

## Blender

The restyle and render scripts need Blender 5.3.0. It is not committed (about 1.3 GB). The CPU
build works; no GPU is needed.

1. Download `blender-5.3.0-linux-x64.tar.xz` from https://download.blender.org/release/Blender5.3/
2. Check it: `sha256sum -c --ignore-missing art/tools/blender-5.3.0.sha256` (run inside the folder with the download, using the file from this folder).
3. Extract it into `art/tools/` and link it: `ln -s blender-5.3.0-linux-x64 art/tools/blender`.

Both the folder and the link are git-ignored. `scripts/art-render.sh` and `scripts/art-rebuild.sh`
also accept another install through `HB_BLENDER=/path/to/blender`.

## Scripts that use these

- `scripts/art-render.sh` renders contact sheets for changed art into `art/renders/` (git-ignored).
- `scripts/art-rebuild.sh` fetches the packs, reruns every restyle and compares the results with the committed `art/out/`.
- `scripts/assets-sync.sh` uploads `art/out/` files listed in `content/art.json5` with asphalt.
- `scripts/check.sh` runs the palette, licence, credits and chevron checks when art changed.
