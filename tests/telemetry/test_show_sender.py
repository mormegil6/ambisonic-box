#!/usr/bin/env python3
"""/api/live's show_by names the sender of the show it reports, not the sender on air now.

In the seconds of a takeover the new sender holds the slot while the manifest
is still the old sender's show (measured 2026-12-22: owner true over the demo
loop's show for 9 s under PACKAGER=ffmpeg). A page that opened then named the
loop's show the owner's, and said "The stream has ended." at its end where
"The demo loop has ended." was true. A show belongs to whoever held the slot
when it began (its availabilityStartTime).

Run:  python3 tests/telemetry/test_show_sender.py
"""
import importlib.util
import os
import tempfile
import time
import unittest
from datetime import datetime, timezone

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="show-sender-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, TEL_HOST="test-host", GUEST_ENABLED="1")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
for fn in ("source_stop", "telegram", "_refresh_pub_endpoint", "_guest_save"):
    setattr(tel, fn, lambda *a, **k: None)
tel._ingest_owner_listed = lambda name: False


def iso(t):
    return datetime.fromtimestamp(t, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class ShowSender(unittest.TestCase):
    def setUp(self):
        tel._holders.clear()

    def test_the_old_show_keeps_its_sender_through_a_takeover(self):
        t = time.time()
        tel._holders[:] = [(t - 300, "demo"), (t - 5, "owner")]
        self.assertEqual(tel.show_sender(iso(t - 290)), "demo")      # the loop's show, still the manifest's
        self.assertEqual(tel.show_sender(iso(t - 2)), "owner")       # the owner's first run

    def test_a_show_that_goes_on_after_a_reconnect(self):
        t = time.time()
        tel._holders[:] = [(t - 600, "owner"), (t - 100, "owner")]  # lost, then back in the same show
        self.assertEqual(tel.show_sender(iso(t - 590)), "owner")

    def test_unknown(self):
        self.assertIsNone(tel.show_sender(iso(time.time())))          # began before telemetry started
        tel._holders[:] = [(time.time(), "guest")]
        self.assertIsNone(tel.show_sender(iso(time.time() - 60)))
        self.assertIsNone(tel.show_sender("not a time"))
        self.assertIsNone(tel.show_sender(None))

    def test_the_places_that_change_hands_note_it(self):
        """An owner's first notify notes it, its 30 s keepalive does not; a
        guest admitted notes it."""
        with tel._owner_lock:
            tel._owner_clear()
        tel.owner_notify("the-key", "203.0.113.5")
        tel.owner_notify("the-key", "203.0.113.5")
        self.assertEqual([w for _, w in tel._holders], ["owner"])
        with tel._owner_lock:
            tel._owner_clear()
        tel._holders.clear()
        tel._guest.update(state="free")
        tel.guest_publish("g", "198.51.100.7")
        self.assertEqual([w for _, w in tel._holders], ["guest"])


if __name__ == "__main__":
    unittest.main()
