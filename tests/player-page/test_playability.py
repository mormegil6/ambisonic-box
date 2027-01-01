#!/usr/bin/env python3
"""The page turns a browser away before Start only where the player would.

The HOAST360 constructor starts a real Opus decode probe, but copies its answer
to hoast360.opusSupport only inside initialize(), so a page check that read
opusSupport before Start never fired. The page now waits for the probe itself
(playabilityCheck in services/hoast-player/js/player.js) and applies the rule
initialize() applies: a failed probe is a dead end in Chromium (unless
?wasmaudio) and with ?legacyaudio; every other browser, Safari on macOS and iOS
included, plays the sound through the WASM Opus decoder.

Run:  python3 tests/player-page/test_playability.py

Checks:
  - cannotPlayHere(), run in node, gives the expected answer for each browser
    and query string;
  - live.js and vod.js no longer read hoast360.opusSupport, which is not the
    probe's answer before initialize();
  - the player library still decides the audio route with the conditions this
    rule mirrors (skipped when the hoast360 submodule is not checked out).
"""
import json
import os
import re
import shutil
import subprocess
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
JS = os.path.join(REPO, "services", "hoast-player", "js")
HOAST = os.path.join(REPO, "hoast360", "hoast360.js")

CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36"
EDGE = CHROME + " Edg/159.0.0.0"
SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15"
IOS_CHROME = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0 Mobile/15E148 Safari/604.1"
FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:150.0) Gecko/20100101 Firefox/150.0"

FAIL = {"ok": False, "stereo": True, "diagnosis": "multichannel-only-failure"}
OK = {"ok": True, "stereo": True, "diagnosis": "ok"}

# (probe, user agent, query string, expected)
CASES = [
    (OK, CHROME, "", False),
    (FAIL, CHROME, "", True),
    (FAIL, EDGE, "", True),
    (FAIL, CHROME, "?wasmaudio", False),
    (FAIL, SAFARI, "", False),
    (FAIL, IOS_CHROME, "", False),
    (FAIL, FIREFOX, "", False),
    (FAIL, SAFARI, "?legacyaudio", True),
    (OK, SAFARI, "?legacyaudio", False),
    (None, CHROME, "", False),
]


def function_source(text, name):
    m = re.search(r"^function " + name + r"\(.*?^}", text, re.S | re.M)
    return m.group(0) if m else None


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


class Playability(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_rule(self):
        src = function_source(read(os.path.join(JS, "player.js")), "cannotPlayHere")
        self.assertIsNotNone(src, "player.js has no function cannotPlayHere")
        prog = src + "\nconst cases = " + json.dumps(CASES) + ";\n" + (
            "process.stdout.write(JSON.stringify(cases.map(c => cannotPlayHere(c[0], c[1], c[2]))));")
        out = subprocess.run(["node", "-e", prog], capture_output=True, text=True, check=True).stdout
        got = json.loads(out)
        for (probe, ua, qs, want), answer in zip(CASES, got):
            with self.subTest(ua=ua[-30:], qs=qs, probe=probe and probe["ok"]):
                self.assertEqual(answer, want)

    def test_pages_do_not_read_opus_support(self):
        for name in ("live.js", "vod.js"):
            with self.subTest(name=name):
                self.assertNotIn("opusSupport", read(os.path.join(JS, name)),
                                 f"{name} reads hoast360.opusSupport, which stays true until initialize(); "
                                 "use playabilityCheck() from player.js")

    @unittest.skipUnless(os.path.isfile(HOAST), "hoast360 submodule not checked out")
    def test_library_rule_is_the_one_mirrored(self):
        text = re.sub(r"\s+", " ", read(HOAST))
        for needle in (
            "const IS_CHROMIUM = typeof navigator !== 'undefined' && /Chrome\\//.test(navigator.userAgent);",
            "this._feedBackend = (qpEarly.has('wasmaudio') || (!IS_CHROMIUM && !mseOpus)) ? 'wasm' : 'native';",
            "if (!IS_CHROMIUM && this._feedBackend === 'native' && !opus.ok) {",
            "this._useSegmentFeed = String(newMediaUrl).includes('.mpd') && !qpEarly.has('legacyaudio');",
            "if (!this.opusSupport && !wasmFeedPlanned) {",
        ):
            with self.subTest(needle=needle[:50]):
                self.assertIn(needle, text,
                              "hoast360.js no longer decides the audio route this way; "
                              "update cannotPlayHere in services/hoast-player/js/player.js to match")


if __name__ == "__main__":
    unittest.main()
