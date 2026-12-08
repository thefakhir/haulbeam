# Write art/out/ship-beam-props/manifest.json: licence record for every source file used, per asset.
# Usage: python3 -I manifest.py   (reads _build.json written by restyle.py; hashes the vendor files)
import hashlib, json, os

ART = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = ART + "/out/ship-beam-props"
CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"

PACKS = {
    "kss": {
        "pack": "Kenney Space Station Kit 1.0",
        "author": "Kenney (www.kenney.nl)",
        "source_url": "https://opengameart.org/content/space-station-kit",
        "download_url": "https://opengameart.org/sites/default/files/kenney_space-station-kit.zip",
        "also_at": "https://kenney.nl/assets/space-station-kit",
        "licence_file": "art/vendor/kenney-space-station-kit/extracted/License.txt",
        "dir": "vendor/kenney-space-station-kit/extracted/Models/GLB format/",
        "ext": ".glb", "aux": ["Textures/colormap.png"],
    },
    "ksk": {
        "pack": "Kenney Space Kit 1.0",
        "author": "Kenney (www.kenney.nl)",
        "source_url": "https://opengameart.org/content/space-kit",
        "download_url": "https://opengameart.org/sites/default/files/space-kit-1.0.zip",
        "also_at": "https://kenney.nl/assets/space-kit",
        "licence_file": "art/vendor/kenney-space-kit/extracted/License.txt",
        "dir": "vendor/kenney-space-kit/extracted/Models/",
        "ext": ".obj", "aux_same_name": [".mtl"],
    },
    "kkb": {
        "pack": "KayKit Space Base Bits 1.0",
        "author": "Kay Lousberg (www.kaylousberg.com)",
        "source_url": "https://github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0",
        "download_url": "https://codeload.github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0/zip/refs/heads/main (branch main, not pinned to a commit; sha256 of the files below pins the content)",
        "also_at": "https://kaylousberg.itch.io/space-base-bits",
        "licence_file": "art/vendor/kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/LICENSE.txt",
        "dir": "vendor/kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/gltf/",
        "ext": ".gltf", "aux_same_name": [".bin"], "aux": ["spacebits_texture.png"],
    },
    "kbc": {
        "pack": "Kenney Blocky Characters 2.0",
        "author": "Kenney (www.kenney.nl)",
        "source_url": "https://kenney.nl/assets/blocky-characters",
        "download_url": "https://kenney.nl/assets/blocky-characters (Download button; it hands out a signed link. File kenney_blocky-characters_20.zip, sha256 5e123859aa0c1598342b600c6db197024a1d63eb9ec531398b310725f589887e, fetched 2026-12-05)",
        "also_at": "https://kenney.itch.io/kenney-game-assets",
        "licence_file": "art/vendor/kenney-blocky-characters/extracted/License.txt",
        "dir": "vendor/kenney-blocky-characters/extracted/Models/GLB format/",
        "ext": ".glb",
    },
}

COMMON_MODS = ("Imported headless in Blender 5.3; transforms applied and hierarchy flattened; "
               "faces re-bucketed from the source colour (atlas texel or MTL colour) into the five HB_ slots "
               "(bible 7.2); all textures and UVs dropped; recoloured from palette.json; merge-by-distance; "
               "bevel where the triangle budget allowed; flat faces with smoothed bevels; grayscale vertex "
               "colour 'Col' baked (convex 1.00, flat 0.90, crevice/underside 0.72); split one object per slot; "
               "scaled to studs, base centre at the origin, front faces -Z; exported as one GLB.")

