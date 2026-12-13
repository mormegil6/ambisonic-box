#!/usr/bin/env python3
"""What the guest logs keep past the retention window, and what an alert sends.

The privacy notice promises that a guest's full address and stream name are
kept for GUEST_RETENTION_DAYS and that past that only the network part of the
address and a masked name remain. These tests hold the code to that: the
redaction sweep over guest_sessions.csv and guest_reports.csv, the masking
rule itself, and the Telegram texts, which leave the box and are kept until
someone deletes them.

Run:  python3 tests/telemetry/test_retention.py
"""
import importlib.util
import os
import tempfile
import time
import unittest
from datetime import datetime, timedelta

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="retention-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, GUEST_ENABLED="1", GUEST_RETENTION_DAYS="30")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
for fn in ("source_stop", "_resume_after_guest", "_refresh_pub_endpoint"):
    setattr(tel, fn, lambda *a, **k: None)

SENT = []
tel.telegram = lambda msg, when=None: SENT.append(msg) or True


def iso(days_ago):
    return (datetime.now().astimezone() - timedelta(days=days_ago)).isoformat(timespec="seconds")


class MaskName(unittest.TestCase):
    def test_first_and_last_character_survive(self):
        self.assertEqual(tel.mask_name("kowalski-live"), "k***e")

    def test_short_names_are_masked_whole(self):
        for n in ("a", "ab", "abc"):
            self.assertEqual(tel.mask_name(n), "***")
        self.assertEqual(tel.mask_name("abcd"), "a***d")

    def test_idempotent_and_empty_values_pass(self):
        self.assertEqual(tel.mask_name("k***e"), "k***e")
        self.assertEqual(tel.mask_name("***"), "***")
        for v in ("", "-", None):
            self.assertEqual(tel.mask_name(v), v)


class Sweep(unittest.TestCase):
    def test_old_rows_lose_full_address_and_name_new_rows_keep_them(self):
        tel.GUESTCSV.write_text(
            f"{iso(40)},kowalski-live,198.51.100.7,PL,600,grace expired,3,1.5\n"
            f"{iso(1)},recent-show,203.0.113.9,DE,60,session cap,0,0\n")
        tel.REPORTCSV.write_text(
            f"{iso(40)},kowalski-live,198.51.100.7,PL,192.0.2.44,CZ,1\n"
            f"{iso(1)},recent-show,203.0.113.9,DE,192.0.2.45,CZ,0\n")
        tel._guest_log_expire_ips()
        old, new = [r.split(",") for r in tel.GUESTCSV.read_text().splitlines()]
        self.assertEqual(old[1:4], ["k***e", "198.51.100.x", "PL"])
        self.assertEqual(new[1:3], ["recent-show", "203.0.113.9"])
        old, new = [r.split(",") for r in tel.REPORTCSV.read_text().splitlines()]
        self.assertEqual([old[1], old[2], old[4]], ["k***e", "198.51.100.x", "192.0.2.x"])
        self.assertEqual([new[1], new[2], new[4]], ["recent-show", "203.0.113.9", "192.0.2.45"])

    def test_a_second_sweep_changes_nothing(self):
        tel.GUESTCSV.write_text(f"{iso(40)},kowalski-live,2001:db8:abcd:12::7,PL,600,grace expired,3,1.5\n")
        tel._guest_log_expire_ips()
        once = tel.GUESTCSV.read_text()
        self.assertIn(",k***e,2001:db8:abcd::x,", once)
        tel._guest_log_expire_ips()
        self.assertEqual(tel.GUESTCSV.read_text(), once)


class LogRetention(unittest.TestCase):
    """The notice states the viewer log's retention only when the operator
    declares one; anything unusable means 'bounded by size'."""
    def test_declared_days_or_none(self):
        old = os.environ.get("LOG_RETENTION_DAYS")
        try:
            for raw, want in (("30", 30), ("7", 7), ("", None), ("0", None), ("-3", None), ("thirty", None)):
                os.environ["LOG_RETENTION_DAYS"] = raw
                self.assertEqual(tel._log_retention_days(), want, raw)
            del os.environ["LOG_RETENTION_DAYS"]
            self.assertIsNone(tel._log_retention_days())
        finally:
            if old is not None:
                os.environ["LOG_RETENTION_DAYS"] = old


