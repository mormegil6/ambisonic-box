#!/usr/bin/env python3
"""Fuzz test of the functions that read text a stranger wrote: the SRT
streamid, the RTMP publish name, the projection= field, and the Host and
Origin headers of a request to the dashboard. Hypothesis generates the texts,
and each test states what must hold for every one of them.

Run:  pip install --require-hashes -r tests/fuzz/requirements.txt
      python3 tests/fuzz/test_untrusted_text.py
      FUZZ_EXAMPLES=50000 python3 tests/fuzz/test_untrusted_text.py

Every run tries new texts. A failure prints the shortest text that breaks the
rule: add it as an @example to the test, so that every later run tries it too.
Both modules are imported as they are, with GStreamer's `gi` stubbed.
"""
import importlib.util
import ipaddress
import os
import re
import sys
import tempfile
import types
import unittest

from hypothesis import example, given, settings, strategies as st

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="fuzz-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, GUEST_ENABLED="1",
                  GUEST_GW_SECRET="test-secret", SRT_DIRECT="0")


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, os.path.join(REPO, path))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


gi = types.ModuleType("gi")
gi.require_version = lambda *a: None
repo = types.ModuleType("gi.repository")
for n in ("Gst", "GLib", "Gio"):
    setattr(repo, n, types.SimpleNamespace(init=lambda *a: None))
sys.modules.update({"gi": gi, "gi.repository": repo})
gw = load("gateway", "services/srt-gateway/gateway.py")
tel = load("collect", "telemetry/collect.py")

settings.register_profile("repo", deadline=None, database=None,
                          max_examples=int(os.environ.get("FUZZ_EXAMPLES", "3000")))
settings.load_profile("repo")

# Plain random text almost never contains a comma next to the word
# "projection", so most inputs are put together from the pieces the parsers
# look for, with random text between them.
PIECES = st.sampled_from([
    "owner", "guest", ",", "=", "projection", "projection=", "Projection=",
    ", projection=", ",user_projection=", "360-2d", "360-3d", "180-2d", "180-3d", "360", "180",
    "#!::", "r=", "m=publish", "u=", "?", "&", "token=", "/", "..", ">", "<",
    "\r\n", "\n", "\0", " ", "\t", "%0d%0a", "$name", "`id`", "$(id)", ";",
    "|", "<script>", "'", '"', "\\", "İ", "ſ", "\u200b", "\u202e"])
TEXT = st.one_of(st.text(max_size=80),
                 st.lists(st.one_of(PIECES, st.text(max_size=6)), max_size=12).map("".join))
SAFE_NAME = re.compile(r"[A-Za-z0-9_-]{1,32}")
SAFE_SENTENCE = re.compile(r"unknown projection '[A-Za-z0-9_-]{0,16}'; "
                           + re.escape(gw.PROJECTION_HINT))
WORD = st.text("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-",
               min_size=1, max_size=40)


class Names(unittest.TestCase):
    @given(TEXT)
    @example("a,projection=")
    def test_both_routes_read_a_bare_name_the_same(self, text):
        if not text.startswith("#!::"):
            self.assertEqual(gw.parse_streamid(text), tel._split_pub_name(text))

    @given(WORD, st.sampled_from(gw.PROJECTIONS), st.booleans())
    def test_the_haivision_form_gives_the_same_reading(self, name, projection, last):
        fields = [f"r={name}", "m=publish"]
        fields.insert(2 if last else 0, f"projection={projection}")
        self.assertEqual(gw.parse_streamid("#!::" + ",".join(fields)), (name, projection))

    @given(TEXT)
    @example(">/opt/data/dash/live.mpd")
    @example("a\r\nGET / HTTP/1.1")
    def test_a_cleaned_name_is_safe_in_a_url_and_a_command(self, text):
        for raw in (text, gw.parse_streamid(text)[0]):
            name = gw.sanitize(raw)
            self.assertTrue(SAFE_NAME.fullmatch(name), name)
            self.assertEqual(name, tel._guest_sanitize(raw))
            self.assertEqual(name, gw.sanitize(name))


