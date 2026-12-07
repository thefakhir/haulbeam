"""Write art/out/robots/manifest.json: licence record for every source file used
by the robots family, every exported asset, and every rejected candidate.

  python3 -I art/src/robots/manifest.py

Reads build_log.json (written by restyle.py). sha256 is computed from the files
in art/vendor at run time. Licences were read on each pack's own page and/or the
LICENSE file inside the download on 2026-12-05 (see "licence_evidence").
"""
import hashlib, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
VENDOR = os.path.join(ART, "vendor")
OUT = os.path.join(ART, "out", "robots")
LOG = json.load(open(os.path.join(OUT, "build_log.json")))

CC0 = ("CC0-1.0", "https://creativecommons.org/publicdomain/zero/1.0/")
CCBY3 = ("CC-BY-3.0", "https://creativecommons.org/licenses/by/3.0/")

# vendor dir -> pack facts (read on the page / LICENSE file, not from memory)
PACKS = {
    "quaternius-scifi-essentials-kit": {
        "pack": "Sci-Fi Essentials Kit (free/standard version)", "author": "Quaternius",
        "source_url": "https://opengameart.org/content/sci-fi-essentials-kit",
        "author_page": "https://quaternius.com/packs/scifiessentialskit.html",
        "download": ["https://opengameart.org/sites/default/files/sci-fi_essentials_kit_models.zip",
                     "https://opengameart.org/sites/default/files/sci-fi_essentials_kit_textures.zip"],
        "licence": CC0, "licence_evidence": "x/License_Standard.txt in the zip says CC0 1.0 Universal; OGA page licence field: CC0",
    },
    "quaternius-animated-mech-pack": {
        "pack": "Animated Mech Pack (March 2021)", "author": "Quaternius",
        "source_url": "https://opengameart.org/node/126992",
        "author_page": "https://quaternius.com/packs/animatedmech.html",
        "download": ["https://opengameart.org/sites/default/files/animated_mech_pack_-_march_2021.zip"],
        "licence": CC0, "licence_evidence": "License.txt in the zip says CC0 1.0 Universal; OGA page licence field: CC0; quaternius.com page: CC0 (License.txt read again on 2026-12-07 for Stan and Mike)",
    },
    "kaykit-space-base-bits": {
        "pack": "KayKit Space Base Bits 1.0", "author": "Kay Lousberg (www.kaylousberg.com)",
        "source_url": "https://github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0",
        "author_page": "www.kaylousberg.com (as printed in LICENSE.txt)",
        "download": ["https://codeload.github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0/zip/refs/heads/main (branch main, not pinned to a commit; the sha256 of each file used pins the content)"],
        "licence": CC0,
        "licence_evidence": "extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/LICENSE.txt says 'License: (Creative Commons Zero, CC0)' (read on 2026-12-07; the pack is already recorded as CC0 by the ship-beam-props and environment runs)",
    },
    "quaternius-animated-robot": {
        "pack": "Animated LowPoly Robot (Oct 2018)", "author": "Quaternius",
        "source_url": "https://opengameart.org/content/animated-lowpoly-robot",
        "author_page": "https://quaternius.com/packs/animatedrobot.html",
        "download": ["https://opengameart.org/sites/default/files/Animated%20Robot%20-%20Oct%202018.zip"],
        "licence": CC0, "licence_evidence": "License.txt in the zip says CC0 1.0 Universal; OGA page licence field: CC0; quaternius.com page: CC0",
    },
    "quaternius-ultimate-space-kit": {
        "pack": "Ultimate Space Kit", "author": "Quaternius",
        "source_url": "https://poly.pizza/bundle/Ultimate-Space-Kit-YWh743lqGX",
        "author_page": "https://quaternius.com/packs/ultimatespacekit.html",
        "download": ["https://poly.pizza/m/WRd1piJOfh (Rover)", "https://poly.pizza/m/ejdkcNgMpr (Round Rover)",
                     "https://opengameart.org/sites/default/files/ultimate_space_kit-glb.zip (the zip in vendor/, a re-upload by wip.gio)"],
        "licence": CC0,
        "licence_evidence": "Page snapshots saved in vendor/quaternius-ultimate-space-kit/_licence_evidence/ on 2026-12-05: quaternius.com pack page (CC0), "
                            "the Poly Pizza bundle page and the two model pages ('Public Domain (CC0)'). The two files used were downloaded again "
                            "from Poly Pizza's Quaternius account and are byte-identical (sha256) to the copies in the zip; see EVIDENCE.txt there. "
                            "The zip itself has no licence file.",
    },
    "kenney-space-station-kit": {
        "pack": "Space Station Kit 1.0", "author": "Kenney (www.kenney.nl)",
        "source_url": "https://opengameart.org/content/space-station-kit",
        "author_page": "https://kenney.nl/assets/space-station-kit",
        "download": ["https://opengameart.org/sites/default/files/kenney_space-station-kit.zip"],
        "licence": CC0, "licence_evidence": "extracted/License.txt in the zip says 'License: (Creative Commons Zero, CC0)' (read again on 2026-12-05 for the Sentinel segments)",
    },
    "polypizza-quaternius-robot-enemy": {
        "pack": "Robot Enemy (Poly Pizza)", "author": "Quaternius",
        "source_url": "https://poly.pizza/m/1gNo5ezvmr",
        "download": ["https://static.poly.pizza/9c45ab2b-c46a-4319-bc2a-88d6dbbc8e42.glb"],
        "licence": CC0, "licence_evidence": "Poly Pizza model page: 'Public Domain (CC0)'; snapshot saved as _page_snapshot.html",
    },
    "polypizza-quaternius-robot-enemy-large": {
        "pack": "Robot Enemy Large (Poly Pizza)", "author": "Quaternius",
        "source_url": "https://poly.pizza/m/mPDR0L5uKx",
        "download": ["https://static.poly.pizza/86da7c34-9196-43b3-975d-db2325c83a65.glb"],
        "licence": CC0, "licence_evidence": "Poly Pizza model page: 'Public Domain (CC0)'; snapshot saved as _page_snapshot.html",
    },
    "polypizza-amw-drone-with-orb": {
        "pack": "Drone with Orb (Poly Pizza, uploaded 2017)", "title": "Drone with Orb", "author": "Adam Marc Williams",
        "source_url": "https://poly.pizza/m/b3PED-Q3avi",
        "download": ["https://static.poly.pizza/843bebb7-988d-451b-a901-2fb43fa11162.glb"],
        "licence": CCBY3, "licence_evidence": "Poly Pizza model page: 'Creative Commons Attribution' (CC-BY 3.0); snapshot saved as _page_snapshot.html",
    },
    "polypizza-amw-anti-gravity-drone": {
        "pack": "Anti-Gravity Drone (Poly Pizza, uploaded 2017)", "title": "Anti-Gravity Drone", "author": "Adam Marc Williams",
        "source_url": "https://poly.pizza/m/fiYuC73Xlwp",
        "download": ["https://static.poly.pizza/704f7cba-d4fb-4cc3-9f26-7ddae68aebb0.glb"],
        "licence": CCBY3, "licence_evidence": "Poly Pizza model page: 'Creative Commons Attribution' (CC-BY 3.0); snapshot saved as _page_snapshot.html",
    },
    "polypizza-divevr-drobo": {
        "pack": "Drobo (Poly Pizza, uploaded 2017)", "title": "Drobo", "author": "The Dive VR Arcade",
        "source_url": "https://poly.pizza/m/cUj6rDSUIhT",
        "download": ["https://static.poly.pizza/baf6acf1-a6e8-4028-9774-d5325e315cfc.glb"],
        "licence": CCBY3, "licence_evidence": "Poly Pizza model page: 'Creative Commons Attribution' (CC-BY 3.0); snapshot saved as _page_snapshot.html",
    },
}

