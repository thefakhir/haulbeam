"""Specs for the credits generation in art/src/assets_manifest.py (plan 1b tests: credits generation
is stable). Run: scripts/test-file.sh tests/py/test_credits.py"""
import os
import sys
import unittest

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "art", "src"))
import assets_manifest as am  # noqa: E402


class Credits(unittest.TestCase):
    def test_two_runs_give_the_same_bytes(self):
        a = am.outputs(am.build())
        b = am.outputs(am.build())
        self.assertEqual(a, b)

    def test_committed_files_are_up_to_date(self):
        self.assertEqual(am.main(["--check"]), 0)

    def test_cc_by_lines_come_first(self):
        doc = am.build()
        cj = am.credits_json(doc)
        self.assertEqual(cj["sections"][0]["title"], "Attribution (CC BY)")
        by = [s for s in doc["sources"] if s["needs_attribution"]]
        self.assertEqual(cj["sections"][0]["lines"], [s["attribution_text"] for s in by])
        md = am.credits_md(doc)
        first_by = md.index(by[0]["attribution_text"])
        self.assertLess(first_by, md.index("## Other sources"))

    def test_every_source_is_credited(self):
        doc = am.build()
        lines = [l for sec in am.credits_json(doc)["sections"] for l in sec["lines"]]
        for s in doc["sources"]:
            want = s["attribution_text"] if s["needs_attribution"] else s["pack"]
            self.assertTrue(any(want in l for l in lines), want)

    def test_every_asset_file_has_a_hash(self):
        for a in am.build()["assets"]:
            self.assertTrue(a["files"], a["name"])
            for f in a["files"]:
                self.assertRegex(f["sha256"], r"^[0-9a-f]{64}$")
                self.assertTrue(f["path"].startswith("art/out/"), f["path"])


if __name__ == "__main__":
    unittest.main()
