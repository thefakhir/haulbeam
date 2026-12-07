"""Specs for art/tools/check_licences.py (plan 1b tests). Run: scripts/test-file.sh tests/py/test_check_licences.py"""
import copy
import os
import sys
import unittest

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "art", "tools"))
import check_licences as cl  # noqa: E402

CC_BY = {"id": "byso", "licence": "CC-BY-4.0", "author": "Someone", "source_url": "https://example.org/m",
         "licence_url": "https://creativecommons.org/licenses/by/4.0/", "attribution_text": "\"M\" by Someone, CC BY 4.0"}
CC0 = {"id": "zero", "licence": "CC0-1.0", "author": "Kit", "source_url": "https://example.org/k",
       "licence_url": "https://creativecommons.org/publicdomain/zero/1.0/", "attribution_text": None}
OWN = {"id": "haulbeam-procedural", "licence": "original work (procedural, this repo)", "author": "Haulbeam",
       "source_url": None, "licence_url": None, "attribution_text": None}


def doc(*assets, sources=(CC_BY, CC0, OWN)):
    return {"sources": [copy.deepcopy(s) for s in sources], "assets": list(assets)}


def asset(path, sha, source, licence):
    return {"name": path, "files": [{"path": path, "sha256": sha}], "licences": [licence], "sources": [source]}


class CheckLicences(unittest.TestCase):
    def test_cc0_entry_passes(self):
        d = doc(asset("art/out/a.glb", "aa", "zero", "CC0-1.0"))
        self.assertEqual(cl.check(d, {"art/out/a.glb": "aa"}, {"art/out/a.glb"}), [])

    def test_original_work_passes(self):
        d = doc(asset("art/out/sky.png", "bb", "haulbeam-procedural", "original work (procedural, this repo)"))
        self.assertEqual(cl.check(d, {"art/out/sky.png": "bb"}, {"art/out/sky.png"}), [])

    def test_cc_by_with_full_record_passes(self):
        d = doc(asset("art/out/m.glb", "cc", "byso", "CC-BY-4.0"))
        self.assertEqual(cl.check(d, {"art/out/m.glb": "cc"}, {"art/out/m.glb"}), [])

    def test_cc_by_without_author_fails(self):
        src = dict(CC_BY, author="")
        d = doc(asset("art/out/m.glb", "cc", "byso", "CC-BY-4.0"), sources=(src, CC0, OWN))
        errs = cl.check(d, {"art/out/m.glb": "cc"}, {"art/out/m.glb"})
        self.assertTrue(any("lacks author" in e for e in errs), errs)

    def test_cc_by_without_attribution_text_fails(self):
        src = dict(CC_BY, attribution_text=None)
        d = doc(asset("art/out/m.glb", "cc", "byso", "CC-BY-4.0"), sources=(src, CC0, OWN))
        errs = cl.check(d, {"art/out/m.glb": "cc"}, {"art/out/m.glb"})
        self.assertTrue(any("attribution_text" in e for e in errs), errs)

    def test_cc_by_asset_without_sources_fails(self):
        a = asset("art/out/m.glb", "cc", "byso", "CC-BY-4.0")
        a["sources"] = []
        errs = cl.check(doc(a), {"art/out/m.glb": "cc"}, {"art/out/m.glb"})
        self.assertTrue(any("no linked CC-BY source" in e for e in errs), errs)

    def test_cc_by_asset_with_only_a_cc0_source_fails(self):
        d = doc(asset("art/out/m.glb", "cc", "zero", "CC-BY-4.0"))
        errs = cl.check(d, {"art/out/m.glb": "cc"}, {"art/out/m.glb"})
        self.assertTrue(any("no linked CC-BY source" in e for e in errs), errs)

    def test_nc_licence_fails(self):
        src = dict(CC0, id="nc", licence="CC-BY-NC-4.0")
        d = doc(asset("art/out/n.glb", "dd", "nc", "CC-BY-NC-4.0"), sources=(src,))
        errs = cl.check(d, {"art/out/n.glb": "dd"}, {"art/out/n.glb"})
        self.assertTrue(any("CC-BY-NC-4.0" in e for e in errs), errs)

    def test_unknown_licence_fails(self):
        src = dict(CC0, id="huh", licence="unknown")
        d = doc(asset("art/out/u.glb", "ee", "huh", "unknown"), sources=(src,))
        self.assertTrue(cl.check(d, {"art/out/u.glb": "ee"}, set()))

    def test_file_without_entry_fails(self):
        d = doc(asset("art/out/a.glb", "aa", "zero", "CC0-1.0"))
        errs = cl.check(d, {"art/out/a.glb": "aa", "art/out/stray.png": "ff"}, set())
        self.assertEqual(errs, ["art/out/stray.png: no entry in art/assets.json"])

    def test_changed_hash_fails(self):
        d = doc(asset("art/out/a.glb", "aa", "zero", "CC0-1.0"))
        errs = cl.check(d, {"art/out/a.glb": "changed"}, set())
        self.assertTrue(any("sha256 differs" in e for e in errs), errs)

    def test_ofl_allowed_locally_but_not_uploaded(self):
        src = dict(CC0, id="font", licence="OFL-1.1")
        d = doc(asset("art/tools/fonts/f.ttf", "ab", "font", "OFL-1.1"), sources=(src,))
        self.assertEqual(cl.check(d, {"art/tools/fonts/f.ttf": "ab"}, set()), [])
        errs = cl.check(d, {"art/tools/fonts/f.ttf": "ab"}, {"art/tools/fonts/f.ttf"})
        self.assertTrue(any("uploaded to Roblox" in e for e in errs), errs)

    def test_brace_expansion_matches_asphalt_globs(self):
        self.assertEqual(cl.expand_braces("art/out/{a/b.glb,c.png}"), ["art/out/a/b.glb", "art/out/c.png"])

    def test_committed_art_passes(self):
        """The real repo: every uploaded and art/out file has a matching, allowed entry."""
        self.assertEqual(cl.main(), 0)


if __name__ == "__main__":
    unittest.main()
