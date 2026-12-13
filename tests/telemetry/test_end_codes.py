#!/usr/bin/env python3
"""Why a guest session ended, as the code the player page translates.

The page picks its English or Polish sentence by /api/live's last_end_code, not
by reading the English reason, so every way a session can end must arrive with
a code: telemetry's own endings through _end_code, and the SRT gateway's
refusals through /gw/session/reject's code (and, for a wrong audio layout, the
track and channel counts the Polish sentence needs).

Run:  python3 tests/telemetry/test_end_codes.py
"""
import http.client
import importlib.util
import json
import os
import socketserver
import sys
import tempfile
import threading
import time
import types
import unittest
import urllib.parse

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="end-codes-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, GUEST_ENABLED="1",
                  GUEST_GW_SECRET="test-secret", SRT_MODE="guest")


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, os.path.join(REPO, path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# gi stub: gateway.py only needs the names to exist at import time
gi = types.ModuleType("gi")
gi.require_version = lambda *a: None
repo = types.ModuleType("gi.repository")
for n in ("Gst", "GLib", "Gio"):
    setattr(repo, n, types.SimpleNamespace(init=lambda *a: None))
sys.modules.update({"gi": gi, "gi.repository": repo})
gw = load("gateway", "services/srt-gateway/gateway.py")
tel = load("collect", "telemetry/collect.py")
for fn in ("source_stop", "telegram", "_resume_after_guest", "_refresh_pub_endpoint",
           "_grace_timer_arm"):
    setattr(tel, fn, lambda *a, **k: None)
tel._gw_peer_role = lambda peer: "guest"     # the loopback test client is "the gateway"

# The codes the player page's classify() (services/hoast-player/js/notices.js) has a sentence for.
PAGE_CODES = {"grace_expired", "session_cap", "operator_kill", "owner_broadcast",
              "no_output", "projection", "audio_layout", "channels_unresolved"}


def free_slot():
    with tel._guest_lock:
        tel._guest.update(state="free", name=None, addr=None, start=None, kill=False,
                          terminating=None, last_end=None, last_end_reason=None,
                          last_end_code=None, last_end_args=None)


class TelemetryEndings(unittest.TestCase):
    def test_every_own_reason_has_a_code(self):
        reasons = {
            tel.GRACE_END_REASON: "grace_expired",
            tel.CAP_END_REASON: "session_cap",
            tel.KILL_END_REASON: "operator_kill",
            tel.OWNER_END_REASON: "owner_broadcast",
            tel.NO_OUTPUT_PREFIX + " (ambisonic audio required: 4 or 16 channels)": "no_output",
            f"{tel.TEMP_PREFIX}86C (limit 85C)": "temperature",
            f"{tel.RATE_PREFIX}61.0 Mbps exceeds this server's limit of 60 Mbps": "bitrate",
        }
        for reason, code in reasons.items():
            self.assertEqual(tel._end_code(reason), code, reason)
        self.assertIsNone(tel._end_code("something new"))
        self.assertIsNone(tel._end_code(None))

    def test_page_knows_every_code_it_gets_advice_for(self):
        with open(os.path.join(REPO, "services/hoast-player/js/notices.js"), encoding="utf-8") as f:
            page = f.read()
        for code in PAGE_CODES:
            self.assertIn(f"code === '{code}'", page, code)
        for code in tel.GATEWAY_END_CODES:
            self.assertIn(code, PAGE_CODES | {"video_codec"}, code)

    def test_a_kill_before_the_next_ping_still_ends_as_a_kill(self):
        # guest_kill on a live session sets only kill; if the publisher leaves
        # before the update ping turns it into terminating, the session must
        # not drift into grace and end as "grace expired"
        free_slot()
        with tel._guest_lock:
            tel._guest.update(state="live", name="kevin", addr="198.51.100.7",
                              start=time.time() - 60, kill=True)
        tel.guest_done("kevin")
        ep = tel.guest_public()
        self.assertEqual(ep["state"], "free")
        self.assertEqual(ep["last_end_code"], "operator_kill")

    def test_a_state_file_from_before_the_codes_gets_one(self):
        free_slot()
        with open(tel.GSTATE, "w") as f:
            json.dump({"state": "free", "last_end": time.time(),
                       "last_end_reason": tel.GRACE_END_REASON}, f)
        tel._guest_boot()
        self.assertEqual(tel.guest_public()["last_end_code"], "grace_expired")

    def test_an_ended_session_publishes_its_code(self):
        free_slot()
        with tel._guest_lock:
            tel._guest.update(state="grace", name="kevin", addr="198.51.100.7")
            tel._guest_end_locked(tel.GRACE_END_REASON)
        ep = tel.guest_public()
        self.assertEqual(ep["last_end_reason"], "grace expired")
        self.assertEqual(ep["last_end_code"], "grace_expired")
        self.assertNotIn("last_end_args", ep)


class GatewayRefusals(unittest.TestCase):
    def setUp(self):
        free_slot()

    def test_audio_layout_carries_its_numbers(self):
        tel.gw_reject("guest", "unusable audio: 1 track(s) x 2 ch; expected 4x4 or 1x4",
                      "audio_layout", "1", "2")
        ep = tel.guest_public()
        self.assertEqual(ep["last_end_code"], "audio_layout")
        self.assertEqual(ep["last_end_args"], {"tracks": 1, "channels": 2})

    def test_channels_unresolved_carries_the_track_count(self):
        tel.gw_reject("guest", "4 audio track(s) but channel count never resolved",
                      "channels_unresolved", "4")
        ep = tel.guest_public()
        self.assertEqual((ep["last_end_code"], ep["last_end_args"]),
                         ("channels_unresolved", {"tracks": 4}))

    def test_the_route_passes_code_and_numbers_through(self):
        srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), tel.dashboard_handler())
        srv.daemon_threads = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            c = http.client.HTTPConnection("127.0.0.1", srv.server_address[1], timeout=5)
            c.request("GET", "/gw/session/reject?gw=test-secret&reason=unusable%20audio"
                             "&code=audio_layout&tracks=1&channels=2")
            self.assertEqual(c.getresponse().status, 200)
            c.close()
        finally:
            srv.shutdown()
            srv.server_close()
        ep = tel.guest_public()
        self.assertEqual((ep["last_end_code"], ep["last_end_args"]),
                         ("audio_layout", {"tracks": 1, "channels": 2}))

    def test_audio_layout_without_numbers_falls_back_to_the_text(self):
        tel.gw_reject("guest", "unusable audio", "audio_layout", None, None)
        self.assertIsNone(tel.guest_public()["last_end_code"])

    def test_an_unknown_code_is_dropped(self):
        tel.gw_reject("guest", "something new", "made_up")
        ep = tel.guest_public()
        self.assertEqual(ep["last_end_reason"], "something new")
        self.assertIsNone(ep["last_end_code"])

    def test_the_gateway_sends_the_code(self):
        sent = []

        class Answer:
            def read(self):
                return b"{}"
        real = gw.urllib.request.urlopen
        gw.urllib.request.urlopen = lambda url, timeout=None: sent.append(url) or Answer()
        try:
            gw.Gateway._notify_reject(None, "unusable audio: 1 track(s) x 2 ch",
                                      code="audio_layout", tracks=1, channels=2)
            gw.Gateway._notify_reject(None, "unsupported video codec 'vp9'", code="video_codec")
        finally:
            gw.urllib.request.urlopen = real
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(sent[0]).query)
        self.assertEqual((q["code"], q["tracks"], q["channels"]), (["audio_layout"], ["1"], ["2"]))
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(sent[1]).query)
        self.assertEqual(q["code"], ["video_codec"])
        self.assertNotIn("tracks", q)


