#!/usr/bin/env python3
"""Both publishing applications on rtmp-ingest drop a publisher that has gone quiet.

nginx-rtmp v1.2.2's keepalive ping cannot notice a sender whose network
vanished without a TCP close: ngx_rtmp_handler.c marks the session alive on
every successful send, and the ping it has just sent is such a send. Measured
2026-12-20 with the sender's container cut off its network: the owner stayed
listed on ingest's stat page for over 17 minutes, the owner latch held and the
demo loop stayed down. drop_idle_publisher ends such a session after 10 s
without data (9.9 s measured), while a sender that stalls for 8 s and resumes
carries on. The guest application has carried the same line since it was
added.

Run:  python3 tests/config/test_idle_publisher.py
"""
import os
import re
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
INGEST = os.path.join(REPO, "services", "rtmp-ingest")
LINE = re.compile(r"^\s*drop_idle_publisher\s+(\d+)s\s*;", re.M)


def application(text, name):
    """The body of 'application <name> { ... }', braces balanced."""
    m = re.search(r"application\s+%s\s*\{" % re.escape(name), text)
    if not m:
        return None
    depth, i = 1, m.end()
    while depth and i < len(text):
        depth += {"{": 1, "}": -1}.get(text[i], 0)
        i += 1
    return text[m.end():i - 1]


def strip_comments(text):
    return re.sub(r"#[^\n]*", "", text)


class IdlePublisher(unittest.TestCase):
    def check(self, path, name):
        with open(os.path.join(INGEST, path)) as f:
            body = application(strip_comments(f.read()), name)
        self.assertIsNotNone(body, "no application %s in %s" % (name, path))
        m = LINE.search(body)
        self.assertIsNotNone(m, "application %s in %s has no drop_idle_publisher" % (name, path))
        # long enough for a stall that resumes, short enough to free the slot
        self.assertTrue(5 <= int(m.group(1)) <= 30, m.group(0).strip())

    def test_owner(self):
        self.check("nginx.conf.template", "owner")

    def test_guest(self):
        self.check("guest-rtmp.conf", "guest")

    def test_a_missing_line_is_seen(self):
        body = application(strip_comments("application owner {\n  live on;\n  # drop_idle_publisher 10s;\n}\n"), "owner")
        self.assertIsNone(LINE.search(body))


if __name__ == "__main__":
    unittest.main()
