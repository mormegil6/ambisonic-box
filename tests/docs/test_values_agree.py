#!/usr/bin/env python3
"""A value written in several places is the same in all of them.

Defaults, ports, link options and counts are repeated in the compose files,
.env.example, scripts/setup.sh, the code and the documents. Each check below
reads the place that decides a value and compares the copies with it.

Run:  python3 tests/docs/test_values_agree.py
(the earshot and hoast360 parts need those submodules and are skipped without)

Checks:
  - the default of a variable is the same in every compose file, in
    scripts/setup.sh, in the entrypoints, in the code and in .env.example
    (ALLOWED lists the intended differences, each with its reason);
  - every srt:// link uses the owner's or the guests' port to match its
    stream name, and the latency and packet size of the gateway;
  - the owner gateway in docker-compose.override.yml.example is the one
    scripts/setup.sh writes;
  - the direct-DASH ports stand for the same audio shape and video codec in the
    gateway, in telemetry and in earshot;
  - the patches earshot and the player carry match the counts and the rows in
    the documents;
  - the build toolchain and runtime image in .github/SECURITY.md are the ones
    in the Dockerfiles, and both Trivy pins are equal;
  - every test file is named in tests/README.md or in its folder's README, and
    every suite and workflow in docs/CI.md.
"""
import collections
import glob
import os
import re
import subprocess
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
EARSHOT = "services/earshot/src"
SCRIPTS_DIR = f"{EARSHOT}/nginx-transcoder"
COUNT = {1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six"}

SHOWN = "the commented line in .env.example shows the other setting"
SAMPLE = "the line in .env.example is a sample address or figure"
BARE = "the fallback of a process started without compose, which always passes the value"
# (variable, file, value) -> why this copy differs from the others
ALLOWED = {
    ("ALLOW_DEFAULT_OWNER_KEY", ".env.example", "1"): SHOWN,
    ("DEMO_CONTENT", ".env.example", "0"): SHOWN,
    ("ENABLE_NONFREE", ".env.example", "1"): SHOWN,
    ("GUEST_SRT_DIRECT", ".env.example", "0"): SHOWN,
    ("LOG_RETENTION_DAYS", ".env.example", "30"): SHOWN,
    ("VOD_ENABLED", ".env.example", "1"): SHOWN,
    ("DASH_UTC_URL", ".env.example", ""): SHOWN,
    ("GUEST_MAX_MBPS", ".env.example", "20"): SAMPLE,
    ("GUEST_MAX_TEMP_C", ".env.example", "95"): SAMPLE,
    ("DEMO_BASE_URL", ".env.example", "http://192.0.2.10:8000"): SAMPLE,
    ("TEL_ALLOWED_HOSTS", ".env.example", "box.example-tailnet.ts.net"): SAMPLE,
    ("TUNNEL_METRICS_URL", ".env.example", "http://host.docker.internal:20241"): SAMPLE,
    ("VOD_PROBE_URL", ".env.example", "https://vod.example.com/vod-dash/clip/clip.mpd"): SAMPLE,
    ("RTMP_OWNER_KEY", ".env.example", "CHANGE_ME_this_default_is_public"): "a placeholder rtmp-ingest refuses",
    ("SRT_DIRECT", "services/srt-gateway/gateway.py", "0"): BARE,
    ("SRT_ENABLED", "services/srt-gateway/gateway.py", "0"): BARE,
    ("SRT_ENABLED", "telemetry/collect.py", "0"): BARE,
    ("LOUDNESS_TARGET", "telemetry/collect.py", ""): "read as 'not set', then LOUDNESS_TARGET_DEFAULT",
    ("TEL_HOST", "telemetry/collect.py", ""): "read as 'not set' where the name is optional",
    ("DEMO_BASE_URL", "services/loop-source/fetch-demo-content.sh",
     "https://github.com/mormegil6/ambisonic-box/releases/download/vod-clips"): "compose passes an empty value on to it",
    ("DASH_SPD", f"{SCRIPTS_DIR}/entrypoint.sh", "0"): "an empty value counts as 0 in the number check",
}
# A list of settings with several documented lines, not one default.
SKIP = {"FFMPEG_FLAGS"}


def read(rel):
    with open(os.path.join(REPO, rel), encoding="utf-8") as f:
        return f.read()


def exists(rel):
    return os.path.exists(os.path.join(REPO, rel))


def tracked(*patterns):
    out = subprocess.check_output(["git", "ls-files", "--", *patterns], cwd=REPO, text=True)
    return [p for p in out.splitlines() if p]


def defaults():
    """-> {variable: {value: {files}}}"""
    out = collections.defaultdict(lambda: collections.defaultdict(set))
    shell = tracked("docker-compose*", "services/*.sh", "telemetry/*.sh") + ["scripts/setup.sh"]
    if exists(SCRIPTS_DIR):
        shell += [os.path.relpath(p, REPO) for p in glob.glob(os.path.join(REPO, SCRIPTS_DIR, "*.sh"))]
    for rel in shell:
        for var, value in re.findall(r"\$\{([A-Z][A-Z0-9_]*):-([^}]*)\}", read(rel)):
            out[var][value.strip("\"'")].add(rel)
    for rel in ("telemetry/collect.py", "services/srt-gateway/gateway.py"):
        for var, value in re.findall(r"environ\.get\(\s*['\"]([A-Z0-9_]+)['\"],\s*['\"]([^'\"]*)['\"]", read(rel)):
            out[var][value].add(rel)
    for var, value in re.findall(r"^#?([A-Z][A-Z0-9_]+)=(.*)$", read(".env.example"), re.M):
        out[var][value.strip()].add(".env.example")
    return out


def owner_block(text, start):
    """The settings of a compose service block, without comments and order."""
    lines = []
    for line in text[text.index(start):].splitlines()[1:]:
        if re.match(r" {0,2}[^\s#]", line):          # the next service or section
            break
        lines.append(re.sub(r"\s+#.*$", "", re.sub(r"^\s*#.*$", "", line)).strip())
    return [x for x in lines if x]


class ValuesAgree(unittest.TestCase):
    maxDiff = None

    def test_defaults(self):
        wrong, used = [], set()
        for var, values in sorted(defaults().items()):
            if var in SKIP:
                continue
            rest = {}
            for value, files in values.items():
                left = {f for f in files if (var, f, value) not in ALLOWED}
                used |= {(var, f, value) for f in files - left}
                if left:
                    rest[value] = sorted(left)
            if len(rest) > 1:
                wrong.append(f"{var}: {rest}")
        self.assertFalse(wrong, "different defaults:\n" + "\n".join(wrong))
        stale = {k for k in ALLOWED if k not in used and (exists(SCRIPTS_DIR) or not k[1].startswith(EARSHOT))}
        self.assertFalse(stale, "ALLOWED entries that no longer match anything")

    def test_srt_links(self):
        gateway, setup = read("services/srt-gateway/gateway.py"), read("scripts/setup.sh")
        packet = re.search(r"^SRT_PAYLOAD_BYTES = (\d+)", gateway, re.M).group(1)
        (latency,) = defaults()["SRT_LATENCY_MS"]
        owner = re.search(r"^OWNER_PORT=[\"']?(\d+)", setup, re.M).group(1)
        self.assertIn(f"0.0.0.0:{owner}:", setup, "the port setup.sh prints is not the one it binds")
        (guest,) = defaults()["SRT_PORT"]
        wrong, seen = [], 0
        for rel in tracked("*.md", "*.ini", "*.example", "scripts/*.sh"):
            for port, query in re.findall(r"srt://(?:<[^>\s]+>|[\w.-]+):(\d+|\$OWNER_PORT)\?((?:<[^>]*>|[^\s`\"'<>)])*)", read(rel)):
                seen += 1
                want = owner if re.search(r"streamid=owner\b", query) else guest
                if port not in (want, "$OWNER_PORT"):
                    wrong.append(f"{rel}: port {port} for {query[:40]}, expected {want}")
                for v in re.findall(r"latency=(\d+)", query):
                    if int(v) != int(latency) * 1000:
                        wrong.append(f"{rel}: latency={v}, the gateway has {latency} ms")
                for v in re.findall(r"pkt_size=(\d+)", query):
                    if v != packet:
                        wrong.append(f"{rel}: pkt_size={v}, the gateway counts with {packet}")
        self.assertGreater(seen, 15, "the pattern finds hardly any link")
        self.assertFalse(wrong, "\n".join(wrong))

    def test_owner_gateway_block(self):
        example = re.sub(r"^  # ?", "  ", read("docker-compose.override.yml.example"), flags=re.M)
        a = owner_block(example, "  srt-gateway-owner:\n")
        written = "\n".join(re.findall(r"<<'YAML'\n(.*?)\nYAML$", read("scripts/setup.sh"), re.M | re.S))
        b = owner_block(written, "  srt-gateway-owner:\n")
        # setup.sh writes the image to pull or to build, and binds all interfaces
        own = re.compile(r"^(image:|build:|context:|- \"[\d.]+:8891:8890/udp\")")
        self.assertGreater(len(a), 25)
        self.assertEqual(sorted(x for x in a if not own.match(x)), sorted(x for x in b if not own.match(x)))

    @unittest.skipUnless(exists(f"{SCRIPTS_DIR}/direct-dash-gate.sh"), "services/earshot/src is not checked out")
    def test_direct_dash_ports(self):
        gate = {int(p): (int(n), tag) for p, n, tag in re.findall(
            r"^\s*(\d{4})\) SHAPE=(\d)x4; VTAG=(\w+)", read(f"{SCRIPTS_DIR}/direct-dash-gate.sh"), re.M)}
        self.assertEqual(len(gate), 4)
        tags = {"h264": "avc1", "hevc": "hvc1"}
        block = re.search(r"^DIRECT_PORTS\s*=\s*\{(.*?)\}", read("services/srt-gateway/gateway.py"), re.M | re.S).group(1)
        self.assertEqual(gate, {int(p): (int(n), tags[c]) for n, c, p in re.findall(r"\((\d), \"(\w+)\"\): (\d+)", block)})
        names = {"H.264": "avc1", "H.265": "hvc1"}
        entry = read(f"{SCRIPTS_DIR}/entrypoint.sh")
        self.assertEqual(gate, {int(p): (int(n), names[c]) for p, n, c in re.findall(r"\b(\d{4}):(\d)x4:(H\.26[45])", entry)})
        polled = re.search(r"for port in \((9\d{3}(?:, 9\d{3})*)\)", read("telemetry/collect.py")).group(1)
        self.assertEqual(sorted(gate), sorted(int(p) for p in polled.split(", ")))

    @unittest.skipUnless(exists(f"{EARSHOT}/patches"), "services/earshot/src is not checked out")
    def test_earshot_patches(self):
        ffmpeg = glob.glob(os.path.join(REPO, EARSHOT, "patches/ffmpeg/*.patch"))
        word = COUNT[len(ffmpeg)]
        for rel, phrase in (("README.md", f"the release source with {word} fixes"),
                            (".github/SECURITY.md", f"release with {word} fixes"),
                            ("docs/AMBISONIC-ORDER.md", f"with {word} fixes to the DASH manifest"),
                            ("services/earshot/README.md", f"{word} patches to FFmpeg")):
            self.assertIn(phrase, read(rel), f"{rel} gives another number of FFmpeg patches than the {len(ffmpeg)} in earshot")
        register = read("docs/UPSTREAM.md")
        for p in sorted(glob.glob(os.path.join(REPO, EARSHOT, "patches/gpac/*.patch"))):
            with open(p, encoding="utf-8") as f:
                first = f.readline()
            if first.rstrip().endswith("not submitted yet"):
                continue
            numbers = re.findall(r"gpac/gpac#(\d+)", first)
            self.assertTrue(numbers, f"{os.path.basename(p)}: line 1 names no GPAC issue or pull request "
                                     "and does not say 'not submitted yet'")
            for n in numbers:
                self.assertRegex(register, rf"\b{n}\b", f"{os.path.basename(p)}: GPAC {n} has no row in docs/UPSTREAM.md")

    @unittest.skipUnless(exists("hoast360/patches"), "hoast360 is not checked out")
    def test_player_patches(self):
        n = len(glob.glob(os.path.join(REPO, "hoast360/patches/*.patch")))
        self.assertIn(f"{COUNT[n]} patched npm packages", read("docs/UPSTREAM.md"))

    @unittest.skipUnless(exists(f"{EARSHOT}/Dockerfile"), "services/earshot/src is not checked out")
    def test_base_images(self):
        policy, docker = read(".github/SECURITY.md"), read(f"{EARSHOT}/Dockerfile")
        bases = re.findall(r"^FROM (?:--platform=\S+ )?(\S+)", docker, re.M)
        self.assertIn(re.search(r"The toolchain is `(node:[^`]+)`", policy).group(1), bases)
        self.assertIn(re.search(r"runtime image is `(alpine:[^`]+)`", policy).group(1), bases[-1:])

    def test_trivy_pin(self):
        (workflow,) = set(re.findall(r"TRIVY_VERSION: *['\"]?v?([\d.]+)", read(".github/workflows/security.yml")))
        (script,) = set(re.findall(r"TRIVY_VERSION=[\"']?v?([\d.]+)", read("scripts/scan-gateway.sh")))
        self.assertEqual(workflow, script)

    def test_every_test_is_listed(self):
        index = read("tests/README.md")
        for rel in tracked("tests/*/test_*", "tests/*/run.mjs"):
            folder, name = os.path.split(rel)
            self.assertTrue(name in index or name in read(f"{folder}/README.md"), f"{rel} is in neither README")
            self.assertIn(f"]({os.path.basename(folder)}/README.md)", index, f"tests/README.md has no row for {folder}")

    def test_ci_document(self):
        doc = read("docs/CI.md")
        for rel in tracked(".github/workflows/*.yml"):
            text = read(rel)
            name = re.search(r"^name: (.+)$", text, re.M).group(1).strip()
            row = re.search(r"^\| `" + re.escape(name) + r"` \|(.*)$", doc, re.M)
            self.assertTrue(row, f"docs/CI.md has no row for the workflow {name}")
            for minute, hour, weekday in re.findall(r"cron: '(\d+) (\d+) \* \* (\S+)'", text):
                if weekday == "1":
                    self.assertIn("Monday", row.group(1), f"{name} also runs on Mondays")
                else:
                    self.assertIn(f"{int(hour):02d}:{int(minute):02d} UTC", row.group(1), f"{name} also runs daily")
        for suite in set(re.findall(r"scripts/(test-[\w-]+\.sh)", read(".github/workflows/integration.yml"))):
            self.assertIn(suite, doc, f"integration.yml runs {suite}, docs/CI.md does not name it")


if __name__ == "__main__":
    unittest.main(verbosity=2)
