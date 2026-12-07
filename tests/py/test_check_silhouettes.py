"""Specs for art/tools/check_silhouettes.py (the silhouette lint step of scripts/check.sh).
Run: scripts/test-file.sh tests/py/test_check_silhouettes.py"""
import os
import sys
import unittest

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "art", "tools"))
import check_silhouettes as cs  # noqa: E402

N = cs.SIZE * cs.SIZE


def square(x0, y0, x1, y1):
    """A filled rectangle as 64 x 64 bits."""
    return [1 if x0 <= i % cs.SIZE < x1 and y0 <= i // cs.SIZE < y1 else 0 for i in range(N)]


def entry(family, sha, sil, side=None):
    return {"family": family, "glbSha256": sha, "sil": cs.pack(sil), "side": cs.pack(side or sil)}


BIG = square(0, 0, 64, 64)
LEFT = square(0, 0, 20, 64)
RIGHT = square(44, 0, 64, 64)


class Silhouettes(unittest.TestCase):
    def test_pack_round_trips(self):
        for bits in (BIG, LEFT, square(3, 5, 7, 60)):
            self.assertEqual(cs.unpack(cs.pack(bits)), bits)

    def test_distinct_shapes_across_families_pass(self):
        log = {"a": {"family": "f1"}, "b": {"family": "f2"}}
        data = {"models": {"a": entry("f1", "s1", LEFT), "b": entry("f2", "s2", RIGHT)}}
        errors, notes = cs.check(log, data, {"a": "s1", "b": "s2"})
        self.assertEqual(errors, [])
        self.assertEqual(len(notes), 2)

    def test_same_shape_across_families_fails(self):
        log = {"a": {"family": "f1"}, "b": {"family": "f2"}}
        data = {"models": {"a": entry("f1", "s1", BIG), "b": entry("f2", "s2", BIG)}}
        errors, _ = cs.check(log, data, {"a": "s1", "b": "s2"})
        self.assertEqual(len(errors), 2)  # front and side
        self.assertIn("IoU 1.000", errors[0])

    def test_same_shape_within_a_family_is_left_to_the_counted_feature_rule(self):
        log = {"a": {"family": "f1"}, "b": {"family": "f1"}}
        data = {"models": {"a": entry("f1", "s1", BIG), "b": entry("f1", "s2", BIG)}}
        self.assertEqual(cs.check(log, data, {"a": "s1", "b": "s2"})[0], [])

    def test_a_missing_silhouette_fails(self):
        log = {"a": {"family": "f1"}}
        errors, _ = cs.check(log, {"models": {}}, {"a": "s1"})
        self.assertEqual(len(errors), 1)
        self.assertIn("no silhouette", errors[0])

    def test_a_stale_silhouette_fails(self):
        log = {"a": {"family": "f1"}}
        errors, _ = cs.check(log, {"models": {"a": entry("f1", "old", BIG)}}, {"a": "new"})
        self.assertEqual(len(errors), 1)
        self.assertIn("stale", errors[0])

    def test_the_committed_silhouettes_pass(self):
        log = cs.load_log()
        import json
        with open(cs.DATA) as f:
            data = json.load(f)
        self.assertEqual(cs.check(log, data, cs.current_shas(log))[0], [])


if __name__ == "__main__":
    unittest.main()
