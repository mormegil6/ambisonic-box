#!/usr/bin/env python3
"""How a show ends when its sender goes, and when it does not.

A sender that stops on purpose ends its show at once (earshot's dash-end.sh,
which telemetry runs through _show_end). One whose connection was lost gets
time to come back first: the owner OWNER_RECONNECT_S, a guest its grace. While
the owner's window is open the demo loop stays off and guests stay out, and
the owner back under the same stream name continues the same show; a new
owner, or the window running out, ends it. /api/live reports the time left as
reconnect_s, for the page's reconnecting slate.

Run:  python3 tests/telemetry/test_owner_reconnect.py
"""
import importlib.util
import os
import shutil
import tempfile
import time
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="owner-reconnect-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, GUEST_ENABLED="1",
                  OWNER_RECONNECT_S="2", GUEST_GRACE_S="1")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
for fn in ("source_stop", "telegram", "_refresh_pub_endpoint"):
    setattr(tel, fn, lambda *a, **k: None)
tel._ingest_owner_listed = lambda name: False
calls = []
tel._show_end = lambda mark=False, why="": calls.append(("mark" if mark else "end", why))
tel._show_end_async = lambda why: calls.append(("end", why))
tel._resume_after_guest = lambda: calls.append(("resume", ""))


def reset():
    with tel._owner_lock:
        tel._owner_clear()
        tel._owner_wait_close_locked()
    with tel._guest_lock:
        if tel._guest_timer[0]:             # a grace timer left by a guest test
            tel._guest_timer[0].cancel(); tel._guest_timer[0] = None
        tel._guest.update(state="free", name=None, addr=None, start=None, kill=False,
                          terminating=None, cooldown_until=None, direct=False, session=None)
    calls.clear()


def owner_on_air(name="the-key"):
    """An owner latched long enough ago that its done is not taken for a
    reconnect's stale one (owner_done's 5 s guard)."""
    tel.owner_notify(name, "203.0.113.5")
    tel._owner["since"] -= 10
    calls.clear()


class Owner(unittest.TestCase):
    def setUp(self):
        reset()

    def test_a_stop_ends_the_show_and_hands_the_slot_back(self):
        owner_on_air()
        tel.owner_done("the-key", "stop")
        self.assertEqual(calls, [("end", "owner stopped"), ("resume", "")])
        self.assertIsNone(tel.live_probe()["reconnect_s"])

    def test_a_lost_connection_holds_the_show_open(self):
        owner_on_air()
        tel.owner_done("the-key", "disconnect")
        self.assertEqual(calls, [])
        self.assertIn(tel.live_probe()["reconnect_s"], (1, 2))
        # the slot stays the owner's: no guest, no demo loop
        self.assertEqual(tel.guest_publish("kevin", "198.51.100.7"), 403)
        self.assertEqual(tel.source_start()["state"], "owner_active")
        self.assertEqual(tel.guest_public()["state"], "owner")

    def test_an_end_nobody_reported_counts_as_lost(self):
        owner_on_air()
        tel.owner_done("the-key", None)
        self.assertEqual(calls, [])
        self.assertIsNotNone(tel.live_probe()["reconnect_s"])

    def test_the_owner_back_in_time_continues_the_show(self):
        owner_on_air("the-key,projection=360-2d")
        tel.owner_done("the-key,projection=360-2d", "disconnect")
        # the same stream name, another field: the same owner
        self.assertTrue(tel.owner_notify("the-key,projection=180-2d", "203.0.113.5"))
        self.assertEqual([c for c in calls if c[0] in ("mark", "end")], [])
        self.assertIsNone(tel.live_probe()["reconnect_s"])

    def test_another_owner_name_starts_a_new_show(self):
        owner_on_air()
        tel.owner_done("the-key", "disconnect")
        self.assertTrue(tel.owner_notify("other-device", "203.0.113.5"))
        self.assertIn(("mark", "owner takes over"), calls)
        self.assertIsNone(tel.live_probe()["reconnect_s"])

    def test_the_window_running_out_ends_the_show(self):
        owner_on_air()
        tel.owner_done("the-key", "disconnect")
        time.sleep(2.5)
        self.assertEqual(calls, [("end", "owner did not come back"), ("resume", "")])
        self.assertIsNone(tel.live_probe()["reconnect_s"])
        self.assertNotEqual(tel.guest_public()["state"], "owner")

    def test_a_direct_session_lost(self):
        code, body = tel.gw_claim("owner", "direct-owner", None, 16)
        self.assertEqual(code, 200)
        calls.clear()
        tel.gw_done("owner", body["session"], "disconnect")
        self.assertEqual(calls, [])
        self.assertIsNotNone(tel.live_probe()["reconnect_s"])
        tel.gw_done("owner", body["session"], "stop")       # a dead session's done: ignored
        self.assertEqual(calls, [])

    def test_the_window_can_be_turned_off(self):
        tel.OWNER_RECONNECT_S = 0
        try:
            owner_on_air()
            tel.owner_done("the-key", "disconnect")
            self.assertEqual(calls, [("resume", "")])
            self.assertIsNone(tel.live_probe()["reconnect_s"])
        finally:
            tel.OWNER_RECONNECT_S = 2


class Guest(unittest.TestCase):
    def setUp(self):
        reset()
        tel._guest.update(state="live", name="kevin", addr="198.51.100.7",
                          start=time.time(), last_seen=time.time())

    def test_a_stop_ends_the_show_and_keeps_the_grace(self):
        tel.guest_done("kevin", "stop")
        self.assertEqual(calls, [("end", "guest stopped")])
        self.assertEqual(tel._guest["state"], "grace")
        self.assertIsNone(tel.live_probe()["reconnect_s"])
        time.sleep(1.5)
        tel.guest_tick()
        self.assertEqual([c for c in calls if c[0] == "end"], [("end", "guest stopped")])
        self.assertIn(("resume", ""), calls)

    def test_a_lost_guest_keeps_its_show_for_the_grace(self):
        tel.guest_done("kevin", "disconnect")
        self.assertEqual(calls, [])
        self.assertIn(tel.live_probe()["reconnect_s"], (0, 1))
        time.sleep(1.5)
        tel.guest_tick()
        self.assertEqual(calls[0], ("end", "guest did not come back"))
        self.assertIn(("resume", ""), calls)


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