class StallCause(unittest.TestCase):
    """The stall guard names the SRT receive buffer only when the gateway's
    RcvbufErrors counter grew during the session, the audio layout only when
    it did not, and neither when the counter could not be read."""
    SNMP = ("Ip: Forwarding DefaultTTL\nIp: 1 64\n"
            "Udp: InDatagrams NoPorts InErrors OutDatagrams RcvbufErrors SndbufErrors InCsumErrors IgnoredMulti MemErrors\n"
            "Udp: 9000 0 412 300 412 0 0 0 0\n"
            "UdpLite: InDatagrams NoPorts InErrors OutDatagrams RcvbufErrors SndbufErrors InCsumErrors IgnoredMulti MemErrors\n"
            "UdpLite: 0 0 0 0 0 0 0 0 0\n")

    def test_the_counter_is_read_from_the_udp_lines(self):
        self.assertEqual(tel.udp_rcvbuf_errors(self.SNMP), 412)
        self.assertIsNone(tel.udp_rcvbuf_errors(""))
        self.assertIsNone(tel.udp_rcvbuf_errors("Udp: InDatagrams\nUdp: 5\n"))

    def test_a_grown_counter_names_the_receive_buffer(self):
        detail, cause = tel.stall_cause(10, 412)
        self.assertIn("receive buffer", detail)
        self.assertIn("402 datagrams", cause)
        self.assertIn("rmem_max", cause)
        self.assertEqual(tel._end_code(f"{tel.NO_OUTPUT_PREFIX} ({detail})"), "no_output")

    def test_a_still_counter_names_the_layout(self):
        detail, cause = tel.stall_cause(412, 412)
        self.assertIn("4 or 16 channels", detail)
        self.assertNotIn("rmem", cause)

    def test_an_unread_counter_names_both(self):
        for before, after in ((None, 5), (5, None), (None, None)):
            detail, cause = tel.stall_cause(before, after)
            self.assertIn("audio layout", cause)
            self.assertIn("DEPLOYMENT.md", cause)


if __name__ == "__main__":
    unittest.main(verbosity=2)
