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
