#!/usr/bin/env python3
"""The player page's own scripts reach returning visitors when they change.

services/hoast-player/index.html loads its scripts from /js/, and nginx serves
that folder with no Cache-Control, so a browser may keep an old copy without
asking. The ?v= on each <script src="/js/..."> is what makes it fetch a changed
file: the first 8 hex digits of the sha256 of the file. A key left behind by an
edit serves the old script beside the new page.

Run:  python3 tests/player-page/test_script_keys.py

Checks:
  - every /js/ script the page loads carries a ?v= key, and the key is the
    first 8 hex digits of the sha256 of the file in services/hoast-player/js/;
  - every file in services/hoast-player/js/ is loaded by the page, once;
  - the order holds: shared.js first, and the scripts that use the player
    library (player.js and the ones after it) after the library's bundle;
  - the image copies that folder to where the page asks for it.
"""
import hashlib
import os
import re
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PLAYER = os.path.join(REPO, "services", "hoast-player")
JS = os.path.join(PLAYER, "js")

SRC = re.compile(r'<script\b[^>]*\bsrc="/js/([^"?]+)(?:\?v=([^"]*))?"')
ANY_SRC = re.compile(r'<script\b[^>]*\bsrc="([^"?]+)')
BUNDLE = "/dist/hoast360.bundle.js"
# loaded before the bundle; everything else on /js/ comes after it
BEFORE_BUNDLE = ("shared.js", "notices.js", "brand.js")


def key_of(name):
    with open(os.path.join(JS, name), "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()[:8]


def page_scripts():
    with open(os.path.join(PLAYER, "index.html"), encoding="utf-8") as f:
        return SRC.findall(f.read())


class ScriptKeys(unittest.TestCase):
    def test_every_key_matches_its_file(self):
        scripts = page_scripts()
        self.assertTrue(scripts, "index.html loads nothing from /js/")
        for name, key in scripts:
            with self.subTest(name=name):
                self.assertTrue(os.path.isfile(os.path.join(JS, name)),
                                f"index.html loads /js/{name}, which is not in services/hoast-player/js/")
                want = key_of(name)
                self.assertEqual(key, want,
                                 f"/js/{name} carries ?v={key or '(none)'} but its sha256 starts {want}: "
                                 f"set ?v={want} in services/hoast-player/index.html")

    def test_every_file_is_loaded_once(self):
        names = [n for n, _ in page_scripts()]
        for name in sorted(os.listdir(JS)):
            if name.endswith(".js"):
                with self.subTest(name=name):
                    self.assertEqual(names.count(name), 1,
                                     f"services/hoast-player/js/{name} is loaded {names.count(name)} times by index.html")

    def test_the_load_order(self):
        with open(os.path.join(PLAYER, "index.html"), encoding="utf-8") as f:
            srcs = ANY_SRC.findall(f.read())
        self.assertIn(BUNDLE, srcs)
        mine = [s for s in srcs if s.startswith("/js/")]
        self.assertEqual(mine[0], "/js/shared.js", "shared.js must load first: the others use its names")
        cut = srcs.index(BUNDLE)
        for i, src in enumerate(srcs):
            if not src.startswith("/js/"):
                continue
            name = src[len("/js/"):]
            with self.subTest(name=name):
                if name in BEFORE_BUNDLE:
                    self.assertLess(i, cut, f"/js/{name} must load before {BUNDLE}")
                else:
                    self.assertGreater(i, cut, f"/js/{name} uses the player library and must load after {BUNDLE}")

    def test_the_image_ships_the_folder(self):
        with open(os.path.join(PLAYER, "Dockerfile"), encoding="utf-8") as f:
            dockerfile = f.read()
        self.assertRegex(dockerfile,
                         r"(?m)^COPY\s+services/hoast-player/js/\s+/usr/share/nginx/html/js/\s*$")


if __name__ == "__main__":
    unittest.main()