class Projection(unittest.TestCase):
    @given(TEXT)
    @example("")
    @example(" 360-2D ")
    def test_both_programs_decide_the_same(self, text):
        self.assertEqual(gw.check_projection(text), tel._projection_check(text, field=True))

    @given(TEXT)
    def test_a_known_value_or_a_safe_sentence(self, text):
        value, error = gw.check_projection(text)
        if error is None:
            self.assertIn(value, gw.PROJECTIONS)
        else:
            self.assertIsNone(value)
            self.assertTrue(SAFE_SENTENCE.fullmatch(error), error)


class Logs(unittest.TestCase):
    # A key can hold any printable character except the two that end it in a URL.
    KEY = st.text(st.characters(min_codepoint=33, max_codepoint=126, exclude_characters="&"),
                  min_size=8, max_size=48)

    @given(WORD, KEY, st.ip_addresses(), st.sampled_from(["token", "gw"]),
           st.sampled_from(["owner", "guest"]), st.text(max_size=20))
    def test_a_log_line_holds_no_key_address_or_name(self, name, key, ip, arg, app, tail):
        url = f"rtmp://rtmp-ingest:1935/{app}/{name}?realip={ip}&{arg}={key}"
        head, line = "Error opening output ", gw.scrub_line(f"Error opening output {url} {tail}")
        self.assertTrue(line.startswith(
            f"{head}rtmp://rtmp-ingest:1935/{app}/{gw.mask_name(name)}"
            f"?realip={gw.anon_ip(str(ip))}&{arg}=***"), line)

    @given(TEXT)
    def test_scrubbing_never_fails_and_twice_changes_nothing(self, text):
        once = gw.scrub_line(text)
        self.assertEqual(once, gw.scrub_line(once))

    @given(TEXT)
    def test_a_masked_name_shows_two_characters_at_most(self, text):
        masked = gw.mask_name(text)
        self.assertEqual(masked, tel.mask_name(text))
        self.assertEqual(masked, gw.mask_name(masked))
        if text not in ("", "-") and "***" not in text:
            self.assertLessEqual(len(masked), 5)

    @given(st.one_of(TEXT, st.ip_addresses().map(str)))
    def test_an_address_loses_its_host_part(self, text):
        short = gw.anon_ip(text)
        self.assertEqual(short, tel.anon_ip(text))
        self.assertEqual(short, gw.anon_ip(short))
        try:
            ip = ipaddress.ip_address(text)
        except ValueError:
            return
        b = ip.packed
        network = (f"{b[0]}.{b[1]}.{b[2]}.x" if ip.version == 4 else
                   ":".join(f"{b[i] * 256 + b[i + 1]:x}" for i in (0, 2, 4)) + "::x")
        self.assertEqual(short, network)


class Dashboard(unittest.TestCase):
    @given(TEXT)
    @example("[")
    @example("[::1")
    @example("localhost:notaport")
    def test_any_host_header_gets_a_decision(self, text):
        allowed = tel._host_allowed(text)
        if allowed and "*" not in tel.DASH_HOSTS:
            self.assertTrue(any(h in text.lower() for h in tel.DASH_HOSTS), text)

    @given(TEXT, TEXT)
    @example("http://[", "localhost")
    @example("https://localhost.attacker.test", "localhost")
    @example("null", "null")
    def test_any_origin_header_gets_a_decision(self, origin, host):
        if tel._same_origin(origin, host):
            self.assertRegex(origin.strip().lower(), r"\Ahttps?://")

    @given(WORD, WORD, st.sampled_from(["http", "https"]))
    def test_another_site_is_never_the_same_origin(self, host, other, scheme):
        self.assertTrue(tel._same_origin(f"{scheme}://{host}", host))
        self.assertFalse(tel._same_origin(f"{scheme}://{host}.{other}", host))
        self.assertFalse(tel._same_origin(f"{scheme}://{other}.{host}", host))


if __name__ == "__main__":
    unittest.main()
