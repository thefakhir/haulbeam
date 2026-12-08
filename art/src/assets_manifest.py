#!/usr/bin/env python3
"""Write art/assets.json and art/ASSETS.md: the one licence manifest for every shipped art asset.

  python3 -I art/src/assets_manifest.py           write the files below
  python3 -I art/src/assets_manifest.py --check   exit 1 if a committed copy is out of date

Writes art/assets.json, art/ASSETS.md, CREDITS.md (repo root) and content/generated/credits.json
(the in-game Credits page). It merges the three family manifests (art/out/{robots,ship-beam-props,environment}/manifest.json).
Run each family's manifest.py first. Nothing is fetched. Sources are keyed by their vendor
directory, so the same pack reached through two URLs is one row.

  sources   one row per upstream pack or model page (plus work made in this repo, code and fonts)
  assets    one row per exported file, with the sources it was built from
  rejected  candidates that were looked at and not used, with the reason
"""
import hashlib
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, ".."))
CC0_URL = "https://creativecommons.org/publicdomain/zero/1.0/"

# Canonical name, author and home URL for each vendor directory. Licences are NOT set here:
# they come from the family manifests, which record where each licence was read.
CANON = {
    "kenney-space-kit": ("Kenney Space Kit 1.0", "Kenney (www.kenney.nl)", "https://kenney.nl/assets/space-kit"),
    "kenney-space-station-kit": ("Kenney Space Station Kit 1.0", "Kenney (www.kenney.nl)", "https://kenney.nl/assets/space-station-kit"),
    "kenney-blocky-characters": ("Kenney Blocky Characters 2.0", "Kenney (www.kenney.nl)", "https://kenney.nl/assets/blocky-characters"),
    "kaykit-space-base-bits": ("KayKit Space Base Bits 1.0", "Kay Lousberg (www.kaylousberg.com)",
                               "https://github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0"),
    "quaternius-ultimate-space-kit": ("Quaternius Ultimate Space Kit", "Quaternius (quaternius.com)",
                                      "https://quaternius.com/packs/ultimatespacekit.html"),
    "quaternius-scifi-essentials-kit": ("Quaternius Sci-Fi Essentials Kit (standard version)", "Quaternius (quaternius.com)",
                                        "https://quaternius.com/packs/scifiessentialskit.html"),
    "quaternius-animated-mech-pack": ("Quaternius Animated Mech Pack (March 2021)", "Quaternius (quaternius.com)",
                                      "https://quaternius.com/packs/animatedmech.html"),
    "quaternius-animated-robot": ("Quaternius Animated LowPoly Robot (Oct 2018)", "Quaternius (quaternius.com)",
                                  "https://quaternius.com/packs/animatedrobot.html"),
    "polypizza-quaternius-robot-enemy": ("Robot Enemy", "Quaternius (quaternius.com)", "https://poly.pizza/m/1gNo5ezvmr"),
    "polypizza-quaternius-robot-enemy-large": ("Robot Enemy Large", "Quaternius (quaternius.com)", "https://poly.pizza/m/mPDR0L5uKx"),
    "polypizza-amw-drone-with-orb": ("Drone with Orb", "Adam Marc Williams", "https://poly.pizza/m/b3PED-Q3avi"),
    "polypizza-amw-anti-gravity-drone": ("Anti-Gravity Drone", "Adam Marc Williams", "https://poly.pizza/m/fiYuC73Xlwp"),
    "polypizza-divevr-drobo": ("Drobo", "The Dive VR Arcade", "https://poly.pizza/m/cUj6rDSUIhT"),
    "ambientcg-metalplates005": ("ambientCG MetalPlates005", "ambientCG (Lennart Demes)", "https://ambientcg.com/view?id=MetalPlates005"),
    "ambientcg-metalplates015a": ("ambientCG MetalPlates015A", "ambientCG (Lennart Demes)", "https://ambientcg.com/view?id=MetalPlates015A"),
    "ambientcg-metalwalkway013": ("ambientCG MetalWalkway013", "ambientCG (Lennart Demes)", "https://ambientcg.com/view?id=MetalWalkway013"),
    "ambientcg-diamondplate008a": ("ambientCG DiamondPlate008A", "ambientCG (Lennart Demes)", "https://ambientcg.com/view?id=DiamondPlate008A"),
    "ambientcg-rock058": ("ambientCG Rock058", "ambientCG (Lennart Demes)", "https://ambientcg.com/view?id=Rock058"),
}
# The files art/src/environment/sky.py writes for one zone: six cube faces and the equirect preview.
def sky_files(zone):
    return ["sky_%s_%s.png" % (zone, face) for face in ("Ft", "Bk", "Lf", "Rt", "Up", "Dn", "equirect")]


