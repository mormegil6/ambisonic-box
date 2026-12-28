#!/usr/bin/env python3
"""The sender-declared projection, end to end through the two programs that
handle it, without containers: the SRT gateway's streamid parsing and checks
(services/srt-gateway/gateway.py) and telemetry's bookkeeping and what
/api/live reports (telemetry/collect.py).

Run:  python3 tests/projection/test_projection.py

Both modules are imported as they are. The gateway imports GStreamer, which
this needs none of, so `gi` is stubbed. Telemetry's side effects (docker, the
demo-loop handover, Telegram) are replaced with no-ops; its state files go to a
temporary directory. The Routes tests start telemetry's own HTTP server on a
free loopback port. The video probe test needs ffmpeg and ffprobe on PATH and
is skipped without them.
"""
import importlib.util
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
import types
import unittest
import urllib.error
import urllib.request

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="projection-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, GUEST_ENABLED="1",
                  GUEST_GW_SECRET="test-secret", SRT_DIRECT="0")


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

for fn in ("source_stop", "telegram", "_resume_after_guest", "_refresh_pub_endpoint"):
    setattr(tel, fn, lambda *a, **k: None)
tel._handover_settled = lambda s: (True, "")

# rtmp-ingest's stat page, which telemetry asks who is publishing on the owner
# application. ingest("a", "b") lists those publish names from now on,
# ingest() lists nobody, ingest(None) makes the page unreadable (no answer).
_listed = []


def ingest(*names):
    _listed[:] = names


def _stat_page(cmd):
    if "/stat" not in cmd or _listed == [None]:
        return ""
    return ("<rtmp><server><application><name>owner</name><live>"
            + "".join(f"<stream><name>{n}</name><time>1</time><client><publishing/>"
                      f"</client></stream>" for n in _listed)
            + "</live></application></server></rtmp>")


tel.sh = _stat_page


def reset():
    ingest()
    with tel._owner_lock:
        tel._owner.update(live=False, name=None, since=None, session=None,
                          projection=None, via_ingest=False)
        tel._owner_seen.clear()
        tel._owner_wait_close_locked()      # an owner's reconnect window
    with tel._guest_lock:
        tel._guest.update(state="free", name=None, addr=None, start=None,
                          kill=False, terminating=None, cooldown_until=None,
                          last_end=None, last_end_reason=None, direct=False,
                          session=None, projection=None)
    tel._projection_notice[0] = None
    tel.OSTATE.unlink(missing_ok=True)