ASSETS = {
    "ship_salvage_tug": ([("kkb", "lander_A")], "Recoloured to bone hull, dark-metal frame, hazard-amber marks, dark glass windows; added a cyan glow strip inside the window; scaled to 8 studs."),
    "ship_beam_emitter": ([("kss", "pipe-ring")], "Barrel is the Station Kit pipe-ring turned on its side and shortened; rear cap, grip block, front collar, three claw prongs, glowing core ring and lens, and a separate beam-attach disc are procedural (written in restyle.py)."),
    "avatar_hauler": ([("kbc", "character-a")], "MOCKUP AND THUMBNAIL ONLY: never uploaded to Roblox, where the player's own avatar is used. Kenney's six body boxes kept as the base (its face and clothes texture is not used; slots are set per part, not sampled); arms and legs split at the elbow and knee; posed braced and leaning back with the right arm raised; procedural suit parts added (backpack with a light, chest plate, belt, collar, shoulder pads, cuffs, gloves, knee pads, soles, helmet visor and ear pucks); scaled to 5 studs. A separate grip disc in the right hand marks where the beam emitter is held."),
    "dock_platform": ([("kss", "floor-panel")], "Floor panel scaled to a 12 x 12 x 1.2 stud deck; bone rim and cyan deck lines are procedural boxes."),
    "pad_dock": ([("kkb", "landingpad_small")], "Scaled to a 6-stud pad; bumpers to bone, deck to dark metal; procedural cyan pad ring."),
    "dock_home": ([("ksk", "barrel")], "The player's home dock (hangar gate), built around the plot deck and pads that the game builds in code. Four Kenney Space Kit barrels are the bollards on the rim (amber caps added); the sloped rim with rounded corners and hazard stripes on the bay side, the arch with its piers, keystone, beacon and sign brackets, and the cyan deck lines are procedural (written in restyle.py)."),
    "pad_relay": ([("kkb", "landingpad_large"), ("kss", "container-tall")], "8-stud pad; three Station Kit canisters reused as relay pylons with glow bands; two procedural cyan rings."),
    "dock_registry_console": ([("kss", "computer-system")], "Scaled to 5 studs tall; screens turned to dark glass with three procedural cyan glow lines as screen content."),
    "kz4_exchange_stall": ([("kss", "table-display"), ("kss", "computer-screen"), ("kss", "structure-panel")], "Kitbash: counter, register screen and canopy from the Station Kit; back wall, ticker bezel, ticker strip and posts are procedural; KZ-4 mint is the one accent, KZ-4 glow on screens."),
    "capacitor_rig": ([("ksk", "portal"), ("kss", "container-tall")], "Kenney portal frame between two Station Kit canisters used as coils; portal membrane turned to dark glass; procedural cyan charge ring as its own object with its pivot at the ring centre."),
    "crate_tow": ([("kkb", "cargo_A_packed")], "3.6-stud daily towable crate (fits a 4-stud cell); strap and corner parts to dark metal; one procedural hazard-amber band (about 5% of surface)."),
    "battery_tow": ([("kss", "container")], "3-stud daily towable battery; light band to glow #7DFF6A (charged)."),
    "debris_tank_cracked": ([("kss", "container-tall")], "Top torn off with a jagged plane cut (procedural, seeded), torn band in Trim."),
    "debris_pipe_elbow": ([("kss", "pipe-bend")], "One end torn off with a jagged cut, torn band in Trim."),
    "debris_dish_broken": ([("ksk", "satelliteDish")], "Tilted as a wreck; one side torn with a jagged cut (no fill), torn band in Trim."),
    "hull_fragment_window": ([("kss", "wall-window")], "Scaled to 7 studs; window shutters to dark glass; top torn with a jagged cut."),
    "hull_fragment_rib": ([("ksk", "metalStructureCross")], "Scaled to 6 studs; one corner torn with a jagged diagonal cut."),
    "collectible_core_shard": ([("ksk", "meteorFullRound")], "Rock stretched into a crystal and made Glow #FF4FD8 (Core Shard); base, two cage rings and cap are procedural."),
    "collectible_data_chip": ([("kss", "structure-panel")], "Panel scaled to a 1.2-stud chip; glow die, traces (legendary gold) and pins are procedural."),
    "pickup_scrap_cluster": ([("ksk", "rocksSmallOre")], "Rocks recoloured to hull metals (light tops, mid sides); ore gems to Glow #7DFF6A (Scrap)."),
    "pickup_power_cell": ([("ksk", "barrel")], "Barrel as a 1.5-stud Beam Power cell; procedural cyan charge band."),
    "beacon_mast": ([("ksk", "barrelLarge"), ("ksk", "metalStructure"), ("ksk", "barrel")], "Salvage Drive beacon: a squashed barrelLarge drum as the foot, two metalStructure lattice blocks stacked into a 13-stud mast, a barrel lamp housing; the dark name plate and the cyan lamp (its own object, pivot at its centre) are procedural."),
}


