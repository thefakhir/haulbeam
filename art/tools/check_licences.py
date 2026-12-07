#!/usr/bin/env python3
"""Licence check for shipped art (plan 3.5). A step of scripts/check.sh; needs no keys.

  python3 -I art/tools/check_licences.py

Fails (exit 1) if any file that asphalt would upload (the inputs in asphalt.toml), or any other
file in art/out/ (the .json build logs and manifests excepted):
  - has no entry in art/assets.json, or its sha256 differs from the entry;
  - has a licence outside the allow-list: CC0-1.0, CC-BY-3.0, CC-BY-4.0 and
    "original work (procedural, this repo)". MIT and OFL-1.1 are allowed only for files that
    are never uploaded to Roblox;
  - is CC-BY and its source lacks the author, source URL, licence URL or attribution text, or
    is licensed CC-BY with no linked CC-BY source at all (no sources, or only CC0 ones).
NC, ND, SA, personal-use, editorial and unknown licences fail.

Standard library only. The rules live in check(), which the spec in tests/py imports.
"""
import fnmatch
import hashlib
import json
import os
import re
import sys
import tomllib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, "..", ".."))

UPLOAD_OK = {"CC0-1.0", "CC-BY-3.0", "CC-BY-4.0", "original work (procedural, this repo)"}
LOCAL_ONLY_OK = {"MIT", "OFL-1.1"}
CC_BY_FIELDS = ("author", "source_url", "licence_url", "attribution_text")


def is_cc_by(licence):
    return licence in ("CC-BY-3.0", "CC-BY-4.0")


def check(doc, files, uploaded):
    """Return a list of error strings.

    doc       the parsed art/assets.json
    files     {repo-relative path: sha256} for every file to check
    uploaded  set of repo-relative paths that asphalt would upload
    """
    errors = []
    sources = {s["id"]: s for s in doc.get("sources", [])}
    entries = {}
    for asset in doc.get("assets", []):
        for f in asset.get("files", []):
            entries[f["path"]] = (asset, f.get("sha256"))

    for path in sorted(files):
        if path not in entries:
            errors.append("%s: no entry in art/assets.json" % path)
            continue
        asset, want = entries[path]
        if want != files[path]:
            errors.append("%s: sha256 differs from art/assets.json (run art/src/assets_manifest.py)" % path)
        licences = set(asset.get("licences", []))
        own_cc_by = any(is_cc_by(lic) for lic in licences)
        credited = False  # a linked CC-BY source with every attribution field filled in
        for sid in asset.get("sources", []):
            src = sources.get(sid)
            if src is None:
                errors.append("%s: source %s is not listed in art/assets.json" % (path, sid))
                continue
            licences.add(src.get("licence", ""))
            if is_cc_by(src.get("licence", "")):
                missing = [k for k in CC_BY_FIELDS if not src.get(k)]
                if missing:
                    errors.append("%s: CC-BY source %s lacks %s" % (path, sid, ", ".join(missing)))
                else:
                    credited = True
        # An asset that says it is CC-BY must name the CC-BY source it is credited to, or it
        # would ship without attribution (CREDITS.md is built from the sources).
        if own_cc_by and not credited:
            errors.append("%s: licensed CC-BY but has no linked CC-BY source with %s" % (path, ", ".join(CC_BY_FIELDS)))
        if not licences:
            errors.append("%s: no licence recorded" % path)
        allowed = UPLOAD_OK if path in uploaded else UPLOAD_OK | LOCAL_ONLY_OK
        for lic in sorted(licences):
            if lic not in allowed:
                where = "uploaded to Roblox" if path in uploaded and lic in LOCAL_ONLY_OK else "allowed"
                errors.append("%s: licence %r is not %s" % (path, lic, where))
    return errors


def expand_braces(pattern):
    """'a/{b,c}.glb' -> ['a/b.glb', 'a/c.glb'] (nested braces supported)."""
    m = re.search(r"\{([^{}]*)\}", pattern)
    if not m:
        return [pattern]
    out = []
    for alt in m.group(1).split(","):
        out.extend(expand_braces(pattern[:m.start()] + alt + pattern[m.end():]))
    return out


def asphalt_inputs(root):
    """Repo-relative paths that asphalt.toml's inputs match."""
    path = os.path.join(root, "asphalt.toml")
    if not os.path.exists(path):
        return set()
    with open(path, "rb") as f:
        cfg = tomllib.load(f)
    every = []
    for base, _, names in os.walk(os.path.join(root, "art")):
        for n in names:
            every.append(os.path.relpath(os.path.join(base, n), root).replace(os.sep, "/"))
    hits = set()
    for spec in cfg.get("inputs", {}).values():
        for pat in expand_braces(spec["path"]):
            hits.update(p for p in every if fnmatch.fnmatchcase(p, pat))
    return hits


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def main():
    doc = json.load(open(os.path.join(ROOT, "art", "assets.json"), encoding="utf-8"))
    uploaded = asphalt_inputs(ROOT)
    paths = set(uploaded)
    for base, _, names in os.walk(os.path.join(ROOT, "art", "out")):
        for n in names:
            if not n.endswith(".json"):
                paths.add(os.path.relpath(os.path.join(base, n), ROOT).replace(os.sep, "/"))
    files = {p: sha256(os.path.join(ROOT, p)) for p in paths}
    errors = check(doc, files, uploaded)
    for e in errors:
        print("FAIL " + e)
    print("licence check: %d files (%d uploaded by asphalt), %d problems" % (len(files), len(uploaded), len(errors)))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
