"""Writes art/out/environment/manifest.json from _build_stats.json + the pack table. python3 -I manifest.py"""
import json, os, hashlib
ART = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ART, "out", "environment")
CC0 = "https://creativecommons.org/publicdomain/zero/1.0/"
PACKS = {
 "kenney-space-kit": dict(author="Kenney (www.kenney.nl)", source_url="https://kenney.nl/assets/space-kit", licence="CC0-1.0",
     licence_url=CC0, licence_evidence="vendor/kenney-space-kit/extracted/License.txt read 2026-12-05 (CC0); kenney.nl page read via WebFetch 2026-12-05 (CC0)",
     note="Zip downloaded by a sibling asset agent and reused read-only. ASSUMED: it came from kenney.nl (the exact download URL was not recorded by me; no sibling manifest existed on 2026-12-05). The License.txt inside is CC0."),
 "quaternius-ultimate-space-kit": dict(author="Quaternius (quaternius.com)", source_url="https://poly.pizza/bundle/Ultimate-Space-Kit-YWh743lqGX", licence="CC0-1.0",
     licence_url="https://quaternius.com/packs/ultimatespacekit.html",
     licence_evidence="Page snapshots saved in vendor/quaternius-ultimate-space-kit/_licence_evidence/ on 2026-12-05: quaternius.com pack page (CC0), the Poly Pizza bundle page and the three planet model pages ('Public Domain (CC0)'). The zip has no licence file.",
     note="The zip in vendor/ is ultimate_space_kit-glb.zip from an OpenGameArt re-upload. The three planet files used were downloaded again from Poly Pizza's Quaternius account on 2026-12-05 and are byte-identical (sha256) to the copies in the zip; see _licence_evidence/EVIDENCE.txt."),
 "kaykit-space-base-bits": dict(author="Kay Lousberg (www.kaylousberg.com)", source_url="https://poly.pizza/bundle/Space-Bits-k0H16lrI3q", licence="CC0-1.0",
     licence_url=CC0, licence_evidence="License.txt inside the zip (CC0) and poly.pizza bundle page (CC0), read 2026-12-05",
     note="Zip downloaded by a sibling asset agent and reused read-only. Its name (KayKit-Space-Base-Bits-1.0-main.zip) looks like a GitHub archive; ASSUMED from github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0. source_url points to the poly.pizza page where I read the licence."),
}
ZIPS = {"kenney-space-kit": "kenney-space-kit/space-kit-1.0.zip", "quaternius-ultimate-space-kit": "quaternius-ultimate-space-kit/ultimate_space_kit-glb.zip",
        "kaykit-space-base-bits": "kaykit-space-base-bits/KayKit-Space-Base-Bits-1.0-main.zip"}
def sha(p):
    h = hashlib.sha256(); h.update(open(p, "rb").read()); return h.hexdigest()
def pack_of(rel): return rel.split("/")[0]
for k, z in ZIPS.items():
    PACKS[k]["zip"] = "art/vendor/" + z; PACKS[k]["zip_sha256"] = sha(os.path.join(ART, "vendor", z))
