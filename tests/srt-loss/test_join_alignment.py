#!/usr/bin/env python3
"""The 16 channels stay on one sample when the network loses part of a session.

A 3rd-order SRT session carries its 16 channels as four AAC tracks, and
ffmpeg's join puts them together by counting samples. This test gives all 16
channels one signal (and the encoder no random noise), cuts stretches out of the transport stream, runs the
join of the script under test on it and compares the channels with each other.

Run:  python3 tests/srt-loss/test_join_alignment.py
      EARSHOT_IMAGE and GATEWAY_IMAGE name the images whose ffmpeg is used
      (default ambi-box-earshot:local and ambi-box-srt-gateway:local); a case
      whose image is missing is skipped, or fails with REQUIRE_IMAGES=1.

Checks, for earshot's direct listener and the gateway's republish route:
  - a session without losses: the tracks equal, the full length;
  - three TS packets of one track lost at 5 s: the tracks equal again at
    the end, and the sound as long as it was sent;
  - 2 percent lost in bursts, on the listener: the transcode reaches the end.
"""
import os
import random
import re
import subprocess
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
GATE = os.path.join(REPO, "services", "earshot", "src", "nginx-transcoder", "direct-dash-gate.sh")
GATEWAY = os.path.join(REPO, "services", "srt-gateway", "gateway.py")
EARSHOT_IMAGE = os.environ.get("EARSHOT_IMAGE", "ambi-box-earshot:local")
GATEWAY_IMAGE = os.environ.get("GATEWAY_IMAGE", "ambi-box-srt-gateway:local")
SECS, RATE, CH = 20, 48000, 16
JOIN_MAP = "|".join(f"{i // 4}.{i % 4}-{c}" for i, c in enumerate(
    "FL FR FC BL BR BC SL SR TFL TFC TFR TBL TBC TBR WL WR".split()))


def ffmpeg(image, args, data=b""):
    return subprocess.run(["docker", "run", "--rm", "-i", "--entrypoint", "ffmpeg", image,
                           "-hide_banner", "-loglevel", "error", *args], input=data, capture_output=True)


def have(image):
    return subprocess.run(["docker", "image", "inspect", image], capture_output=True).returncode == 0


def gate_options():
    """The listener's input option and filter graph, read from its script."""
    with open(GATE, encoding="utf-8") as f:
        text = f.read()
    four = text[text.index("            4x4)\n                exec"):text.index("            1x4)\n                exec")]
    graph = re.search(r'-filter_complex "([^"]+)"', four).group(1)
    fill = re.search(r"^\s*FILL=(\S+)$", text, re.M)
    graph = graph.replace("${JOIN_MAP}", JOIN_MAP).replace("${FILL}", fill.group(1) if fill else "anull")
    return (["-drop_changed:a", "1"] if "-drop_changed:a 1" in four else []), graph


def gateway_options():
    """The republish route's filter graph, read from gateway.py's source."""
    with open(GATEWAY, encoding="utf-8") as f:
        text = f.read()
    block = re.search(r'( {8}fill = .*?|)( {8}fc = \(.*?\[a\]"\)\n)', text, re.S).group(0)
    scope = {"JOIN_MAP": JOIN_MAP}
    exec("\n".join(line[8:] for line in block.splitlines()), scope)
    return [], scope["fc"]


def packets(ts):
    return [ts[i:i + 188] for i in range(0, len(ts) - 187, 188)]


def pid(p):
    return (p[1] & 0x1f) << 8 | p[2]


class JoinAlignment(unittest.TestCase):
    ts = None

    def clip(self):
        if JoinAlignment.ts is None:
            r = ffmpeg(EARSHOT_IMAGE if have(EARSHOT_IMAGE) else GATEWAY_IMAGE, [
                "-f", "lavfi", "-i", "color=s=320x160:r=30", "-f", "lavfi", "-i",
                f"anoisesrc=r={RATE}:c=pink:a=0.3:seed=7,pan=4.0|c0=c0|c1=c0|c2=c0|c3=c0,asplit=4"
                "[a][b][c][d];[a]anull[out0];[b]anull[out1];[c]anull[out2];[d]anull[out3]",
                "-t", str(SECS), "-map", "0:v", "-map", "1:0", "-map", "1:1", "-map", "1:2", "-map", "1:3",
                "-c:v", "libx264", "-preset", "ultrafast", "-g", "30", "-c:a", "aac", "-aac_pns", "0", "-b:a", "384k",
                "-f", "mpegts", "pipe:1"])
            self.assertTrue(r.stdout, r.stderr.decode()[-500:])
            JoinAlignment.ts = r.stdout
        return JoinAlignment.ts

    def need(self, image):
        if not have(image):
            if os.environ.get("REQUIRE_IMAGES"):
                self.fail(f"no image {image}")
            self.skipTest(f"no image {image}")

    def joined(self, image, options, ts):
        before, graph = options
        r = ffmpeg(image, [*before, "-analyzeduration", "10M", "-probesize", "20M", "-f", "mpegts",
                           "-i", "pipe:0", "-filter_complex", graph, "-map", "[a]", "-f", "s16le", "pipe:1"], ts)
        return r.stdout

    def assert_aligned_at_end(self, pcm, least_s):
        frame = 2 * CH
        n = len(pcm) // frame
        self.assertGreater(n / RATE, least_s, "the sound came out short")
        tail = pcm[(n - 4 * RATE) * frame:(n - 2 * RATE) * frame]
        # the low byte of every sample: what two tracks decode to is the same
        # bit for bit, while the codec treats the four channels of a track apart
        low = [tail[2 * c::frame] for c in range(CH)]
        self.assertGreater(len(set(low[0])), 10, "the end is silent")
        off = [c for c in range(4, CH) if low[c] != low[c % 4]]
        self.assertEqual(off, [], "channels not on the same sample as the first track's")

    def lost_from_one_track(self):
        p = packets(self.clip())
        audio = sorted({pid(x) for x in p if x[0] == 0x47 and 0x100 < pid(x) < 0x1000})
        third = audio[2]
        out, cut = [], 0
        for i, x in enumerate(p):
            if i > len(p) // 4 and cut < 3 and pid(x) == third:
                cut += 1
                continue
            out.append(x)
        self.assertEqual(cut, 3)
        return b"".join(out)

    def check(self, image, options):
        self.need(image)
        self.assert_aligned_at_end(self.joined(image, options, self.clip()), SECS - 0.1)
        self.assert_aligned_at_end(self.joined(image, options, self.lost_from_one_track()), SECS - 0.1)

    def test_listener(self):
        self.check(EARSHOT_IMAGE, gate_options())

    def test_gateway_republish(self):
        self.check(GATEWAY_IMAGE, gateway_options())

    def test_listener_survives_heavy_loss(self):
        self.need(EARSHOT_IMAGE)
        rnd, out, skip = random.Random(3), [], 0
        p = packets(self.clip())
        for i, x in enumerate(p):
            if skip:
                skip -= 1
                continue
            if i > len(p) // 10 and rnd.random() < 0.02 / 14:
                skip = 13
                continue
            out.append(x)
        pcm = self.joined(EARSHOT_IMAGE, gate_options(), b"".join(out))
        self.assertGreater(len(pcm) / (2 * CH * RATE), SECS - 0.5, "the transcode ended early")


if __name__ == "__main__":
    unittest.main(verbosity=2)