KIND_ORDER = ["Robots", "Ship, beam, props", "Environment", "Materials", "Skies", "Fonts"]


def slug_of(path):
    """'art/vendor/<slug>/...' or 'vendor/<slug>/...' -> '<slug>'."""
    parts = path.replace("\\", "/").split("/")
    return parts[parts.index("vendor") + 1]


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def load(fam):
    return json.load(open(os.path.join(ART, "out", fam, "manifest.json")))


def build():
    rm, pm, em = load("robots"), load("ship-beam-props"), load("environment")
    sources = {}

    def src(slug, licence, licence_url, kind, used, urls=(), evidence=None, attribution=None):
        name, author, home = CANON[slug]
        s = sources.setdefault(slug, {
            "id": slug, "pack": name, "author": author, "licence": licence, "licence_url": licence_url,
            "source_url": home, "other_urls": [], "vendor_dir": "art/vendor/" + slug,
            "licence_evidence": [], "kinds": [], "used_by": [], "attribution_text": None,
            "needs_attribution": licence.upper().startswith("CC-BY")})
        if s["licence"] != licence:
            raise SystemExit("licence conflict for %s: %s vs %s" % (slug, s["licence"], licence))
        for u in urls:
            if u and u != home and u not in s["other_urls"]:
                s["other_urls"].append(u)
        if evidence and evidence not in s["licence_evidence"]:
            s["licence_evidence"].append(evidence)
        if kind not in s["kinds"]:
            s["kinds"].append(kind)
        for u in used:
            if u not in s["used_by"]:
                s["used_by"].append(u)
        if attribution and s["needs_attribution"]:
            s["attribution_text"] = attribution
        return s

    assets = []
    # ---- robots
    file_slug = {}
    for f in rm["files"]:
        slug = slug_of(f["original_file"])
        file_slug[f["original_file"]] = slug
        src(slug, f["licence"], f["licence_url"], "Robots", f["used_by"],
            [f["source_url"], f.get("author_page", "")], f["licence_evidence"], f["attribution_text"])
    for a in rm["assets"]:
        assets.append({"name": a["name"], "family": "robots", "file": a["file"], "sha256": a["sha256"],
                       "tris": a["tris"], "licences": a["licences"], "needs_attribution": a["needs_attribution"],
                       "sources": sorted({slug_of(s) for s in a["sources"]}), "modifications": a["modifications"]})
    # ---- ship, beam, props
    for a in pm["assets"]:
        files = a.get("all_source_files") or [{"file": a["original_file"]}]
        slugs = sorted({slug_of(x["file"]) for x in files})
        for slug in slugs:
            lic_file = [p for p in a.get("licence_read_in", []) if "/vendor/%s/" % slug in p]
            # a kitbash lists the URLs of all its packs together, so only a one-pack asset can say which URL is whose
            src(slug, a["licence"], a["licence_url"], "Ship, beam, props", [a["name"]],
                a.get("source_urls_all", []) if len(slugs) == 1 else [],
                ("Licence file read: " + ", ".join(lic_file)) if lic_file else None)
        assets.append({"name": a["name"], "family": "ship-beam-props", "file": a["output"], "sha256": a["output_sha256"],
                       "tris": a["tris"], "licences": [a["licence"]], "needs_attribution": False,
                       "sources": slugs, "modifications": a["modifications"]})
    # ---- environment
    for a in em["assets"]:
        slugs = sorted({slug_of(x["original_file"]) for x in a["original_files"]})
        for slug in slugs:
            pk = em["packs"][slug]
            src(slug, pk["licence"], CC0_URL, "Environment", [a["name"]], [pk["source_url"]], pk["licence_evidence"])
        assets.append({"name": a["name"], "family": "environment", "file": a["file"],
                       "sha256": sha(os.path.join(ART, "..", a["file"])), "tris": a["tris"],
                       "licences": [a["licence"]], "needs_attribution": False,
                       "sources": slugs or ["haulbeam-procedural"], "modifications": a["modifications"]})
    for m in em["materials"]:
        slug = slug_of(m["original_file"])
        src(slug, m["licence"], m["licence_url"], "Materials", [m["name"]], [], m.get("licence_evidence"))
        assets.append({"name": "material_" + m["name"], "family": "environment", "file": m["files"], "sha256": None,
                       "tris": None, "licences": [m["licence"]], "needs_attribution": False,
                       "sources": [slug], "modifications": m["modifications"]})
    sk = em["skies"]
    for zone in sk["zones"]:
        # Only the files sky.py writes are original work. Anything else in a sky folder (a
        # downloaded skybox, say) stops the build instead of being labelled ours.
        folder = os.path.join(ART, "out", "environment", "sky", zone)
        expected = sorted(sky_files(zone))
        extra = sorted(set(os.listdir(folder)) - set(expected))
        if extra:
            raise SystemExit("art/out/environment/sky/%s holds files sky.py does not write: %s. "
                             "Remove them, or give them their own entry with their real source." % (zone, ", ".join(extra)))
        files = ["art/out/environment/sky/%s/%s" % (zone, n) for n in expected]
        assets.append({"name": "sky_" + zone, "family": "environment", "file": files, "sha256": None, "tris": None,
                       "licences": ["original work (procedural, this repo)"], "needs_attribution": False,
                       "sources": ["haulbeam-procedural"],
                       "modifications": "Generated by " + sk["generator"] + ": six cube faces (1024 px) and an equirect preview."})
    # The space suit every player wears (art/src/ship-beam-props/suit.py): procedural, no sourced meshes.
    assets.append({"name": "suit_kit", "family": "ship-beam-props", "file": "art/out/ship-beam-props/suit_kit.glb",
                   "sha256": None, "tris": json.load(open(os.path.join(ART, "out", "ship-beam-props", "_build.json")))["suit_kit"]["tris"],
                   "licences": ["original work (procedural, this repo)"], "needs_attribution": False,
                   "sources": ["haulbeam-procedural"],
                   "modifications": "Generated by art/src/ship-beam-props/suit.py: helmet, visor, pack, shoulder lamps, belt, wrist "
                                    "unit, cuff and boots modelled on the reference body in art/design/suit-rig.json, one slot per piece."})
    assets.append({"name": "ui_beam_chevron", "family": "ui", "file": "art/out/ui/beam_chevron.png", "sha256": None,
                   "tris": None, "licences": ["original work (procedural, this repo)"], "needs_attribution": False,
                   "sources": ["haulbeam-procedural"],
                   "modifications": "Generated by art/src/ui/beam_chevron.py: white chevrons on transparent, tinted by Beam.Color."})
    for part, what in (("disk", "the accretion disk seen from above"), ("core", "the shadow, photon ring and lensed glow")):
        assets.append({"name": "backdrop_bh_" + part, "family": "environment",
                       "file": "art/out/environment/backdrop/backdrop_bh_%s.png" % part, "sha256": None, "tris": None,
                       "licences": ["original work (procedural, this repo)"], "needs_attribution": False,
                       "sources": ["haulbeam-procedural"],
                       "modifications": "Generated by art/src/environment/backdrop.py: %s of the backdrop's black hole, "
                                        "palette colours on transparent." % what})
    # Rarity card frames and family emblems (art/src/ui/decals.py). The tier letter on a frame is
    # rendered from Titillium Web Black (OFL); only the drawn letter is in the PNG.
    for tier in ("common", "uncommon", "rare", "epic", "legendary"):
        assets.append({"name": "ui_frame_" + tier, "family": "ui", "file": "art/out/ui/frame_%s.png" % tier, "sha256": None,
                       "tris": None, "licences": ["original work (procedural, this repo)"], "needs_attribution": False,
                       "sources": ["haulbeam-procedural"],
                       "modifications": "Generated by art/src/ui/decals.py: the %s rarity card frame (bible 6.5); the tier letter is "
                                        "drawn with Titillium Web Black (OFL-1.1), and the font file is not shipped." % tier})
    for fam in sorted(n[len("emblem_"):-len(".png")] for n in os.listdir(os.path.join(ART, "out", "ui"))
                      if n.startswith("emblem_") and n.endswith(".png")):
        assets.append({"name": "ui_emblem_" + fam, "family": "ui", "file": "art/out/ui/emblem_%s.png" % fam, "sha256": None,
                       "tris": None, "licences": ["original work (procedural, this repo)"], "needs_attribution": False,
                       "sources": ["haulbeam-procedural"],
                       "modifications": "Generated by art/src/ui/decals.py: the %s family emblem (bible 6.3)." % fam})
    for a in assets:
        paths = a.pop("file")
        a.pop("sha256", None)
        if isinstance(paths, str):
            paths = [paths]
        paths = [p if p.startswith("art/") else "art/" + p for p in paths]
        a["files"] = [{"path": p, "sha256": sha(os.path.join(ART, "..", p))} for p in paths]
    procedural = [a["name"] for a in assets if a["sources"] == ["haulbeam-procedural"]]
    own = [
        {"id": "haulbeam-procedural", "pack": "Made in this repo (procedural)", "author": "Haulbeam",
         "licence": "original work (procedural, this repo)", "licence_url": None, "source_url": None, "other_urls": [],
         "vendor_dir": None, "licence_evidence": ["Generated by art/src/environment/restyle.py, " + sk["generator"] + ", art/src/environment/backdrop.py, art/src/ship-beam-props/suit.py, art/src/ui/beam_chevron.py and art/src/ui/decals.py. No sourced meshes or images."],
         "kinds": ["Environment", "Skies", "Player suit"], "used_by": procedural,
         "attribution_text": None, "needs_attribution": False},
        {"id": "font-michroma", "pack": "Michroma", "author": "The Michroma Project Authors", "licence": "OFL-1.1",
         "licence_url": "https://openfontlicense.org", "source_url": "https://github.com/google/fonts/tree/main/ofl/michroma",
         "other_urls": [], "vendor_dir": "art/tools/fonts/michroma", "licence_evidence": ["Licence text: art/tools/fonts/michroma/OFL.txt. No Reserved Font Name is declared."],
         "kinds": ["Fonts"], "used_by": ["wordmark, titles"],
         "attribution_text": "Copyright 2011 The Michroma Project Authors. SIL Open Font License 1.1.", "needs_attribution": False},
        {"id": "font-titillium-web", "pack": "Titillium Web", "author": "Accademia di Belle Arti di Urbino", "licence": "OFL-1.1",
         "licence_url": "https://openfontlicense.org", "source_url": "https://github.com/google/fonts/tree/main/ofl/titilliumweb",
         "other_urls": [], "vendor_dir": "art/tools/fonts/titilliumweb", "licence_evidence": ["Licence text: art/tools/fonts/titilliumweb/OFL.txt. No Reserved Font Name is declared."],
         "kinds": ["Fonts"], "used_by": ["all other text"],
         "attribution_text": "Copyright (c) 2009-2011 by Accademia di Belle Arti di Urbino and students of MA course of Visual design. SIL Open Font License 1.1.",
         "needs_attribution": False},
    ]
    rows = sorted(sources.values(), key=lambda s: (KIND_ORDER.index(s["kinds"][0]), s["pack"])) + own
    for s in rows:
        s["used_by"] = list(s["used_by"])
        if isinstance(s["licence_evidence"], list):
            s["licence_evidence"] = " ".join(s["licence_evidence"])
    ok = ("CC0-1.0", "OFL-1.1")
    bad = [s["id"] for s in rows if not (s["licence"] in ok or s["licence"].startswith("CC-BY-") or s["licence"].startswith("original work"))]
    if bad:
        raise SystemExit("licence not allowed by the brief: %r" % bad)
    known = {s["id"] for s in rows}
    for a in assets:
        missing = [x for x in a["sources"] if x not in known]
        if missing:
            raise SystemExit("asset %s names unknown sources %r" % (a["name"], missing))
    rejected = ([dict(r, family="robots") for r in rm.get("rejected", [])]
                + [dict(r, family="ship-beam-props") for r in pm.get("rejected", [])]
                + [dict(r, family="environment") for r in em.get("rejected", [])])
    return {
        "generated_by": "art/src/assets_manifest.py",
        "date": "2026-12-07",
        "policy": "CC0 or public domain first. CC-BY 3.0/4.0 only with author and URL recorded. No NC, ND, SA, "
                  "personal-use-only, editorial-only, unclear provenance or ripped game meshes.",
        "counts": {"sources": len(rows), "assets": len(assets), "need_attribution": sum(1 for s in rows if s["needs_attribution"])},
        "sources": rows, "assets": assets, "rejected": rejected,
    }