stats = json.load(open(os.path.join(OUT, "_build_stats.json")))
assets = []
for name, st in sorted(stats.items()):
    srcs = []
    for rel in st["sources"]:
        pk = PACKS[pack_of(rel)]
        files = [rel] + ([rel[:-4] + ".mtl"] if rel.endswith(".obj") else [])
        if rel.endswith(".gltf"):
            d = os.path.dirname(rel); files += [d + "/" + f for f in os.listdir(os.path.join(ART, "vendor", d)) if f.endswith((".bin", ".png")) and os.path.basename(rel)[:-5] in f or f == "spacebits_texture.png"]
        for f in sorted(set(files)):
            p = os.path.join(ART, "vendor", f)
            if os.path.exists(p):
                srcs.append(dict(original_file="art/vendor/" + f, sha256=sha(p)))
        srcs_pack = pk
    procedural = not st["sources"]
    authors = sorted({PACKS[pack_of(r)]["author"] for r in st["sources"]})
    assets.append(dict(
        name=name, file=f"art/out/environment/{name}.glb", kind=st["kind"], zone=st["zone"], tris=st["tris"], kb=st["kb"],
        objects=[o["name"] for o in st["objects"]],
        source_url=sorted({PACKS[pack_of(r)]["source_url"] for r in st["sources"]}) or None,
        licence="CC0-1.0" if not procedural else "original work (procedural, this repo)",
        licence_url=sorted({PACKS[pack_of(r)]["licence_url"] for r in st["sources"]}) or None,
        author=authors or ["Haulbeam (procedural)"],
        attribution_text=("Contains CC0 assets by " + " and ".join(authors) + " (attribution not required).") if authors else None,
        original_files=srcs,
        modifications=st["note"] + ". Restyled by art/src/environment/restyle.py: remapped to the five HB_* slots with palette.json colours, "
            "images and UVs dropped, scaled to studs, origin at base centre (lowest Y=0), split one object per slot, flat shading on rocks/planets/ice and "
            "smooth-by-angle 30 deg elsewhere (only the procedural boxes get a real bevel; source meshes are not bevelled), "
            "grey vertex-colour bake 'Col', exported +Y up."))
mats = []
for setname, aid in [("hull_plating", "MetalPlates005"), ("hull_hexpanel", "MetalPlates015A"), ("grating", "MetalWalkway013"),
                     ("deck_tread", "DiamondPlate008A"), ("rock", "Rock058")]:
    z = f"ambientcg-{aid.lower()}/{aid}_1K-PNG.zip"
    mats.append(dict(name=setname, files=[f"art/out/environment/materials/{setname}/{setname}_{k}.png" for k in ("color", "normal", "rough", "metal")],
        source_url=f"https://ambientcg.com/view?id={aid}", download_url=f"https://ambientcg.com/get?file={aid}_1K-PNG.zip",
        licence="CC0-1.0", licence_url="https://docs.ambientcg.com/license/", author="ambientCG (Lennart Demes)",
        licence_evidence=f"Snapshots saved 2026-12-05 in art/vendor/ambientcg-{aid.lower()}/: _page_snapshot.html (asset page, 'Public Domain license') and _licence_page_snapshot.html (docs.ambientcg.com/license, CC0 1.0 Universal).",
        attribution_text="Contains CC0 materials from ambientCG.com (attribution not required).",
        original_file="art/vendor/" + z, sha256=sha(os.path.join(ART, "vendor", z)),
        modifications="Colour converted to a clean grey master (luminance, re-levelled, low contrast, AO multiplied in where present) for runtime zone tinting; "
            "roughness re-ranged into the bible band; metalness scaled; NormalGL copied; grating keeps opacity in alpha. 1024 px. art/src/environment/materials.py"))
skies = dict(files="art/out/environment/sky/<zone>/sky_<zone>_{Ft,Bk,Lf,Rt,Up,Dn}.png (1024) + _equirect.png (2048x1024); dockRing also _equirect_web.jpg",
    zones=["dockRing", "iceBelt", "rustMoon", "neonNebula", "derelictFleet", "voidEdge"], licence="original work (procedural, this repo)",
    generator="art/src/environment/sky.py", note="No sourced images. derelictHull is an interior and reuses the dockRing sky (bible 5.3).")