class Alerts(unittest.TestCase):
    def setUp(self):
        SENT.clear()

    def test_report_alert_carries_no_full_address_or_name(self):
        with tel._guest_lock:
            tel._guest.update(state="live", name="kowalski-live", addr="198.51.100.7",
                              start=time.time() - 60, reports=0, last_report_alert=0)
        try:
            code, _ = tel.guest_report("192.0.2.44", "CZ")
        finally:
            with tel._guest_lock:
                tel._guest.update(state="free", name=None, addr=None)
        self.assertEqual(code, 200)
        self.assertTrue(SENT, "a report should alert")
        text = "\n".join(SENT)
        for leaked in ("kowalski-live", "198.51.100.7", "192.0.2.44"):
            self.assertNotIn(leaked, text)
        self.assertIn("k***e", text)
        self.assertIn("198.51.100.x", text)
        self.assertIn("192.0.2.x", text)

    def test_publisher_label_is_masked(self):
        with tel._guest_lock:
            tel._guest.update(state="live", name="kowalski-live", addr="198.51.100.7")
        try:
            label = tel.publisher_label()
        finally:
            with tel._guest_lock:
                tel._guest.update(state="free", name=None, addr=None)
        self.assertEqual(label, "guest 'k***e' from 198.51.100.x")


class ViewersCsvMarkers(unittest.TestCase):
    """viewers.csv is kept with no time limit, so every change to what column 2
    counts is stamped in the file where it happened: 2026-08-07 (segments
    only) and 2026-08-09 (served manifest polls count too)."""
    OLD = "2026-08-06T10:00:00+02:00,3,50,1,PL:3"
    MID = "2026-08-08T10:00:00+02:00,2,50,1,PL:2,0"
    NEW = "2026-08-10T10:00:00+02:00,5,50,1,PL:5,1"

    def write(self, lines):
        tel.CSV.write_text("\n".join(lines) + "\n")

    def lines(self):
        return tel.CSV.read_text().splitlines()

    def test_the_0809_marker_goes_above_the_first_row_under_its_rule(self):
        self.write([self.OLD, "# " + tel.CSV_METHOD_MARK, "# old text", self.MID, self.NEW])
        tel.csv_provenance_marker()
        got = self.lines()
        i = got.index("# " + tel.CSV_METHOD_MARK_0809)
        self.assertEqual(got[i - 1], self.MID)
        self.assertEqual(got[got.index(self.NEW) - 1][:2], "# ")
        self.assertGreater(got.index(self.NEW), i)
        tel.csv_provenance_marker()
        self.assertEqual(self.lines(), got)          # idempotent

    def test_never_above_the_0807_marker(self):
        # a box that took both rules in one deploy: the 08-07 marker went in
        # after rows already dated past 2026-08-09
        self.write([self.OLD, self.NEW, "# " + tel.CSV_METHOD_MARK, "# old text", self.NEW])
        tel.csv_provenance_marker()
        got = self.lines()
        self.assertGreater(got.index("# " + tel.CSV_METHOD_MARK_0809),
                           got.index("# old text"))

    def test_a_file_with_only_new_rows_is_not_stamped(self):
        self.write([self.NEW, self.NEW])
        tel.csv_provenance_marker()
        self.assertEqual(self.lines(), [self.NEW, self.NEW])

    def test_both_markers_on_a_file_that_had_neither(self):
        self.write([self.OLD, self.NEW])
        tel.csv_provenance_marker()
        got = self.lines()
        self.assertLess(got.index("# " + tel.CSV_METHOD_MARK),
                        got.index("# " + tel.CSV_METHOD_MARK_0809))
        self.assertEqual(sum(1 for l in got if not l.startswith("#")), 2)


if __name__ == "__main__":
    unittest.main(verbosity=1)
