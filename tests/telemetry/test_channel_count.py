#!/usr/bin/env python3
"""The programme's channel count comes from the Opus header in the init segment.

The dashboard (telemetry/collect.py, stream_format) and the end-to-end scripts
(scripts/lib/programme-channels.py) took it from the manifest's
AudioChannelConfiguration. Its value is the code of a loudspeaker layout
(ISO/IEC 23003-3), where 16 means 5.1.4, and ambisonics has no code. FFmpeg and
GPAC wrote the channel count there; with the fixes earshot carries they leave
the element out for ambisonics.

Run:  python3 tests/telemetry/test_channel_count.py

Every case runs through both readers: manifests with the old value and without
the element, the file names of both packagers, WebM, several Periods, and a
header that is not there.
"""
import functools
import http.server
import importlib.util
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import threading
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="channel-count-test-")
DASH = os.path.join(TMP, "dash")
os.environ.update(TEL_DATA=TMP, TEL_DASH=DASH, TEL_HOST="test-host")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)
HELPER = os.path.join(REPO, "scripts/lib/programme-channels.py")

SCHEME = "urn:mpeg:dash:23003:3:audio_channel_configuration:2011"


def mp4(ch):
    """An fMP4 init segment with an Opus track; the word dOps also stands in a
    title in front of it, which is no box."""
    dops = struct.pack(">I4sBBHIhB", 19, b"dOps", 0, ch, 312, 48000, 0, 2)
    return b"\0\0\0\x18ftypiso6\0\0\0\0iso6mp41" + b"title dOps \0" + dops + b"\0" * 16


def webm(ch):
    return b"\x1a\x45\xdf\xa3webm" + b"OpusHead" + bytes([1, ch]) + struct.pack("<HIhB", 312, 48000, 0, 2)


def element(value):
    return "" if value is None else '<AudioChannelConfiguration schemeIdUri="%s" value="%s"/>' % (SCHEME, value)


def ffmpeg_period(value, ext="m4s", keepalive="mp4a.40.2", pid="0"):
    """A Period as ffmpeg's DASH muxer writes it: everything on the Representation."""
    def rep(i, kind, codecs, attrs, acc=""):
        return ('<AdaptationSet contentType="%s"><Representation id="%d" codecs="%s" %s>%s'
                '<SegmentTemplate timescale="48000" initialization="init-stream$RepresentationID$.%s" '
                'media="chunk-stream$RepresentationID$-$Number%%05d$.%s"/></Representation></AdaptationSet>'
                % (kind, i, codecs, attrs, acc, ext, ext))
    return '<Period id="%s" start="PT0S">' % pid + rep(
        0, "video", "avc1.640028", 'bandwidth="8000000" width="3840" height="1920"') + rep(
        1, "audio", "opus", 'bandwidth="1536000" audioSamplingRate="48000"', element(value)) + rep(
        2, "audio", keepalive, 'bandwidth="8000" audioSamplingRate="48000"', element(2)) + "</Period>"


def gpac_period(run, value, width=3840):
    """A Period as GPAC writes it: the template on the AdaptationSet, the run in the names."""
    def aset(i, codecs, attrs, acc=""):
        return ('<AdaptationSet><SegmentTemplate initialization="%s-init-stream$RepresentationID$.mp4" '
                'media="%s-chunk-stream$RepresentationID$-$Number%%05d$.m4s"/>'
                '<Representation id="%d" codecs="%s" %s>%s</Representation></AdaptationSet>'
                % (run, run, i, codecs, attrs, acc))
    return '<Period id="%s">' % run + aset(
        0, "avc1.640028", 'bandwidth="8000000" width="%d" height="1920"' % width) + aset(
        1, "Opus", 'bandwidth="1536000" audioSamplingRate="48000"', element(value)) + aset(
        2, "mp4a.40.2", 'bandwidth="8000" audioSamplingRate="48000"', element(2)) + "</Period>"


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


