#!/usr/bin/env python3
"""The player's pages are served under a Content Security Policy they obey.

nginx gives every response the headers in security-headers.conf, and the
pages (/, /index.html, /vod/, /check/) also page-headers.conf, which
16-page-headers.sh writes at container start from brand.json: the policy
lets the page run only its own script files, with no inline script, no
event-handler attribute and no eval, and fetch only from this site, the
vodBase in brand.json and, when brand.json has a webAnalyticsToken,
Cloudflare's analytics.

Run:  python3 tests/player-page/test_security_headers.py

Checks:
  - every nginx location that sets a header of its own includes
    security-headers.conf (nginx does not inherit add_header into it), and
    the page locations include page-headers.conf;
  - the pages carry no inline script, no on... attribute and no javascript:
    URL, and the page's own scripts call no eval or Function();
  - 16-page-headers.sh writes the expected policy for brand.json files with
    and without vodBase and the analytics token, and keeps a value that is
    not a plain http(s) URL out of the header (skipped without jq);
  - the image installs jq and copies both files where nginx reads them.
"""
import json
import os
import re
from html.parser import HTMLParser
import shutil
import subprocess
import tempfile
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PLAYER = os.path.join(REPO, "services", "hoast-player")
SCRIPT = os.path.join(PLAYER, "16-page-headers.sh")
PAGES = ["index.html", "check/index.html", "check/mms.html"]
PAGE_LOCATIONS = {"= /", "= /index.html", "/check/", "= /vod/"}


def read(*parts):
    with open(os.path.join(*parts), encoding="utf-8") as f:
        return f.read()


def locations(conf):
    """(name, body) of each location block; the bodies hold no nested braces."""
    return [(m.group(1).strip(), m.group(2))
            for m in re.finditer(r"location\s+([^{]+?)\s*\{([^{}]*)\}", conf)]


class NginxIncludes(unittest.TestCase):
    def test_locations_with_headers_include_the_set(self):
        seen = set()
        for name in ("nginx.conf", "vod-locations.conf"):
            for loc, body in locations(read(PLAYER, name)):
                seen.add(loc)
                if "add_header" in body or "include /etc/nginx/page-headers.conf" in body:
                    self.assertIn("include /etc/nginx/security-headers.conf;", body,
                                  f"{name}: location {loc} sets headers but not security-headers.conf")
                if loc in PAGE_LOCATIONS:
                    self.assertIn("include /etc/nginx/page-headers.conf;", body,
                                  f"{name}: page location {loc} lacks page-headers.conf")
        self.assertTrue(PAGE_LOCATIONS <= seen, f"page locations missing: {PAGE_LOCATIONS - seen}")

    def test_server_level_and_no_stray_copies(self):
        conf = read(PLAYER, "nginx.conf")
        server = re.sub(r"location\s+[^{]+\{[^{}]*\}", "", conf)
        self.assertIn("include /etc/nginx/security-headers.conf;", server)
        for name in ("nginx.conf", "vod-locations.conf"):
            self.assertNotIn("add_header Cross-Origin-Opener-Policy", read(PLAYER, name),
                             f"{name} sets COOP itself; include security-headers.conf instead")

    def test_header_file(self):
        conf = read(PLAYER, "security-headers.conf")
        for h in ("Cross-Origin-Opener-Policy same-origin", "Cross-Origin-Embedder-Policy require-corp",
                  "Access-Control-Allow-Origin *", "X-Content-Type-Options nosniff", "Referrer-Policy"):
            self.assertIn("add_header " + h, conf)


