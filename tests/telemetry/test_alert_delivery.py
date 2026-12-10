#!/usr/bin/env python3
"""An alert Telegram did not accept is sent again on the next poll.

evaluate_alerts() latches an alert as told only once telegram() reports the
send succeeded, so a send lost to a network or Telegram outage is repeated
while the condition lasts, and likewise the recovery line. telegram() itself
reports success from the Bot API's `ok` field and holds every send for the
`retry_after` seconds Telegram names when it refuses one for flood control.

Run:  python3 tests/telemetry/test_alert_delivery.py
"""
import importlib.util
import io
import json
import os
import shutil
import tempfile
import time
import unittest
import urllib.error

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="alert-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, TEL_HOST="test-host")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
tel.publisher_label = lambda: "the demo loop"


def snapshot(temp_c=50, disk=10):
    return {"services": [], "system": {"disk_used_pct": disk, "temp_c": temp_c},
            "stream": {"publishing": False, "segment_age_s": None},
            "encoder": {"behind": False, "speed_now": 1.0, "speed": 1.0}}


class Latch(unittest.TestCase):
    """evaluate_alerts against a telegram() that answers as told."""

    def setUp(self):
        if tel.STATE.exists():
            tel.STATE.unlink()
        self.answers, self.sent = [], []
        self.real = tel.telegram

        def fake(msg, when=None):
            ok = self.answers.pop(0) if self.answers else True
            self.sent.append((msg, when, ok))
            return ok
        tel.telegram = fake

    def tearDown(self):
        tel.telegram = self.real

    def test_a_lost_alert_is_sent_on_the_next_poll(self):
        tel.evaluate_alerts(snapshot(temp_c=101))            # below DEBOUNCE
        self.assertEqual(self.sent, [])
        self.answers = [False]
        active = tel.evaluate_alerts(snapshot(temp_c=101))   # send fails
        self.assertEqual(len(self.sent), 1)
        self.assertIn("overheat", active, "the banner shows it before delivery")
        first_when = self.sent[0][1]
        tel.evaluate_alerts(snapshot(temp_c=102))            # sent again, accepted
        self.assertEqual(len(self.sent), 2)
        self.assertIn("🔴", self.sent[1][0])
        self.assertIn("102", self.sent[1][0], "the retry carries the current reading")
        self.assertEqual(self.sent[1][1], first_when, "the footer keeps the detection time")
        tel.evaluate_alerts(snapshot(temp_c=101))            # latched: no repeat
        self.assertEqual(len(self.sent), 2)

    def test_a_lost_recovery_is_sent_on_the_next_poll(self):
        for _ in range(2):
            tel.evaluate_alerts(snapshot(temp_c=101))
        self.assertEqual(len(self.sent), 1)
        self.answers = [False]
        active = tel.evaluate_alerts(snapshot(temp_c=50))
        self.assertEqual(active, [])
        self.assertIn("✅", self.sent[1][0])
        end_when = self.sent[1][1]
        tel.evaluate_alerts(snapshot(temp_c=50))
        self.assertEqual(len(self.sent), 3)
        self.assertIn("✅", self.sent[2][0])
        self.assertIn("peak 101", self.sent[2][0], "the episode's worst reading survives the retry")
        self.assertEqual(self.sent[2][1], end_when)
        tel.evaluate_alerts(snapshot(temp_c=50))
        self.assertEqual(len(self.sent), 3)

    def test_one_failure_holds_the_other_sends_until_the_next_poll(self):
        tel.evaluate_alerts(snapshot(temp_c=101, disk=95))
        self.answers = [False]
        tel.evaluate_alerts(snapshot(temp_c=101, disk=95))
        self.assertEqual(len(self.sent), 1, "no second send after a failure in one pass")
        tel.evaluate_alerts(snapshot(temp_c=101, disk=95))
        self.assertEqual(len(self.sent), 3, "both go out on the next poll")

    def test_an_episode_over_before_delivery_sends_no_recovery(self):
        tel.evaluate_alerts(snapshot(temp_c=101))
        self.answers = [False]
        tel.evaluate_alerts(snapshot(temp_c=101))
        tel.evaluate_alerts(snapshot(temp_c=50))
        tel.evaluate_alerts(snapshot(temp_c=50))
        self.assertEqual(len(self.sent), 1)
        st = json.loads(tel.STATE.read_text())
        self.assertNotIn("overheat", st["_since"])
        self.assertFalse(st["_fired"].get("overheat"))

    def test_other_keys_in_the_state_file_survive(self):
        tel.idle_state(idle_accum=12.5)
        tel.evaluate_alerts(snapshot())
        self.assertEqual(tel.idle_state()[1], 12.5)


class Response:
    def __init__(self, body):
        self.body = body

    def read(self):
        return self.body


class Send(unittest.TestCase):
    """telegram() against a stubbed Bot API."""

    def setUp(self):
        self.saved = (tel.BOT, tel.CHAT, tel.urllib.request.urlopen, tel.time.sleep)
        tel.BOT, tel.CHAT = "123:abc", "42"
        tel.time.sleep = lambda s: None
        tel._tg_quiet_until[0] = 0.0
        self.calls = []

    def tearDown(self):
        tel.BOT, tel.CHAT, tel.urllib.request.urlopen, tel.time.sleep = self.saved
        tel._tg_quiet_until[0] = 0.0

    def serve(self, *answers):
        answers = list(answers)

        def urlopen(url, data=None, timeout=None):
            self.calls.append(data)
            a = answers.pop(0)
            if isinstance(a, Exception):
                raise a
            return Response(a)
        tel.urllib.request.urlopen = urlopen

    def test_ok_true_is_delivered(self):
        self.serve(b'{"ok":true,"result":{}}')
        self.assertTrue(tel.telegram("hello"))
        self.assertEqual(len(self.calls), 1)

    def test_ok_false_is_not_delivered(self):
        self.serve(b'{"ok":false,"description":"x"}', b'{"ok":false,"description":"x"}')
        self.assertFalse(tel.telegram("hello"))
        self.assertEqual(len(self.calls), 2, "one retry, then give up")

    def test_a_network_error_is_retried_once(self):
        self.serve(OSError("down"), b'{"ok":true}')
        self.assertTrue(tel.telegram("hello"))

    def test_retry_after_holds_every_send(self):
        body = b'{"ok":false,"error_code":429,"description":"Too Many Requests","parameters":{"retry_after":30}}'
        err = urllib.error.HTTPError("u", 429, "Too Many Requests", {}, io.BytesIO(body))
        self.serve(err, b'{"ok":true}')
        self.assertFalse(tel.telegram("hello"))
        self.assertEqual(len(self.calls), 1, "no immediate retry under flood control")
        self.assertGreater(tel._tg_quiet_until[0], time.time() + 25)
        self.assertFalse(tel.telegram("hello again"))
        self.assertEqual(len(self.calls), 1, "held until retry_after has passed")
        tel._tg_quiet_until[0] = time.time() - 1
        self.assertTrue(tel.telegram("hello again"))

    def test_the_footer_carries_the_detection_time(self):
        self.serve(b'{"ok":true}')
        when = time.mktime((2026, 1, 2, 3, 4, 5, 0, 0, -1))
        tel.telegram("hello", when=when)
        self.assertIn(b"2026-01-02+03%3A04%3A05", self.calls[0])

    def test_no_bot_configured_counts_as_done(self):
        tel.BOT = ""
        self.serve()
        self.assertTrue(tel.telegram("hello"))
        self.assertEqual(self.calls, [])


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
