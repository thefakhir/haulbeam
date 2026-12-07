#!/usr/bin/env python3
"""Write art/vendor.lock.json from the vendor packs on this machine (plan 3.5).

  python3 -I art/tools/vendor_lock.py

art/vendor/ is git-ignored (about 650 MB). The lock records, per pack:
  - each downloaded file at the pack root (zip or glb): name, size, sha256;
  - the folder the archives are unpacked into ("extracted" or "x"), if any;
  - where to get it: download_url when a direct download is recorded, else only the page;
  - every vendor file the restyle used, by sha256 (taken from the family manifests and the
    restyle scripts), so fetch_vendor.py can prove a re-fetched pack is the same.
Run it only after a deliberate change to the packs. A URL that was never recorded stays empty:
fetch_vendor.py then asks for the pack to be fetched by hand into the same layout.
Standard library only.
"""
import hashlib
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, ".."))
VENDOR = os.path.join(ART, "vendor")
LOCK = os.path.join(ART, "vendor.lock.json")

# Direct downloads that were actually used. ambientCG URLs come from the environment manifest;
# KayKit was downloaded as GitHub's archive of the main branch (a moving target, so the per-file
# sha256 below is the pin).
KNOWN_DOWNLOADS = {
    "KayKit-Space-Base-Bits-1.0-main.zip":
        "https://github.com/KayKit-Game-Assets/KayKit-Space-Base-Bits-1.0/archive/refs/heads/main.zip",
}
VENDOR_REF = re.compile(r"(?:art/)?vendor/([a-z0-9-]+)/([^\"'\n]+?)(?=[\"'\n])")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def referenced_files():
    """{pack: set(relative paths)} for every vendor file named in manifests and restyle scripts."""
    refs = {}
    roots = [os.path.join(ART, "out"), os.path.join(ART, "src")]
    for root in roots:
        for base, _, names in os.walk(root):
            for n in names:
                if not n.endswith((".json", ".py")):
                    continue
                text = open(os.path.join(base, n), encoding="utf-8", errors="replace").read()
                for pack, rel in VENDOR_REF.findall(text):
                    refs.setdefault(pack, set()).add(rel)
    return refs


def download_urls():
    urls = {}
    man = os.path.join(ART, "out", "environment", "manifest.json")
    text = open(man, encoding="utf-8").read()
    for url in re.findall(r'"download_url": *"([^"]+)"', text):
        urls[url.rsplit("=", 1)[-1]] = url
    urls.update(KNOWN_DOWNLOADS)
    return urls


def main():
    if not os.path.isdir(VENDOR):
        print("art/vendor/ is missing; nothing to lock. Fetch the packs first (fetch_vendor.py).")
        return 1
    assets = json.load(open(os.path.join(ART, "assets.json"), encoding="utf-8"))
    pages = {s["id"]: s.get("source_url") for s in assets["sources"]}
    refs = referenced_files()
    urls = download_urls()
    packs = []
    for pack in sorted(os.listdir(VENDOR)):
        pdir = os.path.join(VENDOR, pack)
        if not os.path.isdir(pdir):
            continue
        downloads = []
        for n in sorted(os.listdir(pdir)):
            p = os.path.join(pdir, n)
            if os.path.isfile(p) and n.lower().endswith((".zip", ".glb", ".gltf")):
                downloads.append({"file": n, "size": os.path.getsize(p), "sha256": sha256(p),
                                  "download_url": urls.get(n, "")})
        extract = next((d for d in ("extracted", "x") if os.path.isdir(os.path.join(pdir, d))), None)
        used = []
        for rel in sorted(refs.get(pack, ())):
            p = os.path.join(pdir, rel)
            if os.path.isfile(p):
                used.append({"path": rel, "sha256": sha256(p)})
        packs.append({"id": pack, "page": pages.get(pack) or "", "downloads": downloads,
                      "extract_to": extract, "used_files": used})
    doc = {"generated_by": "art/tools/vendor_lock.py",
           "note": "Pins every vendor pack by sha256. An empty download_url means no direct link was recorded: "
                   "fetch the file by hand from the page into art/vendor/<id>/ and run fetch_vendor.py to check it.",
           "packs": packs}
    with open(LOCK, "w", encoding="utf-8") as f:
        json.dump(doc, f, indent=1)
        f.write("\n")
    n_used = sum(len(p["used_files"]) for p in packs)
    print("wrote art/vendor.lock.json: %d packs, %d used files pinned" % (len(packs), n_used))
    return 0


if __name__ == "__main__":
    sys.exit(main())
