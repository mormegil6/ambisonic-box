#!/usr/bin/env python3
"""A sender's address and stream name reach the container logs only in their
shortened forms: the network part of the address and the name's first and last
character, the same forms telemetry keeps past the retention window and sends
to Telegram. The full values live in telemetry's session log and dashboard for
GUEST_RETENTION_DAYS, which the privacy notice states; a container log has no
such clock, so it must not hold them.

Run:  python3 tests/privacy/test_log_masking.py

Checks:
  - the SRT gateway's copies of anon_ip and mask_name agree with telemetry's
    on every input below (the gateway is its own image and cannot import them);
  - scrub_line, which cleans the gateway's child-process output, hides the
    credentials and shortens the realip= address and the publish name;
  - no log call in either program interpolates an address or a name without
    one of the masking functions around it (read from the source, so a new log
    line that forgets the mask fails here);
  - rtmp-ingest's unanswered-callback line prints the shortened address, and
    only the failed-key line that fail2ban reads keeps the full one.
"""
import ast
import importlib.util
import os
import re
import sys
import tempfile
import types
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GATEWAY = "services/srt-gateway/gateway.py"
TELEMETRY = "telemetry/collect.py"
INGEST = "services/rtmp-ingest/nginx.conf.template"

os.environ.setdefault("TEL_DATA", tempfile.mkdtemp(prefix="log-masking-test-"))
os.environ.setdefault("TEL_DASH", os.environ["TEL_DATA"])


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
gw = load("gateway", GATEWAY)
tel = load("collect", TELEMETRY)

ADDRESSES = ["203.0.113.57", "10.0.0.1", "2001:db8:abcd:12::1", "2001:0db8:0000:0042::7",
             "::1", "::ffff:198.51.100.9", "fe80::1", "203.0.113.x", "2001:db8:abcd::x",
             "-", "", None, "not-an-address", "300.1.1.1"]
NAMES = ["kasia", "abc", "ab", "a", "guest_42", "k***a", "***", "-", "", None,
         "Owner-Stream-With-A-Long-Name"]

# Expressions that hold a sender's address or stream name, as they are spelled
# in the two programs. A log argument that contains one of these outside a
# masking call fails the source check below.
SENSITIVE = {"ip", "addr", "name", "name_arg", "streamid", "realip", "reporter_ip",
             "s['ip']", "s['name']", "_guest['addr']", "_guest['name']",
             "_owner['name']",
             # the gateway's pending claim, (ip, name, when, projection)
             "pend[0]", "pend[1]", "self.pending[0]", "self.pending[1]"}
# A new spelling of an address or a name (another tuple, another dict key)
# has to be added here: the check reads expressions, not data flow.
MASKS = {"anon_ip", "mask_name", "_owner_label"}


def unmasked(path, funcs):
    """(line, expression) for every interpolated value in a call to one of
    funcs that names a sender's address or name outside a masking call."""
    with open(os.path.join(REPO, path)) as fh:
        tree = ast.parse(fh.read())
    found = []

    def visit(node, masked):
        if isinstance(node, ast.Call) and getattr(node.func, "id", None) in MASKS:
            masked = True
        if not masked and isinstance(node, (ast.Name, ast.Subscript)):
            if ast.unparse(node) in SENSITIVE:
                found.append(ast.unparse(node))
                return
        for child in ast.iter_child_nodes(node):
            visit(child, masked)

    for call in ast.walk(tree):
        if isinstance(call, ast.Call) and getattr(call.func, "id", None) in funcs:
            before = len(found)
            for arg in call.args:
                visit(arg, False)
            found[before:] = [(call.lineno, e) for e in found[before:]]
    return found


class Helpers(unittest.TestCase):
    def test_anon_ip_agrees(self):
        for a in ADDRESSES:
            self.assertEqual(gw.anon_ip(a), tel.anon_ip(a), a)

    def test_mask_name_agrees(self):
        for n in NAMES:
            self.assertEqual(gw.mask_name(n), tel.mask_name(n), n)

    def test_forms(self):
        self.assertEqual(gw.anon_ip("203.0.113.57"), "203.0.113.x")
        self.assertEqual(gw.anon_ip("2001:db8:abcd:12::1"), "2001:db8:abcd::x")
        self.assertEqual(gw.mask_name("kasia"), "k***a")
        self.assertEqual(gw.mask_name("abc"), "***")


class ScrubLine(unittest.TestCase):
    def test_ingest_url(self):
        line = ("[tcp @ 0x1] Connection to rtmp://rtmp-ingest:1935/guest/kasia"
                "?realip=203.0.113.57&gw=s3cret failed: Connection refused")
        out = gw.scrub_line(line)
        for leaked in ("kasia", "203.0.113.57", "s3cret"):
            self.assertNotIn(leaked, out)
        self.assertIn("/guest/k***a?", out)
        self.assertIn("realip=203.0.113.x", out)
        self.assertIn("gw=***", out)

    def test_owner_token(self):
        out = gw.scrub_line("rtmp://rtmp-ingest:1935/owner/studio?token=k3y: I/O error")
        self.assertNotIn("k3y", out)
        self.assertNotIn("/owner/studio", out)

    def test_plain_line_unchanged(self):
        line = "frame=  120 fps= 30 q=-1.0 size=    1024kB time=00:00:04.00"
        self.assertEqual(gw.scrub_line(line), line)


class Sources(unittest.TestCase):
    def test_gateway_log_calls(self):
        self.assertEqual(unmasked(GATEWAY, {"log", "print"}), [])

    def test_telemetry_print_calls(self):
        self.assertEqual(unmasked(TELEMETRY, {"print"}), [])

    def test_checker_catches_a_bare_address(self):
        # The source check must be able to fail: a line like the ones this
        # change replaced is reported, a masked one is not.
        src = ('def f(ip, name, s):\n'
               '    log(f"reject {ip}")\n'
               '    log(f"session end: {s[\'name\']} from {anon_ip(s[\'ip\'])}")\n'
               '    log(f"ok {mask_name(name)} {anon_ip(ip)}")\n')
        with tempfile.NamedTemporaryFile("w", suffix=".py", dir=REPO, delete=False) as fh:
            fh.write(src)
        try:
            got = unmasked(os.path.relpath(fh.name, REPO), {"log"})
        finally:
            os.unlink(fh.name)
        self.assertEqual(got, [(2, "ip"), (3, "s['name']")])


class Ingest(unittest.TestCase):
    def test_only_the_fail2ban_line_keeps_the_full_address(self):
        with open(os.path.join(REPO, INGEST)) as fh:
            conf = fh.read()
        formats = dict(re.findall(r"log_format\s+(\w+)\s+'([^']*)'", conf))
        self.assertIn("client=$arg_addr_net", formats["cbfail"])
        full = sorted(k for k, v in formats.items() if re.search(r"\$arg_addr\b(?!_)", v))
        self.assertEqual(full, ["rtmpauth"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