class GatewayParsing(unittest.TestCase):
    def test_streamid_forms(self):
        cases = {
            "owner": ("owner", None),
            "": ("", None),
            "owner,projection=180-3d": ("owner", "180-3d"),
            "owner,projection=180-2d": ("owner", "180-2d"),
            "owner,projection=": ("owner", ""),
            "kevin,projection=360-2d": ("kevin", "360-2d"),
            # the sender's text exactly as sent: an alias is read later
            "owner,projection=180": ("owner", "180"),
            "kevin,projection=360": ("kevin", "360"),
            "#!::r=owner,m=publish": ("owner", None),
            "#!::r=owner,m=publish,projection=180-3d": ("owner", "180-3d"),
            "#!::m=publish,projection=180-2d,r=studio": ("studio", "180-2d"),
            "#!::m=publish": ("", None),
            # a field that is not projection= is ignored, not glued to the name
            "owner,colour=red": ("owner", None),
            "projection=180-2d": ("", "180-2d"),
        }
        for sid, want in cases.items():
            self.assertEqual(gw.parse_streamid(sid), want, sid)

    def test_name_is_still_sanitized(self):
        name, proj = gw.parse_streamid("ow/ner?x,projection=180-3d")
        self.assertEqual((gw.sanitize(name), proj), ("ownerx", "180-3d"))

    def test_check_projection(self):
        for mod in (gw, tel):
            check = getattr(mod, "check_projection", None) or mod._projection_check
            self.assertEqual(check(None), (None, None))
            for v in ("360-2d", "360-3d", "180-2d", "180-3d"):
                self.assertEqual(check(v), (v, None))
            self.assertEqual(check("180-3D"), ("180-3d", None))
            self.assertEqual(check(" 360-3D "), ("360-3d", None))
            # read tolerantly, as ever: case and spaces around the value
            self.assertEqual(check("180-2D"), ("180-2d", None))
            self.assertEqual(check(" 180-2d "), ("180-2d", None))
            self.assertEqual(check("360-2D"), ("360-2d", None))
            # plain 360 and 180 are the same values, spelled as before 360-2d
            # and 180-2d existed, with the same tolerance
            for alias, value in (("360", "360-2d"), ("180", "180-2d"),
                                 (" 360 ", "360-2d"), ("180 ", "180-2d")):
                self.assertEqual(check(alias), (value, None), alias)
            # an alias is only a whole value, never part of one
            for text in ("360-3", "180-", "1800", "360d"):
                self.assertIsNone(check(text)[0], text)
            value, err = check("vr180")
            self.assertIsNone(value)
            self.assertEqual(err, "unknown projection 'vr180'; use 360-2d, 360-3d, 180-2d or 180-3d")
            # the player's own names are not the box's values
            for text in ("360_TB", "180_LR", "360-3"):
                self.assertIsNone(check(text)[0], text)
            # the quoted text goes on a public page: markup is stripped, length capped
            value, err = check("<script>alert(1)</script>" + "x" * 80)
            self.assertNotIn("<", err)
            self.assertLess(len(err), 90)
            # and it cannot carry a host name
            self.assertIn("'visitexamplecom'", check("visit.example.com")[1])
        # only telemetry treats an empty value as "nothing declared", and only
        # for the publish ARGUMENT, which nginx forwards empty when there is
        # none. A sender's own empty field is refused by both, in the same words
        self.assertEqual(tel._projection_check(""), (None, None))
        self.assertEqual(tel._projection_check("", field=True), gw.check_projection(""))
        self.assertIsNotNone(gw.check_projection("")[1])

    def test_both_programs_agree(self):
        self.assertEqual(gw.PROJECTIONS, tel.PROJECTIONS)
        self.assertEqual(gw.PROJECTION_ALIASES, tel.PROJECTION_ALIASES)
        self.assertEqual(gw.PROJECTION_HINT, tel.PROJECTION_HINT)
        for raw in ("360-2d", "180-2d", "180-3d", "360-3d", "nonsense", "180_LR",
                    "360", "180", "180-2D", " 180-2d ", ""):
            self.assertEqual(gw.check_projection(raw),
                             tel._projection_check(raw, field=True), raw)

    def test_the_player_page_agrees(self):
        # the player page (services/hoast-player/js/player.js) maps the same
        # values to the player's own names and reads the same aliases
        with open(os.path.join(REPO, "services/hoast-player/js/player.js"),
                  encoding="utf-8") as f:
            page = f.read()
        block = re.search(r"var PROJECTIONS = \{(.*?)\n\s*\};", page, re.S).group(1)
        keys = tuple(re.findall(r"^\s*'([^']+)'\s*:", block, re.M))
        self.assertEqual(keys, gw.PROJECTIONS)
        aliases = re.search(r"var PROJECTION_ALIASES = \{([^}]*)\}", page).group(1)
        self.assertEqual(dict(re.findall(r"'([^']+)'\s*:\s*'([^']+)'", aliases)),
                         gw.PROJECTION_ALIASES)

    def test_frame_shape(self):
        f = gw.check_frame_shape
        # each value on its own shape passes
        self.assertIsNone(f("360-2d", 3840, 1920))
        self.assertIsNone(f("180-3d", 5760, 2880))
        self.assertIsNone(f("180-2d", 2880, 2880))
        self.assertIsNone(f("360-3d", 3840, 3840))
        self.assertIsNone(f(None, 2880, 2880))         # nothing declared: never checked
        self.assertIsNone(f(None, 3840, 1920))
        self.assertIsNone(f("360-2d", 0, 0))           # probe did not resolve the size
        self.assertIsNone(f("360-3d", 0, 0))
        # a square picture declared as a 2:1 value
        self.assertEqual(f("360-2d", 2880, 2880),
                         "the picture is square (2880x2880), which fits "
                         "projection=360-3d or projection=180-2d, but the sender "
                         "declared 360-2d")
        self.assertIn("declared 180-3d", f("180-3d", 1920, 1920))
        # a 2:1 picture declared as a square value
        self.assertEqual(f("360-3d", 3840, 1920),
                         "the picture is twice as wide as it is high (3840x1920), "
                         "which fits projection=360-2d or projection=180-3d, but "
                         "the sender declared 360-3d")
        self.assertIn("declared 180-2d", f("180-2d", 3840, 1920))
        # a frame of any other shape is not judged
        for v in ("360-2d", "360-3d", "180-2d", "180-3d"):
            self.assertIsNone(f(v, 1920, 1080), v)     # 16:9
            self.assertIsNone(f(v, 2880, 1920), v)     # 3:2
        # within the tolerance either side
        self.assertIsNotNone(f("360-2d", 2000, 1950))
        self.assertIsNotNone(f("360-3d", 3900, 2000))
        # the gateway checks the value check_projection returned, so a square
        # picture sent as plain 360 is refused like one sent as 360-2d
        for raw in ("360", "360-2d"):
            value, _ = gw.check_projection(raw)
            self.assertIn("declared 360-2d", f(value, 2880, 2880), raw)
            self.assertIn("projection=180-2d", f(value, 2880, 2880), raw)
        # and a 2:1 picture sent as plain 180 like one sent as 180-2d
        for raw in ("180", "180-2d"):
            value, _ = gw.check_projection(raw)
            self.assertIn("declared 180-2d", f(value, 3840, 1920), raw)

    def test_rtmp_republish_carries_projection(self):
        gw.SRT_DIRECT = False
        gw.JOIN_MAP = "0.0-FL"
        cmd = gw.child_command("kevin", "198.51.100.7", 1, "h264", "180-3d")
        self.assertTrue(cmd[-1].endswith("&projection=180-3d"), cmd[-1])
        cmd = gw.child_command("kevin", "198.51.100.7", 1, "h264", None)
        self.assertNotIn("projection", cmd[-1])

    def test_plain_360_and_180_on_the_srt_route(self):
        # a streamid saved before 360-2d and 180-2d existed gives exactly what
        # the new spelling gives, all the way to what telemetry is told
        gw.SRT_DIRECT = False
        gw.JOIN_MAP = "0.0-FL"
        for old, new in (("360", "360-2d"), ("180", "180-2d"),
                         ("180 ", "180-2d"), ("360", "360-2D")):
            for form in ("owner,projection=%s", "#!::r=owner,m=publish,projection=%s",
                         "owner, Projection=%s"):
                a = gw.check_projection(gw.parse_streamid(form % old)[1])
                b = gw.check_projection(gw.parse_streamid(form % new)[1])
                self.assertEqual(a, b, form % old)
                self.assertEqual(a, (new.strip().lower(), None), form % old)
                cmd = gw.child_command("owner", "198.51.100.7", 1, "h264", a[0])
                self.assertTrue(cmd[-1].endswith("&projection=" + a[0]), cmd[-1])

    @unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "needs ffmpeg")
    def test_probe_video_size(self):
        for size, want in (("640x320", ("h264", 640, 320)), ("320x320", ("h264", 320, 320))):
            ts = subprocess.run(
                ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"testsrc=s={size}:r=25",
                 "-f", "lavfi", "-i", "anullsrc=cl=quad", "-t", "1", "-c:v", "libx264",
                 "-pix_fmt", "yuv420p", "-c:a", "aac", "-f", "mpegts", "pipe:1"],
                capture_output=True).stdout
            self.assertEqual(gw.probe_video(ts), want)
        self.assertEqual(gw.probe_video(b"not a transport stream"), ("", 0, 0))


class ShippedLinks(unittest.TestCase):
    """The links people copy, read with the gateway's own parser: a slip in a
    streamid there is refused for everyone who pastes it."""

    SID = re.compile(r"srt://[^\s\"`]*[?&]streamid=([^&\s\"`]*)")
    # file -> how many owner links it holds: the two OBS profiles, and the two
    # lines of which scripts/setup.sh prints one
    OWNER = {"docs/fixtures/obs-macos-profile/basic.ini": 1,
             "docs/fixtures/obs-windows-profile/basic.ini": 1,
             "scripts/setup.sh": 2}
    DOCS = ("README.md", ".env.example", "docker-compose.override.yml.example",
            "docs/ENDPOINTS.md", "docs/GUEST-ENDPOINT.md", "docs/PROJECTION.md",
            "docs/obs-macos.md", "docs/obs-windows.md", "docs/fixtures/README.md")

    def sids(self, rel):
        with open(os.path.join(REPO, rel), encoding="utf-8") as f:
            # the alt text of a screenshot quotes the link the picture shows
            return [sid for line in f if 'alt="' not in line
                    for sid in self.SID.findall(line)]

    def test_owner_link_declares_a_full_sphere(self):
        for rel, count in self.OWNER.items():
            sids = self.sids(rel)
            self.assertEqual(len(sids), count, rel)
            for sid in sids:
                name, projection = gw.parse_streamid(sid)
                self.assertEqual(name, "owner", f"{rel}: {sid}")
                # written as 360-2d, not the plain 360 the box also accepts
                self.assertEqual(projection, "360-2d", f"{rel}: {sid}")
                self.assertEqual(gw.check_projection(projection), ("360-2d", None), f"{rel}: {sid}")

    def test_every_documented_link_declares_a_known_projection(self):
        seen = 0
        for rel in self.DOCS:
            for sid in self.sids(rel):
                name, projection = gw.parse_streamid(sid)
                value, error = gw.check_projection(projection)
                self.assertTrue(name, f"{rel}: {sid}")
                self.assertIsNone(error, f"{rel}: {sid}")
                self.assertIn(value, gw.PROJECTIONS, f"{rel}: {sid}")
                # a link people copy teaches the current spelling
                self.assertNotIn(projection, gw.PROJECTION_ALIASES, f"{rel}: {sid}")
                seen += 1
        self.assertGreater(seen, 15)


