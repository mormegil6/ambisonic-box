#!/usr/bin/env python3
"""The keep-alive codec earshot picks matches the container FFMPEG_FLAGS asks for.

earshot's entrypoint (services/earshot/src/nginx-transcoder/entrypoint.sh)
chooses the silent keep-alive track's codec by a text match on FFMPEG_FLAGS:
AAC only when the flags contain " -dash_segment_type mp4 " with single spaces,
Opus otherwise. A spelling the match misses (two spaces, a tab, the value
written as -dash_segment_type=mp4) would put Opus in fMP4, which Safari's MSE
refuses, and a spelling it wrongly hits would put AAC in WebM, which the muxer
refuses at header time, taking the whole transcode down. The match lives in the
submodule; this test holds the spellings this repo ships to it.

Run:  python3 tests/config/test_keepalive_codec.py

Checks:
  - for the docker-compose.yml default and every FFMPEG_FLAGS line in
    .env.example, the text match gives the same codec as reading the flags
    token by token (the last -dash_segment_type wins, as in ffmpeg), and each
    of them names -dash_segment_type explicitly;
  - the entrypoint and scripts/test-pipeline.sh, which mirrors it, still use
    the same match (the entrypoint half is skipped when the
    services/earshot/src submodule is not checked out).
"""
import os
import re
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
ENTRYPOINT = os.path.join(REPO, "services", "earshot", "src", "nginx-transcoder", "entrypoint.sh")
PIPELINE = os.path.join(REPO, "scripts", "test-pipeline.sh")
PATTERN = '*" -dash_segment_type mp4 "*)'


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


def text_match_says_mp4(flags):
    # entrypoint.sh: case " ${FFMPEG_FLAGS:-} " in *" -dash_segment_type mp4 "*)
    return " -dash_segment_type mp4 " in " " + flags + " "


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
                st = segment_type(f)
                self.assertIn(st, ("mp4", "webm"),
                              f"{where} does not set -dash_segment_type to mp4 or webm: {f}")
                self.assertEqual(text_match_says_mp4(f), st == "mp4",
                                 f"{where}: earshot's text match reads these flags as "
                                 f"{'mp4' if text_match_says_mp4(f) else 'not mp4'} but the flags say "
                                 f"-dash_segment_type {st}; write it with single spaces")

    def test_match_helper_matches_tokens_on_odd_spellings(self):
        # what the text match is known to miss: proof the first test would catch it
        self.assertFalse(text_match_says_mp4("-c:v copy -dash_segment_type  mp4"))
        self.assertEqual(segment_type("-c:v copy -dash_segment_type  mp4"), "mp4")

    def test_pipeline_mirror(self):
        self.assertIn('case " $FFMPEG_FLAGS " in', read(PIPELINE))
        self.assertIn(PATTERN, read(PIPELINE))

    @unittest.skipUnless(os.path.isfile(ENTRYPOINT), "services/earshot/src submodule not checked out")
    def test_entrypoint_match(self):
        text = read(ENTRYPOINT)
        self.assertIn('case " ${FFMPEG_FLAGS:-} " in', text,
                      "earshot's entrypoint no longer matches FFMPEG_FLAGS this way; update this test "
                      "and scripts/test-pipeline.sh to its new rule")
        self.assertIn(PATTERN + " KEEPALIVE_CODEC=aac", re.sub(r"[ \t]+", " ", text))


if __name__ == "__main__":
    unittest.main()
