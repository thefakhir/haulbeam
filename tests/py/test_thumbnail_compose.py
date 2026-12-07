"""Specs for tools/py/thumbnail_compose.py: output sizes, the text layer's place, and the bible 8
readability checks at 480x270 (wordmark contrast and the three value groups).
Run: scripts/test-file.sh tests/py/test_thumbnail_compose.py

The frames here are drawn with Pillow, so no Blender render is needed."""
import os
import sys
import unittest

from PIL import Image, ImageDraw

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools", "py"))
import thumbnail_compose as tc  # noqa: E402

W, H = tc.THUMB
EMITTER, LOCK = (0.28, 0.62), (0.62, 0.40)
BEAM_PATH = [(EMITTER[0] + (LOCK[0] - EMITTER[0]) * i / 10, EMITTER[1] + (LOCK[1] - EMITTER[1]) * i / 10) for i in range(1, 10)]
PROBE = {
    "points": {"emitter": list(EMITTER), "lock": list(LOCK)},
    "beamPath": BEAM_PATH,
    "boxes": {"avatar": [0.08, 0.55, 0.24, 0.98], "strider": [0.52, 0.05, 0.78, 0.86]},
}


def hero_like(size=(W, H)):
    """Three value groups: dark space, two mid-tone figures and one bright beam."""
    w, h = size
    img = Image.new("RGB", size, (12, 8, 30))
    d = ImageDraw.Draw(img)
    d.rectangle((0.08 * w, 0.55 * h, 0.24 * w, 0.98 * h), fill=(120, 126, 150))     # avatar
    d.rectangle((0.52 * w, 0.05 * h, 0.78 * w, 0.86 * h), fill=(170, 130, 40))      # strider
    d.line((EMITTER[0] * w, EMITTER[1] * h, LOCK[0] * w, LOCK[1] * h), fill=(200, 255, 255), width=int(0.03 * h))
    return img


class ComposeSizes(unittest.TestCase):
    def test_thumbnail_is_1920_by_1080(self):
        img, mask, boxes = tc.compose(hero_like())
        self.assertEqual(img.size, (1920, 1080))
        self.assertEqual(mask.size, (1920, 1080))

    def test_any_frame_shape_is_fitted_to_1920_by_1080(self):
        for size in ((960, 540), (1366, 768), (1000, 1000), (2560, 1080)):
            img, _, _ = tc.compose(Image.new("RGB", size, (10, 10, 10)), use_bloom=False)
            self.assertEqual(img.size, (1920, 1080), size)

    def test_icon_is_512_square(self):
        render = Image.new("RGB", (1024, 1024), (52, 24, 107))
        self.assertEqual(tc.make_icon(render).size, (512, 512))
        self.assertEqual(tc.make_icon(render, (0.9, 0.1)).size, (512, 512))

    def test_icon_has_no_text_layer(self):
        render = Image.new("RGB", (1024, 1024), (52, 24, 107))
        icon = tc.make_icon(render)
        self.assertEqual(icon.getextrema(), ((52, 52), (24, 24), (107, 107)))


class TextLayer(unittest.TestCase):
    def test_text_stays_out_of_the_central_60_percent(self):
        _, _, boxes = tc.text_layer((W, H))
        self.assertEqual(set(boxes), {"wordmark", "ribbon", "badge"})
        self.assertEqual(tc.text_clear_of_centre(boxes, (W, H)), [])

    def test_wordmark_is_bottom_left_and_badge_top_right(self):
        _, _, boxes = tc.text_layer((W, H))
        self.assertLess(boxes["wordmark"][0], W * 0.1)
        self.assertGreater(boxes["wordmark"][3], H * 0.9)
        self.assertLess(boxes["ribbon"][3], boxes["wordmark"][1] + 2)
        self.assertGreater(boxes["badge"][0], W * 0.85)
        self.assertLess(boxes["badge"][1], H * 0.1)
        self.assertEqual(boxes["badge"][2] - boxes["badge"][0], 160)

    def test_wordmark_is_96_px_type_at_1080p(self):
        _, mask, boxes = tc.text_layer((W, H))
        cap = boxes["wordmark"][3] - boxes["wordmark"][1]
        # Michroma's cap height is about 0.7 of the em; 96 px type gives caps of about 67 px.
        self.assertTrue(55 <= cap <= 80, cap)

    def test_a_box_in_the_centre_is_reported(self):
        self.assertEqual(tc.text_clear_of_centre({"x": (900, 500, 1000, 560)}, (W, H)), ["x"])


