#!/usr/bin/env python3
"""The two guards against a publisher's own text in nginx-rtmp stay in place.

A publish name and its arguments are the publisher's own text, and nginx-rtmp
does two things with them that were measured on 2026-12-07 and fixed in v1.4.0:

1. It builds each callback request (on_publish and the rest) by pasting the
   publish arguments in raw, line breaks included, so a stream key could carry
   a second HTTP request into rtmp-ingest's :8080 server. That server therefore
   answers one request per connection (keepalive_timeout 0), its proxying
   locations pass no client headers and no body and speak HTTP/1.0, they send
   their error log to /dev/null (nginx writes a proxying error with the request
   line, key included), and its access logs never print the query string.
2. exec reads any argument that starts with '<' or '>' as a redirection, after
   filling in the variables, so a bare $name first in an argument let a stream
   name create or empty a file. earshot's exec lines pass name=$name instead.

Run:  python3 tests/config/test_rtmp_callback_guards.py

Checks services/rtmp-ingest/ and, read-only, the nginx confs in the
services/earshot/src submodule (skipped when it is not checked out).
"""
import glob
import os
import re
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
INGEST = os.path.join(REPO, "services", "rtmp-ingest")
INGEST_FILES = [os.path.join(INGEST, f) for f in ("nginx.conf.template", "guest-http.conf", "guest-rtmp.conf")]
EARSHOT_DIR = os.path.join(REPO, "services", "earshot", "src", "nginx-transcoder")
EARSHOT_FILES = sorted(glob.glob(os.path.join(EARSHOT_DIR, "nginx*.conf")))

# every proxying location must carry all of these
PROXY_GUARDS = (
    "proxy_pass_request_headers off;",
    "proxy_pass_request_body off;",
    'proxy_set_header Content-Length "";',
    "proxy_http_version 1.0;",
    "proxy_set_header Connection close;",
    "error_log /dev/null",
)
# log formats that may be used on the callback server; none prints a query string
SAFE_FORMATS = ("noargs", "rtmpauth", "cbfail")
QUERY_VARS = re.compile(r"\$(request\b|request_uri|args|query_string|arg_token|arg_name|arg_gw|arg_projection)")
EXEC = re.compile(r"^\s*(exec(?:_[a-z_]+)?)\s+(.*?);\s*$", re.M)
# an argument that starts with an nginx-rtmp variable ($name, ${name}, $args...);
# ${UPPER} placeholders are envsubst'd from the operator's own settings first
BARE_VAR = re.compile(r"^\$\{?[a-z_]")


def strip_comments(text):
    return "\n".join(re.sub(r"(^|\s)#.*$", "", line) for line in text.splitlines())


def read(path):
    with open(path, encoding="utf-8") as f:
        return strip_comments(f.read())


def blocks(text, head):
    """(header, body) for every block whose header matches the regex `head`."""
    out = []
    for m in re.finditer(r"(" + head + r")[^{};]*\{", text):
        depth, i = 1, m.end()
        while depth and i < len(text):
            depth += {"{": 1, "}": -1}.get(text[i], 0)
            i += 1
        out.append((m.group(0).strip(), text[m.end():i - 1]))
    return out


def normal(s):
    return re.sub(r"[ \t]+", " ", s)


