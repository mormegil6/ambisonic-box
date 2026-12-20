#!/usr/bin/env python3
"""rtmp-ingest and earshot build the same nginx-rtmp, with the same patch.

Both images compile nginx-rtmp-module v1.2.2 from source and apply
nginx-rtmp-frame-rate.patch, which keeps the stream's frame rate as a double
(v1.2.2 stores it as an integer, so 29.97 fps reached earshot as 29 and the
manifest said frameRate="29/1"). The relay and the transcoder both rebuild the
stream's metadata from that field, so a fix in one image alone changes nothing:
ingest would still hand earshot 29.

Run:  python3 tests/config/test_nginx_rtmp_patch.py

Checks:
  - the two copies of the patch are byte for byte the same (earshot's lives in
    the services/earshot/src submodule; that half is skipped when it is not
    checked out);
  - both Dockerfiles pin the same nginx and nginx-rtmp versions and hashes,
    apply the patch, and ingest no longer installs Alpine's nginx-mod-rtmp;
  - the patch changes the field's type and every place that prints it;
  - ingest alone also applies nginx-rtmp-end-reason.patch, after the first,
    which adds reason=stop or reason=disconnect to the done callbacks ahead of
    the client's own arguments, and forwards the first reason to telemetry.
"""
import os
import re
import unittest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
INGEST = os.path.join(ROOT, "services", "rtmp-ingest")
EARSHOT = os.path.join(ROOT, "services", "earshot", "src")
PATCH = "nginx-rtmp-frame-rate.patch"
PINS = ("NGINX_VERSION", "NGINX_SHA256", "NGINX_RTMP_VERSION", "NGINX_RTMP_SHA256")


def read(*parts):
    with open(os.path.join(*parts), "rb") as f:
        return f.read()


def pins(dockerfile):
    text = dockerfile.decode()
    found = {}
    for name in PINS:
        values = set(re.findall(r"^ARG %s=(\S+)$" % name, text, re.M))
        found[name] = values
    return found


def earshot_present():
    return os.path.exists(os.path.join(EARSHOT, "Dockerfile"))


class Patch(unittest.TestCase):
    def test_patch_content(self):
        p = read(INGEST, PATCH).decode()
        self.assertIn("-    ngx_uint_t                  frame_rate;", p)
        self.assertIn("+    double                      frame_rate;", p)
        self.assertIn("+    ctx->frame_rate = v.frame_rate;", p)
        # the stat page and the debug log print it as a double, and the DASH
        # module (unused here, but compiled) formats it as a fraction
        self.assertIn('"%.3f", codec->frame_rate', p)
        self.assertIn("frame_rate=%.3f", p)
        self.assertIn('frameRate=\\"%s\\"', p)

    @unittest.skipUnless(earshot_present(), "services/earshot/src not checked out")
    def test_copies_identical(self):
        self.assertEqual(read(INGEST, PATCH), read(EARSHOT, "patches", PATCH),
                         "the two copies of %s differ" % PATCH)


class EndReason(unittest.TestCase):
    def test_patch_content(self):
        p = read(INGEST, "nginx-rtmp-end-reason.patch").decode()
        self.assertIn("+    ngx_uint_t                                  disconnected;", p)
        self.assertIn("+        ctx->disconnected = 1;", p)
        # written right after call=, so before the publisher's own arguments
        self.assertRegex(p, r"ngx_cpymem\(b->last, ds->cbname, cbname_len\);\n\+\n\+    /\* how the session ended")
        self.assertIn('"&reason=disconnect"', p)
        self.assertIn('"&reason=stop"', p)

    def test_forwarded(self):
        t = read(INGEST, "nginx.conf.template").decode()
        self.assertIn("/rtmp/owner/done?name=$arg_name&reason=$arg_reason;", t)
        # the guest callbacks go through whole ($request_uri)
        self.assertIn("proxy_pass $arbiter/rtmp$request_uri;", read(INGEST, "guest-http.conf").decode())


class Dockerfiles(unittest.TestCase):
    def test_ingest(self):
        d = read(INGEST, "Dockerfile").decode()
        self.assertNotIn("nginx-mod-rtmp gettext", d)
        self.assertRegex(d, r"apk add --no-cache nginx gettext")
        self.assertIn("COPY nginx-rtmp-frame-rate.patch", d)
        self.assertRegex(d, r"patch -d nginx-rtmp-module-\$\{NGINX_RTMP_VERSION\} -p1 < nginx-rtmp-frame-rate.patch")
        self.assertIn("COPY nginx-rtmp-frame-rate.patch nginx-rtmp-end-reason.patch", d)
        fr = d.index("< nginx-rtmp-frame-rate.patch")
        er = d.index("< nginx-rtmp-end-reason.patch")
        self.assertLess(fr, er, "the end-reason patch is made against the frame-rate-patched source")
        self.assertIn("--with-compat", d)
        for name, values in pins(read(INGEST, "Dockerfile")).items():
            # the version is declared in both stages; it must be one value
            self.assertEqual(len(values), 1, "%s in ingest: %s" % (name, values))

    @unittest.skipUnless(earshot_present(), "services/earshot/src not checked out")
    def test_earshot_and_same_pins(self):
        e = read(EARSHOT, "Dockerfile")
        self.assertIn(b"COPY patches/nginx-rtmp-frame-rate.patch", e)
        self.assertRegex(e.decode(), r"patch -d nginx-rtmp-module-\$\{NGINX_RTMP_VERSION\} -p1 < nginx-rtmp-frame-rate.patch")
        self.assertIn(b"!patches/nginx-rtmp-frame-rate.patch", read(EARSHOT, ".dockerignore"))
        self.assertEqual(pins(read(INGEST, "Dockerfile")), pins(e),
                         "ingest and earshot pin different nginx or nginx-rtmp sources")


if __name__ == "__main__":
    unittest.main(verbosity=2)
