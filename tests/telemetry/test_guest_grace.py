#!/usr/bin/env python3
"""The guest grace timer against a wall clock that does not match it.

guest_tick() is called by a threading.Timer, which counts on the monotonic
clock, and decides by time.time(). When the wall clock is stepped back a few
milliseconds the timer fires with the grace not quite over. It must then end
the grace when it IS over, not at the next collector cycle.

Run:  python3 tests/telemetry/test_guest_grace.py
"""
import importlib.util
import os
import shutil
import tempfile
import time
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="grace-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, GUEST_ENABLED="1", GUEST_GRACE_S="10")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
for fn in ("source_stop", "telegram", "_resume_after_guest", "_refresh_pub_endpoint"):
    setattr(tel, fn, lambda *a, **k: None)


class GraceTimer(unittest.TestCase):
    def setUp(self):
        self.armed = []
        self.real_arm = tel._grace_timer_arm
        tel._grace_timer_arm = self.armed.append
        with tel._guest_lock:
            tel._guest.update(state="grace", name="kevin", addr="198.51.100.7",
                              start=time.time() - 60, grace_started=time.time())

    def tearDown(self):
        tel._grace_timer_arm = self.real_arm
        with tel._guest_lock:
            tel._guest.update(state="free", name=None, grace_started=None)

    def test_a_timer_that_fires_early_is_aimed_at_the_remainder(self):
        with tel._guest_lock:
            tel._guest["grace_started"] = time.time() - (tel.GUEST_GRACE_S - 0.010)
        tel.guest_tick()
        self.assertEqual(tel._guest["state"], "grace")
        self.assertEqual(len(self.armed), 1)
        self.assertTrue(0 < self.armed[0] <= 0.011, self.armed)

    def test_the_grace_ends_once_it_is_over(self):
        with tel._guest_lock:
            tel._guest["grace_started"] = time.time() - tel.GUEST_GRACE_S - 0.001
        tel.guest_tick()
        self.assertEqual(tel._guest["state"], "free")
        self.assertEqual(self.armed, [])

    def test_the_cycle_backstop_mid_grace_keeps_the_same_deadline(self):
        with tel._guest_lock:
            tel._guest["grace_started"] = time.time() - 4
        tel.guest_tick()
        self.assertEqual(tel._guest["state"], "grace")
        self.assertAlmostEqual(self.armed[0], tel.GUEST_GRACE_S - 4, delta=0.05)


class EndReason(unittest.TestCase):
    """rtmp-ingest's done callbacks say how a stream ended
    (services/rtmp-ingest/nginx-rtmp-end-reason.patch); telemetry logs it."""

    def test_values(self):
        self.assertEqual(tel._end_reason("stop"), "stopped")
        self.assertEqual(tel._end_reason("disconnect"), "connection lost")
        self.assertEqual(tel._end_reason(" Disconnect "), "connection lost")
        self.assertIsNone(tel._end_reason(None))
        self.assertIsNone(tel._end_reason("crash"))

    def test_guest_done_logs_it(self):
        import contextlib, io
        armed = []
        real = tel._grace_timer_arm
        tel._grace_timer_arm = armed.append
        try:
            with tel._guest_lock:
                tel._guest.update(state="live", name="kevin", addr="198.51.100.7",
                                  start=time.time() - 60, terminating=None, kill=None)
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                tel.guest_done("kevin", "disconnect")
            self.assertIn("(connection lost); grace", out.getvalue())
            self.assertEqual(tel._guest["state"], "grace")
        finally:
            tel._grace_timer_arm = real
            with tel._guest_lock:
                tel._guest_end_locked("test over")


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