class Readability(unittest.TestCase):
    def test_hero_like_frame_passes_every_check(self):
        img, mask, boxes = tc.compose(hero_like())
        report, problems = tc.check_thumbnail(img, mask, boxes, PROBE)
        self.assertEqual(problems, [])
        self.assertGreaterEqual(report["wordmarkContrast"], 4.5)

    def test_wordmark_on_a_bright_background_fails_contrast(self):
        frame = hero_like()
        ImageDraw.Draw(frame).rectangle((0, 0.75 * H, 0.5 * W, H), fill=(235, 250, 255))
        img, mask, boxes = tc.compose(frame, use_bloom=False)
        ratio, n = tc.wordmark_contrast(img, mask, boxes["wordmark"])
        self.assertGreater(n, 0)
        self.assertLess(ratio, 4.5)
        _, problems = tc.check_thumbnail(img, mask, boxes, PROBE)
        self.assertTrue(any("wordmark contrast" in p for p in problems), problems)

    def test_flat_mid_grey_frame_fails_the_value_groups(self):
        flat = Image.new("RGB", (W, H), (110, 110, 110))
        groups = tc.value_groups(flat, BEAM_PATH)
        self.assertNotEqual(groups["problems"], [])

    def test_frame_with_no_bright_beam_fails(self):
        frame = Image.new("RGB", (W, H), (12, 8, 30))
        d = ImageDraw.Draw(frame)
        d.rectangle((0.08 * W, 0.55 * H, 0.24 * W, 0.98 * H), fill=(120, 126, 150))
        d.rectangle((0.52 * W, 0.05 * H, 0.78 * W, 0.86 * H), fill=(110, 90, 40))
        groups = tc.value_groups(frame, BEAM_PATH)
        self.assertTrue(any("beam" in p or "bright" in p for p in groups["problems"]), groups)

    def test_three_groups_are_found_in_the_hero_like_frame(self):
        groups = tc.value_groups(hero_like(), BEAM_PATH)
        self.assertEqual(groups["problems"], [])
        dark, mid, bright = groups["centres"]
        self.assertLess(dark, mid)
        self.assertLess(mid, bright)

    def test_a_tiny_strider_is_not_recognisable(self):
        probe = dict(PROBE, boxes={"avatar": PROBE["boxes"]["avatar"], "strider": [0.6, 0.4, 0.62, 0.45]})
        img, mask, boxes = tc.compose(hero_like())
        _, problems = tc.check_thumbnail(img, mask, boxes, probe)
        self.assertTrue(any("strider" in p for p in problems), problems)

    def test_wcag_contrast_reference_values(self):
        self.assertAlmostEqual(tc.contrast_ratio(tc.rel_luminance((255, 255, 255)), tc.rel_luminance((0, 0, 0))), 21.0, places=2)
        self.assertAlmostEqual(tc.contrast_ratio(tc.rel_luminance((118, 118, 118)), tc.rel_luminance((255, 255, 255))), 4.54, places=2)


class Fallback(unittest.TestCase):
    def test_beam_path_falls_back_to_the_straight_line(self):
        path = tc.beam_path({"points": {"emitter": [0.2, 0.6], "lock": [0.6, 0.4]}})
        self.assertEqual(len(path), 9)
        self.assertAlmostEqual(path[4][0], 0.4)
        self.assertIsNone(tc.beam_path({}))


if __name__ == "__main__":
    unittest.main()
