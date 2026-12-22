#!/usr/bin/env python3
"""A page waiting on the idle screen counts as waiting, so the demo loop comes back.

viewers() reads hoast-player's access log. Its "waiting" count decides whether
the demo loop resumes after a guest's session ends (_resume_after_guest). A
page whose stream ended no longer asks for the manifest, because the manifest
is static; it asks only /api/live. Those polls (live.js asks /api/live?page=live)
count as waiting, and as nothing else: "now" and "any" stay the audience that
fetched the stream itself. The one /api/live every page asks at load, the
on-demand page's too, does not count.

Run:  python3 tests/telemetry/test_viewers_waiting.py
"""
import importlib.util
import os
import tempfile
import unittest

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TMP = tempfile.mkdtemp(prefix="viewers-test-")
os.environ.update(TEL_DATA=TMP, TEL_DASH=TMP, TEL_HOST="test-host")

spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
tel = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tel)


def with_log(lines):
    tel.container_named = lambda ps, name: "hoast-player"
    tel.run = lambda cmd: (True, "\n".join(lines))
    return tel.viewers([])


class Waiting(unittest.TestCase):
    def test_status_polls_alone_count_as_waiting(self):
        v = with_log(['192.0.2.7 PL "GET /api/live?page=live HTTP/1.1" 200',
                      '198.51.100.9 DE "GET /api/live?page=live HTTP/2.0" 200',
                      '172.18.0.1 -- "GET /api/live?page=live HTTP/1.1" 200'])
        self.assertEqual(v["waiting"], 3)
        self.assertEqual(v["now"], 0)
        self.assertEqual(v["any"], 0)

    def test_failed_status_poll_does_not_count(self):
        v = with_log(['192.0.2.7 PL "GET /api/live?page=live HTTP/1.1" 502'])
        self.assertEqual(v["waiting"], 0)

    def test_manifest_polls_still_count(self):
        v = with_log(['192.0.2.7 PL "GET /dash/hoast_demo.mpd HTTP/1.1" 404'])
        self.assertEqual(v["waiting"], 1)
        self.assertEqual(v["now"], 0)

    def test_one_address_counts_once(self):
        v = with_log(['8.8.4.4 PL "GET /api/live?page=live HTTP/1.1" 200',
                      '8.8.4.4 PL "GET /dash/hoast_demo.mpd HTTP/1.1" 200'])
        self.assertEqual(v["waiting"], 1)
        self.assertEqual(v["now"], 1)

    def test_the_load_time_answer_does_not_count(self):
        """Every page asks /api/live once at load (shared.js LIVE_AT_START),
        the on-demand page too (review nit 7, 2026-12-22)."""
        v = with_log(['192.0.2.7 PL "GET /api/live HTTP/1.1" 200',
                      '192.0.2.8 PL "GET /api/live?x=1 HTTP/1.1" 200'])
        self.assertEqual(v["waiting"], 0)

    def test_other_api_calls_do_not_count(self):
        v = with_log(['192.0.2.7 PL "POST /api/start HTTP/1.1" 200',
                      '192.0.2.8 PL "GET /api/livex HTTP/1.1" 200'])
        self.assertEqual(v["waiting"], 0)


if __name__ == "__main__":
    unittest.main()
