#!/usr/bin/env python3
"""Fetch and check the vendor art packs listed in art/vendor.lock.json (plan 3.5).

  python3 -I art/tools/fetch_vendor.py           fetch what is missing, then check every pack
  python3 -I art/tools/fetch_vendor.py --check   check only; download nothing

For each pack:
  1. Each download (zip or glb) must sit in art/vendor/<id>/ with the recorded sha256. A missing
     one with a download_url is downloaded over HTTPS into a new empty temp folder, checked, then
     moved into place. A missing one without a URL is reported: fetch it by hand from the page.
  2. If the pack has an extract_to folder and it is missing, each zip is unpacked into it. Member
     names that are absolute or climb out with ".." are refused.
  3. Every file the restyle used must match its recorded sha256.
Nothing inside a pack is ever run or imported. Exit 0 only when every pack checks out.
Standard library only.
"""
import hashlib
import json
import os
import shutil
import sys
import tempfile
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ART = os.path.normpath(os.path.join(HERE, ".."))
VENDOR = os.path.join(ART, "vendor")
LOCK = os.path.join(ART, "vendor.lock.json")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def download(url, dest_dir, name):
    if not url.startswith("https://"):
        raise ValueError("refusing a non-HTTPS URL: " + url)
    tmp = tempfile.mkdtemp(prefix="haulbeam-vendor-")  # a new, empty folder per download
    try:
        out = os.path.join(tmp, name)
        req = urllib.request.Request(url, headers={"User-Agent": "haulbeam-fetch-vendor"})
        with urllib.request.urlopen(req, timeout=120) as r, open(out, "wb") as f:
            shutil.copyfileobj(r, f)
        return out, tmp
    except Exception:
        shutil.rmtree(tmp, ignore_errors=True)
        raise


def safe_extract(zip_path, dest):
    with zipfile.ZipFile(zip_path) as z:
        root = os.path.realpath(dest)
        for m in z.infolist():
            target = os.path.realpath(os.path.join(dest, m.filename))
            if os.path.isabs(m.filename) or not (target == root or target.startswith(root + os.sep)):
                raise ValueError("unsafe member name in %s: %r" % (os.path.basename(zip_path), m.filename))
        z.extractall(dest)


def main(argv):
    check_only = "--check" in argv
    lock = json.load(open(LOCK, encoding="utf-8"))
    problems = []
    manual = []
    for pack in lock["packs"]:
        pdir = os.path.join(VENDOR, pack["id"])
        bad = set()  # downloads whose sha256 differs from the lock
        if not check_only:
            os.makedirs(pdir, exist_ok=True)
        for d in pack["downloads"]:
            p = os.path.join(pdir, d["file"])
            if not os.path.exists(p):
                if check_only or not d["download_url"]:
                    manual.append("%s: get %s from %s into art/vendor/%s/" % (
                        pack["id"], d["file"], d["download_url"] or pack["page"] or "(no page recorded)", pack["id"]))
                    continue
                print("downloading %s/%s" % (pack["id"], d["file"]))
                got, tmp = download(d["download_url"], pdir, d["file"])
                try:
                    if sha256(got) != d["sha256"]:
                        problems.append("%s/%s: downloaded file has a different sha256; not used" % (pack["id"], d["file"]))
                        continue
                    shutil.move(got, p)
                finally:
                    shutil.rmtree(tmp, ignore_errors=True)
            if sha256(p) != d["sha256"]:
                problems.append("%s/%s: sha256 differs from the lock" % (pack["id"], d["file"]))
                bad.add(d["file"])
        if pack["extract_to"] and not check_only:
            dest = os.path.join(pdir, pack["extract_to"])
            if not os.path.isdir(dest):
                for d in pack["downloads"]:
                    z = os.path.join(pdir, d["file"])
                    # Never unpack a zip that does not match the lock.
                    if z.endswith(".zip") and os.path.exists(z) and d["file"] not in bad:
                        print("unpacking %s/%s" % (pack["id"], d["file"]))
                        safe_extract(z, dest)
        for u in pack["used_files"]:
            p = os.path.join(pdir, u["path"])
            if not os.path.exists(p):
                problems.append("%s/%s: missing" % (pack["id"], u["path"]))
            elif sha256(p) != u["sha256"]:
                problems.append("%s/%s: sha256 differs from the lock" % (pack["id"], u["path"]))
    for m in manual:
        print("FETCH BY HAND " + m)
    for p in problems:
        print("FAIL " + p)
    ok = not problems and not manual
    print("vendor packs: %d, %s" % (len(lock["packs"]), "all match the lock" if ok else
                                    "%d problems, %d to fetch by hand" % (len(problems), len(manual))))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