# extra files read besides the one named in the recipe (textures sampled for colour, glTF .bin)
SIDECARS = {
    "quaternius-animated-mech-pack/x/Animated Mech Pack - March 2021/OBJ/Leela.obj": [
        "quaternius-animated-mech-pack/x/Animated Mech Pack - March 2021/OBJ/Leela.mtl",
        "quaternius-animated-mech-pack/x/Animated Mech Pack - March 2021/Textures/Leela_Texture.png"],
    "quaternius-animated-robot/x/Animated Robot - Oct 2018/OBJ/Robot.obj": [
        "quaternius-animated-robot/x/Animated Robot - Oct 2018/OBJ/Robot.mtl"],
}
TEX = {"Enemy_QuadShell": "T_Enemies_BaseColor_png.png", "Enemy_EyeDrone": "T_Enemies_BaseColor_png.png",
       "Enemy_Trilobite": "T_Enemies_Large_BaseColor.png"}
for g, tex in TEX.items():  # .bin geometry + the base-colour texture sampled to pick slots (texture not shipped)
    base = "quaternius-scifi-essentials-kit/x/glTF/"
    SIDECARS[base + g + ".gltf"] = [base + g + ".bin", base + tex]
for g in ("container", "container-tall"):  # Kenney canisters: the colour atlas is a separate file, sampled to pick slots
    base = "kenney-space-station-kit/extracted/Models/GLB format/"
    SIDECARS[base + g + ".glb"] = [base + "Textures/colormap.png"]
