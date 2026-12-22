#!/usr/bin/env python3
"""/api/live's "starting" is true only while a start of the demo loop is in flight.

A stop after the start (a guest or an owner taking over) ends it at once, not
120 s after the start. It is also true from the moment a guest's or an owner's
slot is freed until the loop's return has been decided, so a page never reads
"nothing is coming" in between.

Run:  python3 tests/telemetry/test_start_in_flight.py
"""
import importlib.util
import os
import tempfile
import time
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="starting-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, TEL_HOST="test-host")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)


class StartInFlight(unittest.TestCase):
    def setUp(self):
        tel._resume_flag[0] = False
        tel._resuming[0] = 0
        tel._guest.update(state="free", last_end=None)

    def at(self, start, stop, now):
        tel._last_start[0], tel._last_stop[0] = start, stop
        return tel.start_in_flight(now)

    def test_fresh_start_is_in_flight(self):
        self.assertTrue(self.at(1000.0, 0.0, 1030.0))

    def test_stop_after_start_ends_it(self):
        self.assertFalse(self.at(1000.0, 1054.0, 1060.0))

    def test_stop_before_start_does_not(self):
        self.assertTrue(self.at(1000.0, 990.0, 1060.0))

    def test_ends_after_120_s(self):
        self.assertFalse(self.at(1000.0, 0.0, 1120.0))

    def test_never_started(self):
        self.assertFalse(self.at(0.0, 0.0, 1e9))



