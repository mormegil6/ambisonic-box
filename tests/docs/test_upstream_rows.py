#!/usr/bin/env python3
"""docs/UPSTREAM.md says for each open report whether its fix is carried here.

A fix that is offered upstream and also needed here has to be in a patch, or
the register has to say why not.

Run:  python3 tests/docs/test_upstream_rows.py
(needs the earshot and hoast360 submodules, where the patches are)

Every row of the sections "Open" and "Reported upstream" whose first link leads
to a project with patches here (FFmpeg, GPAC, dash.js, Shaka Packager) has to
contain one of these, and only one:

  Carried in `path/to/the.patch`       followed by anything
  Not carried: the reason.             up to the end of the row

Checks: the file exists; a patch of earshot's names the issue or pull request
of its row; no earshot patch is for a report whose row says "Not carried"; and
every earshot patch to FFmpeg or GPAC that has been submitted is in a row.
"""
import glob
import os
import re
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PATCHES = "services/earshot/src/patches"
SECTIONS = ("Open", "Reported upstream (no patch attached)")
PROJECT = re.compile(r"https://(?:code\.ffmpeg\.org/FFmpeg/FFmpeg|github\.com/(?:gpac/gpac|"
                     r"Dash-Industry-Forum/dash\.js|shaka-project/shaka-packager))/(?:pulls?|issues)/(\d+)")
CARRIED = re.compile(r"\bCarried in (`[^`]+`(?:(?:, | and )`[^`]+`)*)")   # one report can be carried as several patches
NOT_CARRIED = re.compile(r"\bNot carried: (\S.{8,}\.) \|$")


def carried(row):
    """The patch files the row names after 'Carried in'."""
    return [path for files in CARRIED.findall(row) for path in re.findall(r"`([^`]+)`", files)]


def read(rel):
    with open(os.path.join(REPO, rel), encoding="utf-8") as f:
        return f.read()


def rows():
    """-> [(number, row)] of the projects this repository patches."""
    out, section = [], None
    for line in read("docs/UPSTREAM.md").splitlines():
        if line.startswith("## "):
            section = line[3:]
        elif section in SECTIONS and line.startswith("| "):
            link = re.search(r"\]\((http[^)]*)\)", line)
            m = PROJECT.match(link.group(1)) if link else None
            if m:
                out.append((m.group(1), line))
    return out


def earshot_patches():
    return sorted(os.path.relpath(p, REPO) for kind in ("ffmpeg", "gpac")
                  for p in glob.glob(os.path.join(REPO, PATCHES, kind, "*.patch")))


def subject(rel):
    """The issues and pull requests a patch is for: the numbers in its first line."""
    return set(re.findall(r"(?:#|\bPR |\bissue )(\d+)", read(rel).split("\n", 1)[0]))


class UpstreamRows(unittest.TestCase):
    def setUp(self):
        for need in (PATCHES, "hoast360/patches"):
            if not os.path.isdir(os.path.join(REPO, need)):
                self.fail(f"{need} is missing: check out the submodules (git submodule update --init)")
        self.rows = rows()

    def test_the_rows_are_found(self):
        self.assertGreater(len(self.rows), 40)
        for section in SECTIONS:
            self.assertIn(f"\n## {section}\n", read("docs/UPSTREAM.md"))

    def test_each_row_says_whether_the_fix_is_carried(self):
        wrong = [n for n, row in self.rows if len(CARRIED.findall(row)) + len(NOT_CARRIED.findall(row)) != 1]
        self.assertFalse(wrong, "rows without exactly one 'Carried in `file`' or 'Not carried: reason.' at the end")

    def test_the_carried_patch_exists_and_is_for_the_row(self):
        for n, row in self.rows:
            for path in carried(row):
                with self.subTest(report=n, patch=path):
                    self.assertTrue(path.endswith(".patch") and os.path.isfile(os.path.join(REPO, path)),
                                    "no such patch file")
                    # the player's one dash.js patch and Shaka's do not list their reports
                    if path.startswith(PATCHES):
                        self.assertRegex(read(path).split("\n---", 1)[0], rf"\b{n}\b",
                                         "the patch does not name this report")

    def test_nothing_carried_is_called_not_carried(self):
        ours = {n: p for p in earshot_patches() for n in subject(p)}
        for n, row in self.rows:
            if NOT_CARRIED.search(row):
                self.assertNotIn(n, ours, "the row says 'Not carried', and this patch is for it")

    def test_each_submitted_patch_has_a_row(self):
        named = {p for _, row in self.rows for p in carried(row)}
        missing = [p for p in earshot_patches() if p not in named
                   and not read(p).split("\n", 1)[0].rstrip().endswith("not submitted yet")]
        self.assertFalse(missing, "patches that no row of docs/UPSTREAM.md names")


if __name__ == "__main__":
    unittest.main()
