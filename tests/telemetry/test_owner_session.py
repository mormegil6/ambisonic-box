#!/usr/bin/env python3
"""A dead direct owner session against the owner latch that came after it.

A direct SRT owner session is known by the id gw_claim gave it. When its
latch ends without its own done (the backstop, a latch found to have
outlived its publisher) and another owner latches next, the dead session's
gateway can still send a late beat or done. Neither may act on the new
latch: a beat must not keep it alive, a done must not end it.

Run:  python3 tests/telemetry/test_owner_session.py
"""
import importlib.util
import os
import shutil
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="owner-session-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, GUEST_ENABLED="1")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
for fn in ("source_stop", "telegram", "_resume_after_guest", "_refresh_pub_endpoint"):
    setattr(tel, fn, lambda *a, **k: None)
tel._ingest_owner_listed = lambda name: True


class DeadSession(unittest.TestCase):
    def setUp(self):
        with tel._owner_lock:
            tel._owner_clear()
        code, body = tel.gw_claim("owner", "direct-owner", None, 16)
        self.assertEqual(code, 200)
        self.dead = body["session"]
        # the latch ends without the session's own done
        with tel._owner_lock:
            tel._owner_clear()

    def test_the_live_session_beats_and_ends_as_before(self):
        code, body = tel.gw_claim("owner", "direct-owner", None, 16)
        sid = body["session"]
        self.assertEqual(tel.gw_beat("owner", sid)[0], 200)
        tel.gw_done("owner", sid)
        self.assertFalse(tel._owner["live"])

    def test_a_late_beat_does_not_keep_an_rtmp_owner_alive(self):
        self.assertTrue(tel.owner_notify("rtmp-owner", "203.0.113.5"))
        since = tel._owner["since"]
        self.assertEqual(tel.gw_beat("owner", self.dead)[0], 410)
        self.assertEqual(tel._owner["since"], since)

    def test_a_late_done_does_not_end_an_rtmp_owner(self):
        self.assertTrue(tel.owner_notify("rtmp-owner", "203.0.113.5"))
        tel.gw_done("owner", self.dead)
        self.assertTrue(tel._owner["live"])
        self.assertEqual(tel._owner["name"], "rtmp-owner")

    def test_the_re_claim_after_the_410_is_refused(self):
        self.assertTrue(tel.owner_notify("rtmp-owner", "203.0.113.5"))
        self.assertEqual(tel.gw_claim("owner", "direct-owner", None, 16)[0], 403)
        self.assertEqual(tel._owner["name"], "rtmp-owner")


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