SIDECARS["quaternius-ultimate-space-kit/x/Rover-WRd1piJOfh.glb"] = []
SIDECARS["quaternius-ultimate-space-kit/x/Round Rover.glb"] = []  # atlas is embedded in the .glb
MECH = "quaternius-animated-mech-pack/x/Animated Mech Pack - March 2021/"
KB = "kaykit-space-base-bits/extracted/KayKit-Space-Base-Bits-1.0-main/addons/kaykit_space_base_bits/Assets/gltf/"
SIDECARS[MECH + "OBJ/Stan.obj"] = [MECH + "OBJ/Stan.mtl", MECH + "Textures/Stan_Texture.png"]
SIDECARS[MECH + "OBJ/Mike.obj"] = [MECH + "OBJ/Mike.mtl", MECH + "Textures/Mike_Texture.png"]
SIDECARS[KB + "lander_A.gltf"] = [KB + "lander_A.bin", KB + "spacebits_texture.png"]


# The counted feature (bible 4.1) of the Dock Ring models added in slice 4: how each differs from
# its siblings beyond paint. Copied into each asset row as counted_feature.
COUNTED = {
    "scuttler_spindle": {"legs": 8, "tool": None, "base_mesh": "Enemy_QuadShell (same body as scuttler_rustback)", "differs_by": "8 legs in a ring (rustback 4, platebug 6, pincer 4 + pincers, dishback 4 + dish)"},
    "scuttler_pincer": {"legs": 4, "tool": "two front pincers", "base_mesh": "Enemy_Trilobite (same body as scuttler_platebug)", "differs_by": "4 legs plus a pair of front pincers (platebug: 6 legs, crest, no tool)"},
    "scuttler_dishback": {"legs": 4, "tool": "dorsal dish", "base_mesh": "KayKit lander_A (new source)", "differs_by": "new body (octagonal lander, its stub landing legs removed) on 4 short splayed legs with a dish on its back"},
    "walker_hopper": {"legs": 2, "leg_style": "reverse-knee struts with three splayed toes", "base_mesh": "Quaternius mech Stan: head, chest, shoulders and spine only (new source)", "differs_by": "knees bend backwards (strider: Leela's own legs; stomper: straight box legs)"},
    "walker_brawler": {"legs": 2, "leg_style": "short piston pillars on round pad feet", "base_mesh": "Quaternius mech Mike: torso only (new source)", "differs_by": "stubby round pillar legs with piston collars and disc feet"},
    "walker_trekker": {"legs": 2, "leg_style": "angled struts ending in small tread pods", "base_mesh": "Robot Enemy torso (same body as walker_stomper)", "differs_by": "tread-pod feet on angled struts instead of stomper's box legs and feet; shoulder lamp instead of back pack"},
}

