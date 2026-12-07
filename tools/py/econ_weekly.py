#!/usr/bin/env python3
"""Weekly economy data file from the nightly audit reports (scripts/audit.sh).

Reads the audit reports of one ISO week from build/audit/ (git-ignored) and writes one small JSON
file with aggregates only: no profile keys, no user ids. The operator commits that file on a
branch and opens a data PR; any change to content/economy.json5 that the signals call for is made
by hand in the same PR.

Usage (from the repo root; standard library only):
  python3 -I tools/py/econ_weekly.py [--target TEST|PROD] [--week YYYY-Www] [--reports DIR]
                                     [--out DIR] [--analytics FILE] [--stdout]

  --target     which experience's reports to read (default TEST)
  --week       ISO week (default: the week of the newest report for the target)
  --reports    folder of audit reports (default build/audit)
  --out        folder for the data file (default docs/economy/weekly); the file is
               <target>-<YYYY-Www>.json, and last week's file there is the comparison point
  --analytics  optional JSON object of Analytics Query API aggregates for the week (economy
               sources and sinks), stored as given. Fetching them is not wired yet.
  --stdout     print the file instead of writing it

Signals (plan metrics): the Scrap Gini rising week on week, or the median balance growing more
than 3x in a week, means "add or raise sinks"; any large ledger violation means investigate.
"""

import argparse
import datetime as dt
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REPORT_NAME = re.compile(r"^(\d{8}T\d{6}Z)-(TEST|PROD)\.json$")
WEEK = re.compile(r"^(\d{4})-W(\d{2})$")
# A rise smaller than this is treated as noise from sampling.
GINI_RISE = 0.01
MEDIAN_GROWTH_LIMIT = 3.0
FILE_VERSION = 1


def iso_week(when: dt.datetime) -> str:
    year, week, _ = when.isocalendar()
    return f"{year}-W{week:02d}"