class ChannelCount(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=TMP))
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        shutil.rmtree(TMP)

    def put(self, periods, **files):
        """files: name=bytes, with __ for a dash and _dot_ for a dot."""
        shutil.rmtree(DASH, ignore_errors=True)
        os.makedirs(DASH)
        with open(os.path.join(DASH, "show.mpd"), "w") as f:
            f.write('<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic">%s</MPD>'
                    % "".join(periods))
        for name, data in files.items():
            with open(os.path.join(DASH, name.replace("__", "-").replace("_dot_", ".")), "wb") as f:
                f.write(data)

    def helper(self, where):
        r = subprocess.run([sys.executable, HELPER, where], capture_output=True, text=True, timeout=20)
        return int(r.stdout) if r.returncode == 0 else r.stderr

    def both(self, count, order):
        """The dashboard, and the scripts' helper from a file and over HTTP."""
        f = tel.stream_format()
        self.assertEqual((f["audio_channels"], f["ambisonic_order"]), (count, order))
        self.assertEqual(self.helper(os.path.join(DASH, "show.mpd")), count)
        self.assertEqual(self.helper("http://127.0.0.1:%d/dash/show.mpd" % self.srv.server_address[1]), count)
        return f

    def test_ffmpeg_manifest_with_the_old_value(self):
        self.put([ffmpeg_period(16)], init__stream1_dot_m4s=mp4(16))
        self.both(16, 3)

    def test_ffmpeg_manifest_without_the_element(self):
        self.put([ffmpeg_period(None)], init__stream1_dot_m4s=mp4(16))
        f = self.both(16, 3)
        self.assertEqual((f["spatial_audio"], f["resolution"], f["audio_codec"], f["sample_rate"]),
                         ("3rd-order Ambisonics", "3840x1920", "Opus", 48000))

    def test_first_order_without_the_element(self):
        self.put([ffmpeg_period(None)], init__stream1_dot_m4s=mp4(4))
        self.both(4, 1)

    def test_gpac_manifest_with_the_old_value(self):
        self.put([gpac_period("run0001", 16)], run0001__init__stream1_dot_mp4=mp4(16))
        self.both(16, 3)

    def test_gpac_manifest_without_the_element(self):
        self.put([gpac_period("run0001", None)], run0001__init__stream1_dot_mp4=mp4(16))
        self.both(16, 3)

    def test_the_value_is_a_layout_code_not_a_count(self):
        # 6.1 is code 11 and 7.1 code 12
        self.put([ffmpeg_period(12)], init__stream1_dot_m4s=mp4(8))
        self.both(8, None)

    def test_webm_with_an_opus_keepalive(self):
        self.put([ffmpeg_period(None, "webm", "opus")], init__stream1_dot_webm=webm(16), init__stream2_dot_webm=webm(2))
        self.both(16, 3)

    def test_the_newest_period_counts(self):
        self.put([gpac_period("run0001", None, 3840), gpac_period("run0002", None, 1920)],
                 run0001__init__stream1_dot_mp4=mp4(16), run0002__init__stream1_dot_mp4=mp4(4))
        self.assertEqual(self.both(4, 1)["resolution"], "1920x1920")

    def test_a_period_without_media_is_passed_over(self):
        self.put([gpac_period("run0001", None), '<Period id="run0002"/>'], run0001__init__stream1_dot_mp4=mp4(16))
        self.both(16, 3)

    def test_no_init_segment(self):
        # the old value must not stand in for the header
        self.put([ffmpeg_period(16)])
        f = tel.stream_format()
        self.assertEqual((f["audio_channels"], f["spatial_audio"], f["resolution"]), (None, None, "3840x1920"))
        self.assertEqual((f["audio_bitrate"], f["audio_codec"], f["sample_rate"]), (1536000, "Opus", 48000))
        self.assertIn("init-stream1.m4s", self.helper(os.path.join(DASH, "show.mpd")))

    def test_an_init_segment_without_an_opus_header(self):
        self.put([ffmpeg_period(16)], init__stream1_dot_m4s=b"\0" * 200)
        self.assertIsNone(tel.stream_format()["audio_channels"])
        self.assertIn("no Opus header", self.helper(os.path.join(DASH, "show.mpd")))

    def test_a_header_cut_short(self):
        for cut in (b"\0\0\0\x13dOps", b"\0\0\0\x13dOps\0", b"\0\0\0\x08dOps\0\x10", b"OpusHead\x01"):
            with self.subTest(header=cut):
                self.put([ffmpeg_period(16)], init__stream1_dot_m4s=cut)
                self.assertIsNone(tel.stream_format()["audio_channels"])
                self.assertIn("no Opus header", self.helper(os.path.join(DASH, "show.mpd")))

    def test_no_opus_track(self):
        self.put([ffmpeg_period(16).replace('codecs="opus"', 'codecs="mp4a.40.2"')], init__stream1_dot_m4s=b"\0" * 200)
        self.assertIsNone(tel.stream_format()["audio_channels"])
        self.assertIn("no Opus track", self.helper(os.path.join(DASH, "show.mpd")))


if __name__ == "__main__":
    unittest.main()
