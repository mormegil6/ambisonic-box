#!/usr/bin/env python3
"""Beep minus flash, in ms, for every flash in a recording (negative: the sound comes first).

    measure.py dash <dir>     the live DASH output earshot wrote (init-stream0/1 and chunk-stream0/1, with or
                              without a runNNNN- prefix, .m4s or .mp4 inits): video is stream 0, the programme
                              audio stream 1
    measure.py file <file>    one file as a sender sends it (FLV, MPEG-TS, MP4, MOV)
    measure.py mp4 <file>     one MP4 whose audio carries an edit list (earshot's encode line offline), read the way
                              the DASH output is

Prints one line: the offsets, one per flash, and their median after the first pair (the first flash can fall
before the sound has started). With --tsv, one tab-separated line: kind, path, audio edit offset in samples,
number of pairs, median, the offsets.

Picture: the time of the first frame of each flash, read with ffmpeg's signalstats (mean luma crosses 128).
Sound, DASH: decoded raw (-ignore_editlist 1, -flags2 +skip_manual: no edit list, no Opus pre-skip discarded),
each sample placed on the media timeline from the first packet's decode time, then moved by the audio init's
edit list once: empty edits delay it, the first media edit's media_time trims it. That is how Encapsulation of
Opus in ISO Base Media File Format (opus-codec.org, 4.4) has a reader place Opus: PreSkip in dOps is
informative only, the edit list does the trimming. Read through ffmpeg's own edit-list handling instead,
FFmpeg 9.1 discards the pre-skip and also starts a fragmented file 6.5 ms early, so the sound reads 6.5 ms
early where it is not.
Sound, file: decoded the ordinary way (ffmpeg applies the container's own rules), from the first packet's
presentation time; a sender's FLV or TS carries AAC, whose priming ffmpeg removes.
A beep starts where the first channel's level first exceeds 0.1 after at least 0.1 s below it.
Needs ffmpeg, ffprobe and MP4Box (GPAC) on the PATH.
"""
import glob, os, re, statistics, struct, subprocess, sys, tempfile

SR = 48000

def run(cmd, cwd=None):
    return subprocess.run(cmd, shell=True, capture_output=True, cwd=cwd, check=False).stdout

def flashes(video):
    rows = run(f"ffprobe -v error -f lavfi -i 'movie={video},signalstats' "
               "-show_entries frame=pts_time:frame_tags=lavfi.signalstats.YAVG -of csv=p=0").decode().split()
    out, prev = [], 0.0
    for r in rows:
        t, y = map(float, r.split(','))
        if y > 128 and prev <= 128:
            out.append(t)
        prev = y
    return out

def beeps(samples, start_s):
    out, last = [], -10 ** 9
    for i, x in enumerate(samples):
        if abs(x) > 0.1:
            if i - last > SR // 10:
                out.append(start_s + i / SR)
            last = i
    return out

def decode(path, raw):
    flags = "-ignore_editlist 1 -flags2 +skip_manual " if raw else ""
    pcm = run(f"ffmpeg -v error {flags}-i '{path}' -map 0:a:0 -af 'pan=mono|c0=c0' -ar {SR} -f f32le -")
    return struct.unpack('%df' % (len(pcm) // 4), pcm)

def first_pts(path, raw):
    flags = "-ignore_editlist 1 " if raw else ""
    v = run(f"ffprobe -v error {flags}-select_streams a:0 -show_entries packet=pts_time -of csv=p=0 "
            f"-read_intervals %+#1 '{path}'").decode().split()
    return float(v[0])

def audio_edit_offset(init):
    """Samples the init's edit list moves the audio by: + for empty edits, - for the media_time trim."""
    xml = run(f"MP4Box -diso '{init}' -out /dev/stdout").decode()
    mvts = int(re.search(r'MovieHeaderBox[^>]*TimeScale="(\d+)"', xml).group(1))
    # the first sound track (a DASH init holds only the one; a whole file holds the video too)
    trak = next(t for t in xml.split('<TrackBox')[1:] if re.search(r'hdlrType="soun"', t))
    mdts = int(re.search(r'MediaHeaderBox[^>]*TimeScale="(\d+)"', trak).group(1))
    off = 0.0
    for d, m in re.findall(r'EditListEntry Duration="(\d+)" MediaTime="(-?\d+)"', trak):
        if m == "-1":
            off += int(d) * SR / mvts
        else:
            off -= int(m) * SR / mdts
            break
    return off

def pair(fl, bp):
    return [round((min(bp, key=lambda b: abs(b - t)) - t) * 1000, 1) for t in fl] if bp else []

def dash(d):
    inits = glob.glob(os.path.join(d, '*init-stream1.*'))
    if len(inits) != 1:
        sys.exit(f'{d}: expected one audio init, found {len(inits)}')
    prefix = os.path.basename(inits[0]).split('init-stream1.')[0]
    ext = inits[0].rsplit('.', 1)[1]
    with tempfile.TemporaryDirectory() as tmp:
        for s, name in ((0, 'v.mp4'), (1, 'a.mp4')):
            parts = [os.path.join(d, f'{prefix}init-stream{s}.{ext}')] + sorted(glob.glob(os.path.join(d, f'{prefix}chunk-stream{s}-*.m4s')))
            with open(os.path.join(tmp, name), 'wb') as o:
                for p in parts:
                    with open(p, 'rb') as f:
                        o.write(f.read())
        off = audio_edit_offset(inits[0])
        a = os.path.join(tmp, 'a.mp4')
        bp = beeps(decode(a, raw=True), first_pts(a, raw=True) + off / SR)
        return off, pair(flashes(os.path.join(tmp, 'v.mp4')), bp)

def single(path):
    bp = beeps(decode(path, raw=False), first_pts(path, raw=False))
    return 0.0, pair(flashes(path), bp)

def mp4(path):
    off = audio_edit_offset(path)
    bp = beeps(decode(path, raw=True), first_pts(path, raw=True) + off / SR)
    return off, pair(flashes(path), bp)

def main():
    a = [x for x in sys.argv[1:] if x != '--tsv']
    tsv = '--tsv' in sys.argv
    if len(a) != 2 or a[0] not in ('dash', 'file', 'mp4'):
        sys.exit(__doc__)
    off, p = {'dash': dash, 'file': single, 'mp4': mp4}[a[0]](a[1])
    med = statistics.median(p[1:]) if len(p) > 1 else float('nan')
    if tsv:
        print('\t'.join([a[0], a[1], f'{off:g}', str(len(p)), f'{med:.1f}', ','.join(map(str, p))]))
    else:
        print(f'{a[1]}: audio edit offset {off:g} samples; beep minus flash (ms) {p}; median after the first {med:.1f}')

if __name__ == '__main__':
    main()
