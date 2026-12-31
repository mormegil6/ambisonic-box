#!/usr/bin/env python3
"""Pack the rig's recordings: runs/*.wav becomes .flac, and the .wav is removed only after the .flac, unpacked again,
has given back the same file byte for byte (SHA-256). The analysis scripts read either (wavread.py).

usage: python3 rig/pack.py [-j JOBS] [--keep] [DIR]     (needs flac; --keep removes nothing; DIR defaults to ../runs)

Left as they are, and counted: files that are not 16-bit PCM (FLAC has no 32-bit float), whose header does not match
their length, or that changed in the last ten minutes (a run may still be writing or reading them). It can be stopped
and started again at any time: a .flac gets its name only when it is complete and checked."""
import argparse, collections, concurrent.futures, hashlib, os, struct, subprocess, sys, time

a = argparse.ArgumentParser(); a.add_argument('-j', type=int, default=4); a.add_argument('--keep', action='store_true')
a.add_argument('dir', nargs='?', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'runs'))
o = a.parse_args()

def plain(path, size):
    """True for the 44-byte header arecord writes, 16-bit PCM, with the length the file has."""
    with open(path, 'rb') as f: h = f.read(44)
    if len(h) < 44 or h[:4] != b'RIFF' or h[8:16] != b'WAVEfmt ' or h[36:40] != b'data': return False
    fmt, _, _, _, _, bits = struct.unpack('<HHIIHH', h[20:36])
    return (struct.unpack('<I', h[16:20])[0], fmt, bits) == (16, 1, 16) \
        and struct.unpack('<I', h[4:8])[0] == size - 8 and struct.unpack('<I', h[40:44])[0] == size - 44

def digest(stream):
    h = hashlib.sha256()
    for b in iter(lambda: stream.read(1 << 20), b''): h.update(b)
    return h.digest()

def pack(path):
    st = os.stat(path); out = path[:-4] + '.flac'; part = out + '.part'
    if time.time() - st.st_mtime < 600: return 'changed in the last ten minutes', 0, 0
    if not plain(path, st.st_size): return 'not plain 16-bit WAV', 0, 0
    if not os.path.exists(out):
        r = subprocess.run(['flac', '-s', '-f', '-8', '--channel-map=none', '-o', part, path], stdin=subprocess.DEVNULL)
        if r.returncode: return 'FAILED to pack', 0, 0
    made = part if not os.path.exists(out) else out
    with open(path, 'rb') as f: want = digest(f)
    d = subprocess.Popen(['flac', '-s', '-d', '-c', '--force-legacy-wave-format', made], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE)
    got = digest(d.stdout)
    if d.wait() or got != want: return 'FAILED the comparison', 0, 0
    if made == part:
        with open(part, 'rb') as f: os.fsync(f.fileno())
        os.utime(part, ns=(st.st_atime_ns, st.st_mtime_ns)); os.rename(part, out)
    now = os.stat(path)
    if (now.st_size, now.st_mtime_ns) != (st.st_size, st.st_mtime_ns): return 'changed meanwhile', 0, 0
    if not o.keep: os.remove(path)
    return 'packed', st.st_size, os.stat(out).st_size

files = sorted(e.path for e in os.scandir(o.dir) if e.name.endswith('.wav') and e.is_file(follow_symlinks=False))
n = collections.Counter(); before = after = 0
with concurrent.futures.ThreadPoolExecutor(o.j) as pool:
    for i, (path, (what, b, c)) in enumerate(zip(files, pool.map(pack, files)), 1):
        n[what] += 1; before += b; after += c
        if what.startswith('FAILED') or what == 'changed meanwhile': print(what, path, file=sys.stderr, flush=True)
        if i % 100 == 0 or i == len(files): print(f'{i} of {len(files)}: {before / 1e9:.1f} GB -> {after / 1e9:.1f} GB', flush=True)
for what, k in n.most_common(): print(f'{k:5d} {what}')
sys.exit(any(w.startswith('FAILED') for w in n))
