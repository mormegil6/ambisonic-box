#!/usr/bin/env python3
"""How deep the live timeline is (_timeline_span), which a player pinned to a
live delay waits for: over one Period and several, and with a last S element
whose @r is negative, which repeats until the next S@t, the end of the Period
or the next update (ISO/IEC 23009-1 5.3.9.6) and counted as nothing before.

Run:  python3 tests/telemetry/test_timeline_span.py
"""
import importlib.util
import os
import tempfile
import unittest
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta, timezone

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="timeline-span-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, TEL_HOST="test-host")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)


def period(attrs, video, audio, pto=0):
    """A Period with a video track in units of 1/1000 s and an audio track in 1/48000 s."""
    def track(kind, scale, s):
        return ('<AdaptationSet contentType="%s"><SegmentTemplate timescale="%d" presentationTimeOffset="%d">'
                '<SegmentTimeline>%s</SegmentTimeline></SegmentTemplate></AdaptationSet>' % (kind, scale, pto * scale, s))
    return '<Period %s>%s%s</Period>' % (attrs, track("video", 1000, video), track("audio", 48000, audio))


def span(*periods, on_air_s=100):
    ast = (datetime.now(timezone.utc) - timedelta(seconds=on_air_s)).strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    return tel._timeline_span(ET.fromstring(
        '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic" availabilityStartTime="%s">%s</MPD>'
        % (ast, "".join(periods))))


V20, A20 = '<S t="0" d="2000" r="9"/>', '<S t="0" d="96000" r="9"/>'
V_OPEN, A_OPEN = '<S t="0" d="2000" r="-1"/>', '<S t="0" d="96000" r="-1"/>'


class TimelineSpan(unittest.TestCase):
    def test_one_period(self):
        self.assertAlmostEqual(span(period('start="PT0S"', V20, A20)), 20)

    def test_shorter_track_counts(self):
        self.assertAlmostEqual(span(period('start="PT0S"', V20, '<S t="0" d="96000" r="7"/>')), 16)

    def test_periods_with_a_gap(self):
        self.assertAlmostEqual(span(period('start="PT0S" duration="PT20S"', V20, A20),
                                    period('start="PT24S"', V20, A20)), 44)

    def test_negative_r_runs_to_now(self):
        self.assertAlmostEqual(span(period('start="PT0S"', V_OPEN, A_OPEN)), 100, delta=1)

    def test_negative_r_in_a_later_period(self):
        # on air for 100 s; the open Period starts at 60 s, its media times at 7 s
        self.assertAlmostEqual(span(period('start="PT60S"', '<S t="7000" d="2000" r="-1"/>',
                                           '<S t="336000" d="96000" r="-1"/>', pto=7)), 40, delta=1)

    def test_negative_r_runs_to_the_end_of_the_period(self):
        self.assertAlmostEqual(span(period('start="PT0S" duration="PT30S"', V_OPEN, A_OPEN)), 30)

    def test_negative_r_runs_to_the_next_s(self):
        self.assertAlmostEqual(span(period('start="PT0S"', '<S t="0" d="2000" r="-1"/><S t="12000" d="1000"/>',
                                           '<S t="0" d="96000" r="-1"/><S t="576000" d="48000"/>')), 13)


if __name__ == "__main__":
    unittest.main()
