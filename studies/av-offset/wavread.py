"""Reads a recording kept as .wav or, once rig/pack.py has packed it, as .flac."""
import io, os, struct, subprocess, wave

def find(path):
    """The .wav if it is there, else the .flac beside it."""
    flac = path[:-4] + '.flac'
    return flac if not os.path.exists(path) and os.path.exists(flac) else path

def open_wav(path):
    """wave.open(path), from either."""
    p = find(path)
    if p == path: return wave.open(path)
    r = subprocess.run(['flac', '-s', '-d', '-c', '--force-legacy-wave-format', p], check=True, stdout=subprocess.PIPE)
    return wave.open(io.BytesIO(r.stdout))

def seconds(path):
    """Length of the recording, from the header alone. path may name either file."""
    p = find(path)
    if not p.endswith('.flac'):
        with wave.open(p) as w: return w.getnframes() / w.getframerate()
    with open(p, 'rb') as f: b = f.read(26)
    if b[:4] != b'fLaC' or len(b) < 26: raise wave.Error('not a FLAC file: ' + p)
    v = struct.unpack('>Q', b[18:26])[0]          # STREAMINFO: rate 20 bits, channels 3, sample size 5, samples 36
    return (v & (1 << 36) - 1) / (v >> 44)