MODS = {
    "scuttler_rustback": "QuadShell body only (thin legs dropped), decimated, palette remap to 5 slots; new chunky splayed legs x4 (teal upper legs, dark knees), round eyes on dark plates, antenna",
    "scuttler_platebug": "Trilobite body only, decimated, remap; new legs x6 (crab spread), large round eyes, dorsal crest",
    "orbiter_lens": "EyeDrone sphere, decimated, remap; new lens plate + glow lens + glass cap, one tilted ring, white thruster + thin glow ring",
    "orbiter_halo": "Robot Enemy Large: sphere only (legs dropped), remap (its own eye becomes the dark backing); new glow lens, two crossed rings, crooked antenna, thruster",
    "walker_strider": "Leela mech in rest pose (armature removed), colours sampled from its texture and remapped (browns and every grey above the hips -> yellow, greys on the legs -> charcoal), texture dropped; new horizontal visor bar, antenna",
    "walker_stomper": "Robot Enemy: legs cut off, torso kept and remapped (all three body paints -> primary, dark -> secondary); new box legs, hips and feet, visor bar, back pack",
    "driftling_jelly": "Drone with Orb saucer (centre cut under the new bell), remap; new primary bell dome with a dark collar, glass crown + glow core, tall oval eyes, 5 hanging tentacles with dark tips",
    "driftling_wisp": "Anti-Gravity Drone saucer, remap (cyan pods -> dark metal); new tall glass dome with a heart and tall oval eyes, 3 curling tentacles with glow tips",
    "hauler_dozer": "Rover_2 body from Ultimate Space Kit (wheels dropped), colours sampled from its atlas, texture dropped; new low treads under deep fenders + hubs, amber cab roof, amber front dozer blade with a glow strip, cab light",
    "hauler_grabber": "Round Rover body (wheels dropped, squashed to 74% height so the bot is 3 tall by 5 long), atlas colours remapped; new low treads under deep fenders, claw arm with a glow tip (pivot object), round cab light",
    "sentinel_warden": "Kenney Space Station Kit canisters (container-tall + container) stacked as totem segments, colours sampled from the atlas and remapped (body -> white, bands -> red), one-segment bevel; new plinth, dark collars, head with slit eye and side shields, crest, glow seams. (The first pass used Quaternius barrels; they crumpled when decimated and were dropped.)",
    "sentinel_beacon": "Kenney Space Station Kit canister (container) x3, squashed and tapered, remapped, one-segment bevel; new skirt with 3 fins, dark collars, head with slit eye, glass lamp dome + glow lamp, glow seams",
    "bolt9": "Animated Robot in rest pose (armature removed), materials mapped Main->primary, Grey->secondary, Black->trim; new half-lidded eyes with lids, raised brow plate, crooked antenna, two dents",
    "kz4": "Drobo used as the flat head (rotated, red screen -> trim), remapped; new kiosk body, mint stripe, counter, till glow, ticker-strip visor, four small arms",
    "scuttler_spindle": "QuadShell body only (its thin legs dropped), squashed to 85% height, decimated to 380 tris, palette remap; new ring of 8 chunky splayed legs (mint knees), round eyes on dark plates pushed forward, dorsal glow strip on a teal plate",
    "scuttler_pincer": "Trilobite body only, decimated, remap (only a small top patch is Secondary); new 4 legs in two side pairs, two front pincers (teal arm, salmon claw block, a long salmon jaw and a short dark jaw), large round eyes",
    "scuttler_dishback": "KayKit lander_A body (not decimated; its four stub landing legs and door ramp removed by loose part), enlarged, squashed to 72% height and lifted onto 4 new short splayed legs (rust struts, dark knees, mint feet), colours sampled from the pack atlas and remapped (white hull and the mid greys, dish included -> primary; red tanks and the upward faces of the roof cap -> secondary; the remaining near-black parts -> trim), atlas dropped; new round eyes on dark plates either side of the door",
    "walker_hopper": "Stan: only the head, chest, shoulder plates, shoulder balls and spine kept (arms, legs and the two eye lenses dropped by whole loose part), scaled to 2.7 studs of build space, decimated to 850, colours sampled from its texture and remapped, texture dropped; new hip block, reverse-knee legs (primary thighs, charcoal shins), ankle blocks, three toes per foot, wide visor bar on the chest",
    "walker_brawler": "Mike: only the torso kept (head, chest, shoulder pads and balls, belly disc, hip plates; arms, legs and eye lenses dropped by whole loose part), decimated to 950, texture-sampled remap with the shoulder balls as Secondary, texture dropped; new hip drums, short pillar legs with piston collars, round pad feet, wide visor bar",
    "walker_trekker": "Robot Enemy: legs cut off, torso kept and remapped as for stomper; new charcoal hips, angled primary struts down to tread pods (dark tread, primary pod, charcoal hubs), visor bar, shoulder lamp on the left",
}

