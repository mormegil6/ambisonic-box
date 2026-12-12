#!/usr/bin/env python3
"""Write the audio presentationTimeOffset that Shaka Packager leaves out of a segmented Opus package.

usage: set-audio-pto.py <dir>/<clip>.mpd [--check]

An Opus stream starts with priming samples (the pre-skip, 312 here, 6.5 ms) that the decoder discards. In the WebM
master they sit before zero: the first packet is at -7 ms (WebM timestamps are whole milliseconds). Shaka's segmented
output moves that packet to 0 and writes no offset, in either MPD mode, so every player that follows the manifest plays
the sound late. Segment 1's timeline duration also comes out 1 ms long (2001000 us for 2 s of samples), from the same
millisecond rounding, so the shift the later segments carry is the pre-skip plus that 1 ms: 7.5 ms on every clip this
project packages (measured 2026-12-12).

The offset is not assumed but measured from the package: segment 2 starts at t2 on the manifest's timeline, and it
truly starts where segment 1's decoded samples end, so the offset is t2 minus segment 1's decoded duration (ffmpeg
decodes init + segment 1 and trims the pre-skip, as every player does). Segment 1's own start then comes out 1 ms
early; the later segments, where every flash and beep of the test clips sits, are placed exactly.

dash.js applies presentationTimeOffset to the SourceBuffer, and hoast360's SegmentAudioFeed subtracts it from every
segment time, so both audio routes move together. --check reports without writing, and exits 1 when a manifest lacks
the offset or carries another value.
"""
import os, re, subprocess, sys

def decoded_seconds(init, seg):
    """Seconds of audio ffmpeg presents for init + one segment, pre-skip trimmed."""
    data = open(init, 'rb').read() + open(seg, 'rb').read()
    pcm = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'mp4', '-i', 'pipe:0', '-ac', '1', '-f', 's16le', '-ar', '48000', '-'],
                         input=data, capture_output=True, check=True).stdout
    return len(pcm) / 2 / 48000

def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    check = '--check' in sys.argv
    if len(args) != 1:
        sys.exit(__doc__.strip().splitlines()[2])
    mpd = args[0]
    base = os.path.dirname(mpd)
    s = open(mpd, encoding='utf-8').read()
    out, pos, n, bad = [], 0, 0, 0
    for m in re.finditer(r'<AdaptationSet[^>]*>.*?</AdaptationSet>', s, re.S):
        block = m.group(0)
        if 'contentType="audio"' not in block and 'mimeType="audio/' not in block:
            continue
        out.append(s[pos:m.start()])
        def fix(tm):
            nonlocal n, bad
            tag, body = tm.group(1), tm.group(2)
            ts = int(re.search(r'timescale="(\d+)"', tag).group(1))
            init = re.search(r'initialization="([^"]+)"', tag).group(1)
            media = re.search(r'media="([^"]+)"', tag).group(1)
            start = int(re.search(r'startNumber="(\d+)"', tag).group(1)) if 'startNumber=' in tag else 1
            ss = re.findall(r'<S\b[^>]*>', body)
            t1 = int(re.search(r'\bt="(\d+)"', ss[0]).group(1)) if 't=' in ss[0] else 0
            d1 = int(re.search(r'\bd="(\d+)"', ss[0]).group(1))
            t2 = t1 + d1
            seg1 = os.path.join(base, media.replace('$Number$', str(start)))
            pto = round((t2 / ts - decoded_seconds(os.path.join(base, init), seg1)) * ts)
            if not 0 <= pto <= 0.02 * ts:
                sys.exit('ERROR: %s: computed offset %d/%d s is outside 0 to 20 ms; not writing it' % (mpd, pto, ts))
            have = re.search(r'presentationTimeOffset="(\d+)"', tag)
            n += 1
            if have:
                if int(have.group(1)) != pto:
                    bad += 1
                    print('%s: presentationTimeOffset is %s, the package needs %d (timescale %d)' % (mpd, have.group(1), pto, ts))
                    if not check:
                        tag = tag.replace(have.group(0), 'presentationTimeOffset="%d"' % pto)
                return tag + body
            bad += 1
            print('%s: audio presentationTimeOffset %d (timescale %d, %.2f ms)%s' % (mpd, pto, ts, pto * 1000 / ts, '' if check else ', written'))
            if not check:
                tag = tag.replace('<SegmentTemplate', '<SegmentTemplate presentationTimeOffset="%d"' % pto, 1)
            return tag + body
        block = re.sub(r'(<SegmentTemplate\b[^>]*>)(.*?</SegmentTemplate>)', fix, block, flags=re.S)
        out.append(block)
        pos = m.end()
    out.append(s[pos:])
    if n == 0:
        sys.exit('ERROR: %s: no audio SegmentTemplate with a SegmentTimeline found' % mpd)
    if check:
        sys.exit(1 if bad else 0)
    if bad:
        open(mpd, 'w', encoding='utf-8').write(''.join(out))

if __name__ == '__main__':
    main()
