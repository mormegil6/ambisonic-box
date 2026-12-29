#!/usr/bin/env python3
"""The keep-alive codec earshot picks matches the container FFMPEG_FLAGS asks for.

earshot's entrypoint (services/earshot/src/nginx-transcoder/entrypoint.sh)
chooses the silent keep-alive track's codec from FFMPEG_FLAGS: it reads the
flags word by word and takes the word after the last -dash_segment_type; AAC
when that is mp4, Opus otherwise. Opus in fMP4 is refused by Safari's MSE and
AAC in WebM by the muxer at header time, taking the whole transcode down, so
the rule has to read the flags as ffmpeg does. It replaced a text match on
" -dash_segment_type mp4 " that missed two spaces or a tab between the words.
The rule lives in the submodule; this test holds the spellings this repo ships
to it.

Run:  python3 tests/config/test_keepalive_codec.py

Checks:
  - the docker-compose.yml default and every FFMPEG_FLAGS line in
    .env.example ask for fragmented MP4 (-dash_segment_type mp4), the only
    container the live profile covers and gpac writes;
  - a line that encodes with libvpx-vp9 also has -lag-in-frames 0: an encoder
    that holds frames back stops the output for 10 s under -shortest;
  - the entrypoint and scripts/test-pipeline.sh, which mirrors it, still read
    the flags word by word (the entrypoint half is skipped when the
    services/earshot/src submodule is not checked out);
  - the shell rule itself, run through sh on spellings the old text match
    got wrong, gives the codec the flags ask for.
"""
import os
import re
import subprocess
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ENTRYPOINT = os.path.join(REPO, "services", "earshot", "src", "nginx-transcoder", "entrypoint.sh")
PIPELINE = os.path.join(REPO, "scripts", "test-pipeline.sh")
# the loop both scripts share, whitespace aside
LOOP = (
    "set -f",
    'for word in $FFMPEG_FLAGS; do',
    '[ "$prev" = -dash_segment_type ] && seg_type=$word',
    "prev=$word",
    "done",
    "set +f",
    'case "$seg_type" in',
)


def read(path):
    with open(path, encoding="utf-8") as f:
        return f.read()


def shipped_flags():
    """(where, flags) for the compose default and each .env.example line."""
    out = []
    m = re.search(r"FFMPEG_FLAGS=\$\{FFMPEG_FLAGS:-(.*)\}\s*$", read(os.path.join(REPO, "docker-compose.yml")), re.M)
    if m:
        out.append(("docker-compose.yml default", m.group(1)))
    for n, line in enumerate(read(os.path.join(REPO, ".env.example")).splitlines(), 1):
        m = re.match(r"^#?FFMPEG_FLAGS=(.*)$", line)
        if m:
            out.append((f".env.example:{n}", m.group(1)))
    return out


def shell_rule(flags):
    """Run the entrypoint's loop, copied from it, through sh."""
    script = (
        "seg_type='' prev=''\n" + extract_rule(read(ENTRYPOINT)) +
        '\necho "$KEEPALIVE_CODEC"\n'
    )
    env = dict(os.environ, FFMPEG_FLAGS=flags)
    return subprocess.run(["sh", "-c", script], env=env, capture_output=True,
                          text=True, check=True).stdout.strip()


def extract_rule(text):
    """From 'set -f' to the esac that closes the codec case."""
    start = text.index("set -f")
    end = text.index("esac", text.index('case "$seg_type" in')) + len("esac")
    return text[start:end]


def squeeze(text):
    return re.sub(r"[ \t]+", " ", text)


def segment_type(flags):
    toks = flags.split()
    value = None
    for i, t in enumerate(toks):
        if t == "-dash_segment_type" and i + 1 < len(toks):
            value = toks[i + 1]
    return value


class KeepaliveCodec(unittest.TestCase):
    def test_shipped_spellings(self):
        flags = shipped_flags()
        self.assertGreaterEqual(len(flags), 3, "expected the compose default and two .env.example lines")
        for where, f in flags:
            with self.subTest(where=where):
                self.assertEqual(segment_type(f), "mp4",
                                 f"{where} does not set -dash_segment_type to mp4: {f}")
                if "libvpx-vp9" in f.split():
                    self.assertIn(" -lag-in-frames 0 ", f, f"{where} lets libvpx hold frames back: {f}")

    def test_pipeline_mirror(self):
        text = squeeze(read(PIPELINE))
        for line in LOOP:
            with self.subTest(line=line):
                self.assertIn(squeeze(line), text)
        self.assertIn("mp4) KEEPALIVE_CODEC=mp4a.40.2 ;;", text)

    @unittest.skipUnless(os.path.isfile(ENTRYPOINT), "services/earshot/src submodule not checked out")
    def test_entrypoint_rule(self):
        text = squeeze(read(ENTRYPOINT))
        for line in LOOP:
            with self.subTest(line=line):
                self.assertIn(squeeze(line).replace("$FFMPEG_FLAGS", "${FFMPEG_FLAGS:-}"), text,
                              "earshot's entrypoint no longer reads FFMPEG_FLAGS this way; update this "
                              "test and scripts/test-pipeline.sh to its new rule")
        self.assertIn("mp4) KEEPALIVE_CODEC=aac ;;", text)

    @unittest.skipUnless(os.path.isfile(ENTRYPOINT), "services/earshot/src submodule not checked out")
    def test_entrypoint_rule_runs(self):
        cases = {
            "-c:v copy -dash_segment_type mp4": "aac",
            "-c:v copy -dash_segment_type  mp4": "aac",       # two spaces: the old match missed it
            "-dash_segment_type\tmp4 -c:v copy": "aac",       # a tab
            "-dash_segment_type mp4 -map 0:a?:0 *": "aac",     # globbing stays off
            "-dash_segment_type mp4 -dash_segment_type webm": "libopus",  # the last one wins
            "-c:v libvpx-vp9 -dash_segment_type webm": "libopus",
            "-c:v copy": "libopus",
            "": "libopus",
        }
        for flags, codec in cases.items():
            with self.subTest(flags=flags):
                self.assertEqual(shell_rule(flags), codec)
        for where, f in shipped_flags():
            with self.subTest(where=where):
                self.assertEqual(shell_rule(f), "aac" if segment_type(f) == "mp4" else "libopus")


if __name__ == "__main__":
    unittest.main()