class TelemetryState(unittest.TestCase):
    def setUp(self):
        reset()

    def live(self):
        p = tel.live_probe()
        return p["projection"], p["projection_notice"]

    def test_nothing_on_air(self):
        self.assertEqual(self.live(), (None, None))

    def test_demo_loop_declares_nothing(self):
        tel.owner_notify(tel.LOOP_NAME, projection="180-3d")
        self.assertEqual(self.live(), (None, None))

    def test_rtmp_owner(self):
        tel.owner_notify("the-key", "203.0.113.5", "180-3d")
        self.assertEqual(self.live(), ("180-3d", None))
        tel.owner_done("the-key")
        # owner_done ignores a done within 5 s of the latch (a predecessor's
        # late callback), so age the latch first, as a real session would be
        with tel._owner_lock:
            if tel._owner["live"]:
                tel._owner["since"] = 0
        tel.owner_done("the-key")
        self.assertEqual(self.live(), (None, None))
        # the next owner declares nothing: the last one's value must not linger
        tel.owner_notify("the-key", "203.0.113.5", "")
        self.assertEqual(self.live(), (None, None))

    def test_rtmp_owner_unknown_value_is_refused_with_a_reason(self):
        self.assertIsNone(tel.owner_notify("the-key", "203.0.113.5", "vr180"))
        proj, notice = self.live()
        self.assertIsNone(proj)
        self.assertEqual(notice, "The last owner stream was refused - unknown "
                                 "projection 'vr180'; use 360-2d, 360-3d, 180-2d or 180-3d.")
        self.assertFalse(tel._owner["live"])            # a refusal is not a session
        tel.owner_done("the-key")                       # nginx's done for it: nothing to end
        self.assertEqual(self.live()[1], notice)
        # the corrected link is admitted and ends the sentence
        self.assertTrue(tel.owner_notify("the-key", "203.0.113.5", "180-2d"))
        self.assertEqual(self.live(), ("180-2d", None))

    def test_refused_second_publish_leaves_the_live_owner_alone(self):
        # the owner is on air; a second device with the same key and a bad link
        tel.owner_notify("the-key", "203.0.113.5", "180-3d")
        ingest("the-key")
        with tel._owner_lock:
            tel._owner["since"] = 0                     # an established session
        self.assertIsNone(tel.owner_notify("the-key", "203.0.113.9", "bogus"))
        self.assertTrue(tel._owner["live"])
        self.assertEqual(self.live(), ("180-3d", None))
        self.assertIsNone(tel._projection_notice[0])    # no notice over a live owner
        self.assertEqual(tel._owner_projection_saved("the-key"), "180-3d")
        # the owner's own done still ends the session, and nothing surfaces then
        ingest()
        tel.owner_done("the-key")
        self.assertFalse(tel._owner["live"])
        self.assertEqual(self.live(), (None, None))

    def test_probe_names_the_owner_with_guests_disabled(self):
        # the player's badge reads p.owner: endpoint.state is 'off' on a box
        # with guests disabled and cannot tell an owner from the demo there
        tel.GUEST_ENABLED = False
        try:
            self.assertFalse(tel.live_probe()["owner"])
            tel.owner_notify(tel.LOOP_NAME)             # the demo loop is no owner
            self.assertFalse(tel.live_probe()["owner"])
            tel.owner_notify("the-key", "203.0.113.5", "180-2d")
            p = tel.live_probe()
            self.assertEqual((p["owner"], p["endpoint"]), (True, {"state": "off"}))
            with tel._owner_lock:
                tel._owner["since"] = 0
            tel.owner_done("the-key")
            self.assertFalse(tel.live_probe()["owner"])
        finally:
            tel.GUEST_ENABLED = True

    def test_an_older_callback_without_projection_is_never_refused(self):
        self.assertTrue(tel.owner_notify("the-key", "203.0.113.5"))
        self.assertEqual(self.live(), (None, None))

    def test_rtmp_owner_value_survives_a_telemetry_restart(self):
        tel.owner_notify("the-key", "203.0.113.5", "180-3d")
        self.assertNotIn("the-key", tel.OSTATE.read_text())     # the key stays off disk
        # the restart: memory is gone, the file and ingest's publisher list remain
        with tel._owner_lock:
            tel._owner.update(live=False, name=None, since=None, projection=None)
        real = tel._ingest_owner_name
        try:
            tel._ingest_owner_name = lambda: "the-key"
            tel._owner_relatch_check()
            self.assertEqual(self.live(), ("180-3d", None))
            # a different publisher found at ingest does not inherit it
            with tel._owner_lock:
                tel._owner.update(live=False, name=None, since=None, projection=None)
            tel._ingest_owner_name = lambda: "another-key"
            tel._owner_relatch_check()
            self.assertEqual(self.live(), (None, None))
        finally:
            tel._ingest_owner_name = real

    def test_saved_owner_value_goes_with_the_session(self):
        tel.owner_notify("the-key", "203.0.113.5", "180-2d")
        self.assertTrue(tel.OSTATE.exists())
        with tel._owner_lock:
            tel._owner["since"] = 0
        tel.owner_done("the-key")
        self.assertFalse(tel.OSTATE.exists())
        code, body = tel.gw_claim("owner", "owner", "203.0.113.5", "4", "180-3d")
        self.assertTrue(tel.OSTATE.exists())
        tel.gw_done("owner", body["session"])
        self.assertFalse(tel.OSTATE.exists())
        # an owner that declares nothing leaves no file
        tel.owner_notify("the-key", "203.0.113.5", "")
        self.assertFalse(tel.OSTATE.exists())

    def test_keepalive_without_projection_keeps_the_value(self):
        tel.owner_notify("owner", projection="180-3d")
        tel.owner_notify("owner")                 # an older gateway's keepalive
        self.assertEqual(self.live(), ("180-3d", None))

    def test_direct_owner_claim(self):
        code, body = tel.gw_claim("owner", "owner", "203.0.113.5", "4", "180-3d")
        self.assertEqual(code, 200)
        self.assertEqual(self.live(), ("180-3d", None))
        tel.gw_done("owner", body["session"])
        self.assertEqual(self.live(), (None, None))
        code, body = tel.gw_claim("owner", "owner", "203.0.113.5", "4", "")
        self.assertEqual((code, self.live()), (200, (None, None)))

    def test_owner_refusal_from_the_gateway_becomes_a_notice(self):
        tel.gw_reject("owner", "unknown projection 'vr180'; use 360-2d, 360-3d, 180-2d or 180-3d")
        proj, notice = self.live()
        self.assertIsNone(proj)
        self.assertEqual(notice, "The last owner stream was refused - unknown "
                                 "projection 'vr180'; use 360-2d, 360-3d, 180-2d or 180-3d.")
        # it does not outlive its window
        tel._projection_notice[0]["at"] -= tel.PROJECTION_NOTICE_S + 1
        self.assertEqual(self.live(), (None, None))

    def test_owner_refusal_notice_ends_when_a_guest_goes_on_air(self):
        tel.gw_reject("owner", "unknown projection 'x'; use 360-2d, 360-3d, 180-2d or 180-3d")
        self.assertEqual(tel.guest_publish("kevin", "198.51.100.7", "180-2d"), 201)
        self.assertEqual(self.live(), ("180-2d", None))
        with tel._guest_lock:
            tel._guest_end_locked("operator kill")
        self.assertEqual(self.live(), (None, None))

    def test_owner_refusal_does_not_write_over_a_live_owner(self):
        tel.owner_notify("owner", projection="180-2d")
        tel.gw_reject("owner", "unknown projection 'x'; use 360-2d, 360-3d, 180-2d or 180-3d")
        self.assertEqual(self.live(), ("180-2d", None))
        self.assertIsNone(tel._projection_notice[0])

    def test_guest(self):
        self.assertEqual(tel.guest_publish("kevin", "198.51.100.7", "180-3d"), 201)
        self.assertEqual(self.live(), ("180-3d", None))
        self.assertEqual(tel.guest_public()["state"], "live")
        with tel._guest_lock:
            tel._guest_end_locked("operator kill")
        self.assertEqual(self.live(), (None, None))

    def test_guest_unknown_value_is_refused_with_a_reason(self):
        self.assertEqual(tel.guest_publish("kevin", "198.51.100.7", "360-4d"), 403)
        ep = tel.guest_public()
        self.assertEqual(ep["state"], "free")
        self.assertIn("unknown projection '360-4d'", ep["last_end_reason"])
        self.assertIn("use 360-2d, 360-3d, 180-2d or 180-3d", ep["last_end_reason"])
        self.assertEqual(ep["last_end_code"], "projection")
        self.assertEqual(self.live(), (None, None))

    def test_guest_refusal_does_not_touch_a_live_session(self):
        self.assertEqual(tel.guest_publish("kevin", "198.51.100.7", "180-2d"), 201)
        self.assertEqual(tel.guest_publish("mallory", "198.51.100.9", "nonsense"), 403)
        self.assertEqual(self.live(), ("180-2d", None))
        self.assertIsNone(tel.guest_public().get("last_end_reason"))

    def test_guest_direct_claim(self):
        code, body = tel.gw_claim("guest", "kevin", "198.51.100.7", "4", "180-2d")
        self.assertEqual(code, 200)
        self.assertEqual(self.live(), ("180-2d", None))

    def test_guest_value_survives_a_telemetry_restart(self):
        tel.guest_publish("kevin", "198.51.100.7", "180-3d")
        saved = tel.GSTATE.read_text()
        reset()
        tel.GSTATE.write_text(saved)
        real = tel._ingest_guest_publishing
        try:
            tel._ingest_guest_publishing = lambda: True     # still pushing
            tel._guest_boot()
        finally:
            tel._ingest_guest_publishing = real
        self.assertEqual(tel._guest["state"], "live")
        self.assertEqual(self.live(), ("180-3d", None))

    # --- RTMP: the field after the stream name, as on SRT -------------------
    def test_publish_name_is_read_like_a_streamid(self):
        for text in ("k", "k,projection=180-3d", "k,projection=", "k,projection",
                     "k,x=1,projection=180-2d", "k,projection=180-2d,x=1",
                     "projection=180-2d", "k,projection=180-2d,projection=360-2d", "",
                     "k, projection=180-2d", "k,Projection=180-2d", "k,PROJECTION =180-2d",
                     "k,xprojection=180-2d", "k,projection=180", "k,projection=360",
                     "k,user_projection=180-2d", "k, User_Projection=180-2d",
                     "k,user_projection=", "user_projection=180-2d"):
            self.assertEqual(tel._split_pub_name(text), gw.parse_streamid(text), text)
        # a space after the comma or a capital letter is still the field: read
        # strictly it would be dropped and the picture shown as 360 in silence
        for text in ("k, projection=180-2d", "k,Projection=180-2d", "k,PROJECTION =180-2d"):
            self.assertEqual(tel._split_pub_name(text), ("k", "180-2d"), text)
        # the spelling with the prefix the SRT guidelines ask of custom keys
        self.assertEqual(gw.PROJECTION_KEYS, tel.PROJECTION_KEYS)
        self.assertEqual(tel._split_pub_name("k,user_projection=180-3d"), ("k", "180-3d"))
        self.assertEqual(gw.parse_streamid("#!::r=owner,user_projection=180-3d,m=publish"),
                         ("owner", "180-3d"))
        # the name parsers return the text as sent; an alias is read later
        self.assertEqual(tel._split_pub_name("k,projection=180"), ("k", "180"))
        self.assertEqual(tel._split_pub_name("k,xprojection=180-2d"), ("k", None))
        self.assertEqual(gw.parse_streamid("#!::r=owner, Projection=180-3d"),
                         ("owner", "180-3d"))

    def test_rtmp_owner_declares_it_after_the_stream_key(self):
        name = "the-key,projection=180-3d"
        # nginx forwards the projection ARGUMENT empty when there is none
        self.assertTrue(tel.owner_notify(name, "203.0.113.5", ""))
        self.assertEqual(self.live(), ("180-3d", None))
        # the latch keeps the name whole, as nginx-rtmp knows the stream
        self.assertEqual(tel._owner["name"], name)
        # nginx-rtmp's done carries the same whole name
        with tel._owner_lock:
            tel._owner["since"] = 0
        tel.owner_done(name)
        self.assertFalse(tel._owner["live"])
        self.assertEqual(self.live(), (None, None))

    def test_rtmp_owner_field_wins_over_the_argument(self):
        tel.owner_notify("the-key,projection=180-2d", "203.0.113.5", "360-2d")
        self.assertEqual(self.live(), ("180-2d", None))

    def test_rtmp_owner_field_counts_on_a_callback_without_the_argument(self):
        # an older nginx template forwards no projection argument at all
        self.assertTrue(tel.owner_notify("the-key,projection=180-2d", "203.0.113.5"))
        self.assertEqual(self.live(), ("180-2d", None))
        self.assertIsNone(tel.owner_notify("the-key,projection=bogus", "203.0.113.9"))

    def test_rtmp_owner_unknown_field_value_is_refused_with_a_reason(self):
        self.assertIsNone(tel.owner_notify("the-key,projection=360-4d", "203.0.113.5", ""))
        proj, notice = self.live()
        self.assertIsNone(proj)
        self.assertIn("unknown projection '360-4d'", notice)
        self.assertIn("use 360-2d, 360-3d, 180-2d or 180-3d", notice)
        self.assertNotIn("the-key", notice)
        self.assertFalse(tel._owner["live"])

    def test_an_empty_field_is_refused_but_an_empty_argument_is_not(self):
        # the gateway refuses 'owner,projection=' too (check_projection)
        self.assertIn("unknown projection ''",
                      gw.check_projection(gw.parse_streamid("owner,projection=")[1])[1])
        self.assertIsNone(tel.owner_notify("the-key,projection=", "203.0.113.5", ""))
        self.assertIn("unknown projection ''", self.live()[1])
        self.assertEqual(tel.guest_publish("kevin,projection=", "198.51.100.7"), 403)
        self.assertIn("unknown projection ''", tel.guest_public()["last_end_reason"])
        # nginx forwards the ARGUMENT empty whenever there is none: not a refusal
        self.assertTrue(tel.owner_notify("the-key", "203.0.113.5", ""))
        self.assertEqual(self.live(), (None, None))

    def test_rtmp_owner_declares_it_after_the_token(self):
        # <name>?token=<key>,projection=180-3d: nginx cuts the key off and
        # hands the rest over as `field`
        self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "projection=180-3d"))
        self.assertEqual(self.live(), ("180-3d", None))
        self.assertEqual(tel._owner["name"], "cam")
        # ingest lists this publisher as 'cam', so the value is saved for a restart
        self.assertEqual(tel._owner_projection_saved("cam"), "180-3d")
        reset()
        # other fields beside it are ignored, as in a streamid
        self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "x=1,projection=180-2d"))
        self.assertEqual(self.live(), ("180-2d", None))
        reset()
        # an unknown value is refused, an empty one too
        self.assertIsNone(tel.owner_notify("cam", "203.0.113.5", "", "projection=dome"))
        self.assertIn("unknown projection 'dome'", self.live()[1])
        self.assertIsNone(tel.owner_notify("cam", "203.0.113.5", "", "projection="))
        reset()
        # a tail that says nothing about the projection changes nothing
        self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "x=1"))
        self.assertEqual(self.live(), (None, None))
        reset()
        # written in both places, the one in the name counts
        self.assertTrue(tel.owner_notify("cam,projection=180-2d", "203.0.113.5", "",
                                         "projection=360-2d"))
        self.assertEqual(self.live(), ("180-2d", None))

    def test_rtmp_owner_field_survives_a_telemetry_restart_without_the_file(self):
        # ingest lists the publisher under its whole name, so nothing saved is needed
        self.assertFalse(tel.OSTATE.exists())
        real = tel._ingest_owner_name
        try:
            tel._ingest_owner_name = lambda: "the-key,projection=180-2d"
            tel._owner_relatch_check()
            self.assertEqual(self.live(), ("180-2d", None))
            self.assertEqual(tel._owner["name"], "the-key,projection=180-2d")
            # a publisher that was admitted while telemetry was away, with a
            # value nobody checked: latched (it IS on air), shown as undeclared
            reset()
            tel._ingest_owner_name = lambda: "the-key,projection=bogus"
            tel._owner_relatch_check()
            self.assertTrue(tel._owner["live"])
            self.assertEqual(self.live(), (None, None))
            # and a name that is nothing but the field (the key was the token)
            reset()
            tel._ingest_owner_name = lambda: ",projection=180-3d"
            tel._owner_relatch_check()
            self.assertEqual(self.live(), ("180-3d", None))
        finally:
            tel._ingest_owner_name = real

    def test_rtmp_owner_pushing_again_with_a_corrected_field_takes_the_latch_over(self):
        # on air with nothing declared; the owner stops, corrects the link and
        # pushes again before the first connection's done has cleared the latch
        self.assertTrue(tel.owner_notify("the-key", "203.0.113.5", ""))
        self.assertEqual(self.live(), (None, None))
        ingest()                    # the first connection is gone from ingest
        self.assertTrue(tel.owner_notify("the-key,projection=180-3d", "203.0.113.5", ""))
        self.assertEqual(self.live(), ("180-3d", None))
        self.assertEqual(tel._owner["name"], "the-key,projection=180-3d")
        ingest("the-key,projection=180-3d")
        # the first connection's late done must not end the new session
        with tel._owner_lock:
            tel._owner["since"] = 0
        tel.owner_done("the-key")
        self.assertTrue(tel._owner["live"])
        # the new connection's own done does
        ingest()
        tel.owner_done("the-key,projection=180-3d")
        self.assertFalse(tel._owner["live"])

    def test_a_corrected_link_that_drops_the_field_is_undeclared(self):
        # through an older rtmp-ingest template, whose callback carries no
        # projection argument at all
        self.assertTrue(tel.owner_notify("x,projection=180-2d", "203.0.113.5"))
        ingest()
        self.assertTrue(tel.owner_notify("x", "203.0.113.5"))
        self.assertEqual(tel._owner["name"], "x")
        self.assertEqual(self.live(), (None, None))
        self.assertFalse(tel.OSTATE.exists())

    def test_two_devices_with_the_same_key_and_different_fields_stay_two(self):
        self.assertTrue(tel.owner_notify("the-key,projection=180-2d", "203.0.113.5", ""))
        # the first is still publishing at ingest when the second arrives
        ingest("the-key,projection=180-2d")
        self.assertFalse(tel.owner_notify("the-key,projection=360-2d", "203.0.113.9", ""))
        self.assertEqual(tel._owner["name"], "the-key,projection=180-2d")
        self.assertEqual(self.live(), ("180-2d", None))    # the first one's picture
        # the second leaving ends nothing
        with tel._owner_lock:
            tel._owner["since"] = 0
        tel.owner_done("the-key,projection=360-2d")
        self.assertTrue(tel._owner["live"])
        self.assertEqual(self.live(), ("180-2d", None))
        # also with no answer from ingest: the done's name is not the latch's
        ingest(None)
        tel.owner_done("the-key,projection=360-2d")
        self.assertTrue(tel._owner["live"])
        ingest()
        tel.owner_done("the-key,projection=180-2d")
        self.assertFalse(tel._owner["live"])

    def test_no_answer_from_ingest_is_not_taken_for_the_owner_being_gone(self):
        self.assertTrue(tel.owner_notify("the-key,projection=180-2d", "203.0.113.5", ""))
        ingest(None)                # the stat page cannot be read
        self.assertFalse(tel.owner_notify("the-key,projection=360-2d", "203.0.113.9", ""))
        self.assertEqual(tel._owner["name"], "the-key,projection=180-2d")
        self.assertEqual(self.live(), ("180-2d", None))

    def test_a_direct_srt_owner_is_never_taken_over_by_an_rtmp_publish(self):
        # the gateway's own call carries no address; ingest never lists a
        # direct session, so "not listed" says nothing about it
        self.assertTrue(tel.owner_notify("owner", None, "180-3d"))
        ingest("owner,projection=360-2d")
        self.assertFalse(tel.owner_notify("owner,projection=360-2d", "203.0.113.9", ""))
        self.assertEqual(tel._owner["name"], "owner")
        self.assertEqual(self.live(), ("180-3d", None))
        # nor does a refused RTMP push write its sentence over it
        self.assertIsNone(tel.owner_notify("owner,projection=dome", "203.0.113.9", ""))
        self.assertIsNone(tel._projection_notice[0])

    def test_a_second_encoder_under_the_same_name_does_not_change_the_picture(self):
        # the documented RTMP form keeps the publish name the same whatever
        # the field: <name>?token=<key>,projection=180-3d. A second encoder
        # with the same stream key minus the field is admitted by this
        # callback and refused by nginx-rtmp right after ("already publishing")
        self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "projection=180-3d"))
        ingest("cam")
        self.assertFalse(tel.owner_notify("cam", "203.0.113.9", ""))
        self.assertEqual(self.live(), ("180-3d", None))
        self.assertEqual(tel._owner_projection_saved("cam"), "180-3d")
        self.assertFalse(tel.owner_notify("cam", "203.0.113.9", "", "projection=360-2d"))
        self.assertEqual(self.live(), ("180-3d", None))
        # when it gives up, nginx-rtmp sends a done under the owner's name
        with tel._owner_lock:
            tel._owner["since"] = 0
        tel.owner_done("cam")
        self.assertTrue(tel._owner["live"])
        self.assertEqual(self.live(), ("180-3d", None))
        # the owner's own end: the name is gone from ingest's list by then
        ingest()
        tel.owner_done("cam")
        self.assertFalse(tel._owner["live"])

    def test_the_owner_pushing_again_under_the_same_name_changes_the_picture(self):
        self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "projection=180-3d"))
        for listed in ((), (None,)):    # gone from ingest, or no answer from it
            ingest(*listed)
            self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "projection=180-2d"))
            self.assertEqual(self.live(), ("180-2d", None))
            self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "projection=180-3d"))
            self.assertEqual(self.live(), ("180-3d", None))

    def test_a_bad_link_under_a_live_owner_leaves_no_sentence_behind(self):
        tel.owner_notify("the-key,projection=180-2d", "203.0.113.5", "")
        ingest("the-key,projection=180-2d")
        self.assertIsNone(tel.owner_notify("the-key,projection=dome", "203.0.113.9", ""))
        self.assertEqual(self.live(), ("180-2d", None))
        with tel._owner_lock:
            tel._owner["since"] = 0
        ingest()
        tel.owner_done("the-key,projection=180-2d")
        # the broadcast that just ended was not refused, so the page says nothing
        self.assertEqual(self.live(), (None, None))

    def test_a_bad_link_after_a_push_that_already_ended_gets_its_sentence(self):
        # a 3 s push leaves the latch set (its done came within 5 s and was
        # ignored); the corrected link has a typo. Nobody is on air, so the
        # sender must find the reason on the page
        def stale_latch():
            reset()
            tel.owner_notify("the-key,projection=180-2d", "203.0.113.5", "")
            tel.owner_done("the-key,projection=180-2d")
            self.assertTrue(tel._owner["live"])
            with tel._owner_lock:
                tel._owner["since"] -= 10               # the sender retypes the link
        stale_latch()
        ingest()
        self.assertIsNone(tel.owner_notify("the-key,projection=18O", "203.0.113.5", ""))
        self.assertFalse(tel._owner["live"])            # the stale latch is cleared
        self.assertIn("unknown projection '18O'", self.live()[1])
        # no answer from ingest: nothing is cleared or written over what may
        # be a broadcast
        stale_latch()
        ingest(None)
        self.assertIsNone(tel.owner_notify("the-key,projection=18O", "203.0.113.5", ""))
        self.assertTrue(tel._owner["live"])
        self.assertIsNone(tel._projection_notice[0])
        # and a latch a moment old is left alone even when ingest does not
        # list it yet
        reset()
        tel.owner_notify("the-key,projection=180-2d", "203.0.113.5", "")
        self.assertIsNone(tel.owner_notify("the-key,projection=18O", "203.0.113.9", ""))
        self.assertTrue(tel._owner["live"])

    def test_a_second_owner_keeps_what_it_declared_for_when_the_first_leaves(self):
        self.assertTrue(tel.owner_notify("camA", "203.0.113.5", "", "projection=180-2d"))
        ingest("camA")
        self.assertFalse(tel.owner_notify("camB", "203.0.113.9", "", "projection=180-3d"))
        self.assertEqual(self.live(), ("180-2d", None))
        with tel._owner_lock:
            tel._owner["since"] = 0
        ingest("camB")
        tel.owner_done("camA")
        self.assertFalse(tel._owner["live"])
        tel._owner_relatch_check()                      # the next collector cycle
        self.assertEqual(tel._owner["name"], "camB")
        self.assertEqual(self.live(), ("180-3d", None))
        # and had camB left first, nothing of it would remain
        reset()
        tel.owner_notify("camA", "203.0.113.5", "", "projection=180-2d")
        ingest("camA")
        tel.owner_notify("camB", "203.0.113.9", "", "projection=180-3d")
        tel.owner_done("camB")
        self.assertEqual(tel._owner_seen, {})

    def test_the_saved_copy_belongs_to_one_whole_name(self):
        # on air as <key>,projection=180-2d; telemetry goes down; the owner stops
        # and pushes again as plain <key>, a 360 picture; telemetry starts
        tel.owner_notify("the-key,projection=180-2d", "203.0.113.5", "")
        self.assertTrue(tel.OSTATE.exists())
        with tel._owner_lock:
            tel._owner.update(live=False, name=None, since=None, projection=None)
        ingest("the-key")
        tel._owner_relatch_check()
        self.assertEqual(tel._owner["name"], "the-key")
        self.assertEqual(self.live(), (None, None))
        self.assertFalse(tel.OSTATE.exists())           # and the stale copy is gone

    def test_ingest_lists_the_whole_name_and_the_latch_is_found_under_it(self):
        ingest("the-key,projection=180-2d")
        # owner_tick's check: a live owner must be found under the name the
        # latch holds, or the latch is cleared after two cycles and the
        # demo loop starts beside it
        self.assertTrue(tel._ingest_owner_publishing("the-key,projection=180-2d"))
        self.assertFalse(tel._ingest_owner_publishing("the-key"))
        self.assertFalse(tel._ingest_owner_publishing("the-key,projection=360-2d"))
        self.assertEqual(tel._ingest_owner_name(), "the-key,projection=180-2d")
        self.assertIs(tel._ingest_owner_listed("the-key"), False)
        # the demo loop, and only under its exact name, is never an owner
        ingest(tel.LOOP_NAME)
        self.assertIsNone(tel._ingest_owner_name())
        ingest(tel.LOOP_NAME + ",projection=180-2d")
        self.assertEqual(tel._ingest_owner_name(), tel.LOOP_NAME + ",projection=180-2d")
        # an unreadable page: "not publishing" for the backstop, which waits
        # for two in a row, and "no answer" for the callers that act on one
        ingest(None)
        self.assertFalse(tel._ingest_owner_publishing("the-key"))
        self.assertIsNone(tel._ingest_owner_listed("the-key"))

    def test_the_demo_loops_name_with_a_field_is_an_owner(self):
        # rtmp-ingest admits loop-source's token only under the loop's exact
        # name, so this publish passed the check with the OWNER's key
        whole = tel.LOOP_NAME + ",projection=180-2d"
        self.assertTrue(tel.owner_notify(whole, "203.0.113.5", ""))
        self.assertTrue(tel._owner["live"])
        self.assertEqual(self.live(), ("180-2d", None))
        with tel._owner_lock:
            tel._owner["since"] = 0
        tel.owner_done(whole)
        self.assertFalse(tel._owner["live"])

    def test_one_owner_has_one_label_whatever_the_field(self):
        self.assertEqual(tel._owner_label("the-key,projection=180-2d"),
                         tel._owner_label("the-key"))
        self.assertNotIn("the-key", tel._owner_label("the-key,projection=180-2d"))
        self.assertNotEqual(tel._owner_label("the-key"), tel._owner_label("another-key"))
        self.assertEqual(tel._owner_label(tel.LOOP_NAME), tel.LOOP_NAME)

    def test_rtmp_guest_declares_it_after_the_stream_name(self):
        whole = "kevin,projection=180-3d"
        self.assertEqual(tel.guest_publish(whole, "198.51.100.7"), 201)
        self.assertEqual(self.live(), ("180-3d", None))
        self.assertEqual(tel._guest["name"], "kevin")
        # the pings and the done repeat the whole name and must find the session
        self.assertEqual(tel.guest_update(whole), 200)
        self.assertEqual(tel._guest["state"], "live")
        self.assertEqual(tel.guest_done(whole), 200)
        self.assertEqual(tel._guest["state"], "grace")
        if tel._guest_timer[0]:
            tel._guest_timer[0].cancel()
            tel._guest_timer[0] = None

    def test_rtmp_guest_field_wins_over_the_argument(self):
        self.assertEqual(tel.guest_publish("kevin,projection=180-2d", "198.51.100.7", "360-2d"), 201)
        self.assertEqual(self.live(), ("180-2d", None))

    def test_rtmp_guest_unknown_field_value_is_refused_with_a_reason(self):
        self.assertEqual(tel.guest_publish("kevin,projection=fisheye", "198.51.100.7"), 403)
        ep = tel.guest_public()
        self.assertEqual(ep["state"], "free")
        self.assertIn("unknown projection 'fisheye'", ep["last_end_reason"])
        self.assertEqual(ep["last_end_code"], "projection")

    def test_guest_name_starting_with_an_angle_bracket_is_sanitised_and_admitted(self):
        # earshot's exec line takes such a name as an argument, not as a
        # redirection (name=$name there); here it is a name like any other
        self.assertEqual(tel.guest_publish("<script>x</script>", "198.51.100.7"), 201)
        self.assertEqual(tel._guest["name"], "scriptxscript")

    def test_rtmp_guest_adopted_without_state_keeps_what_the_name_says(self):
        real = tel._ingest_guest_publishing
        try:
            tel._ingest_guest_publishing = lambda: True
            self.assertEqual(tel.guest_update("kevin,projection=180-2d"), 200)
            self.assertEqual(tel._guest["name"], "kevin")
            self.assertEqual(self.live(), ("180-2d", None))
        finally:
            tel._ingest_guest_publishing = real

    def test_owner_taking_over_shows_the_owners_value_not_the_guests(self):
        tel.guest_publish("kevin", "198.51.100.7", "180-2d")
        tel.owner_notify("owner", projection="")
        self.assertEqual(self.live(), (None, None))