REJECTED = [
    {"name": "Quaternius Sci-Fi Essentials Kit: Prop_Barrel1, Prop_Barrel2_Closed (as Sentinel segments)", "url": "https://quaternius.com/packs/scifiessentialskit.html", "licence": "CC0",
     "reason": "Licence fine, and used in the first pass. They are 2,348 and 4,180 triangles; collapse-decimating them to fit the 2,000 budget crumpled the surface, and planar dissolve alone could not get under about 900 and 1,500. Replaced by Kenney canisters (88 and 116 triangles)."},
    {"name": "Kenney Robot pack 3D (OGA, pixelmannen)", "url": "https://opengameart.org/content/robot-pack-3d", "licence": "CC0",
     "reason": "Two humanoid models that rely on textures for form; humanoid robots are off-bible. Not downloaded."},
    {"name": "Quaternius Animated Mech Pack: George, Mike, Stan", "url": "https://opengameart.org/node/126992", "licence": "CC0",
     "reason": "Licence fine. Thin spindly legs and arms that fail the 'thinnest part >= 8% of height' rule; only Leela (chunky) was used."},
    {"name": "Quaternius Ultimate Space Kit: Mech (4 animal-pilot mechs)", "url": "https://quaternius.com/packs/ultimatespacekit.html", "licence": "CC0",
     "reason": "Licence fine. Each mech carries an animal pilot (frog, panda, bee, flamingo) merged into the same mesh; reads as that pack's characters."},
    {"name": "Quaternius Ultimate Space Kit: Enemy Flying / Large / Small", "url": "https://quaternius.com/packs/ultimatespacekit.html", "licence": "CC0",
     "reason": "Organic aliens, not robots."},
    {"name": "Quaternius Robot Enemy Legs Gun / Flying Gun (Poly Pizza)", "url": "https://poly.pizza/m/lFZfDh2hzP", "licence": "CC0",
     "reason": "Carry guns; the game avoids weapons (bible 4.3). Downloaded for review, then deleted."},
    {"name": "Quaternius Robot Enemy Flying (Poly Pizza)", "url": "https://poly.pizza/m/lF3jeRJwiH", "licence": "CC0",
     "reason": "Fine, but too close to the Orbiter cores already chosen. Downloaded for review, then deleted."},
    {"name": "Bot Drone (Dave404, Poly Pizza)", "url": "https://poly.pizza/m/2iyQx2YscRq", "licence": "CC-BY 3.0",
     "reason": "13.6k tris in 50 parts, spiky; would need a rebuild to hit 2k. Downloaded for review, then deleted."},
    {"name": "Little Drone (Nick Olson, Poly Pizza)", "url": "https://poly.pizza/m/dJ9mjQQqDQJ", "licence": "CC-BY 3.0",
     "reason": "Realistic quadcopter with thin rotor arms; off-style. Downloaded for review, then deleted."},
    {"name": "Grabbot 1.0 (Tim Rizzo, Poly Pizza)", "url": "https://poly.pizza/m/a9PLvIN6LCk", "licence": "CC-BY 3.0",
     "reason": "39.7k tris in 132 parts. Downloaded for review, then deleted."},
    {"name": "MechQuadruped (3Donimus, Poly Pizza)", "url": "https://poly.pizza/m/5x1hRpbmdfo", "licence": "CC-BY 3.0",
     "reason": "59.6k tris, fine greebles, realistic. Downloaded for review, then deleted."},
    {"name": "Robocat (Jordan Hill, Poly Pizza)", "url": "https://poly.pizza/m/d78wyEWCmTC", "licence": "CC-BY 3.0",
     "reason": "Includes a character figure and a display base; off-brief. Downloaded for review, then deleted."},
    {"name": "deep space robot (Tom De Wispelaere, Poly Pizza)", "url": "https://poly.pizza/m/5jewvww0dlc", "licence": "CC-BY 3.0",
     "reason": "20k tris humanoid mech. Downloaded for review, then deleted."},
    {"name": "toy robot (Tiff Eidmann, Poly Pizza)", "url": "https://poly.pizza/m/5tzTpu3fNHs", "licence": "CC-BY 3.0",
     "reason": "Humanoid toy with thin limbs; humanoids are off-bible. Downloaded for review, then deleted."},
    {"name": "Carl (Matt Connors, Poly Pizza)", "url": "https://poly.pizza/m/1BQyXYZ9LPz", "licence": "CC-BY 3.0",
     "reason": "Humanoid, thin limbs, named character. Downloaded for review, then deleted."},
    {"name": "Robot (Polygonal Mind, Poly Pizza)", "url": "https://poly.pizza/m/ejDr8lRglP", "licence": "CC0",
     "reason": "Humanoid avatar that depends on a texture atlas; off-bible. Downloaded for review, then deleted."},
    {"name": "Robot Kit v.1 (Jarlan Perez, Poly Pizza)", "url": "https://poly.pizza/m/9L2Lt-sxzdp", "licence": "CC-BY 3.0",
     "reason": "76k tris parts sheet. Downloaded for review, then deleted."},
    {"name": "CGTrader / Fab / Unity Asset Store robot packs seen in search", "url": "", "licence": "store licences / unclear",
     "reason": "Not CC0 or CC-BY; not downloaded."},
    {"name": "Quaternius Animated Mech Pack: George", "url": "https://opengameart.org/node/126992", "licence": "CC0",
     "reason": "Licence fine. Thin spindly limbs and a narrow torso; the torso alone did not give a Walker box. Not used."},
    {"name": "Quaternius Animated Mech Pack: Stan and Mike as whole bodies", "url": "https://opengameart.org/node/126992", "licence": "CC0",
     "reason": "The base manifest rejects George, Mike and Stan for thin limbs. That still holds for their legs and arms. Slice 4 uses only the torsos of Stan and Mike (whole loose parts kept), with new chunky legs, so the thin-limb reason no longer applies to what ships."},
    {"name": "KayKit Space Base Bits: lander_B", "url": "https://github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0", "licence": "CC0",
     "reason": "Licence fine. Same octagonal body as lander_A with a dome instead of a dish; two Scuttlers from one hull would read as a palette swap."},
    {"name": "Kenney Space Kit: robot.obj", "url": "", "licence": "CC0 (extracted/License.txt in the vendored zip)",
     "reason": "A 100-triangle block (a tiny prop figure), not a robot body."},
    {"name": "Quaternius Ultimate Space Kit: House Pod, Pickup Sphere", "url": "https://quaternius.com/packs/ultimatespacekit.html", "licence": "CC0",
     "reason": "Buildings and a pickup; no robot read. Previewed only."},
    {"name": "Quaternius Sci-Fi Essentials Kit: Prop_SatelliteDish (as a Scuttler tool)", "url": "https://quaternius.com/packs/scifiessentialskit.html", "licence": "CC0",
     "reason": "3,302 triangles on a thin pole; the lander's own dish does the job inside the budget."},
]


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pack_of(rel):
    return rel.split("/", 1)[0]


