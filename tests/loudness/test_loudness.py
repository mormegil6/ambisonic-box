#!/usr/bin/env python3
"""Loudness normalisation: the player's rule, the two copies of its offset
table, telemetry's target and meter reading, and earshot's live meter.

See docs/LOUDNESS.md for what each part does.

Run:  python3 tests/loudness/test_loudness.py

Checks:
  - loudnessGainFor() in services/hoast-player/js/player.js, run in node:
    a loud programme is turned down, a quiet one raised only as far as its
    loudest known peak allows, nothing without a measurement or when the
    viewer turned it off, and the limits hold;
  - LOUDNESS_OFFSETS is the same in the player and in the dashboard;
  - telemetry reads LOUDNESS_TARGET (default -16, a bad value falls back to
    it) and passes the meter's loudness.json on only while it is fresh;
  - earshot's loudness-meter.sh, fed a simulated live session made by
    ffmpeg's own DASH muxer, reports the W loudness that ffmpeg measures on
    the same audio, and starts again when a new session begins (skipped
    without ffmpeg).
"""
import importlib.util
import json
import os
import re
import shutil
import signal
import subprocess
import tempfile
import time
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
PLAYER = os.path.join(REPO, "services", "hoast-player", "js", "player.js")
DASHBOARD = os.path.join(REPO, "telemetry", "web", "index.html")
METER = os.path.join(REPO, "services", "earshot", "src", "nginx-transcoder", "loudness-meter.sh")


def read(p):
    with open(p, encoding="utf-8") as f:
        return f.read()


def offsets(text):
    m = re.search(r"LOUDNESS_OFFSETS = (\{[^}]*\})", text)
    return json.loads(re.sub(r"(\d+):", r'"\1":', m.group(1))) if m else None


class Rule(unittest.TestCase):
    CASES = [
        # (state, expected dB)
        ({"on": True, "target": -16, "lufs": -10, "peak": -1}, -6),         # loud: down
        ({"on": True, "target": -16, "lufs": -24.5, "peak": -6.1}, 5.1),    # quiet: up to the peak
        ({"on": True, "target": -16, "lufs": -18.1, "peak": -12.3}, 2.1),   # quiet, room to spare
        ({"on": True, "target": -16, "lufs": -26.6, "peak": -1.1}, 0.1),    # quiet, no room
        ({"on": True, "target": -16, "lufs": -26.6, "peak": 2.0}, 0),       # peaks above the ceiling: never a cut for that
        ({"on": True, "target": -16, "lufs": -30, "peak": None}, 0),        # live, no peak known yet
        ({"on": True, "target": -16, "lufs": -60, "peak": -40}, 12),        # raise limit
        ({"on": True, "target": -16, "lufs": 20, "peak": 0}, -24),          # cut limit
        ({"on": True, "target": -16, "lufs": None, "peak": -3}, 0),         # nothing measured
        ({"on": False, "target": -16, "lufs": -10, "peak": -1}, 0),         # switched off
        ({"on": True, "target": -18, "lufs": -10, "peak": -1}, -8),         # another target
        ({"on": True, "target": -16, "lufs": -24.5, "peak": -6.1, "ceil": -3}, 3.1),   # Firefox's lower ceiling
        ({"on": True, "target": -16, "lufs": -24.5, "peak": -6.1, "ceil": 0}, 5.1),    # never above -1
    ]

    def test_rule(self):
        if not shutil.which("node"):
            self.skipTest("node not installed")
        text = read(PLAYER)
        consts = "\n".join(re.findall(r"^var LOUDNESS_(?:PEAK_CEIL|MAX_RAISE|MAX_CUT) = .*$", text, re.M))
        fn = re.search(r"^function loudnessGainFor\(.*?^}", text, re.S | re.M).group(0)
        script = consts + "\n" + fn + "\nconsole.log(JSON.stringify(JSON.parse(process.argv[1]).map(loudnessGainFor)));"
        out = subprocess.run(["node", "-e", script, json.dumps([c for c, _ in self.CASES])],
                             capture_output=True, text=True, check=True).stdout
        for (case, want), got in zip(self.CASES, json.loads(out)):
            self.assertAlmostEqual(got, want, places=6, msg=str(case))

    def test_offset_tables_agree(self):
        a, b = offsets(read(PLAYER)), offsets(read(DASHBOARD))
        self.assertIsNotNone(a)
        self.assertEqual(a, b)


def load_telemetry(dash, target=None):
    os.environ.update(TEL_DATA=os.path.join(dash, "data"), TEL_DASH=dash)
    os.makedirs(os.environ["TEL_DATA"], exist_ok=True)
    if target is None:
        os.environ.pop("LOUDNESS_TARGET", None)
    else:
        os.environ["LOUDNESS_TARGET"] = target
    spec = importlib.util.spec_from_file_location("collect", os.path.join(REPO, "telemetry/collect.py"))
    tel = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tel)
    return tel


class Telemetry(unittest.TestCase):
    def setUp(self):
        self.dash = tempfile.mkdtemp(prefix="loud-tel-")

    def tearDown(self):
        shutil.rmtree(self.dash, ignore_errors=True)

    def test_target(self):
        for raw, want in ((None, -16.0), ("-18", -18.0), ("-23.5", -23.5), ("loud", -16.0), ("-3", -16.0), ("-60", -16.0)):
            self.assertEqual(load_telemetry(self.dash, raw).LOUDNESS_TARGET, want, raw)

    def test_meter_file(self):
        tel = load_telemetry(self.dash)
        self.assertEqual(tel.loudness_public(), {"target_lufs": -16.0, "w_lufs": None, "lra_lu": None, "measured_s": None})
        p = os.path.join(self.dash, "loudness.json")
        with open(p, "w") as f:
            json.dump({"w_lufs": -30.2, "lra_lu": 4.1, "measured_s": 61.0, "session_start": 1, "updated": time.time()}, f)
        self.assertEqual(tel.loudness_public()["w_lufs"], -30.2)
        with open(p, "w") as f:   # an ended session's last word
            json.dump({"w_lufs": -30.2, "lra_lu": 4.1, "measured_s": 61.0, "session_start": 1, "updated": time.time() - 120}, f)
        self.assertIsNone(tel.loudness_public()["w_lufs"])
        with open(p, "w") as f:
            f.write("{not json")
        self.assertIsNone(tel.loudness_public()["w_lufs"])


