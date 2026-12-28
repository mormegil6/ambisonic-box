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
  - the OBS profiles, the loudness figures, the request limits, the health
    checks, the SRT receive buffer, the Opus rate, the live delay and window,
    the guest times and the versions of dash.js, Shaka Packager and Python are
    the same in the code, in the images and in the documents;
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
COUNT = {1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine", 10: "ten"}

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


def service_block(text, name):
    """The settings of a compose service block, without comments and order."""
    lines = []
    for line in text[text.index(f"\n  {name}:\n") + 1:].splitlines()[1:]:
        if re.match(r" {0,2}[^\s#]", line):          # the next service or section
            break
        lines.append(re.sub(r"\s+#.*$", "", re.sub(r"^\s*#.*$", "", line)).strip())
    return [x for x in lines if x]


def number(text, pattern):
    """The one number a pattern finds in a file."""
    (value,) = set(re.findall(pattern, text, re.M))
    return float(value)


def minus(text):
    return text.replace("\u2212", "-")


class ValuesAgree(unittest.TestCase):
    maxDiff = None

    def says(self, rel, *phrases, text=None):
        """A document still gives the value: each phrase holds the current one."""
        text = read(rel) if text is None else text
        text = re.sub(r"\s*\n\s*(?:#|//)?\s*", " ", text)     # a phrase may run over a line end
        for phrase in phrases:
            self.assertIn(phrase, text, f"{rel} no longer says this; the value is decided elsewhere")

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
        a = service_block(example, "srt-gateway-owner")
        written = "\n".join(re.findall(r"<<'YAML'\n(.*?)\nYAML$", read("scripts/setup.sh"), re.M | re.S))
        b = service_block(written, "srt-gateway-owner")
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

    def test_obs_profiles(self):
        (per_channel,) = re.findall(r"^AUDIO_BITRATE_PER_CH = (\d+)", read("services/srt-gateway/gateway.py"), re.M)
        profiles = []
        for system in ("macos", "windows"):
            ini = read(f"docs/fixtures/obs-{system}-profile/basic.ini")
            profiles.append({k: int(v) for k, v in re.findall(r"^(FFVBitrate|FFVGOPSize|FFABitrate|FPSCommon)=(\d+)", ini, re.M)})
        self.assertEqual(profiles[0], profiles[1], "the two OBS profiles differ")
        video, gop, audio, fps = (profiles[0][k] for k in ("FFVBitrate", "FFVGOPSize", "FFABitrate", "FPSCommon"))
        self.assertEqual(audio, 4 * int(per_channel), "a 4-channel track in the profile and in the gateway")
        (segment,) = set(re.findall(r"-seg_duration (\d+)", read("docker-compose.yml")))
        self.assertEqual(gop, int(segment) * fps, "the keyframe interval is not the segment length")
        self.says("docs/BITRATE.md", f"{audio} kbit/s per track", f"The shipped presets use {video} kbit/s")
        self.says("docs/fixtures/README.md", f"both profiles ship {video} kbit/s", f"`aac` at {audio} kbit/s",
                  f"keyframe interval {gop}")
        for guide in ("docs/obs-macos.md", "docs/obs-windows.md"):
            self.says(guide, f"audio {audio} kbit/s per track", f"keyframe interval **{gop} frames**")

    def test_loudness(self):
        js, py, doc = read("services/hoast-player/js/player.js"), read("telemetry/collect.py"), minus(read("docs/LOUDNESS.md"))
        (target,) = re.findall(r"LOUDNESS_TARGET:-(-?\d+)\}", read("docker-compose.yml"))
        self.assertEqual(number(js, r"var LOUDNESS_TARGET_DEFAULT = (\S+);"), float(target))
        self.assertEqual(number(py, r"^LOUDNESS_TARGET_DEFAULT = (\S+)$"), float(target))
        low, high = re.search(r"not \((-\d+)\.0 <= v <= (-\d+)\.0\)", py).groups()
        self.assertIn(f"not a level from {low} to {high} LUFS", py)
        self.says(".env.example", f"Accepted from {low} to {high}")
        ceil, up, down, ramp = (int(number(js, rf"var LOUDNESS_{n} = (\S+);")) for n in
                                ("PEAK_CEIL", "MAX_RAISE", "MAX_CUT", "RAMP_S_PER_DB"))
        phrases = [f"The default, {target} LUFS", f"between {low} and {high} LUFS", f"reaches {ceil} dBFS",
                   f"between {down} and +{up} dB", f"{ramp} seconds per dB",
                   f"louder than +{int(target) - down} LUFS", f"quieter than {int(target) - up} LUFS"]
        offsets = dict(re.findall(r"(\d): ([\d.]+)", re.search(r"var LOUDNESS_OFFSETS = \{(.*?)\}", js).group(1)))
        for order in "123":
            self.assertRegex(doc, rf"(?m)^\| {order} \|[^|]*\| {re.escape(offsets[order])} \|$")
        self.assertEqual(offsets["4"], offsets["3"], "docs/LOUDNESS.md says fourth order uses the third-order figure")
        if exists("hoast360/hoast360.js"):
            player = read("hoast360/hoast360.js")
            a, b = ({k: float(v) for k, v in re.findall(r"(\w+): (-?[\d.]+)", re.search(rf"^const {n} = \{{(.*?)\}}", player, re.M).group(1))}
                    for n in ("LIMITER", "LIMITER_GECKO"))
            self.assertEqual(a["transparentDb"], ceil, "the ceiling in player.js and in the player")
            phrases += [f"({b['transparentDb']:g} dBFS in Firefox", f"reach {b['transparentDb']:g} dBFS",
                        f"threshold {a['threshold']:g} dBFS, ratio {a['ratio']:g}, no knee, "
                        f"{a['attack'] * 1000:g} ms attack, {a['release'] * 1000:g} ms release",
                        f"{-a['trimDb']:g} dB at these settings", f"the highest threshold the API allows, {b['threshold']:g} dBFS"]
        self.says("docs/LOUDNESS.md", *phrases, text=doc)

    def test_request_limits(self):
        conf, doc = read("services/hoast-player/nginx.conf"), read("docs/ENDPOINTS.md")
        rates = dict(re.findall(r"zone=(\w+):\S+\s+rate=(\d+r/[ms]);", conf))
        bursts = dict(re.findall(r"limit_req\s+zone=(\w+) burst=(\d+)", conf))
        self.assertEqual(set(rates), set(bursts))
        for zone, path in (("startreq", "/api/start"), ("reportreq", "/api/guest/report")):
            want = f"{rates[zone]}, burst {bursts[zone]}"
            row = re.search(rf"^\| `{path}` \| POST \| `telemetry.*$", doc, re.M)
            self.assertIn(want, row.group(0), f"docs/ENDPOINTS.md, row {path}")
            self.assertRegex(doc, rf"`{path}` \(POST, (rate-limited )?{want.replace(',', '')}\)")

    def test_healthchecks(self):
        compose = read("docker-compose.yml")
        for service, dockerfile in (("rtmp-ingest", "services/rtmp-ingest/Dockerfile"),
                                    ("hoast-player", "services/hoast-player/Dockerfile"),
                                    ("srt-gateway", "services/srt-gateway/Dockerfile")):
            block = "\n".join(service_block(compose, service))
            a = dict(re.findall(r"^(interval|timeout|retries|start_period): (\S+)$", block, re.M))
            flags = re.search(r"^HEALTHCHECK (.*?)\\$", read(dockerfile), re.M).group(1)
            b = {k.replace("-", "_"): v for k, v in re.findall(r"--([\w-]+)=(\S+)", flags)}
            self.assertGreater(len(a), 2, service)
            self.assertEqual(a, b, f"{service}: health check in compose and in the image")

    def test_gateway_limits_and_logs(self):
        """The owner gateway has the guest gateway's limits, and every log the same bound."""
        compose = read("docker-compose.yml")
        guest = service_block(compose, "srt-gateway")
        written = "\n".join(re.findall(r"<<'YAML'\n(.*?)\nYAML$", read("scripts/setup.sh"), re.M | re.S))
        owner = service_block(written, "srt-gateway-owner")
        same = re.compile(r"^(mem_limit|pids_limit|interval|timeout|retries|start_period|read_only|cap_drop|init):")
        a = [x for x in guest if same.match(x)]
        self.assertGreater(len(a), 7)
        self.assertEqual(sorted(a), sorted(x for x in owner if same.match(x)))
        size, files = re.search(r'max-size: "(\d+)m"\n\s+max-file: "(\d+)"', compose).groups()
        self.assertIn(f'max-size: "{size}m"', owner)
        self.assertIn(f'max-file: "{files}"', owner)
        self.says("docker-compose.yml", f"~{int(size) * int(files)} MB cap per service")
        self.says(".env.example", f"{size} MB x {files} per container")

    def test_srt_receive_buffer(self):
        gateway, setup, doc = read("services/srt-gateway/gateway.py"), read("scripts/setup.sh"), read("docs/DEPLOYMENT.md")
        packets, mss = (int(number(gateway, rf"^{n} = (\d+)")) for n in ("SRT_DEFAULT_RCVBUF_PKTS", "SRT_MSS"))
        need = packets * mss
        mib = int(number(gateway, r"^RMEM_MAX_RECOMMENDED = (\d+) \* 1024 \* 1024"))
        line = f"echo 'net.core.rmem_max={mib << 20}' | sudo tee /etc/sysctl.d/99-ambi-box-srt-rmem.conf"
        self.assertIn(f"-lt {need} ]", setup)
        self.assertIn(line, setup)
        self.says("docs/DEPLOYMENT.md", line, f"{need}-byte receive buffer", f"at least {need}", f"{mib} MiB leaves headroom",
                  f"({packets} packets of {mss} bytes)", text=doc)

    @unittest.skipUnless(exists(f"{SCRIPTS_DIR}/rtmp-transcode.sh"), "services/earshot/src is not checked out")
    def test_opus_rate(self):
        """The programme has one rate per channel on both routes and in the documents."""
        (rate,) = set(re.findall(r"rate=\$\(\(ch \* (\d+)\)\)k", read(f"{SCRIPTS_DIR}/rtmp-transcode.sh")))
        direct = re.findall(r"-b:a:0 (\d+)k", read(f"{SCRIPTS_DIR}/direct-dash-gate.sh"))
        self.assertEqual(sorted(map(int, direct)), [4 * int(rate), 16 * int(rate)])
        for rel in ("docs/DEPLOYMENT.md", "docker-compose.yml", ".env.example", "services/earshot/README.md"):
            self.says(rel, f"{rate} kb/s per channel")
        self.says("docs/STANDARDS.md", f"{rate} kbit/s per channel")
        both = rf"{16 * int(rate)}k (?:for )?\(?16(?: channels)?\)?"
        for rel in ("docker-compose.yml", "services/earshot/README.md"):
            self.assertRegex(read(rel), both, rel)
        self.says("docs/BITRATE.md", f"Opus programme at {16 * int(rate)}k")

    def test_live_delay_and_window(self):
        compose, env = read("docker-compose.yml"), read(".env.example")
        (window,) = set(re.findall(r"-window_size (\d+)", compose + env))
        (segment,) = set(re.findall(r"-seg_duration (\d+)", compose + env))
        self.says("docs/STANDARDS.md", f"the {int(window) * int(segment)} s time-shift buffer")
        (delay,) = defaults()["DASH_SPD"].keys() - {"0"}
        self.says("docs/STANDARDS.md", f"`suggestedPresentationDelay` is {delay} s")
        if exists("hoast360/hoast360.js"):
            live = int(number(read("hoast360/hoast360.js"), r"^const LIVE_DELAY_S = (\d+);"))
            self.assertEqual(live, int(delay), "docs/STANDARDS.md says both delays are the same")
            self.says("README.md", f"Viewers join about {live} s behind the live edge")
            self.says("docs/DEPLOYMENT.md", f"plays {live} s behind the live edge")
            self.says("docker-compose.yml", f"sets its own {live} s")
            self.says(".env.example", f"sets its own {live} s")

    def test_guest_times(self):
        """The times a guest is told are the ones telemetry keeps."""
        code, doc = read("telemetry/collect.py"), "docs/GUEST-ENDPOINT.md"
        one = {k: int(next(iter(defaults()[k]))) for k in ("GUEST_GRACE_S", "GUEST_MAX_S", "GUEST_COOLDOWN_S", "GUEST_RETENTION_DAYS")}
        hours = one["GUEST_MAX_S"] / 3600
        self.says(doc, f"`GUEST_GRACE_S` (default {one['GUEST_GRACE_S']} s)", f"`GUEST_MAX_S` (default {hours:g} h,",
                  f"`GUEST_COOLDOWN_S` (default {one['GUEST_COOLDOWN_S']} s;",
                  f"`GUEST_RETENTION_DAYS` (default {one['GUEST_RETENTION_DAYS']})")
        self.says("README.md", f"{COUNT[hours]} hours per session")
        stall = int(number(code, r"^GUEST_STALL_S = (\d+)"))
        for rel in ("docs/obs-macos.md", "docs/obs-windows.md"):
            self.says(rel, f"auto-ends after ~{stall} s")
        self.says("docs/TROUBLESHOOTING.md", f"ends about {stall} s after it starts")
        self.says("services/srt-gateway/gateway.py", f"stall for {stall} s")
        # a refusal and the reason a session ended are shown equally long
        shown = int(number(code, r"^PROJECTION_NOTICE_S = (\d+)"))
        ended = int(number(code, r"st\[\"last_end\"\] < (\d+)"))
        self.assertEqual((shown, ended), (600, 600), "the documents say ten minutes")
        for rel in ("README.md", doc, "docs/PROJECTION.md", "docs/PROJECTION-TEST-CLIPS.md"):
            self.says(rel, "for ten minutes")
        # the ping that ends a session: RTMP's, the ingest's own, and the SRT gateway's
        conf = read("services/rtmp-ingest/guest-rtmp.conf")
        ping = set(re.findall(r"^\s*(?:drop_idle_publisher|notify_update_timeout) (\d+)s;", conf, re.M))
        ping |= set(re.findall(r"^\s*drop_idle_publisher (\d+)s;", read("services/rtmp-ingest/nginx.conf.template"), re.M))
        ping.add(str(int(number(read("services/srt-gateway/gateway.py"), r"^DIRECT_BEAT_S\s+= (\d+)"))))
        self.assertEqual(len(ping), 1, f"liveness pings differ: {ping}")
        self.says(doc, f"one liveness-ping interval (~{ping.pop()} s)")

    @unittest.skipUnless(exists("hoast360/package-lock.json"), "hoast360 is not checked out")
    def test_dashjs_version(self):
        version = re.search(r'"node_modules/dashjs": \{\s+"version": "([^"]+)"', read("hoast360/package-lock.json")).group(1)
        self.assertTrue(exists(f"hoast360/patches/dashjs+{version}.patch"), "the patch is for another dash.js")
        # a comparison with another release is allowed; these name the player's own
        for rel in ("docs/PROJECTION-TEST-CLIPS.md", "docs/IOS-SAFARI.md", "tests/player-audio/README.md",
                    "tests/player-page/README.md", "services/hoast-player/js/live.js"):
            self.says(rel, f"dash.js {version}")
        self.assertIn(f"patches/dashjs+{version}.patch", read("services/hoast-player/js/live.js"))

    def test_shaka_commit(self):
        self.assertIn(f"ARG SHAKA_COMMIT={read('services/shaka/BASE_COMMIT').strip()}\n", read("services/shaka/Dockerfile"))

    def test_telemetry_python(self):
        base = re.search(r"^FROM (\S+)", read("telemetry/Dockerfile"), re.M).group(1)
        for rel in ("telemetry/Dockerfile", "docker-compose.yml", "scripts/make-doc-figures.sh"):
            self.assertEqual(set(re.findall(r"python:\d[\w.-]*\w", read(rel))), {base}, rel)

    def test_counts_in_documents(self):
        workflows = tracked(".github/workflows/*.yml")
        self.says("docs/CI.md", f"{COUNT[len(workflows)].capitalize()} workflows")
        images = set(re.findall(r"image: ghcr\.io/\S+?/([\w-]+):", read("docker-compose.pull.yml")))
        self.says("docs/CI.md", f"the {COUNT[len(images)]} images a fresh install pulls")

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
