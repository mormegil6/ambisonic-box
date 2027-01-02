#!/usr/bin/env python3
"""The page takes the ambisonic order from the Opus stream's own header.

orderFromMpd (services/hoast-player/js/player.js) used to read the channel
count only from the manifest's AudioChannelConfiguration. FFmpeg's DASH muxer
writes a plain count there under a scheme that expects a layout code (FFmpeg
#26837), and a proposed fix writes the code instead or drops the element for
counts with no code, 16-channel ambisonics among them. The page now reads the
count from the init segment (dOps in fMP4, OpusHead in WebM) and uses the
manifest only when the header cannot be read.

Run:  python3 tests/player-page/test_hoa_order.py

Checks, with orderFromMpd run in node against a local HTTP server:
  - the header's count wins over a manifest that says something else;
  - a manifest with no AudioChannelConfiguration still gives the right order;
  - a missing init segment falls back to the manifest's count;
  - the stereo AAC keep-alive set is never read;
  - an on-demand WebM set (BaseURL plus Initialization range) is read from
    its byte range, and only that much of the file is used when the server
    ignores Range (Python's server does);
  - the real VOD and live init segments, when present in this checkout;
  - a manifest that cannot be read gives the default order 3, or the caller's
    own value for an unknown order (the live page's join passes null);
  - a fetch that never answers gives up after ORDER_FETCH_MS (here 1 s) with
    that value, instead of leaving the caller waiting for good.
"""
import functools
import glob
import http.server
import json
import os
import re
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
JS = os.path.join(REPO, "services", "hoast-player", "js", "player.js")


def function_source(text, name):
    m = re.search(r"^function " + name + r"\(.*?^}", text, re.S | re.M)
    return m.group(0) if m else None


def dops_init(ch):
    """A minimal fMP4 init with an Opus sample entry and its dOps box."""
    dops = struct.pack(">I4sBBHIhB", 19, b"dOps", 0, ch, 312, 48000, 0, 255 if ch > 8 else 1)
    return b"\x00\x00\x00\x18ftypiso6\x00\x00\x00\x00iso6mp41" + b"\x00" * 40 + dops + b"\x00" * 16


def opushead(ch):
    return b"OpusHead" + bytes([1, ch]) + struct.pack("<HIhB", 312, 48000, 0, 255)


MPD_LIVE = """<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="dynamic">
 <Period id="0" start="PT0S">
  <AdaptationSet id="0" contentType="video">
   <Representation id="0" mimeType="video/mp4" codecs="avc1.640028" bandwidth="8000000" width="3840" height="1920">
    <SegmentTemplate timescale="90000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s"/>
   </Representation>
  </AdaptationSet>
  <AdaptationSet id="1" contentType="audio">
   <Representation id="1" mimeType="audio/mp4" codecs="opus" bandwidth="1536000" audioSamplingRate="48000">
    {acc}
    <SegmentTemplate timescale="48000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s"/>
   </Representation>
  </AdaptationSet>
  <AdaptationSet id="2" contentType="audio">
   <Representation id="2" mimeType="audio/mp4" codecs="mp4a.40.2" bandwidth="8000" audioSamplingRate="48000">
    <AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="2"/>
    <SegmentTemplate timescale="48000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s"/>
   </Representation>
  </AdaptationSet>
 </Period>
</MPD>
"""
ACC = '<AudioChannelConfiguration schemeIdUri="urn:mpeg:dash:23003:3:audio_channel_configuration:2011" value="{n}"/>'

MPD_ONDEMAND = """<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static">
<Period>
<AdaptationSet id="0" mimeType="audio/webm" codecs="opus" audioSamplingRate="48000">
<Representation id="0" bandwidth="1794641">
<BaseURL>whole.webm</BaseURL>
<SegmentBase indexRange="{a}-{b}"><Initialization range="0-{end}" /></SegmentBase>
</Representation>
</AdaptationSet>
</Period>
</MPD>
"""

HARNESS = r"""
globalThis.location = { href: process.argv[2] };
const attrs = {};
globalThis.document = { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } };
globalThis.window = { console: { log() {}, warn() {} } };
%s
const unknown = process.argv[4] === undefined ? undefined : JSON.parse(process.argv[4]);
orderFromMpd(process.argv[3], unknown).then(o => {
  console.log(JSON.stringify({ order: o, attr: attrs['data-hoa-order'] || null, ver: LAST_MPD_VER }));
});
"""


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_GET(self):
        if self.path.startswith("/hang"):   # a stalled connection: the request is read, nothing is answered
            time.sleep(20)
            return
        super().do_GET()