class _StartTags(HTMLParser):
    """Every start tag with its attributes, as a browser reads them: names in
    any case come out lower-case, comments and script bodies are not tags."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tags = []

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, attrs, self.getpos()))

    handle_startendtag = handle_starttag


def policy_breaches(html):
    """What in this markup the pages' policy would refuse: an inline script,
    an on... attribute, a javascript: URL. Read with a parser, as a browser
    reads it, so a name in capitals or a URL with leading spaces counts too."""
    parser = _StartTags()
    parser.feed(html)
    parser.close()
    found = []
    for tag, attrs, (line, _) in parser.tags:
        if tag == "script" and "src" not in [n for n, _ in attrs]:
            found.append(f"line {line}: inline <script>")
        for name, value in attrs:
            if name.startswith("on"):
                found.append(f"line {line}: event-handler attribute {name} on <{tag}>")
            # a browser skips leading spaces and control characters before the scheme
            if re.sub(r"[\x00-\x20]", "", value or "").lower().startswith("javascript:"):
                found.append(f"line {line}: javascript: URL in {name} on <{tag}>")
    return found


class PagesObeyThePolicy(unittest.TestCase):
    def test_no_inline_script_or_handlers(self):
        for page in PAGES:
            self.assertEqual(policy_breaches(read(PLAYER, page)), [], page)

    def test_the_check_sees_every_spelling(self):
        for bad in ('<SCRIPT>alert(1)</SCRIPT>', '<body ONLOAD="boot()">', '<a href=" JavaScript:x()">a</a>',
                    '<img src=x onerror=alert(1)>'):
            self.assertNotEqual(policy_breaches(bad), [], bad)
        for good in ('<script src="a.js"></script>', '<a href="/vod/">VOD</a>', '<!-- <script>x()</script> -->'):
            self.assertEqual(policy_breaches(good), [], good)

    def test_no_eval_in_page_scripts(self):
        files = [os.path.join(PLAYER, "js", f) for f in os.listdir(os.path.join(PLAYER, "js")) if f.endswith(".js")]
        files += [os.path.join(PLAYER, "check", f) for f in os.listdir(os.path.join(PLAYER, "check")) if f.endswith(".js")]
        for f in files:
            src = re.sub(r"//[^\n]*", "", read(f))
            self.assertIsNone(re.search(r"\beval\s*\(|\bnew\s+Function\s*\(|\bFunction\s*\(\s*['\"]", src),
                              f"{os.path.relpath(f, REPO)} evaluates a string")
            self.assertIsNone(re.search(r"set(Timeout|Interval)\s*\(\s*['\"]", src),
                              f"{os.path.relpath(f, REPO)} passes a string to a timer")


@unittest.skipUnless(shutil.which("jq") and shutil.which("sh"), "needs jq and sh")
class PolicyFromBrand(unittest.TestCase):
    def run_script(self, brand):
        with tempfile.TemporaryDirectory() as d:
            env = dict(os.environ, PAGE_HEADERS_OUT=os.path.join(d, "page-headers.conf"),
                       BRAND_JSON=os.path.join(d, "brand.json"))
            if brand is not None:
                with open(env["BRAND_JSON"], "w", encoding="utf-8") as f:
                    f.write(brand if isinstance(brand, str) else json.dumps(brand))
            p = subprocess.run(["sh", SCRIPT], env=env, capture_output=True, text=True)
            self.assertEqual(p.returncode, 0, p.stderr)
            conf = read(env["PAGE_HEADERS_OUT"])
        m = re.search(r'add_header Content-Security-Policy "([^"\n]*)" always;', conf)
        self.assertIsNotNone(m, conf)
        self.assertIn("add_header Permissions-Policy", conf)
        self.assertIn("add_header X-Frame-Options SAMEORIGIN always;", conf)
        csp = dict((d.split(" ", 1) + [""])[:2] for d in m.group(1).split("; "))
        self.assertNotIn("unsafe-inline", csp["script-src"])
        self.assertNotIn("'unsafe-eval'", csp["script-src"])
        return csp, p.stderr

    def test_without_brand(self):
        csp, _ = self.run_script(None)
        self.assertEqual(csp["script-src"], "'self' 'wasm-unsafe-eval'")
        self.assertEqual(csp["connect-src"], "'self'")
        self.assertEqual(csp["media-src"], "'self' blob:")
        self.assertEqual(csp["object-src"], "'none'")
        self.assertEqual(csp["base-uri"], "'none'")
        self.assertEqual(csp["frame-ancestors"], "'self'")

    def test_vod_base_and_analytics(self):
        csp, _ = self.run_script({"vodBase": "https://vod.example.com:8443/clips/",
                                  "webAnalyticsToken": "abc", "favicon": "https://cdn.example.org/i.png"})
        self.assertEqual(csp["connect-src"], "'self' https://vod.example.com:8443 https://cloudflareinsights.com")
        self.assertEqual(csp["media-src"], "'self' blob: https://vod.example.com:8443")
        self.assertEqual(csp["script-src"], "'self' 'wasm-unsafe-eval' https://static.cloudflareinsights.com")
        self.assertEqual(csp["img-src"], "'self' data: blob: https://vod.example.com:8443 https://cdn.example.org")

    def test_values_that_are_not_urls_stay_out(self):
        for bad in ['https://vod.example.com/x"; script-src *', "https://a.example.com\nhttps://b.example.net",
                    "ftp://vod.example.com", "javascript:alert(1)", "https://vod.example.com x", ""]:
            csp, err = self.run_script({"vodBase": bad})
            self.assertEqual(csp["connect-src"], "'self'", repr(bad))
            if bad:
                self.assertIn("not an http(s) URL", err, repr(bad))

    def test_brand_that_is_not_an_object(self):
        for brand in ["[1, 2]", "{not json", '"https://vod.example.com"']:
            csp, err = self.run_script(brand)
            self.assertEqual(csp["connect-src"], "'self'")
            self.assertIn("not a JSON object", err)

    def test_empty_token_loads_no_analytics(self):
        csp, _ = self.run_script({"webAnalyticsToken": ""})
        self.assertNotIn("cloudflareinsights", csp["script-src"])


class Image(unittest.TestCase):
    def test_dockerfile(self):
        df = read(PLAYER, "Dockerfile")
        self.assertRegex(df, r"apk add --no-cache[^\n]*\bjq\b")
        self.assertIn("COPY services/hoast-player/security-headers.conf /etc/nginx/security-headers.conf", df)
        self.assertRegex(df, r"COPY services/hoast-player/16-page-headers\.sh\s+/docker-entrypoint\.d/16-page-headers\.sh")
        self.assertTrue(os.access(SCRIPT, os.X_OK), "16-page-headers.sh must be executable")


if __name__ == "__main__":
    unittest.main()