def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        h.update(f.read())
    return h.hexdigest()


def files_for(pack, name):
    P = PACKS[pack]
    base = ART + "/" + P["dir"]
    out = []
    if name:
        out.append(base + name + P["ext"])
        for e in P.get("aux_same_name", []):
            out.append(base + name + e)
    for a in P.get("aux", []):
        out.append(base + a)
    return out


build = json.load(open(OUT + "/_build.json"))
entries = []
for name, (srcs, mods) in ASSETS.items():
    srcs = [s for s in srcs if s[1]]
    b = build[name]
    files = []
    for pack, src in srcs:
        for f in files_for(pack, src):
            if os.path.exists(f):
                files.append({"file": os.path.relpath(f, ART), "sha256": sha(f)})
    packs = sorted({p for p, _ in srcs})
    main = files_for(srcs[0][0], srcs[0][1])[0]
    entries.append({
        "name": name,
        "output": f"art/out/ship-beam-props/{name}.glb",
        "output_sha256": sha(f"{OUT}/{name}.glb"),
        "source_url": PACKS[srcs[0][0]]["source_url"],
        "source_urls_all": [PACKS[p]["source_url"] for p in packs],
        "download_urls": [PACKS[p]["download_url"] for p in packs],
        "licence": "CC0-1.0",
        "licence_url": CC0,
        "licence_read_in": [PACKS[p]["licence_file"] for p in packs],
        "author": " + ".join(PACKS[p]["author"] for p in packs),
        "pack": " + ".join(PACKS[p]["pack"] for p in packs),
        "attribution_text": "Contains " + " and ".join(f"{PACKS[p]['pack']} by {PACKS[p]['author']}" for p in packs) + " (CC0 1.0). Restyled for Haulbeam.",
        "original_file": os.path.relpath(main, ART),
        "sha256": sha(main),
        "all_source_files": files,
        "modifications": COMMON_MODS + " " + mods,
        "tris": b["tris"], "kb": b["kb"], "objects": b["objects"], "size_studs_xyz": b["dims"],
        "slot_colours_srgb": b["colours"], "slot_share": b["slot_share"],
        "beam_attachment": b.get("attach"), "pivots": b.get("pivots", []),
    })

rejected = [
    {"candidate": "Kenney Space Kit itemWeapon.obj", "reason": "It is a gun. Bible 4.3: the emitter must read as a tool, not a weapon."},
    {"candidate": "Kenney Space Kit spaceCraft1-6.obj", "reason": "They read as fighter jets. The bible asks for a small parked tug with a rounded cab."},
    {"candidate": "Kenney Space Kit console / consoleScreen / consoleCorner", "reason": "Plain white blocks with little form; Station Kit computer-system reads better."},
    {"candidate": "KayKit spacetruck", "reason": "A wheeled ground truck. Wrong for a space tug; the lander has the rounded cab."},
    {"candidate": "KayKit lights (dock lamp post)", "reason": "Built and rendered in the first pass, then dropped: thin pole and arms (bible 1: no thin spindly parts)."},
    {"candidate": "KayKit drill_structure legs as emitter prongs", "reason": "Legs are long and thin and cannot be cut out cleanly by colour; prongs were modelled procedurally instead."},
    {"candidate": "kenney.nl direct download", "reason": "Not a licence rejection. The signed download link on kenney.nl was blocked by this session's permission check, so the same packs were taken from Kenney's own OpenGameArt uploads (licence read there and in License.txt)."},
    {"candidate": "Poly Pizza, Quaternius, ambientCG", "reason": "Not evaluated for this family: the three CC0 packs above covered every prop, and the bible prefers few authors per family."},
]

json.dump({"family": "ship-beam-props", "generated_by": "art/src/ship-beam-props/manifest.py",
           "assets": entries, "rejected": rejected}, open(OUT + "/manifest.json", "w"), indent=1)
print("manifest", len(entries), "assets")
