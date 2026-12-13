#!/usr/bin/env python3
"""The encoder rate that the 'behind realtime' alert is decided on.

speed_now is the media time ffmpeg wrote between two polls divided by the
wall clock between them. When a new ffmpeg process starts between two polls
the pair means nothing: on 2026-12-13 a test push and the loop restarting
after it fell inside one poll gap, the new process's media time was a little
past the old one's, and the pair read as 0.09x and alerted. A process whose
age (media time over ffmpeg's lifetime speed) is under the gap started
inside it, so that pair is skipped.

Run:  python3 tests/telemetry/test_encoder_rate.py
"""
import importlib.util
import os
import shutil
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="encoder-rate-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP)

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)

STATE = {"now": 1_000_000.0, "media": None, "speed": 1.0}
tel.container_named = lambda ps, service: "earshot"


def fake_sh(cmd, *a, **k):
    m = STATE["media"]
    h, rest = divmod(m, 3600)
    mi, se = divmod(rest, 60)
    return f"frame=1 time={int(h):02d}:{int(mi):02d}:{se:05.2f} bitrate=1k speed={STATE['speed']:.2f}x\r"


tel.sh = fake_sh
tel.time.time = lambda: STATE["now"]


def poll(media, after=60.0, speed=1.0):
    """One collect, `after` seconds after the last, finding ffmpeg at `media`
    seconds of media time and reporting `speed` as its lifetime average."""
    STATE["now"] += after
    STATE["media"], STATE["speed"] = media, speed
    return tel.encoder([], True)


class EncoderRate(unittest.TestCase):
    def setUp(self):
        tel._enc_prev[0], tel._enc_prev[1] = 0.0, None

    def test_a_steady_stream_reads_realtime(self):
        poll(300.0)
        r = poll(360.0)
        self.assertEqual(r["speed_now"], 1.0)
        self.assertFalse(r["behind"])

    def test_a_stall_is_behind(self):
        poll(300.0)
        r = poll(305.0)
        self.assertEqual(r["speed_now"], 0.08)
        self.assertTrue(r["behind"])

    def test_a_restart_inside_the_gap_is_skipped(self):
        # the old process had written 20 s, the new one 25 s a minute later
        poll(20.0)
        r = poll(25.0)
        self.assertIsNone(r["speed_now"])
        self.assertFalse(r["behind"])
        # and the next pair is measured as usual
        r = poll(85.0)
        self.assertEqual(r["speed_now"], 1.0)

    def test_a_new_process_that_stalls_at_once_is_still_caught(self):
        poll(20.0)
        poll(25.0)                      # restart inside the gap, skipped
        # 60 s later it has written 2 s more; its lifetime speed shows its age
        r = poll(27.0, speed=27.0 / 85)
        self.assertEqual(r["speed_now"], 0.03)
        self.assertTrue(r["behind"])

    def test_a_restart_with_media_time_going_back_is_skipped(self):
        poll(3000.0)
        r = poll(40.0)
        self.assertIsNone(r["speed_now"])

    def test_the_first_poll_has_no_rate(self):
        self.assertIsNone(poll(5000.0)["speed_now"])


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