def attribution(p, name):
    lic = p["licence"][0]
    if lic.startswith("CC-BY"):
        # TASL: the work's real title, not the vendor file slug
        return "\"%s\" by %s, %s, licensed under CC BY 3.0 (%s). Modified: restyled, recoloured, decimated and combined with new parts for Haulbeam." % (
            p.get("title", name), p["author"], p["source_url"], p["licence"][1])
    return "%s by %s (CC0, no attribution required; credited as a courtesy)." % (p["pack"], p["author"])


def main():
    used = {}
    for asset, info in LOG.items():
        for rel in info["sources"]:
            for f in [rel] + SIDECARS.get(rel, []):
                used.setdefault(f, set()).add(asset)
    files = []
    for rel in sorted(used):
        p = PACKS[pack_of(rel)]
        files.append({
            "name": os.path.splitext(os.path.basename(rel))[0],
            "pack": p["pack"],
            "vendor_dir": "art/vendor/" + pack_of(rel),
            "source_url": p["source_url"],
            "author_page": p.get("author_page", ""),
            "download_url": p["download"],
            "licence": p["licence"][0],
            "licence_url": p["licence"][1],
            "licence_evidence": p["licence_evidence"],
            "author": p["author"],
            "attribution_text": attribution(p, os.path.splitext(os.path.basename(rel))[0]),
            "original_file": "art/vendor/" + rel,
            "sha256": sha(os.path.join(VENDOR, rel)),
            "used_by": sorted(used[rel]),
            "modifications": "; ".join("%s: %s" % (a, MODS[a]) for a in sorted(used[rel])),
        })
    assets = []
    for asset, info in LOG.items():
        lic = sorted({PACKS[pack_of(r)]["licence"][0] for r in info["sources"]})
        assets.append({
            "file": info["file"], "name": asset, "family": info["family"], "model": info["model"],
            "rarity": info["rarity"], "height_studs": info["height"], "tris": info["tris"], "kb": info["kb"],
            "objects": info["objects"], "colours": {"primary": info["primary"], "secondary": info["secondary"], "glow": info["glow"]},
            "sources": ["art/vendor/" + r for r in info["sources"]], "licences": lic,
            "needs_attribution": any(l.startswith("CC-BY") for l in lic),
            "modifications": MODS[asset],
            "sha256": sha(os.path.join(ART, info["file"])),
        })
        if asset in COUNTED:
            assets[-1]["counted_feature"] = COUNTED[asset]
    doc = {
        "family": "robots",
        "generated_by": "art/src/robots/manifest.py",
        "licences_checked_on": "2026-12-07",
        "note": "Licences were read on each pack's own page and/or the licence file inside the download "
                "(2026-12-05; on 2026-12-07 again for the packs the slice 4 models use). "
                "Nothing here was uploaded anywhere. The shared art/assets.json and art/ASSETS.md were not edited by the robots run.",
        "files": files,
        "assets": assets,
        "rejected": REJECTED,
    }
    out = os.path.join(OUT, "manifest.json")
    with open(out, "w") as f:
        json.dump(doc, f, indent=2)
        f.write("\n")
    print("wrote", out, len(files), "files,", len(assets), "assets,", len(REJECTED), "rejected")


if __name__ == "__main__":
    main()