def ffmpeg_I(path, extra=()):
    out = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-nostats", *extra, "-i", path,
                          "-map", "0:a:0", "-af", "pan=mono|c0=c0,ebur128", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    return float(re.findall(r"^\s+I:\s+(-?[\d.]+) LUFS$", out, re.M)[-1])


@unittest.skipUnless(shutil.which("ffmpeg"), "ffmpeg not installed")
@unittest.skipUnless(os.path.exists(METER), "the earshot submodule is not checked out, or is older than the meter")
class Meter(unittest.TestCase):
    def make_session(self, src, level_db, secs):
        """A live-like DASH output: stream 0 a stereo track, stream 1 the
        16-channel Opus programme, 2 s segments, as earshot writes them."""
        os.makedirs(src, exist_ok=True)
        pan = "|".join("c%d=%s*c0" % (i, "1" if i == 0 else "0.3") for i in range(16))
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y",
                        "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
                        "-f", "lavfi", "-i", "anoisesrc=r=48000:c=pink:a=%.4f:d=%d" % (10 ** (level_db / 20), secs),
                        # quoted: unquoted, ffmpeg 9.1 reads the gains as the
                        # end of the graph and loses the [p] label
                        "-filter_complex", "[1:a]pan='hexadecagonal|%s'[p]" % pan,
                        "-map", "0:a", "-map", "[p]", "-shortest",
                        "-c:a:0", "aac", "-c:a:1", "libopus", "-mapping_family:a:1", "2", "-b:a:1", "1536k",
                        "-seg_duration", "2", "-dash_segment_type", "mp4", "-f", "dash", os.path.join(src, "s.mpd")],
                       check=True)

    def test_meter(self):
        # ffmpeg's names: one init segment, rewritten for every session
        self.meter_sessions(lambda k: ("init-stream1.m4s", "chunk-stream1-%05d.m4s"))

    def test_meter_gpac_names(self):
        # PACKAGER=gpac: every encoder run prefixes its files and its init segment
        # is .mp4; the earlier run's files stay on disk when the next run starts
        self.meter_sessions(lambda k: ("run%04d-init-stream1.mp4" % k, "run%04d-chunk-stream1-%%05d.m4s" % k))

    def meter_sessions(self, names):
        if subprocess.run(["ffmpeg", "-hide_banner", "-h", "encoder=libopus"], capture_output=True).returncode:
            self.skipTest("ffmpeg without libopus")
        tmp = tempfile.mkdtemp(prefix="loud-meter-")
        try:
            a, b, dash = os.path.join(tmp, "a"), os.path.join(tmp, "b"), os.path.join(tmp, "dash")
            os.makedirs(dash)
            self.make_session(a, -20, 16)
            self.make_session(b, -32, 12)
            env = dict(os.environ, LOUDNESS_DIR=dash, LOUDNESS_LOG=os.path.join(tmp, "log"))
            meter = subprocess.Popen(["sh", METER], env=env, start_new_session=True)
            try:
                def play(src, k):
                    init, chunk = names(k)
                    shutil.copy(os.path.join(src, "init-stream1.m4s"), os.path.join(dash, init))
                    n = len([f for f in os.listdir(src) if f.startswith("chunk-stream1-")])
                    for i in range(1, n + 1):
                        shutil.copy(os.path.join(src, "chunk-stream1-%05d.m4s" % i), os.path.join(dash, chunk % i))
                        time.sleep(0.2)
                    return n

                def wait_for(measured, after=0):
                    deadline = time.time() + 30
                    while time.time() < deadline:
                        try:
                            d = json.load(open(os.path.join(dash, "loudness.json")))
                            if d["session_start"] > after and d["measured_s"] >= measured:
                                return d
                        except (OSError, ValueError):
                            pass
                        time.sleep(0.3)
                    self.fail("the meter wrote nothing for %s s of audio" % measured)

                def reference(src, n):
                    # what ffmpeg measures on the same segments: all but the last,
                    # which the meter does not read until a next one exists
                    cat = os.path.join(tmp, "ref.mp4")
                    with open(cat, "wb") as out:
                        for name in ["init-stream1.m4s"] + ["chunk-stream1-%05d.m4s" % i for i in range(1, n)]:
                            out.write(open(os.path.join(src, name), "rb").read())
                    return ffmpeg_I(cat)

                n = play(a, 1)
                d = wait_for(2 * (n - 1) - 1)
                self.assertAlmostEqual(d["w_lufs"], reference(a, n), delta=0.3)
                first = d["session_start"]
                time.sleep(1.1)     # the next session's init must carry a later time
                n = play(b, 2)
                d = wait_for(2 * (n - 1) - 1, after=first)
                self.assertAlmostEqual(d["w_lufs"], reference(b, n), delta=0.3)
                self.assertLess(d["measured_s"], 2 * n)   # it started again
                self.assertEqual(open(env["LOUDNESS_LOG"]).read().count("[loudness] measuring"), 2)
            finally:
                os.killpg(meter.pid, signal.SIGTERM)
                meter.wait(10)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
