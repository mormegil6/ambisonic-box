#!/usr/bin/env python3
"""Everything a user can set or run is documented somewhere.

Three lists drift away from the code as it grows, and each had drifted before
this test existed: the player's URL options, the variables the compose files
read, and the files in scripts/.

Run:  python3 tests/docs/test_documented.py
(needs the hoast360 submodule checked out, because most player options are
read there)

Checks:
  - every option the player page reads from its address (?dbg, ?clip= and the
    rest) is listed in docs/ENDPOINTS.md, and every option listed under
    "Player URL flags" there is still read by the code;
  - every ${VAR} in a committed compose file is named in .env.example or in a
    document a user reads (README.md, docs/ except PLAN.md, a service README,
    .github/CONTRIBUTING.md);
  - every committed file in scripts/ is named in docs/SCRIPTS.md.
"""
import glob
import os
import re
import subprocess
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def read(path):
    with open(os.path.join(REPO, path), encoding="utf-8") as f:
        return f.read()


def tracked(*patterns):
    out = subprocess.check_output(["git", "ls-files", "--", *patterns], cwd=REPO, text=True)
    return [p for p in out.splitlines() if p]


# --- player URL options -----------------------------------------------------

# Where the player page reads its address: the page's own scripts, the player
# library, and the patches the library applies to dash.js.
PLAYER_SOURCES = (
    ["services/hoast-player/index.html"]
    + sorted(glob.glob("services/hoast-player/js/*.js", root_dir=REPO))
    + ["hoast360/hoast360.js"]
    + sorted(glob.glob("hoast360/dependencies/**/*.js", root_dir=REPO, recursive=True))
    + sorted(glob.glob("hoast360/patches/*.patch", root_dir=REPO))
)

# new URLSearchParams(location.search).has('x') written in one go
INLINE = re.compile(r"new URLSearchParams\(\s*(?:window\.)?location\.search\s*\)\s*\.(?:has|get)\(\s*['\"](\w+)['\"]")
# qp = new URLSearchParams(...); ... qp.has('x')
ASSIGNED = re.compile(r"\b(\w+)\s*=\s*new URLSearchParams\(")
# /[?&]x=1/.test(location.search)
REGEX_LITERAL = re.compile(r"/\[\?&\](\w+)=")


def player_options():
    found = {}
    for path in PLAYER_SOURCES:
        text = read(path)
        if path.endswith(".patch"):
            # only what the patch adds is code the player runs
            text = "\n".join(l[1:] for l in text.splitlines() if l.startswith("+") and not l.startswith("+++"))
        names = set(INLINE.findall(text)) | set(REGEX_LITERAL.findall(text))
        params = set(ASSIGNED.findall(text))
        # const qp = qpEarly; and the like
        while True:
            more = {m for m in re.findall(r"\b(\w+)\s*=\s*(\w+)\s*;", text) if m[1] in params and m[0] not in params}
            if not more:
                break
            params |= {m[0] for m in more}
        for var in params:
            names |= set(re.findall(r"\b%s\.(?:has|get)\(\s*['\"](\w+)['\"]" % re.escape(var), text))
        for n in names:
            found.setdefault(n, path)
    return found


def flags_section():
    text = read("docs/ENDPOINTS.md")
    start = text.index("### Player URL flags")
    end = text.find("\n## ", start)
    return text[start:end if end != -1 else len(text)]


class PlayerOptions(unittest.TestCase):
    def setUp(self):
        if not os.path.isfile(os.path.join(REPO, "hoast360", "hoast360.js")):
            self.fail("hoast360/hoast360.js is missing: check out the submodule (git submodule update --init hoast360)")
        self.found = player_options()

    def test_the_scan_finds_options(self):
        # an extractor that silently matches nothing would pass every check below
        for known in ("dbg", "clip", "nolimiter", "noclose"):
            self.assertIn(known, self.found, "the option scan no longer finds ?%s; the patterns above need updating" % known)

    def test_every_option_read_is_documented(self):
        doc = read("docs/ENDPOINTS.md")
        missing = sorted("?%s (read in %s)" % (n, p) for n, p in self.found.items()
                         if not re.search(r"`\?%s\b" % re.escape(n), doc))
        self.assertEqual(missing, [], "player options not listed in docs/ENDPOINTS.md#player-url-flags")

    def test_every_documented_option_is_read(self):
        listed = set(re.findall(r"`\?(\w+)", flags_section()))
        stale = sorted("?" + n for n in listed - set(self.found))
        self.assertEqual(stale, [], "listed under Player URL flags but read nowhere in the player")


# --- compose variables ------------------------------------------------------

# supplied by the shell, not by the user
SHELL_VARS = {"PWD", "HOME"}


def user_docs():
    paths = [".env.example", "README.md", ".github/CONTRIBUTING.md", "telemetry/README.md"]
    paths += [p for p in sorted(glob.glob("docs/*.md", root_dir=REPO)) if not p.endswith("PLAN.md")]
    paths += sorted(glob.glob("services/*/README.md", root_dir=REPO))
    return "\n".join(read(p) for p in paths if os.path.isfile(os.path.join(REPO, p)))


class ComposeVariables(unittest.TestCase):
    def test_every_variable_is_documented(self):
        files = tracked("docker-compose*.yml", "docker-compose*.example")
        self.assertIn("docker-compose.yml", files)
        used = {}
        for f in files:
            for v in re.findall(r"\$\{([A-Za-z_]\w*)", read(f)):
                used.setdefault(v, f)
        docs = user_docs()
        missing = sorted("%s (in %s)" % (v, f) for v, f in used.items()
                         if v not in SHELL_VARS and not re.search(r"\b%s\b" % v, docs))
        self.assertEqual(missing, [], "compose variables named in neither .env.example nor any user doc")


# --- scripts ----------------------------------------------------------------

class Scripts(unittest.TestCase):
    def test_every_script_is_in_scripts_md(self):
        doc = read("docs/SCRIPTS.md")
        files = tracked("scripts")
        self.assertTrue(files, "git ls-files found nothing under scripts/")
        missing = []
        for f in files:
            parent = os.path.dirname(f) + "/"
            if f not in doc and (parent == "scripts/" or parent not in doc):
                missing.append(f)
        self.assertEqual(missing, [], "files in scripts/ that docs/SCRIPTS.md does not name")


if __name__ == "__main__":
    unittest.main(verbosity=2)
