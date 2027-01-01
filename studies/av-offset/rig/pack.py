#!/usr/bin/env python3
"""Pack the rig's recordings: runs/*.wav becomes .flac, and the .wav is removed only after the .flac has been unpacked
again and compared with it. The analysis scripts read either (wavread.py).

usage: python3 rig/pack.py [-j JOBS] [--keep] [DIR or FILE ...]     (needs flac; --keep removes nothing; default ../runs)

A plain 16-bit WAV must come back byte for byte, header included (SHA-256). Two other kinds are packed by their samples,
and every sample must come back the same, but not the header:
- 32-bit float recordings whose samples are all 16-bit values divided by 32768, in practice the silent ones.
- 16-bit recordings that were cut off before the header got its length; the .flac has the right one.

Left as they are, and counted: every other format (FLAC has no 32-bit float, and the Mac's captures hold finer steps than
it can keep, and peaks above full scale), recordings with something after the sound, and files that changed in the last ten minutes (a run may still be
writing or reading them). It can be stopped and started again at any time: a .flac gets its name only when it is
complete and checked."""
import argparse, array, collections, concurrent.futures, hashlib, os, struct, subprocess, sys, time

a = argparse.ArgumentParser(); a.add_argument('-j', type=int, default=4); a.add_argument('--keep', action='store_true')
a.add_argument('what', nargs='*', default=[os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'runs')])
o = a.parse_args()

def plain(path, size):
    """True for the 44-byte header arecord writes, 16-bit PCM, with sound in it and the length the file has."""
    with open(path, 'rb') as f: h = f.read(44)
    if size <= 44 or h[:4] != b'RIFF' or h[8:16] != b'WAVEfmt ' or h[36:40] != b'data': return False
    fmt, _, _, _, _, bits = struct.unpack('<HHIIHH', h[20:36])
    return (struct.unpack('<I', h[16:20])[0], fmt, bits) == (16, 1, 16) \
        and struct.unpack('<I', h[4:8])[0] == size - 8 and struct.unpack('<I', h[40:44])[0] == size - 44

def samples(path, size):
    """(channels, rate, 16-bit samples, what they were) of a recording that is not plain, or None to leave it alone."""
    with open(path, 'rb') as f:
        h = f.read(12)
        if h[:4] != b'RIFF' or h[8:] != b'WAVE': return None
        fmt = None
        while True:
            h = f.read(8)
            if len(h) < 8: return None
            name, n = h[:4], struct.unpack('<I', h[4:])[0]
            if name == b'data': break
            if name == b'fmt ': fmt = f.read(n); f.seek(n & 1, 1)
            else: f.seek(n + (n & 1), 1)
        left = size - f.tell()
        if fmt is None or len(fmt) < 16 or 0 < n < left: return None       # something follows the sound
        kind, ch, rate, _, block, bits = struct.unpack('<HHIIHH', fmt[:16])
        if not 1 <= ch <= 8 or block != ch * bits // 8 or not left or left % block: return None
        data = f.read(left)
    if (kind, bits) == (1, 16): return ch, rate, data, '16-bit WAV, header without the length'
    if (kind, bits) != (3, 32): return None
    try: whole = array.array('h', (int(x * 32768) for x in array.array('f', data)))
    except (OverflowError, ValueError): return None
    if array.array('f', (x / 32768 for x in whole)).tobytes() != data: return None
    return ch, rate, whole.tobytes(), '32-bit float WAV, every sample a 16-bit value'

def digest(stream):
    h = hashlib.sha256()
    for b in iter(lambda: stream.read(1 << 20), b''): h.update(b)
    return h.digest()

def pack(path):
    st = os.stat(path); out = path[:-4] + '.flac'; part = out + '.part'
    if time.time() - st.st_mtime < 600: return 'changed in the last ten minutes', 0, 0
    asis = plain(path, st.st_size); whole = None if asis else samples(path, st.st_size)
    if not asis and not whole: return 'left: empty, or a format FLAC cannot keep', 0, 0
    if whole:
        ch, rate, pcm, was = whole
        raw = ['--force-raw-format', '--endian=little', '--sign=signed']
        given = raw + [f'--channels={ch}', '--bps=16', f'--sample-rate={rate}', f'--tag=SOURCE={was}', '-']
        source, back, want = {'input': pcm}, raw, hashlib.sha256(pcm).digest()
    else:
        given, source, back = [path], {'stdin': subprocess.DEVNULL}, ['--force-legacy-wave-format']
        with open(path, 'rb') as f: want = digest(f)
    if not os.path.exists(out):
        r = subprocess.run(['flac', '-s', '-f', '-8', '--channel-map=none', '-o', part] + given, **source)
        if r.returncode: return 'FAILED to pack', 0, 0
    made = part if not os.path.exists(out) else out
    d = subprocess.Popen(['flac', '-s', '-d', '-c', *back, made], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
    got = digest(d.stdout)
    if d.wait() or got != want: return 'FAILED the comparison', 0, 0
    if made == part:
        with open(part, 'rb') as f: os.fsync(f.fileno())
        os.utime(part, ns=(st.st_atime_ns, st.st_mtime_ns)); os.rename(part, out)
    now = os.stat(path)
    if (now.st_size, now.st_mtime_ns) != (st.st_size, st.st_mtime_ns): return 'changed meanwhile', 0, 0
    if not o.keep: os.remove(path)
    return 'packed by samples' if whole else 'packed', st.st_size, os.stat(out).st_size

files = []
for w in o.what:
    files += sorted(e.path for e in os.scandir(w) if e.name.endswith('.wav') and e.is_file(follow_symlinks=False)) if os.path.isdir(w) else [w]
n = collections.Counter(); before = after = 0
with concurrent.futures.ThreadPoolExecutor(o.j) as pool:
    for i, (path, (what, b, c)) in enumerate(zip(files, pool.map(pack, files)), 1):
        n[what] += 1; before += b; after += c
        if what.startswith('FAILED') or what == 'changed meanwhile': print(what, path, file=sys.stderr, flush=True)
        if i % 100 == 0 or i == len(files): print(f'{i} of {len(files)}: {before / 1e9:.1f} GB -> {after / 1e9:.1f} GB', flush=True)
for what, k in n.most_common(): print(f'{k:5d} {what}')
sys.exit(any(w.startswith('FAILED') for w in n))
