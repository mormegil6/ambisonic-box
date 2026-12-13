#!/usr/bin/env python3
"""The :8090 server: which POSTs it accepts and which files it hands out.

A POST that a browser marks as sent from another site is refused (OWASP CSRF
Prevention Cheat Sheet, Fetch Metadata headers, with the Origin fallback);
the guest scripts, which send neither header, still get through on the routes
they call, and a POST with neither header is refused everywhere else. GET
serves the dashboard page, stats.json and viewers.csv and nothing else from
the data directory: no guest or report records, no salted state, no
directory listing, no symlink out of the directory.

Runs the real handler class on a loopback port; every action behind a POST
is stubbed, so nothing outside the process is touched.

Run:  python3 tests/telemetry/test_dashboard_http.py
"""
import http.client
import importlib.util
import os
import shutil
import socket
import socketserver
import tempfile
import threading
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="dash-test-")
DATA = os.path.join(TMP, "data")
os.makedirs(DATA)
os.environ.update(TEL_DATA=DATA, TEL_DASH=TMP, GUEST_ENABLED="1")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)

CALLED = []
for fn in ("source_start", "source_stop", "guest_kill", "guest_ban", "guest_unban",
           "tunnel_probe", "vod_origin_probe", "restart_services"):
    setattr(tel, fn, (lambda name: lambda *a, **k: CALLED.append(name) or {"ok": True})(fn))
tel.guest_report = lambda *a: (CALLED.append("guest_report"), (200, {"ok": True}))[1]

PUBLIC = {"index.html": "<html>dashboard</html>", "stats.json": "{}", "viewers.csv": "t,v\n"}
PRIVATE = {"guest_sessions.csv": "ip\n198.51.100.7\n", "guest_reports.csv": "ip\n",
           "guest_bans.csv": "ip\n", "renderer_state.json": '{"_salt":"s"}',
           "alert_state.json": "{}", "vod_analytics.csv": "x\n"}
for name, body in {**PUBLIC, **PRIVATE}.items():
    with open(os.path.join(DATA, name), "w") as f:
        f.write(body)
with open(os.path.join(TMP, "outside.txt"), "w") as f:
    f.write("outside the data directory")

srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), tel.dashboard_handler())
srv.daemon_threads = True
# An exception inside the handler is printed by socketserver and otherwise
# lost; keep it so a test can assert that none happened.
HANDLER_ERRORS = []
srv.handle_error = lambda request, addr: HANDLER_ERRORS.append(addr)
PORT = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()


def request(method, path, headers=None, host=None):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=5)
    c.putrequest(method, path, skip_host=host is not None)
    if host is not None:
        c.putheader("Host", host)
    for k, v in (headers or {}).items():
        c.putheader(k, v)
    c.endheaders(b"" if method == "POST" else None)
    r = c.getresponse()
    body = r.read()
    c.close()
    return r.status, body, r


SELF = f"http://127.0.0.1:{PORT}"


class CrossSite(unittest.TestCase):
    def setUp(self):
        CALLED.clear()

    def allowed(self, path, headers=None, host=None, action=None):
        st, body, r = request("POST", path, headers, host)
        self.assertEqual(st, 200, body)
        if action:
            self.assertEqual(CALLED, [action])
        self.assertIn("Sec-Fetch-Site", r.getheader("Vary") or "")

    def refused(self, path, headers=None, host=None):
        st, body, _ = request("POST", path, headers, host)
        self.assertEqual(st, 403, body)
        self.assertEqual(CALLED, [], "the action must not run")

    # the dashboard's own buttons
    def test_same_origin_fetch_metadata_passes(self):
        self.allowed("/api/stop", {"Sec-Fetch-Site": "same-origin", "Origin": SELF}, action="source_stop")

    def test_plain_http_dashboard_passes_on_origin(self):
        # no Sec-Fetch-Site: a tailnet or LAN address over http is not a
        # potentially trustworthy URL, so the browser sends only Origin
        self.allowed("/api/restart?svc=x", {"Origin": "http://100.64.0.1:8090"},
                     host="100.64.0.1:8090", action="restart_services")

    # the player page through hoast-player, which passes the client's Host
    def test_player_through_the_proxy_passes(self):
        self.allowed("/api/start", {"Sec-Fetch-Site": "same-origin", "Origin": "https://player.example"},
                     host="player.example", action="source_start")
        CALLED.clear()
        self.allowed("/api/guest/report", {"Origin": "https://player.example"},
                     host="player.example", action="guest_report")

    # the guest scripts in scripts/: neither header
    def test_no_browser_headers_pass_on_the_script_routes(self):
        for path, action in (("/api/guest/kill", "guest_kill"), ("/api/guest/ban", "guest_ban"),
                             ("/api/guest/unban?ip=1.2.3.4", "guest_unban"),
                             ("/api/guest/report", "guest_report")):
            CALLED.clear()
            st, body, _ = request("POST", path)
            self.assertEqual(st, 200, (path, body))
            self.assertEqual(CALLED[0], action)

    def test_no_browser_headers_are_refused_elsewhere(self):
        # only a page presses these, and a page's POST always carries Origin
        for path in ("/api/start", "/api/stop", "/api/restart?svc=x", "/api/probe"):
            self.refused(path)

    def test_an_unknown_fetch_site_value_falls_back_to_origin(self):
        # W3C Fetch Metadata: servers SHOULD ignore a value outside the four
        self.refused("/api/stop", {"Sec-Fetch-Site": "same-origin-ish"})
        self.refused("/api/stop", {"Sec-Fetch-Site": "bogus", "Origin": "http://attacker.example"})
        self.allowed("/api/stop", {"Sec-Fetch-Site": "bogus", "Origin": SELF}, action="source_stop")

    def test_cross_site_is_refused_on_every_verb(self):
        for path in ("/api/start", "/api/stop", "/api/restart?svc=x", "/api/guest/kill",
                     "/api/guest/ban", "/api/guest/unban?ip=1.2.3.4", "/api/guest/report",
                     "/api/probe"):
            self.refused(path, {"Sec-Fetch-Site": "cross-site", "Origin": "https://attacker.example"})

    def test_same_site_is_refused(self):
        # the player on :8080 of the same address is same-site to :8090
        self.refused("/api/stop", {"Sec-Fetch-Site": "same-site", "Origin": "http://127.0.0.1:8080"})

    def test_none_is_refused(self):
        self.refused("/api/stop", {"Sec-Fetch-Site": "none"})

    def test_foreign_origin_without_fetch_metadata_is_refused(self):
        self.refused("/api/stop", {"Origin": "http://attacker.example"})
        self.refused("/api/stop", {"Origin": f"http://127.0.0.1:{PORT}.attacker.example"})
        self.refused("/api/stop", {"Origin": "http://127.0.0.1:8080"})

    def test_null_origin_is_refused(self):
        self.refused("/api/stop", {"Origin": "null"})

    def test_scheme_default_port_is_the_same_origin(self):
        self.assertTrue(tel._same_origin("https://player.example", "player.example:443"))
        self.assertTrue(tel._same_origin("http://player.example:80", "player.example"))
        self.assertTrue(tel._same_origin("http://[::1]:8090", "[::1]:8090"))
        self.assertFalse(tel._same_origin("https://player.example", "player.example:80"))
        self.assertFalse(tel._same_origin("http://player.example", ""))


