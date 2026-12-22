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
fourth review (adv*) cover Safari's single read of 0 and jumps back that land
near the next show's start. The fifth review's (rev*) and the scenarios added
with them cover a crossing that comes before any poll has reported the next
show, a source hoast360 attaches again by itself, and the late adoption that
catches a missed crossing. The sixth review's (mine*) cover a lead longer than
any measured; those of the seventh cover a new source from dash.js's recovery after a decode
error that stands without playing (as measured under PACKAGER=ffmpeg and under
gpac), the same recovery resuming inside the next show's window (hoast360's
dash.js patch), a paused new source, and the countdown of "Starting the
stream" on a playing page and for a visitor; those of the eighth cover a
source the page attached that is slow to start (3 to 40 s), a stuck source
that starts after all, and a guest lost within one poll of a crossing, whose
picture ends before a poll reports it (with that poll failing too); those of
the ninth cover a source the page did not attach that has data and never
plays, a recovery from a decode error in the seconds after the page's own join
and before it has played, and hoast360's re-attach of a join that has no
metadata yet; and those of round 9's finding 5 cover the rejoin of a sender's
show after it came back, on a source slow to start. The stand-in for the
player library runs the player's own watchdogs (its re-attach 2 s after an
emptied that leaves no metadata, its reload of a torn-down element and its 60 s
stall reload), so the scenarios of the architecture review of 2026-12-22 check
that those are the last resorts the page's comments name, and that the join
of the next show goes ahead in place when its manifest's fetch fails or never
answers, and that a wait of more than 150 s ends on the error panel for good on
a playing page and for a visitor alike, and that an answer from /api/live that
comes after a newer one is dropped. Every scenario runs at four poll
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