class CallbackServer(unittest.TestCase):
    def test_one_request_per_connection(self):
        text = read(os.path.join(INGEST, "nginx.conf.template"))
        servers = [b for h, b in blocks(text, r"\bserver") if re.search(r"listen\s+8080\s*;", b)]
        self.assertEqual(len(servers), 1, "no single http server listening on 8080 in rtmp-ingest")
        self.assertRegex(servers[0], r"(?m)^\s*keepalive_timeout\s+0\s*;",
                         "rtmp-ingest's callback server must keep keepalive_timeout 0")

    def test_proxying_locations_pass_only_the_request_line(self):
        found = 0
        for path in INGEST_FILES:
            for head, body in blocks(read(path), r"\blocation"):
                if "proxy_pass" not in body:
                    continue
                found += 1
                for guard in PROXY_GUARDS:
                    with self.subTest(file=os.path.basename(path), location=head, guard=guard):
                        self.assertIn(guard, normal(body))
        self.assertGreaterEqual(found, 4, "expected @owner_authed, /owner_done and the two guest locations")

    def test_access_logs_never_print_the_query(self):
        formats = {}
        for path in INGEST_FILES:
            text = read(path)
            for m in re.finditer(r"log_format\s+(\w+)\s+(.*?);", text, re.S):
                formats[m.group(1)] = m.group(2)
            for m in re.finditer(r"(?m)^\s*access_log\s+([^;]*);", text):
                args = m.group(1).split()
                with self.subTest(file=os.path.basename(path), access_log=m.group(1)):
                    if args == ["off"]:
                        continue
                    self.assertGreaterEqual(len(args), 2, "an access_log with no format uses combined, which prints $request")
                    self.assertIn(args[1], SAFE_FORMATS)
        for name in SAFE_FORMATS:
            with self.subTest(log_format=name):
                self.assertIn(name, formats)
                self.assertIsNone(QUERY_VARS.search(formats[name]),
                                  f"log_format {name} prints part of the query string")
        http = blocks(read(os.path.join(INGEST, "nginx.conf.template")), r"\bhttp(?=\s*\{)")
        self.assertEqual(len(http), 1)
        self.assertRegex(http[0][1], r"(?m)^    access_log\s+/dev/stdout\s+noargs\s*;",
                         "the http-level access log of rtmp-ingest must use noargs")


class ExecArguments(unittest.TestCase):
    def check(self, paths):
        n = 0
        for path in paths:
            for m in EXEC.finditer(read(path)):
                n += 1
                for arg in m.group(2).split()[1:]:
                    with self.subTest(file=os.path.relpath(path, REPO), directive=m.group(1), arg=arg):
                        self.assertIsNone(BARE_VAR.match(arg),
                                          "an exec argument may not start with an nginx-rtmp variable: after "
                                          "substitution a leading '<' or '>' is read as a redirection; "
                                          "write it as name=$name and strip the prefix in the script")
        return n

    def test_ingest(self):
        self.check(INGEST_FILES)

    @unittest.skipUnless(EARSHOT_FILES, "services/earshot/src submodule not checked out")
    def test_earshot(self):
        n = self.check(EARSHOT_FILES)
        self.assertGreaterEqual(n, len(EARSHOT_FILES), "expected an exec line in each earshot nginx conf")
        for path in EARSHOT_FILES:
            with self.subTest(file=os.path.basename(path)):
                self.assertRegex(read(path), r"exec\s+\S+\s+name=\$name\s",
                                 "earshot's transcoder exec line no longer passes name=$name")


class KeysOnlyWhereChecked(unittest.TestCase):
    """rtmp-ingest's entrypoint runs envsubst over nginx.conf.template, which
    fills ${RTMP_OWNER_KEY} and ${LOOP_SOURCE_KEY} in comments as readily as
    in directives. A key placeholder in a comment therefore puts the real key
    into the rendered config for no purpose; the directives that compare
    against it are the only places it may appear."""
    def test_no_key_placeholder_in_a_comment(self):
        with open(os.path.join(INGEST, "nginx.conf.template"), encoding="utf-8") as f:
            for n, line in enumerate(f, 1):
                comment = re.search(r"(^|\s)#.*$", line)
                if comment:
                    self.assertNotRegex(comment.group(0), r"\$\{(RTMP_OWNER_KEY|LOOP_SOURCE_KEY)\}",
                                        f"nginx.conf.template:{n}")


class ParserSelfCheck(unittest.TestCase):
    """The checks above can fail: run them on text with the guards taken out."""

    def test_bare_name_is_caught(self):
        m = EXEC.search("    exec /usr/local/bin/x.sh $name ${DASH_NAME};\n")
        args = m.group(2).split()[1:]
        self.assertTrue(BARE_VAR.match(args[0]))
        self.assertIsNone(BARE_VAR.match(args[1]))
        self.assertIsNone(BARE_VAR.match("name=$name"))

    def test_missing_guard_is_seen(self):
        text = "location /x {\n  proxy_http_version 1.1;\n  proxy_pass http://y;\n}\n"
        (head, body), = blocks(text, r"\blocation")
        self.assertNotIn("proxy_http_version 1.0;", normal(body))


if __name__ == "__main__":
    unittest.main()