class PlainSpellings(unittest.TestCase):
    """Plain 360 and 180, the spellings up to v1.4.0, are the same values as
    360-2d and 180-2d on every way a value reaches telemetry, and /api/live
    reports the new spelling."""

    def setUp(self):
        reset()

    def live(self):
        p = tel.live_probe()
        return p["projection"], p["projection_notice"]

    def same(self, run):
        """run(spelling) on a fresh state for each spelling of each value;
        both spellings must end the same way, on the new one."""
        for old, new in (("360", "360-2d"), ("180", "180-2d")):
            got = []
            for text in (old, new, old.upper() + " ", " " + new.upper()):
                reset()
                got.append((run(text), self.live()))
            self.assertEqual(got[0], got[1], old)
            self.assertEqual(got[2], got[1], old)
            self.assertEqual(got[3], got[1], old)
            self.assertEqual(got[0][1], (new, None), old)

    def test_rtmp_owner_field_in_the_name(self):
        self.same(lambda v: tel.owner_notify("the-key,projection=" + v, "203.0.113.5", ""))

    def test_rtmp_owner_field_after_the_token(self):
        self.same(lambda v: tel.owner_notify("cam", "203.0.113.5", "", "projection=" + v))

    def test_srt_republish_argument(self):
        # SRT_DIRECT=0: the gateway's publish argument through rtmp-ingest
        self.same(lambda v: tel.owner_notify("owner", "172.18.0.9", v))

    def test_srt_direct_claim(self):
        self.same(lambda v: tel.gw_claim("owner", "owner", "203.0.113.5", "4", v)[0])
        self.same(lambda v: tel.gw_claim("guest", "kevin", "198.51.100.7", "4", v)[0])

    def test_rtmp_guest_field_and_argument(self):
        self.same(lambda v: tel.guest_publish("kevin,projection=" + v, "198.51.100.7"))
        self.same(lambda v: tel.guest_publish("kevin", "198.51.100.7", v))

    def test_the_same_value_respelled_is_not_another_picture(self):
        # the owner on air as projection=180; a second encoder with the same
        # stream key and projection=180-2d declares the same picture, so this
        # is the owner's reconnect, not a second encoder with another value
        self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "projection=180"))
        ingest("cam")
        self.assertTrue(tel.owner_notify("cam", "203.0.113.5", "", "projection=180-2d"))
        self.assertEqual(self.live(), ("180-2d", None))

    def test_a_v140_owner_file_still_restores(self):
        # owner_projection.json written by v1.4.0 for an owner on air with a
        # value beside the name; telemetry restarts into this release
        tel.OSTATE.write_text(json.dumps({"owner": tel._owner_file_key("cam"),
                                          "projection": "180"}))
        self.assertEqual(tel._owner_projection_saved("cam"), "180-2d")
        real = tel._ingest_owner_name
        try:
            tel._ingest_owner_name = lambda: "cam"
            tel._owner_relatch_check()
        finally:
            tel._ingest_owner_name = real
        self.assertTrue(tel._owner["live"])
        self.assertEqual(self.live(), ("180-2d", None))
        # and the file now holds the new spelling
        self.assertEqual(json.loads(tel.OSTATE.read_text())["projection"], "180-2d")
        # a value no release knew is not restored
        tel.OSTATE.write_text(json.dumps({"owner": tel._owner_file_key("cam"),
                                          "projection": "dome"}))
        self.assertIsNone(tel._owner_projection_saved("cam"))

    def test_a_v140_owner_name_with_the_field_still_relatches(self):
        real = tel._ingest_owner_name
        try:
            tel._ingest_owner_name = lambda: "the-key,projection=360"
            tel._owner_relatch_check()
        finally:
            tel._ingest_owner_name = real
        self.assertEqual(self.live(), ("360-2d", None))

    def test_a_v140_guest_file_still_restores(self):
        tel.guest_publish("kevin", "198.51.100.7", "180-2d")
        st = json.loads(tel.GSTATE.read_text())
        st["projection"] = "180"                # as v1.4.0 wrote it
        reset()
        tel.GSTATE.write_text(json.dumps(st))
        real = tel._ingest_guest_publishing
        try:
            tel._ingest_guest_publishing = lambda: True
            tel._guest_boot()
        finally:
            tel._ingest_guest_publishing = real
        self.assertEqual(tel._guest["state"], "live")
        self.assertEqual(self.live(), ("180-2d", None))

    def test_360_3d_is_accepted_on_both_routes(self):
        self.assertTrue(tel.owner_notify("the-key,projection=360-3d", "203.0.113.5", ""))
        self.assertEqual(self.live(), ("360-3d", None))
        reset()
        self.assertEqual(tel.guest_publish("kevin", "198.51.100.7", " 360-3D "), 201)
        self.assertEqual(self.live(), ("360-3d", None))