def md(doc):
    out = ["# Haulbeam art assets and licences", "",
           "Generated by `art/src/assets_manifest.py` from the three family manifests. Do not edit by hand.",
           "The machine-readable copy is `art/assets.json`.", "",
           "Policy: " + doc["policy"], "",
           "%d sources, %d exported assets. %d sources need attribution." % (
               doc["counts"]["sources"], doc["counts"]["assets"], doc["counts"]["need_attribution"]), "",
           "## Attribution required (CC-BY)", "",
           "Show these lines in the game's credits screen and keep them in this repo.", ""]
    for s in doc["sources"]:
        if s["needs_attribution"]:
            out.append("- " + s["attribution_text"])
    out += ["", "## Sources", "", "| Source | Author | Licence | Used for | Where the licence was read |", "|---|---|---|---|---|"]
    for s in doc["sources"]:
        link = "[%s](%s)" % (s["pack"], s["source_url"]) if s["source_url"] else s["pack"]
        used = ", ".join(s["used_by"])
        out.append("| %s | %s | %s | %s: %s | %s |" % (link, s["author"], s["licence"], " / ".join(s["kinds"]), used,
                                                    (s["licence_evidence"] or "").replace("|", "/")))
    out += ["", "## Exported assets", "", "| Asset | Family | Built from | Licence | What was changed |", "|---|---|---|---|---|"]
    names = {s["id"]: s["pack"] for s in doc["sources"]}
    for a in doc["assets"]:
        out.append("| `%s` | %s | %s | %s | %s |" % (a["name"], a["family"], ", ".join(names[x] for x in a["sources"]),
                                                  ", ".join(a["licences"]), a["modifications"].replace("|", "/")))
    out += ["", "## Looked at and not used", "", "| Candidate | Family | Licence | Why not |", "|---|---|---|---|"]
    for r in doc["rejected"]:
        out.append("| %s | %s | %s | %s |" % (r.get("name", "").replace("|", "/"), r["family"], r.get("licence", ""),
                                             r.get("reason", "").replace("|", "/")))
    return "\n".join(out) + "\n"


