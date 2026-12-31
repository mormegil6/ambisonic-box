#!/bin/bash
# test_start_offset.sh [image]: a picture that begins after the sound keeps its
# distance through the packager, in the manifest and in the segments.
#
# GPAC up to our patch 19 took the start of the picture for the start of the
# show, so the live picture played early by the distance between the two: 21 ms
# on one encoder, 57 ms on the demo loop. The manifest alone looked right, and
# players go by the segments.
set -u
IMAGE=${1:-ambi-box-earshot:local}
OUT=$(mktemp -d "${TMPDIR:-/tmp}/start-offset.XXXXXX") || exit 1
trap 'docker run --rm -v "$OUT:/w" --entrypoint sh "$IMAGE" -c "rm -rf /w/*" >/dev/null 2>&1; rmdir "$OUT" 2>/dev/null' EXIT
fail=0

# starts on the 30 fps grid (ffmpeg would round others to it); then the packager's options
# for the timeline (dash-package.sh)
docker run --rm --user 0 -v "$OUT:/w" --entrypoint sh "$IMAGE" -c '
for d in 0 0.0333333 0.3 2; do
    mkdir -p "/w/$d" && cd "/w/$d" || exit 1
    ffmpeg -v error -y -itsoffset "$d" -f lavfi -i testsrc2=s=320x180:r=30:d=8 \
        -f lavfi -i sine=440:r=48000:d=10 -c:v libx264 -g 60 -bf 2 -c:a libopus \
        -f mp4 -movflags +frag_keyframe+delay_moov+default_base_moof in.mp4 || exit 1
    gpac -p=0 -i "-:ext=mp4:alltk:#Period=r1" \
        -o "/w/$d/m.mpd:dmode=dynamic:segdur=2:stl:tsb=200:profile=live:template=\$Init=init\$\$Segment=chunk\$\$RepresentationID\$-\$Number%05d\$" \
        < in.mp4 > log 2>&1 || { cat log; exit 1; }
done; chmod -R a+rX /w' || { echo "FAIL: the streams could not be made"; exit 1; }

for d in 0 0.0333333 0.3 2; do
    python3 - "$OUT/$d" "$d" <<'P' || fail=1
import os, re, struct, sys
import xml.etree.ElementTree as ET

folder, want = sys.argv[1], float(sys.argv[2]) * 1000
NS = '{urn:mpeg:dash:schema:mpd:2011}'
CONTAINERS = (b'moov', b'trak', b'mdia', b'edts', b'moof', b'traf')


def boxes(data, start=0, end=None):
    end = len(data) if end is None else end
    while start + 8 <= end:
        size, kind = struct.unpack('>I4s', data[start:start + 8])
        if size < 8:
            return
        yield kind, data[start + 8:start + size]
        if kind in CONTAINERS:
            yield from boxes(data, start + 8, start + size)
        start += size


def box(path, kind):
    with open(path, 'rb') as f:
        return next((body for k, body in boxes(f.read()) if k == kind), None)


def first_time(init, media):
    """Presentation time of a segment's first sample, in its track's timescale."""
    mdhd, mvhd, elst = (box(init, k) for k in (b'mdhd', b'mvhd', b'elst'))
    scale = lambda b: struct.unpack('>I', b[20:24] if b[0] else b[12:16])[0]
    shift = 0
    for i in range(struct.unpack('>I', elst[4:8])[0] if elst else 0):
        size, form = (20, '>Qq') if elst[0] else (12, '>Ii')
        n = struct.calcsize(form)
        length, at = struct.unpack(form, elst[8 + i * size:8 + i * size + n])
        shift += -at if at >= 0 else length * scale(mdhd) // scale(mvhd)
    tfdt, trun = box(media, b'tfdt'), box(media, b'trun')
    start = struct.unpack('>Q', tfdt[4:12])[0] if tfdt[0] else struct.unpack('>I', tfdt[4:8])[0]
    flags = struct.unpack('>I', trun[:4])[0] & 0xffffff
    pos = 8 + 4 * bool(flags & 1) + 4 * bool(flags & 4)
    pos += 4 * sum(bool(flags & f) for f in (0x100, 0x200, 0x400))
    cts = struct.unpack('>i', trun[pos:pos + 4])[0] if flags & 0x800 else 0
    return start + cts + shift


bad = False
for aset in ET.parse(os.path.join(folder, 'm.mpd')).getroot().iter(NS + 'AdaptationSet'):
    rep = aset.find(NS + 'Representation')
    tpl = rep.find(NS + 'SegmentTemplate')
    tpl = aset.find(NS + 'SegmentTemplate') if tpl is None else tpl
    number = int(tpl.get('startNumber', 1))
    path = lambda name: os.path.join(folder, re.sub(
        r'\$Number%05d\$', '%05d' % number, tpl.get(name).replace('$RepresentationID$', rep.get('id'))))
    ms = lambda ticks: (ticks - int(tpl.get('presentationTimeOffset', 0))) * 1000 / int(tpl.get('timescale'))
    manifest = ms(int(tpl.find(NS + 'SegmentTimeline')[0].get('t', 0)))
    segment = ms(first_time(path('initialization'), path('media')))
    sound = rep.get('codecs').lower() == 'opus'
    # the samples Opus skips come before the start, and the manifest begins at 0
    ok = manifest == 0 and -7 < segment <= 0 if sound else abs(manifest - want) < 1 and abs(segment - want) < 1
    bad |= not ok
    print('%s: %s, picture %.1f ms after the sound: manifest %.1f ms, segments %.1f ms' % (
        'ok' if ok else 'FAIL', 'sound' if sound else 'picture', want, manifest, segment))
sys.exit(bad)
P
done
[ "$fail" = 0 ] && echo "PASS: the picture keeps its distance to the sound" || echo "FAIL: the picture moved against the sound"
exit "$fail"
