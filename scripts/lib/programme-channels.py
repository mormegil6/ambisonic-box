#!/usr/bin/env python3
"""How many channels the ambisonic programme of a live manifest has.

  programme-channels.py <manifest>       a file, or an http:// address

Prints the count, or a reason on stderr and exits 1.

The count comes from the Opus stream's own header in the init segment: the
dOps box in MP4, the OpusHead in WebM. The manifest's AudioChannelConfiguration
cannot give it. Its value is the code of a loudspeaker layout (ISO/IEC 23003-3),
where 16 means 5.1.4 and ambisonics has no code, so a correct manifest leaves
the element out. FFmpeg and GPAC wrote the count there before earshot's patches
07 and 17.

The init segment's name is read from the manifest, since each packager has its
own (init-stream1.m4s, run0003-init-stream1.mp4, init-stream1.webm). Of several
Periods the newest one with an Opus track counts, and of several Opus tracks
the widest: on the WebM opt-in the stereo keep-alive track is Opus too.

telemetry/collect.py reads the count the same way for the dashboard. Its image
does not contain this folder, so it has its own copy;
tests/telemetry/test_channel_count.py runs both on the same files.
"""
import os
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

INIT_MAX = 65536          # an init segment here is under 1 KiB


def opus_channels(init):
    """The channel count an Opus header gives, or None without one."""
    i = init.find(b"dOps")                      # size, "dOps", version 0, count
    while i >= 0:
        if i >= 4 and int.from_bytes(init[i - 4:i], "big") >= 19 and init[i + 4:i + 5] == b"\0":
            return init[i + 5] or None if len(init) > i + 5 else None
        i = init.find(b"dOps", i + 1)
    i = init.find(b"OpusHead")                  # magic, version, count (RFC 7845)
    return init[i + 9] or None if i >= 0 and len(init) > i + 9 else None


def kids(el, name):
    return [k for k in el if k.tag.rpartition("}")[2] == name]


def opus_inits(period):
    """The init segment name of every Opus Representation of a Period."""
    names = []
    for aset in kids(period, "AdaptationSet"):
        for rep in kids(aset, "Representation"):
            if not (rep.get("codecs") or aset.get("codecs") or "").lower().startswith("opus"):
                continue
            # the innermost SegmentTemplate that names one (ISO/IEC 23009-1 5.3.9.1)
            for t in kids(rep, "SegmentTemplate") + kids(aset, "SegmentTemplate") + kids(period, "SegmentTemplate"):
                if t.get("initialization"):
                    fill = {"$$": "$", "$RepresentationID$": rep.get("id", ""), "$Bandwidth$": rep.get("bandwidth", "")}
                    names.append(re.sub(r"\$(?:RepresentationID|Bandwidth)?\$", lambda m: fill[m.group(0)],
                                        t.get("initialization")))
                    break
    return names


def read(where, most=-1):
    if re.match(r"https?://", where):
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(where, timeout=5) as r:
            return r.read(None if most < 0 else most)
    with open(where, "rb") as f:
        return f.read(most)


def programme_channels(manifest):
    root = ET.fromstring(read(manifest))
    for period in reversed(kids(root, "Period")):
        names = opus_inits(period)
        if not names:
            continue
        counts = []
        for name in names:
            where = (urllib.parse.urljoin(manifest, name) if re.match(r"https?://", manifest)
                     else os.path.join(os.path.dirname(manifest), name))
            n = opus_channels(read(where, INIT_MAX))
            if n is None:
                raise ValueError("no Opus header in " + name)
            counts.append(n)
        return max(counts)
    raise ValueError("no Opus track in the manifest")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    try:
        print(programme_channels(sys.argv[1]))
    except (OSError, ValueError, ET.ParseError) as e:
        sys.exit("programme-channels: %s: %s" % (sys.argv[1], e))
