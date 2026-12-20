#!/usr/bin/env python3
"""The guest grace timer against a wall clock that does not match it.

guest_tick() is called by a threading.Timer, which counts on the monotonic
clock, and decides by time.time(). When the wall clock is stepped back a few
milliseconds the timer fires with the grace not quite over. It must then end
the grace when it IS over, not at the next collector cycle.

Also how a stream ended: telemetry logs "stopped" or "connection lost" from
rtmp-ingest's done callback and from the SRT gateway's, and the gateway's
removal_kind() makes that call from the time between the caller's last
packet and its removal.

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

    # The SRT gateway's done (/gw/session/done) carries the same words as
    # end=, from services/srt-gateway/gateway.py's removal_kind.

    def test_gw_done_owner_logs_it(self):
        import contextlib, io
        with tel._owner_lock:
            tel._owner.update(live=True, name="owner", session="s-owner",
                              since=time.time() - 60)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(tel.gw_done("owner", "s-owner", "stop"), (200, {}))
        self.assertIn("owner left (direct session done):", out.getvalue())
        self.assertIn("(stopped)", out.getvalue())
        self.assertFalse(tel._owner["live"])

    def test_gw_done_owner_without_end(self):
        import contextlib, io
        with tel._owner_lock:
            tel._owner.update(live=True, name="owner", session="s-owner",
                              since=time.time() - 60)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            tel.gw_done("owner", "s-owner")
        self.assertNotIn("(", out.getvalue().split("done):")[1])

    def test_gw_done_guest_passes_it(self):
        import contextlib, io
        armed = []
        real = tel._grace_timer_arm
        tel._grace_timer_arm = armed.append
        try:
            with tel._guest_lock:
                tel._guest.update(state="live", name="kevin", addr="198.51.100.7",
                                  start=time.time() - 60, terminating=None, kill=None,
                                  direct=True, session="s-guest")
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                tel.gw_done("guest", "s-guest", "disconnect")
            self.assertIn("(connection lost); grace", out.getvalue())
            self.assertEqual(tel._guest["state"], "grace")
        finally:
            tel._grace_timer_arm = real
            with tel._guest_lock:
                tel._guest_end_locked("test over")


class GatewayRemovalKind(unittest.TestCase):
    """The SRT gateway tells a sender that closed the connection from one
    that vanished by the time from its last packet to its removal."""

    @classmethod
    def setUpClass(cls):
        import sys, types
        gi = types.ModuleType("gi")
        gi.require_version = lambda *a: None
        repo = types.ModuleType("gi.repository")
        for n in ("Gst", "GLib", "Gio"):
            setattr(repo, n, types.SimpleNamespace(init=lambda *a: None))
        saved = {k: sys.modules.get(k) for k in ("gi", "gi.repository")}
        sys.modules.update({"gi": gi, "gi.repository": repo})
        try:
            s = importlib.util.spec_from_file_location(
                "gateway", os.path.join(REPO, "services/srt-gateway/gateway.py"))
            cls.gw = importlib.util.module_from_spec(s)
            s.loader.exec_module(cls.gw)
        finally:
            for k, v in saved.items():
                if v is None:
                    sys.modules.pop(k, None)
                else:
                    sys.modules[k] = v

    def test_measured_cases(self):
        # measured 2026-12-20: 0.1 s after a clean stop, 5.1 s after a kill,
        # read through a 0.5 s poll
        self.assertEqual(self.gw.removal_kind(0.1)[0], "stop")
        self.assertEqual(self.gw.removal_kind(0.6)[0], "stop")
        self.assertEqual(self.gw.removal_kind(5.1)[0], "disconnect")
        self.assertIn("5.1 s", self.gw.removal_kind(5.1)[1])

    def test_words_are_telemetrys(self):
        for gap in (0.1, 5.1):
            self.assertIsNotNone(tel._end_reason(self.gw.removal_kind(gap)[0]))


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