class ResumeDecided(unittest.TestCase):
    """The slot is freed and the loop's return decided in one go: /api/live
    never says nothing is coming in between (measured 2026-12-22: free and
    not starting for one poll after a guest's grace, 0.37 s before the loop
    started, and a page on the end panel fell to the idle screen)."""

    def setUp(self):
        tel._last_start[0], tel._last_stop[0] = 0.0, 0.0
        tel._resume_flag[0] = False
        tel._resuming[0] = 0

    def test_guest_end_counts_until_the_decision(self):
        tel._guest.update(state="grace", grace_started=1.0)
        seen = []
        real_decide = tel._resume_decide

        def decide():
            seen.append(tel.start_in_flight(time.time()))
            tel._resume_flag[0] = False         # the decision: stays idle
        tel._resume_decide = decide
        try:
            with tel._guest_lock:
                tel._guest_end_locked(tel.GRACE_END_REASON)
            # the slot is free and nothing has been decided yet
            self.assertEqual(tel._guest["state"], "free")
            self.assertTrue(tel.start_in_flight(time.time()))
            tel._resume_after_guest()
        finally:
            tel._resume_decide = real_decide
        self.assertEqual(seen, [True])
        # decided: the loop stays idle, and the page may say so
        self.assertFalse(tel.start_in_flight(time.time()))
        self.assertEqual(tel._resuming[0], 0)

    def test_owner_window_expiry_counts_before_it_closes(self):
        seen = []
        real_decide, real_end = tel._resume_decide, tel._show_end_async

        def decide():
            seen.append(tel.start_in_flight(time.time()))
        tel._resume_decide = decide
        tel._show_end_async = lambda reason: None
        try:
            with tel._owner_lock:
                tel._owner_wait.update(name="o", until=12345.0, timer=None)
            tel._owner_wait_expire(12345.0)
        finally:
            tel._resume_decide, tel._show_end_async = real_decide, real_end
        self.assertEqual(seen, [True])
        self.assertIsNone(tel._owner_wait["until"])
        self.assertEqual(tel._resuming[0], 0)

    def _owner_end(self, clear):
        """An owner on air, its end cleared by clear(); what /api/live's
        starting and the window read once the lock that cleared the latch is
        released, and during the decision."""
        seen = {}
        real_decide, real_end, real_refresh = tel._resume_decide, tel._show_end_async, tel._refresh_pub_endpoint
        real_tick_probe = tel._ingest_owner_publishing

        def decide():
            seen["decide"] = tel.start_in_flight(time.time())
        tel._resume_decide = decide
        tel._show_end_async = lambda reason: None
        tel._refresh_pub_endpoint = lambda: None
        tel._ingest_owner_publishing = lambda name: False
        real_left = tel._owner_left

        def left(*a):
            # the lock that cleared the latch is released here: what /api/live
            # (which reads the latch under that lock) can read from now on
            seen["cleared"] = tel.start_in_flight(time.time())
            seen["window_at_release"] = tel._owner_wait["until"] is not None
            return real_left(*a)
        tel._owner_left = left
        try:
            tel.owner_notify("the-key", "203.0.113.5")
            tel._owner["since"] -= 120
            clear()
            seen["after"] = tel.start_in_flight(time.time())
            seen["window"] = tel._owner_wait["until"] is not None
        finally:
            tel._owner_left = real_left
            tel._resume_decide, tel._show_end_async, tel._refresh_pub_endpoint = real_decide, real_end, real_refresh
            tel._ingest_owner_publishing = real_tick_probe
            with tel._owner_lock:
                tel._owner_clear()
                tel._owner_wait_close_locked()
        return seen

    def test_owner_stop_counts_from_the_latch_clear(self):
        """An owner that stops: the loop's return is counted from the moment
        the latch is cleared, under the same lock (review finding 3,
        2026-12-22: it was counted only once _resume_after_guest began)."""
        for how in ("stopped", None):
            with self.subTest(how=how):
                real_s = tel.OWNER_RECONNECT_S
                tel.OWNER_RECONNECT_S = 0 if how is None else 300
                try:
                    seen = self._owner_end(lambda: tel.owner_done("the-key", "stop" if how else ""))
                finally:
                    tel.OWNER_RECONNECT_S = real_s
                self.assertEqual(seen.get("cleared"), True)
                self.assertEqual(seen.get("decide"), True)
                self.assertFalse(seen["window"])
                self.assertEqual(tel._resuming[0], 0)

    def test_owner_lost_opens_the_window_under_the_lock(self):
        """A lost owner with the window on: the window is open by the time
        the lock that cleared the latch is released, and nothing is resumed."""
        real_s = tel.OWNER_RECONNECT_S
        tel.OWNER_RECONNECT_S = 300
        opened = []
        real_open = tel._owner_wait_open_locked

        def open_locked(name):
            real_open(name)
            opened.append(tel._owner_lock.locked())
        tel._owner_wait_open_locked = open_locked
        try:
            seen = self._owner_end(lambda: tel.owner_done("the-key", ""))
        finally:
            tel.OWNER_RECONNECT_S = real_s
            tel._owner_wait_open_locked = real_open
        self.assertEqual(opened, [True])
        self.assertTrue(seen["window_at_release"])
        self.assertFalse(seen["cleared"])
        self.assertTrue(seen["window"])
        self.assertNotIn("decide", seen)
        self.assertEqual(tel._resuming[0], 0)

    def test_owner_backstop_and_direct_done(self):
        """The two other places an owner's latch is cleared do the same."""
        real_s = tel.OWNER_RECONNECT_S
        tel.OWNER_RECONNECT_S = 0
        try:
            seen = self._owner_end(lambda: (tel.owner_tick(), tel.owner_tick()))
            self.assertEqual((seen.get("cleared"), seen.get("decide")), (True, True))

            def direct():
                tel._owner["session"] = "s1"
                tel.gw_done("owner", "s1", "stop")
            seen = self._owner_end(direct)
            self.assertEqual((seen.get("cleared"), seen.get("decide")), (True, True))
        finally:
            tel.OWNER_RECONNECT_S = real_s
        self.assertEqual(tel._resuming[0], 0)

    def test_owner_end_log_line_cannot_strand_starting(self):
        """An owner that stops, with its log line failing (a closed stdout):
        the show still ends, the loop's return is still decided, and /api/live
        does not say "starting" for good. Up to 0950c1082 the line was printed
        between the latch being cleared and the block that uncounts the loop's
        return, so a failure there left _resuming counted (review of
        2026-12-22, rounds 2 and 3). Driven through owner_done, the route
        rtmp-ingest's done takes."""
        calls = []
        real_decide, real_end, real_refresh = tel._resume_decide, tel._show_end_async, tel._refresh_pub_endpoint
        real_probe, real_s = tel._ingest_owner_publishing, tel.OWNER_RECONNECT_S
        tel._resume_decide = lambda: calls.append("decide")
        tel._show_end_async = lambda reason: calls.append("end")
        tel._refresh_pub_endpoint = lambda: None
        tel._ingest_owner_publishing = lambda name: False
        tel.OWNER_RECONNECT_S = 0

        def print_failing(*a, **k):
            if a and str(a[0]).startswith("owner left"):
                raise OSError("stdout is gone")
        tel.print = print_failing
        try:
            tel.owner_notify("the-key", "203.0.113.5")
            tel._owner["since"] -= 120
            try:
                tel.owner_done("the-key", "stop")
            except OSError:
                pass
        finally:
            del tel.print
            tel._resume_decide, tel._show_end_async, tel._refresh_pub_endpoint = real_decide, real_end, real_refresh
            tel._ingest_owner_publishing, tel.OWNER_RECONNECT_S = real_probe, real_s
            with tel._owner_lock:
                tel._owner_clear()
                tel._owner_wait_close_locked()
        self.assertEqual(calls, ["end", "decide"])
        self.assertEqual(tel._resuming[0], 0)

    def test_owner_lost_log_lines_cannot_skip_the_refresh(self):
        """An owner whose connection is lost, with every log line failing (a
        closed stdout): the reconnect window opens and the guest endpoint is
        still refreshed. Up to a8b629b91 _owner_left printed its own "waiting
        up to" line bare, after the caller's guarded one, so a failure there
        skipped _refresh_pub_endpoint (review of 2026-12-22, round 4)."""
        calls = []
        real_refresh, real_probe, real_s = tel._refresh_pub_endpoint, tel._ingest_owner_publishing, tel.OWNER_RECONNECT_S
        tel._refresh_pub_endpoint = lambda: calls.append("refresh")
        tel._ingest_owner_publishing = lambda name: False
        tel.OWNER_RECONNECT_S = 60

        def print_failing(*a, **k):
            raise OSError("stdout is gone")
        try:
            tel.owner_notify("the-key", "203.0.113.5")
            tel._owner["since"] -= 120
            calls.clear()
            tel.print = print_failing
            try:
                tel.owner_done("the-key", "disconnect")
            except OSError:
                pass
            window_open = tel._owner_wait.get("until") is not None
        finally:
            tel.__dict__.pop("print", None)
            tel._refresh_pub_endpoint, tel._ingest_owner_publishing, tel.OWNER_RECONNECT_S = real_refresh, real_probe, real_s
            with tel._owner_lock:
                tel._owner_clear()
                tel._owner_wait_close_locked()
        self.assertTrue(window_open)
        self.assertEqual(calls, ["refresh"])

    def test_an_owed_resume_does_not_say_starting_for_ever(self):
        tel._resume_flag[0] = True
        tel._guest.update(state="free", last_end=time.time() - 60)
        self.assertFalse(tel.start_in_flight(time.time()))

    def test_not_while_a_guest_holds_the_slot(self):
        tel._resume_flag[0] = True
        tel._guest.update(state="live", last_end=time.time())
        self.assertFalse(tel.start_in_flight(time.time()))


if __name__ == "__main__":
    unittest.main()
