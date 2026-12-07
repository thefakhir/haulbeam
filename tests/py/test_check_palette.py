"""Specs for the per-model rules in art/tools/check_palette.py (bible 2.6).
Run: scripts/test-file.sh tests/py/test_check_palette.py"""
import copy
import json
import os
import sys
import unittest

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "art", "tools"))
import check_palette as cp  # noqa: E402

BEAM = "#3FF0FF"
# Two near-misses against the beam, found by search: delta E 20.018 and 19.999. A checker that
# rounded before comparing would pass both or fail both.
JUST_ABOVE = "#06E1CF"
JUST_BELOW = "#08E1CF"


def palette(models, family="testers", base=("#C8612E", "#2FB8A6"), characters=None):
    return {
        "beam": {"main": BEAM},
        "families": {family: {"primary": base[0], "secondary": base[1], "models": copy.deepcopy(models)}},
        "characters": characters or {},
    }


def statuses(p, waivers=None):
    return [(s, m) for s, m in cp.model_checks(p, waivers if waivers is not None else {})]


def failed(p, waivers=None):
    return [m for s, m in statuses(p, waivers) if s == "FAIL"]


class PerModelRules(unittest.TestCase):
    def test_the_committed_palette_passes(self):
        with open(os.path.join(ROOT, "art", "design", "palette.json")) as f:
            p = json.load(f)
        self.assertEqual([m for s, m in cp.model_checks(p) if s == "FAIL"], [])

    def test_beam_distance_uses_unrounded_delta_e(self):
        self.assertGreater(cp.de(JUST_ABOVE, BEAM), 20)
        self.assertLess(cp.de(JUST_BELOW, BEAM), 20)
        # Same hue family as the beam on purpose; only the beam rule is asserted here.
        above = [m for m in failed(palette({"a": {"primary": "#C8612E", "secondary": JUST_ABOVE}})) if "beam" in m]
        below = [m for m in failed(palette({"a": {"primary": "#C8612E", "secondary": JUST_BELOW}})) if "beam" in m]
        self.assertEqual(above, [])
        self.assertEqual(len(below), 1)
        self.assertIn("secondary", below[0])

    def test_secondary_near_the_beam_fails_even_when_the_primary_is_far(self):
        msgs = failed(palette({"a": {"primary": "#C8612E", "secondary": BEAM}}, base=("#C8612E", BEAM)))
        self.assertTrue(any("beam" in m and "secondary" in m for m in msgs))

    def test_hue_and_lightness_moves_are_limited(self):
        ok = failed(palette({"a": {"primary": "#C8612E", "secondary": "#2FB8A6"}}))
        self.assertEqual(ok, [])
        far_hue = failed(palette({"a": {"primary": "#C83A6E", "secondary": "#2FB8A6"}}))
        self.assertTrue(any("primary" in m and "hue" in m for m in far_hue))
        too_dark = failed(palette({"a": {"primary": "#4A1A08", "secondary": "#2FB8A6"}}))
        self.assertTrue(any("primary" in m and "Lab L" in m and "from the family" in m for m in too_dark))

    def test_orbiter_secondary_gets_the_wider_lightness_limit(self):
        # Lab L about -25 from the family white: over 18, under 30.
        models = {"a": {"primary": "#58C7F2", "secondary": "#B4B8BD"}}
        self.assertEqual(failed(palette(models, family="orbiters", base=("#58C7F2", "#F1F5FA"))), [])
        self.assertTrue(failed(palette(models, family="scuttlers", base=("#58C7F2", "#F1F5FA"))))

    def test_fixed_secondary_is_only_for_orbiter_shard(self):
        lilac = {"primary": "#58C7F2", "secondary": "#E9D5FD", "fixedSecondary": True}
        self.assertEqual(failed(palette({"shard": lilac}, family="orbiters", base=("#58C7F2", "#F1F5FA"))), [])
        msgs = failed(palette({"lens": lilac}, family="orbiters", base=("#58C7F2", "#F1F5FA")))
        self.assertTrue(any("fixedSecondary" in m for m in msgs))

    def test_lightness_band_covers_models_and_characters(self):
        below_floor = "#101218"
        msgs = failed(palette({}, characters={"c": {"primary": "#FF6B2C", "secondary": below_floor}}))
        self.assertTrue(any("character c secondary" in m for m in msgs))
        self.assertEqual(failed(palette({}, characters={"c": {"primary": "#FF6B2C", "secondary": "#1F2A5C"}})), [])

    def test_siblings_pass_on_primary_or_secondary(self):
        close = {"primary": "#C8612E", "secondary": "#2FB8A6"}
        twin = failed(palette({"a": close, "b": dict(close)}))
        self.assertTrue(any("siblings" in m for m in twin))
        other_secondary = failed(palette({"a": close, "b": {"primary": "#C8612E", "secondary": "#1A6F62"}}))
        self.assertFalse(any("siblings" in m for m in other_secondary))

    def test_a_waiver_turns_only_its_own_failure_into_waived(self):
        p = palette({"a": {"primary": "#C83A6E", "secondary": "#2FB8A6"}})
        waived = statuses(p, {("testers", "a", "primary", "hue"): "test"})
        self.assertTrue(any(s == "WAIVED" for s, _ in waived))
        self.assertFalse(any(s == "FAIL" and "hue" in m for s, m in waived))
        other = statuses(p, {("testers", "a", "secondary", "hue"): "test"})
        self.assertTrue(any(s == "FAIL" and "hue" in m for s, m in other))


if __name__ == "__main__":
    unittest.main()
