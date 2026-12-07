"""Specs for tools/py/econ_weekly.py: audit reports in, a weekly aggregate data file out.
Run: scripts/test-file.sh tests/py/test_econ_weekly.py"""
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools", "py"))
import econ_weekly as ew  # noqa: E402


def report(gini=0.5, p50=100, large=0, target="TEST"):
    dist = {"count": 3, "min": 0, "max": 900, "mean": 333.33, "p10": 0, "p25": 0, "p50": p50, "p75": 900,
            "p90": 900, "p99": 900, "buckets": {"0": 1, "100-999": 2}}
    return {
        "reportVersion": 1, "generatedAt": "x", "target": target, "universeId": 1, "store": "Profiles_v1",
        "listed": 3, "listComplete": True, "sampled": 3, "parsed": 3, "skipped": {}, "schemas": {"1": 3},
        "invariants": {"scrapViolations": large, "botViolations": 0, "small": 0, "large": large,
                       "violations": [{"key": "P_123456", "scrapDelta": 5000, "botDelta": 0, "kind": "large"}] * large},
        "drift": {"profiles": 0, "total": 0, "maxAbs": 0}, "frozen": 0, "inSession": 0,
        "scrap": {"distribution": dist, "gini": gini, "total": 1000},
        "bots": {"distribution": dist},
    }


class EconWeekly(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.reports = Path(self.tmp.name) / "audit"
        self.out = Path(self.tmp.name) / "weekly"
        self.reports.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, stamp, r):
        (self.reports / f"{stamp}-{r['target']}.json").write_text(json.dumps(r))

    def run_main(self, *args):
        buf = io.StringIO()
        with redirect_stdout(buf):
            code = ew.main(["--reports", str(self.reports), "--out", str(self.out), *args])
        return code, buf.getvalue()

    def test_first_week_is_a_baseline_without_keys(self):
        self.put("20261207T010000Z", report(large=1))
        code, out = self.run_main()
        self.assertEqual(code, 0)
        path = self.out / "test-2026-W50.json"
        text = path.read_text()
        self.assertNotIn("P_123456", text)
        self.assertNotIn("violations\"", text)
        doc = json.loads(text)
        self.assertIsNone(doc["previous"])
        self.assertEqual(doc["signals"]["largeViolationsThisWeek"], 1)
        self.assertEqual(doc["days"][0]["corruptProfiles"], 0)
        self.assertIn("baseline", " ".join(doc["signals"]["actions"]))
        self.assertIn("investigate", out)

    def test_corrupt_profiles_count_as_large_without_their_keys(self):
        r = report(large=1)
        r["invariants"]["violations"] = []
        r["invariants"]["corrupt"] = 1
        r["invariants"]["corruptProfiles"] = [{"key": "P_777777", "reason": "bad_scrap"}]
        self.put("20261207T010000Z", r)
        code, _ = self.run_main()
        self.assertEqual(code, 0)
        text = (self.out / "test-2026-W50.json").read_text()
        self.assertNotIn("P_777777", text)
        doc = json.loads(text)
        self.assertEqual(doc["signals"]["largeViolationsThisWeek"], 1)
        self.assertEqual(doc["days"][0]["corruptProfiles"], 1)
        self.assertEqual(doc["latest"]["invariants"]["corrupt"], 1)

    def test_latest_report_of_the_week_is_the_snapshot(self):
        self.put("20261207T010000Z", report(gini=0.4))
        self.put("20261209T010000Z", report(gini=0.45))
        self.put("20261214T010000Z", report(gini=0.9))  # next week
        self.put("20261208T010000Z", report(gini=0.1, target="PROD"))
        code, _ = self.run_main("--week", "2026-W50")
        self.assertEqual(code, 0)
        doc = json.loads((self.out / "test-2026-W50.json").read_text())
        self.assertEqual(doc["reports"], 2)
        self.assertEqual(doc["latest"]["scrap"]["gini"], 0.45)
        self.assertEqual([d["date"] for d in doc["days"]], ["2026-12-07", "2026-12-09"])

    def test_signals_compare_with_last_week(self):
        self.put("20261207T010000Z", report(gini=0.40, p50=100))
        self.assertEqual(self.run_main()[0], 0)
        self.put("20261214T010000Z", report(gini=0.45, p50=400))
        code, out = self.run_main()
        self.assertEqual(code, 0)
        doc = json.loads((self.out / "test-2026-W51.json").read_text())
        s = doc["signals"]
        self.assertTrue(s["giniRising"])
        self.assertEqual(s["medianGrowth"], 4.0)
        self.assertTrue(s["medianGrowthOver3x"])
        self.assertEqual(doc["previous"]["week"], "2026-W50")
        self.assertIn("raise sinks", out)

    def test_small_changes_raise_no_signal(self):
        self.put("20261207T010000Z", report(gini=0.40, p50=100))
        self.run_main()
        self.put("20261214T010000Z", report(gini=0.405, p50=250))
        self.run_main()
        s = json.loads((self.out / "test-2026-W51.json").read_text())["signals"]
        self.assertFalse(s["giniRising"])
        self.assertFalse(s["medianGrowthOver3x"])
        self.assertEqual(s["actions"], [])

    def test_zero_median_last_week_gives_no_growth_ratio(self):
        self.put("20261207T010000Z", report(p50=0))
        self.run_main()
        self.put("20261214T010000Z", report(p50=50))
        self.run_main()
        s = json.loads((self.out / "test-2026-W51.json").read_text())["signals"]
        self.assertIsNone(s["medianGrowth"])
        self.assertFalse(s["medianGrowthOver3x"])

    def test_no_reports_fails_clearly(self):
        code, _ = self.run_main()
        self.assertEqual(code, 1)

    def test_analytics_aggregates_are_kept(self):
        self.put("20261207T010000Z", report())
        agg = Path(self.tmp.name) / "agg.json"
        agg.write_text(json.dumps({"sources": {"tow_income": 1000}, "sinks": {"upgrade": 400}}))
        self.run_main("--analytics", str(agg))
        doc = json.loads((self.out / "test-2026-W50.json").read_text())
        self.assertEqual(doc["analytics"]["sinks"]["upgrade"], 400)

    def test_ignores_files_that_are_not_reports(self):
        self.put("20261207T010000Z", report())
        (self.reports / "notes.json").write_text("{}")
        (self.reports / "offline").mkdir()
        self.assertEqual(self.run_main()[0], 0)


if __name__ == "__main__":
    unittest.main()
