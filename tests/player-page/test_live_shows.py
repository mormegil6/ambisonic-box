#!/usr/bin/env python3
"""The live page follows shows the way a viewer needs: who sent the show it
plays, the slate through a lost sender's window, the end, the next show.

Runs live_shows_sim.mjs, which loads services/hoast-player/js/live.js in node
against a simulated /api/live, a simulated video element and a stand-in for the
player library, on a simulated clock, and reports what each scenario found
wrong. The scenarios are the sequences measured on the local stack on
2026-12-21 (scratch reports usertiming2, RECONNECT.md, FFMPEG-GUEST-GRACE.md):
an owner back on air while the page joins the demo loop's show, a rejoin after a
lost connection with another projection, a reconnect window that runs out under
the slate, PACKAGER=ffmpeg's static manifest on a lost SRT connection and its
shows that dash.js joins by itself (naming the next show 7 to 11 s before the
picture crosses, a stall on either side of the crossing, a jump back inside the
old show before the crossing, a lost guest back before or after the page's
picture ended, an owner lost and back), a picture that replays part of the
show during a reconnect window under gpac, a page opened in the seconds of a
takeover, and a guest that stops on purpose (added 2026-12-22 after two
reviews of the first version). The element fires timeupdate, seeking, seeked
and emptied as a browser does, and the page follows them; the scenarios of the
fourth review (adv*) cover Safari's single read of 0, jumps back that land near
the next show's start, a forward correction after a crossing, and an element
that ends on the show still on air. The fifth review's (rev*) and the
scenarios added with them cover a crossing that comes before any poll has
reported the next show, a source hoast360 attaches again by itself, the late
adoption that catches a missed crossing, and a read that stays at 0. The
sixth review's (mine*) and the scenarios added with them cover a lead longer
than any measured and failed polls after an element ended on the show on air;
those of the seventh cover a new source from dash.js's recovery after a decode
error that stands without playing (as measured under PACKAGER=ffmpeg and under
gpac), the same recovery resuming inside the next show's window (hoast360's
dash.js patch), a paused new source, and the countdown of "Starting the
stream" on a playing page and for a visitor. Every scenario runs at four poll
phases.

Run:  python3 tests/player-page/test_live_shows.py
      node tests/player-page/live_shows_sim.mjs --log    (what each page showed)
"""
import json
import os
import shutil
import subprocess
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SIM = os.path.join(HERE, "live_shows_sim.mjs")


class LiveShows(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "node is not installed")
    def test_scenarios(self):
        out = subprocess.run(["node", SIM], capture_output=True, text=True, timeout=120)
        self.assertEqual(out.returncode, 0, out.stderr)
        report = json.loads(out.stdout)
        self.assertTrue(report, "no scenario ran")
        for name, r in report.items():
            with self.subTest(scenario=name):
                self.assertEqual(r["problems"], [], "\n".join(r["problems"] + ["page log:"] + r["log"]))


if __name__ == "__main__":
    unittest.main()