def credits_md(doc):
    """CREDITS.md at the repo root: every source, CC-BY ones first with their full attribution line."""
    out = ["# Credits", "",
           "Generated by `art/src/assets_manifest.py` from `art/assets.json`. Do not edit by hand.",
           "The same list is shown in the game under Settings, Credits.", "",
           "Haulbeam's code is MIT (see `LICENSE`). The art licences are in `art/LICENSE-ART.md`.", "",
           "## Attribution required (CC BY)", ""]
    for s in doc["sources"]:
        if s["needs_attribution"]:
            out.append("- " + s["attribution_text"])
    out += ["", "## Other sources (no attribution required, credited with thanks)", ""]
    for s in doc["sources"]:
        if s["needs_attribution"]:
            continue
        link = "[%s](%s)" % (s["pack"], s["source_url"]) if s["source_url"] else s["pack"]
        out.append("- %s by %s, %s" % (link, s["author"], s["licence"]))
    return "\n".join(out) + "\n"


def credits_json(doc):
    """content/generated/credits.json: the in-game Credits page. Plain text lines, CC-BY first."""
    cc_by = [s["attribution_text"] for s in doc["sources"] if s["needs_attribution"]]
    others = ["%s by %s (%s)" % (s["pack"], s["author"], s["licence"])
              for s in doc["sources"] if not s["needs_attribution"]]
    return {
        "generatedBy": "art/src/assets_manifest.py",
        "sections": [
            {"title": "Attribution (CC BY)", "lines": cc_by},
            {"title": "Also built from (CC0 and other open licences)", "lines": others},
        ],
    }