rejected = [
 dict(name="ambientCG MetalPlates012, MetalPlates014, MetalPlates017A, MetalPlates003, MetalWalkway010, Rock030, Rock035, DiamondPlate others",
      source_url="https://ambientcg.com", licence="CC0",
      reason="Viewed as thumbnails: 012 rust streaks, 014 grimy, 017A busy hex grid (015A kept instead), 003 riveted grime, Walkway010 near-duplicate of 013, Rock030/035 dark mossy; 058 kept."),
 dict(name="Poly Haven rock models (moon_rock_01..07, boulders, cliffs)", source_url="https://polyhaven.com/models/rocks", licence="CC0",
      reason="Licence fine, style not: photo-scanned, 6k to 2.8M triangles. Bible 7.1 rejects photo-scanned assets."),
 dict(name="ambientCG MetalPlates010/011/013, PaintedMetal006-017", source_url="https://ambientcg.com", licence="CC0",
      reason="Judged from ambientCG API tags (rust, rusted, painted, scratched) without viewing: rust, paint chips and grime. Bible 1 rejects gritty realism and dirt maps."),
 dict(name="ambientCG MetalPlates006/008/009", source_url="https://ambientcg.com", licence="CC0", reason="Mirror-chrome look; panels too busy once greyed."),
 dict(name="ambientCG Rock064, Ground068/111", source_url="https://ambientcg.com", licence="CC0", reason="Judged from API tags (moss, debris, dirt) without viewing; reads as Earth ground."),
 dict(name="Quaternius planets B7xd3SZq0z, EC1Lk2IamI, rYguWNNPvA", source_url="https://poly.pizza/bundle/Ultimate-Space-Kit-YWh743lqGX", licence="CC0",
      reason="10.5k-10.9k triangles each and spiky or lumpy silhouettes; lighter planets chosen."),
 dict(name="Quaternius planet 4NxxeyYMPJ (first rust moon pick)", source_url="https://poly.pizza/bundle/Ultimate-Space-Kit-YWh743lqGX", licence="CC0",
      reason="Two huge crater holes read as a skull at preview size; replaced by pHZz4EMvVM."),
 dict(name="Kenney Space Station Kit", source_url="https://kenney.nl/assets/space-station-kit", licence="CC0",
      reason="Licence fine (License.txt read). Interior furniture/walls; belongs to the props/ship families, not exterior set pieces."),
 dict(name="OpenGameArt mirrors of Kenney packs", source_url="https://opengameart.org/content/space-kit", licence="unknown",
      reason="Page returned HTTP 403; licence page not readable, so not used."),
 dict(name="Photo or HDRI skyboxes (Poly Haven HDRIs)", source_url="https://polyhaven.com/hdris", licence="CC0",
      reason="Bible 5.3 and 7.1: skies are generated by our own script; no photo skyboxes."),
]
entries = []
for a in assets:
    for sf in (a["original_files"] or [dict(original_file=None, sha256=None)]):
        pk = PACKS.get(sf["original_file"].split("/")[2]) if sf["original_file"] else None
        entries.append(dict(name=a["name"], file=a["file"], source_url=pk["source_url"] if pk else None,
                            licence_url=pk["licence_url"] if pk else None, vendor_dir=("art/vendor/" + sf["original_file"].split("/")[2]) if pk else None, licence=pk["licence"] if pk else a["licence"],
                            author=pk["author"] if pk else "Haulbeam (procedural)",
                            attribution_text=("CC0 asset by " + pk["author"] + " (attribution not required).") if pk else None,
                            original_file=sf["original_file"], sha256=sf["sha256"], modifications=a["modifications"]))
for m in mats:
    entries.append(dict(name="material_" + m["name"], file=m["files"], source_url=m["source_url"], licence_url=m["licence_url"],
                        licence=m["licence"], author=m["author"], attribution_text=m["attribution_text"],
                        original_file=m["original_file"], sha256=m["sha256"], modifications=m["modifications"]))
json.dump(dict(family="environment", generated_by="art/src/environment/manifest.py", date="2026-12-05",
               schema_note="'entries' is the flat list the brief asked for: one row per (output, source file). 'assets' groups the same data per output with stats.",
               entries=entries, assets=assets,
               materials=mats, skies=skies, packs=PACKS, rejected=rejected), open(os.path.join(OUT, "manifest.json"), "w"), indent=1)
print("assets", len(assets), "materials", len(mats))