class Server(http.server.ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, request, client_address):
        pass   # the page cancels the on-demand read after the header: a broken pipe is expected


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class HoaOrder(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        text = open(JS).read()
        src = ["var LAST_MPD_VER = '';", "var ORDER_FETCH_MS = 1000;"]
        for name in ("mpdFingerprint", "opusSetsFromMpd", "opusChannelsFromInit", "readPrefix", "orderFromMpd"):
            f = function_source(text, name)
            assert f, "player.js has no function " + name
            src.append(f)
        cls.dir = tempfile.mkdtemp()
        cls.harness = os.path.join(cls.dir, "h.js")
        open(cls.harness, "w").write(HARNESS % "\n".join(src))
        cls.srv = Server(("127.0.0.1", 0), functools.partial(Quiet, directory=cls.dir))
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        cls.base = "http://127.0.0.1:%d/" % cls.srv.server_address[1]

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        shutil.rmtree(cls.dir)

    def put(self, sub, files):
        d = os.path.join(self.dir, sub)
        os.makedirs(d, exist_ok=True)
        for name, data in files.items():
            with open(os.path.join(d, name), "wb") as f:
                f.write(data if isinstance(data, bytes) else data.encode())

    def order(self, mpd_path, *unknown):
        out = subprocess.run(["node", self.harness, self.base + "page.html", self.base + mpd_path] + [json.dumps(u) for u in unknown],
                             capture_output=True, text=True, timeout=30)
        self.assertEqual(out.returncode, 0, out.stderr)
        return json.loads(out.stdout.strip().splitlines()[-1])

    def test_header_wins_over_manifest(self):
        self.put("a", {"m.mpd": MPD_LIVE.replace("{acc}", ACC.format(n=16)), "init-stream1.m4s": dops_init(4),
                       "init-stream2.m4s": b"\x00" * 64})
        self.assertEqual(self.order("a/m.mpd")["attr"], "1:4")

    def test_no_channel_configuration(self):
        self.put("b", {"m.mpd": MPD_LIVE.replace("{acc}", ""), "init-stream1.m4s": dops_init(16)})
        r = self.order("b/m.mpd")
        self.assertEqual((r["order"], r["attr"]), (3, "3:16"))
        self.assertTrue(r["ver"], "the manifest fingerprint is still set")

    def test_missing_init_uses_manifest(self):
        self.put("c", {"m.mpd": MPD_LIVE.replace("{acc}", ACC.format(n=4))})
        self.assertEqual(self.order("c/m.mpd")["attr"], "1:4")

    def test_keepalive_not_read(self):
        # No header and no count on the Opus set: the keep-alive's value="2" must not be taken.
        self.put("d", {"m.mpd": MPD_LIVE.replace("{acc}", "")})
        self.assertEqual(self.order("d/m.mpd")["attr"], "3:16")

    def test_ondemand_webm_range(self):
        head = b"\x1a\x45\xdf\xa3" + b"\x00" * 100 + b"\x63\xa2\x93" + opushead(25)
        whole = head + b"\x00" * 100 + opushead(4) * 100000   # past the range, a header that must not be read
        self.put("e", {"m.mpd": MPD_ONDEMAND.format(a=len(whole) - 10, b=len(whole) - 1, end=len(head) - 1),
                       "whole.webm": whole})
        self.assertEqual(self.order("e/m.mpd")["attr"], "4:25")

    def test_unreadable_manifest(self):
        self.assertEqual(self.order("missing/m.mpd")["order"], 3)
        self.assertIsNone(self.order("missing/m.mpd", None)["order"])
        # a manifest that names no count, whose header does not load, is unknown too
        self.put("f", {"m.mpd": MPD_LIVE.replace("{acc}", "")})
        self.assertIsNone(self.order("f/m.mpd", None)["order"])
        # and a readable one is read as ever
        self.put("g", {"m.mpd": MPD_LIVE.replace("{acc}", ""), "init-stream1.m4s": dops_init(4)})
        self.assertEqual(self.order("g/m.mpd", None)["order"], 1)

    def test_fetch_that_never_answers(self):
        t = time.monotonic()
        self.assertIsNone(self.order("hang/m.mpd", None)["order"])
        self.assertLess(time.monotonic() - t, 8, "gave up after ORDER_FETCH_MS")
        self.assertEqual(self.order("hang/m.mpd")["order"], 3)

    def test_real_init_segments(self):
        found = 0
        paths = glob.glob(os.path.join(REPO, "content/vod/dash/directions/*/audio_init.m4s"))
        for p, ch in [(f, 16) for f in paths + [os.path.join(REPO, "studies/av-offset/fx-live/init-stream1.m4s")]]:
            if not os.path.exists(p):
                continue
            found += 1
            sub = "r%d" % found
            self.put(sub, {"m.mpd": MPD_LIVE.replace("{acc}", ""), "init-stream1.m4s": open(p, "rb").read()})
            self.assertEqual(self.order(sub + "/m.mpd")["attr"], "3:%d" % ch, p)
        if not found:
            self.skipTest("no packaged init segments in this checkout")


if __name__ == "__main__":
    unittest.main(verbosity=2)
