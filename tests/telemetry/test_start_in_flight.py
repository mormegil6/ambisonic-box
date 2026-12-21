#!/usr/bin/env python3
"""/api/live's "starting" is true only while a start of the demo loop is in flight.

A stop after the start (a guest or an owner taking over) ends it at once, not
120 s after the start.

Run:  python3 tests/telemetry/test_start_in_flight.py
"""
import importlib.util
import os
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="starting-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, TEL_HOST="test-host")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)


class StartInFlight(unittest.TestCase):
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


if __name__ == "__main__":
    unittest.main()