class Routes(unittest.TestCase):
    """The same through telemetry's HTTP server, with the query strings as
    rtmp-ingest writes them (services/rtmp-ingest/nginx.conf.template and
    guest-http.conf). Loopback counts as ingest, see _ingest_peer_ok."""

    @classmethod
    def setUpClass(cls):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            tel.PORT = s.getsockname()[1]
        threading.Thread(target=tel.serve, daemon=True).start()
        for _ in range(50):
            try:
                socket.create_connection(("127.0.0.1", tel.PORT), 0.2).close()
                return
            except OSError:
                time.sleep(0.05)
        raise RuntimeError("telemetry's server did not start")

    def setUp(self):
        reset()

    def get(self, path):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{tel.PORT}{path}", timeout=5) as r:
                return r.status
        except urllib.error.HTTPError as e:
            e.close()
            return e.code

    def projection(self):
        with urllib.request.urlopen(f"http://127.0.0.1:{tel.PORT}/api/live", timeout=5) as r:
            d = json.load(r)
        return d["projection"], d["projection_notice"]

    NOTIFY = "/rtmp/owner/notify?name=%s&addr=203.0.113.5&projection=%s&field=%s"

    def test_owner_field_in_the_name(self):
        self.assertEqual(self.get(self.NOTIFY % ("the-key,projection=180-3d", "", "")), 200)
        self.assertEqual(self.projection(), ("180-3d", None))

    def test_owner_field_after_the_token(self):
        # nginx forwards what followed the key as it came: field=projection=180-2d
        self.assertEqual(self.get(self.NOTIFY % ("cam", "", "projection=180-2d")), 200)
        self.assertEqual(self.projection(), ("180-2d", None))

    def test_owner_plain_spelling_through_the_route(self):
        for name, arg, field in (("the-key,projection=180", "", ""),
                                 ("cam", "", "projection=180"),
                                 ("owner", "180", "")):
            reset()
            self.assertEqual(self.get(self.NOTIFY % (name, arg, field)), 200, (name, arg, field))
            self.assertEqual(self.projection(), ("180-2d", None), (name, arg, field))

    def test_owner_argument_from_the_gateway(self):
        self.assertEqual(self.get(self.NOTIFY % ("owner", "180-3d", "")), 200)
        self.assertEqual(self.projection(), ("180-3d", None))

    def test_owner_nothing_declared(self):
        self.assertEqual(self.get(self.NOTIFY % ("the-key", "", "")), 200)
        self.assertEqual(self.projection(), (None, None))

    def test_owner_refusals_answer_403(self):
        for name, arg, field in (("the-key,projection=dome", "", ""),
                                 ("the-key,projection=", "", ""),
                                 ("cam", "", "projection=dome"),
                                 ("owner", "dome", "")):
            reset()
            self.assertEqual(self.get(self.NOTIFY % (name, arg, field)), 403, (name, arg, field))
            self.assertFalse(tel._owner["live"])
            self.assertIn("refused", self.projection()[1])

    def test_an_older_template_without_the_new_arguments(self):
        self.assertEqual(self.get("/rtmp/owner/notify?name=the-key&addr=203.0.113.5"), 200)
        self.assertEqual(self.get("/rtmp/owner/notify"), 200)
        self.assertEqual(self.get("/rtmp/owner/done?name=the-key"), 200)

    def test_guest_field_in_the_name(self):
        q = "?call=publish&addr=198.51.100.7&app=guest&name=%s&type=live"
        self.assertEqual(self.get("/rtmp/guest/publish" + q % "kevin,projection=180-2d"), 201)
        self.assertEqual(self.projection(), ("180-2d", None))
        self.assertEqual(self.get("/rtmp/guest/update?call=update_publish&name="
                                  "kevin,projection=180-2d"), 200)
        reset()
        # the gateway's argument, and the field winning over it
        self.assertEqual(self.get("/rtmp/guest/publish" + q % "kevin" + "&projection=180-3d"), 201)
        self.assertEqual(self.projection(), ("180-3d", None))
        reset()
        self.assertEqual(self.get("/rtmp/guest/publish" + q % "kevin,projection=180-2d"
                                  + "&projection=360-2d"), 201)
        self.assertEqual(self.projection(), ("180-2d", None))
        reset()
        self.assertEqual(self.get("/rtmp/guest/publish" + q % "kevin,projection=dome"), 403)


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        shutil.rmtree(TMP, ignore_errors=True)
