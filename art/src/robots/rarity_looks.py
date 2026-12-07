"""Write art/design/rarity-looks.json: how the game shows rarity on a bot (bible 2.4, 2.7 and 3.1).

  python3 -I art/src/robots/rarity_looks.py           write the file
  python3 -I art/src/robots/rarity_looks.py --check   exit 1 if the committed file is out of date

Rarity is data applied at runtime to the SAME meshes: no extra mesh, no texture. Paint
(HB_Primary, HB_Secondary) never changes; rarity lives on the eye/visor glow, one Epic
shell and the Legendary pulse. Colours come from palette.json (rarity, rarityExtras).
The per-model part of the file names the object(s) the Epic shell clones and checks that
the bot plus its shell stays within 12 mesh objects. Deterministic: same inputs, same bytes.
"""
import json, os, struct, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, "..", ".."))
PAL = json.load(open(os.path.join(ART, "design", "palette.json")))
OUT_PATH = os.path.join(ART, "design", "rarity-looks.json")
R = PAL["rarity"]
SHELL_ALPHA = PAL["rarityExtras"]["epicShellAlpha"]  # 0.25 opacity
OUTS = [os.path.join(ART, "out", "robots")]
# The 25 v1 bot models: the Dock Ring families (slice 4), then the Ice Belt and Rust Moon ones (slice 5).
BOTS = ["scuttler_rustback", "scuttler_platebug", "scuttler_spindle", "scuttler_pincer", "scuttler_dishback",
        "walker_strider", "walker_stomper", "walker_hopper", "walker_brawler", "walker_trekker",
        "orbiter_lens", "orbiter_halo", "orbiter_pip", "orbiter_gyro", "orbiter_shard",
        "hauler_dozer", "hauler_grabber", "hauler_scooper", "hauler_lifter", "hauler_driller",
        "driftling_jelly", "driftling_wisp", "driftling_lantern", "driftling_bell", "driftling_bloom"]
MAX_OBJECTS = 12


def glb_nodes(path):
    data = open(path, "rb").read()
    jlen = struct.unpack_from("<I", data, 12)[0]
    js = json.loads(data[20:20 + jlen])
    return sorted(n["name"] for n in js["nodes"] if "mesh" in n)


def find(name):
    for d in OUTS:
        p = os.path.join(d, name + ".glb")
        if os.path.exists(p):
            return p
    raise FileNotFoundError(name)


def main():
    tiers = {
        "common": {"glow": R["common"], "glowLerpToWhite": 0.0},
        "uncommon": {"glow": R["uncommon"], "glowLerpToWhite": 0.0},
        "rare": {"glow": R["rare"], "glowLerpToWhite": 0.18,
                 "note": "Brighter eyes: the Glow colour is lerped 18% toward white (Neon reads brighter); no other change."},
        "epic": {"glow": R["epic"], "glowLerpToWhite": 0.18,
                 "shell": {
                     "color": R["epic"], "transparency": round(1 - SHELL_ALPHA, 2), "material": "ForceField",
                     "materialFallback": "SmoothPlastic",
                     "clones": "the model's HB_Primary object(s), listed per model below",
                     "scale": 1.06, "scaleAbout": "each clone's own bounding-box centre (MeshPart.Size *= scale)",
                     "castShadow": False, "canCollide": False, "canQuery": False, "maxLayers": 1,
                     "lite": "drop",
                     "why": "bible 2.7: one see-through shell in the rarity colour at 25% opacity; constraints 3: avoid stacked translucent shells (overdraw)"}},
        "legendary": {"glow": R["legendary"], "glowLerpToWhite": 0.18,
                      "pulse": {"periodSeconds": 1.6, "glowLerpToWhite": [0.0, 0.3], "easing": "Sine", "easingDirection": "InOut",
                                "repeat": "reverse", "budget": "counts toward the 40 pulse tweens per client",
                                "lite": "hold glowLerpToWhite at 0.18, no tween"},
                      "pointLight": {"color": R["legendary"], "brightness": 1.2, "rangeStudsPerHeightStud": 1.6,
                                     "parent": "the largest HB_Glow object (eyes or visor)", "shadows": False,
                                     "brightnessPulse": [0.7, 1.2], "lite": "drop"}},
    }
    models, problems = {}, []
    for n in BOTS:
        objs = glb_nodes(find(n))
        prim = [o for o in objs if o.startswith("primary")]
        total = len(objs) + (len(prim) if prim else 0)
        if not prim:
            problems.append("%s has no primary object" % n)
        if total > MAX_OBJECTS:
            problems.append("%s: %d objects + shell = %d > %d" % (n, len(objs), total, MAX_OBJECTS))
        glow = [o for o in objs if o.startswith("glow")]
        models[n] = {"objects": len(objs), "glowObjects": glow, "epicShellClones": prim,
                     "objectsWithEpicShell": total, "withinBudget": total <= MAX_OBJECTS}
    doc = {
        "schema": 1,
        "generatedBy": "art/src/robots/rarity_looks.py",
        "rule": "Rarity never changes HB_Primary or HB_Secondary paint (bible 2.7). It sets the HB_Glow colour on every glow object, "
                "plus the Epic shell or the Legendary pulse. Variants and mutations are separate layers (bible 2.7) and are not in this file.",
        "glowFormula": "glowColor = lerp(tier.glow, #FFFFFF, glowLerpToWhite); applied as MeshPart.Color on HB_Glow objects (Neon)",
        "wreckGlow": PAL["slots"]["trim"]["hex"],
        "wreckNote": "A drifting wreck shows dim eyes in the trim colour; the tier glow turns on at reboot (bible 4.2).",
        "tiers": tiers,
        "models": models,
    }
    text = json.dumps(doc, indent=2) + "\n"
    if "--check" in sys.argv[1:]:
        current = open(OUT_PATH).read() if os.path.exists(OUT_PATH) else ""
        if current != text:
            problems.append("art/design/rarity-looks.json is out of date: run python3 -I art/src/robots/rarity_looks.py")
    else:
        with open(OUT_PATH, "w") as f:
            f.write(text)
        print("wrote", os.path.relpath(OUT_PATH, ART), len(models), "models")
    for p in problems:
        print("FAIL", p)
    sys.exit(1 if problems else 0)


if __name__ == "__main__":
    main()