class ServedFiles(unittest.TestCase):
    def test_the_dashboard_files_are_served(self):
        for path in ("/", "/index.html", "/stats.json", "/stats.json?_=1", "/viewers.csv"):
            st, body, _ = request("GET", path)
            self.assertEqual(st, 200, path)
        self.assertIn(b"dashboard", request("GET", "/")[1])

    def test_private_files_are_404(self):
        for name in PRIVATE:
            for method in ("GET", "HEAD"):
                st, body, _ = request(method, "/" + name)
                self.assertEqual(st, 404, (method, name))
        for path in ("/../outside.txt", "/%2e%2e/outside.txt", "/guest_sessions.csv?x=1",
                     "//guest_sessions.csv", "/./renderer_state.json", "/nope"):
            self.assertEqual(request("GET", path)[0], 404, path)

    def test_no_directory_listing(self):
        os.makedirs(os.path.join(DATA, "sub"), exist_ok=True)
        self.assertEqual(request("GET", "/sub/")[0], 404)
        idx = os.path.join(DATA, "index.html")
        os.rename(idx, idx + ".away")
        try:
            st, body, _ = request("GET", "/")
            self.assertEqual(st, 404)
            self.assertNotIn(b"guest_sessions", body)
        finally:
            os.rename(idx + ".away", idx)

    def test_a_symlink_out_of_the_directory_is_not_followed(self):
        p = os.path.join(DATA, "viewers.csv")
        os.rename(p, p + ".away")
        os.symlink(os.path.join(TMP, "outside.txt"), p)
        try:
            st, body, _ = request("GET", "/viewers.csv")
            self.assertEqual(st, 404)
            self.assertNotIn(b"outside", body)
        finally:
            os.unlink(p)
            os.rename(p + ".away", p)

    def test_api_live_still_answers(self):
        tel.live_probe = lambda: {"live": False}
        self.assertEqual(request("GET", "/api/live")[0], 200)


class MalformedRequest(unittest.TestCase):
    """A request line the server cannot parse is answered 400 before the
    handler has a path. Reading self.path in end_headers then raised, the
    client got no answer and the log a traceback (seen 2026-12-13)."""

    def raw(self, line):
        HANDLER_ERRORS.clear()
        with socket.create_connection(("127.0.0.1", PORT), timeout=5) as s:
            s.sendall(line)
            s.shutdown(socket.SHUT_WR)
            got = b""
            while True:
                chunk = s.recv(4096)
                if not chunk:
                    break
                got += chunk
        return got

    def assert_400(self, got):
        # Python 3.14 answers with a status line. Up to 3.13 (the telemetry
        # image runs 3.13) a request it cannot read a version from is answered
        # as HTTP/0.9: the error page alone, no status line or headers.
        if got.startswith(b"HTTP/"):
            self.assertRegex(got.split(b"\r\n", 1)[0], rb"^HTTP/1\.[01] 400 ")
        else:
            self.assertIn(b"Error code: 400", got)

    def test_a_bad_request_version_gets_400_and_no_traceback(self):
        got = self.raw(b"GET / FOO\r\n\r\n")
        self.assert_400(got)
        self.assertEqual(HANDLER_ERRORS, [])

    def test_binary_garbage_gets_400_and_no_traceback(self):
        # the start of a TLS ClientHello sent to this plain-HTTP port
        got = self.raw(b"\x16\x03\x01\x02\x00\x01\x00\x01\xfc\x03\x03 a b c\r\n\r\n")
        self.assert_400(got)
        self.assertEqual(HANDLER_ERRORS, [])


if __name__ == "__main__":
    try:
        unittest.main(verbosity=1)
    finally:
        srv.shutdown()
        shutil.rmtree(TMP, ignore_errors=True)