def outputs(doc):
    """Every file this script writes, as {repo-relative path: text}."""
    return {
        "art/assets.json": json.dumps(doc, indent=1) + "\n",
        "art/ASSETS.md": md(doc),
        "CREDITS.md": credits_md(doc),
        "content/generated/credits.json": json.dumps(credits_json(doc), indent=1) + "\n",
    }


def main(argv):
    """Write the outputs, or with --check exit 1 if any committed copy differs."""
    doc = build()
    root = os.path.normpath(os.path.join(ART, ".."))
    stale = []
    for rel, text in outputs(doc).items():
        path = os.path.join(root, rel)
        if "--check" in argv:
            have = None
            if os.path.exists(path):
                with open(path, encoding="utf-8") as f:
                    have = f.read()
            if have != text:
                stale.append(rel)
            continue
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(text)
    if "--check" in argv:
        if stale:
            print("out of date (run python3 -I art/src/assets_manifest.py): " + ", ".join(stale))
            return 1
        print("assets.json, ASSETS.md, CREDITS.md and credits.json are up to date")
        return 0
    print("wrote art/assets.json, art/ASSETS.md, CREDITS.md and content/generated/credits.json: "
          "%(sources)d sources, %(assets)d assets, %(need_attribution)d need attribution" % doc["counts"])
    return 0


if __name__ == "__main__":
    import sys
    sys.exit(main(sys.argv[1:]))