def report_time(name: str) -> dt.datetime:
    m = REPORT_NAME.match(name)
    if not m:
        raise ValueError(name)
    return dt.datetime.strptime(m.group(1), "%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc)


def load_reports(folder: Path, target: str) -> list:
    """(time, report) pairs for the target, oldest first."""
    out = []
    if not folder.is_dir():
        return out
    for path in sorted(folder.iterdir()):
        m = REPORT_NAME.match(path.name)
        if not m or m.group(2) != target:
            continue
        report = json.loads(path.read_text(encoding="utf-8"))
        if report.get("reportVersion") != 1 or report.get("target") != target:
            continue
        out.append((report_time(path.name), report))
    out.sort(key=lambda pair: pair[0])
    return out


def day_row(when: dt.datetime, r: dict) -> dict:
    inv = r["invariants"]
    d = r["scrap"]["distribution"]
    return {
        "date": when.strftime("%Y-%m-%d"),
        "listed": r["listed"],
        "sampled": r["sampled"],
        "parsed": r["parsed"],
        "scrapGini": r["scrap"]["gini"],
        "scrapP50": d["p50"],
        "scrapMean": d["mean"],
        "scrapViolations": inv["scrapViolations"],
        "botViolations": inv["botViolations"],
        "largeViolations": inv["large"],
        # Profiles whose books cannot be read; already counted in "large". Older reports lack it.
        "corruptProfiles": inv.get("corrupt", 0),
        "driftProfiles": r["drift"]["profiles"],
        "frozen": r["frozen"],
    }


def snapshot(r: dict) -> dict:
    """The aggregates of one report, with every key-bearing field left out."""
    inv = r["invariants"]
    return {
        "generatedAt": r["generatedAt"],
        "listed": r["listed"],
        "listComplete": r["listComplete"],
        "sampled": r["sampled"],
        "parsed": r["parsed"],
        "skipped": r["skipped"],
        "schemas": r["schemas"],
        "invariants": {**{k: inv[k] for k in ("scrapViolations", "botViolations", "small", "large")},
                       "corrupt": inv.get("corrupt", 0)},
        "drift": r["drift"],
        "frozen": r["frozen"],
        "scrap": r["scrap"],
        "botsPerProfile": r["bots"]["distribution"],
    }


def signals(latest: dict, week_rows: list, previous) -> dict:
    gini = latest["scrap"]["gini"]
    p50 = latest["scrap"]["distribution"]["p50"]
    prev_gini = previous["latest"]["scrap"]["gini"] if previous else None
    prev_p50 = previous["latest"]["scrap"]["distribution"]["p50"] if previous else None
    growth = None
    if prev_p50 is not None and prev_p50 > 0:
        growth = round(p50 / prev_p50, 4)
    out = {
        "giniRising": prev_gini is not None and gini > prev_gini + GINI_RISE,
        "giniChange": None if prev_gini is None else round(gini - prev_gini, 4),
        "medianGrowth": growth,
        "medianGrowthOver3x": growth is not None and growth > MEDIAN_GROWTH_LIMIT,
        "largeViolationsThisWeek": sum(row["largeViolations"] for row in week_rows),
    }
    actions = []
    if out["giniRising"] or out["medianGrowthOver3x"]:
        actions.append("add or raise sinks in content/economy.json5 (Gini rising or median balance up more than 3x)")
    if out["largeViolationsThisWeek"] > 0:
        actions.append("investigate the large ledger violations in this week's audit reports (target: 0)")
    if previous is None:
        actions.append("no previous week to compare with; this file is the baseline")
    out["actions"] = actions
    return out


def build(target: str, week: str, reports: list, previous, analytics) -> dict:
    in_week = [(t, r) for t, r in reports if iso_week(t) == week]
    if not in_week:
        raise SystemExit(f"no {target} audit reports in {week}; run scripts/audit.sh first")
    rows = [day_row(t, r) for t, r in in_week]
    latest = snapshot(in_week[-1][1])
    return {
        "fileVersion": FILE_VERSION,
        "week": week,
        "target": target,
        "reports": len(rows),
        "days": rows,
        "latest": latest,
        "previous": None if previous is None else {"week": previous["week"], "scrapGini": previous["latest"]["scrap"]["gini"],
                                                    "scrapP50": previous["latest"]["scrap"]["distribution"]["p50"]},
        "signals": signals(latest, rows, previous),
        "analytics": analytics,
    }


def previous_file(out_dir: Path, target: str, week: str):
    """The newest data file for the target from a week before `week`, or None."""
    best = None
    prefix = f"{target.lower()}-"
    if not out_dir.is_dir():
        return None
    for path in out_dir.iterdir():
        name = path.name
        if not (name.startswith(prefix) and name.endswith(".json")):
            continue
        w = name[len(prefix):-len(".json")]
        if WEEK.match(w) and w < week and (best is None or w > best[0]):
            best = (w, path)
    if best is None:
        return None
    return json.loads(best[1].read_text(encoding="utf-8"))


def render(doc: dict) -> str:
    return json.dumps(doc, indent=2, sort_keys=False) + "\n"


def main(argv) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--target", default="TEST", choices=["TEST", "PROD"])
    ap.add_argument("--week")
    ap.add_argument("--reports", default=str(ROOT / "build" / "audit"))
    ap.add_argument("--out", default=str(ROOT / "docs" / "economy" / "weekly"))
    ap.add_argument("--analytics")
    ap.add_argument("--stdout", action="store_true")
    args = ap.parse_args(argv)

    reports = load_reports(Path(args.reports), args.target)
    if not reports:
        print(f"no {args.target} audit reports in {args.reports}; run scripts/audit.sh first", file=sys.stderr)
        return 1
    week = args.week or iso_week(reports[-1][0])
    if not WEEK.match(week):
        print("--week must look like 2026-W49", file=sys.stderr)
        return 2
    analytics = None
    if args.analytics:
        analytics = json.loads(Path(args.analytics).read_text(encoding="utf-8"))
        if not isinstance(analytics, dict):
            print("--analytics must hold a JSON object", file=sys.stderr)
            return 2
    out_dir = Path(args.out)
    doc = build(args.target, week, reports, previous_file(out_dir, args.target, week), analytics)
    text = render(doc)
    if args.stdout:
        sys.stdout.write(text)
        return 0
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{args.target.lower()}-{week}.json"
    path.write_text(text, encoding="utf-8")
    try:
        shown = path.relative_to(ROOT)
    except ValueError:
        shown = path.name
    print(f"wrote {shown}")
    for action in doc["signals"]["actions"]:
        print(f"action: {action}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
