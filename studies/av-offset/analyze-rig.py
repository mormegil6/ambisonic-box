#!/usr/bin/env python3
"""Offset from the photodiode rig: the flash is timed from the light on the screen and the beep from the phone's sound
output, both on one sound card's clock, so nothing the browser reports is involved.
usage: python3 analyze-rig.py <tag> [--refresh HZ]   (reads runs/<tag>.rig.wav or .rig.flac: input 1 phone right, 2 phone left,
       3 photodiode; writes runs/<tag>.pairs.tsv, one row per flash/beep pair)
offset = beep - flash in ms, positive = audio late.
A display shows a new picture only at a refresh, so each flash reaches the glass up to one refresh period T after the
picture is ready, and a run's offsets fill a band up to T wide whose position depends on the refresh phase. Besides the
mean (unbiased only when the phase is sampled evenly) the summary gives the band's centre, (min + max) / 2, with the
half-width of the interval it is known to (T - range) / 2: the refresh-aware estimate of the run's offset. --refresh
sets T (default 60 Hz); a range wider than T means something other than refresh phase moved the pairs (flagged).
The sound card's inputs block a steady voltage, so the photodiode shows each change of light as a spike: one polarity
when the screen turns white, the other when it turns black. A flash starts at the first spike of each pair 0.5 s apart,
timed at half of that spike's height. The beep is timed at half of its 1 kHz envelope, on the left channel."""
import json, sys, numpy as np
from wavread import open_wav
tag = sys.argv[1]
T = 1000 / float(sys.argv[sys.argv.index('--refresh') + 1]) if '--refresh' in sys.argv else 1000 / 60
w = open_wav(f'runs/{tag}.rig.wav'); sr = w.getframerate(); ch = w.getnchannels()
x = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').reshape(-1, ch).astype(np.float64) / 32768
right, left, light = x[:, 0], x[:, 1], x[:, 2]
light = light - np.median(light)

# Light events: excursions past 40 % of the largest one, at least 0.25 s apart.
a = np.abs(light); thr = 0.4 * a.max(); ev = []; last = -10**9
for i in np.where(a > thr)[0]:
    if i - last > 0.25 * sr: ev.append(i)
    last = i
def edge(i):   # half-height crossing of the event that starts near i, with the event's sign
    seg = light[max(0, i - int(0.005 * sr)):i + int(0.02 * sr)]; k = int(np.argmax(np.abs(seg))); s = np.sign(seg[k])
    j = int(np.argmax(s * seg >= 0.5 * abs(seg[k])))
    return (max(0, i - int(0.005 * sr)) + j) / sr, s
edges = [edge(i) for i in ev]
# The flash's own polarity: the sign of the first event of each pair that is 0.4 to 0.6 s apart.
on_sign = None; flashes = []; ondur = {}
for (t0, s0), (t1, s1) in zip(edges, edges[1:]):
    if 0.4 < t1 - t0 < 0.6 and s0 != s1:
        on_sign = on_sign or s0
        if s0 == on_sign: flashes.append(t0); ondur[t0] = (t1 - t0) * 1000
if not flashes: sys.exit(f'{tag}: no flashes found on the photodiode ({len(edges)} light events); is the sensor over the video?')

W = int(0.005 * sr)
def env(sig, f):
    z = sig * np.exp(-2j * np.pi * f * np.arange(len(sig)) / sr); c = np.cumsum(np.concatenate([[0], z])); return np.abs((c[W:] - c[:-W]) / W) * 2
e = env(left, 1000); thr = 0.5 * e.max(); beeps = []; last = -10**9
for i in np.where(e > thr)[0]:
    if i - last > 2 * sr:
        seg = e[max(0, i - W):i + int(0.1 * sr)]; j = max(0, i - W) + int(np.argmax(seg > seg.max() * 0.5))
        # e[j] averages samples j .. j+W-1, so it reaches half height W/2 before a step onset does: time the
        # beep at the window's centre (up to 2026-12-12 it was timed at the window's start, 2.5 ms early)
        beeps.append((j + W / 2) / sr)
    last = i
rows = []; pairs = []
for b in beeps:
    f = min(flashes, key=lambda t: abs(t - b))
    if abs(f - b) < 2: rows.append((b - f) * 1000); pairs.append((f, b, ondur.get(f)))
if not rows: sys.exit(f'{tag}: no pairs (beeps={len(beeps)} flashes={len(flashes)})')
r = np.array(rows)
meta = {}
try: meta = json.load(open(f'runs/{tag}.json'))
except OSError: pass
with open(f'runs/{tag}.pairs.tsv', 'w') as fh:
    fh.write('tag\tclip\tpair\tflash_s\tbeep_s\toffset_ms\tflash_on_ms\tframe_event\n')
    for k, ((f, b, od), o) in enumerate(zip(pairs, rows)):
        ev = int(od is not None and abs(od - 500) > 25)
        fh.write(f"{tag}\t{meta.get('clip', '')}\t{k}\t{f:.6f}\t{b:.6f}\t{o:.3f}\t{'' if od is None else f'{od:.2f}'}\t{ev}\n")
# A flash whose on-time on the glass is off its encoded 500 ms by more than 25 ms lost or gained a whole video frame
# (33 ms at 30 fps; a single refresh of jitter is 16.7 ms at 60 Hz): a display-timing event, reported, and left out
# of the band centre, where one such pair would otherwise set an end of the band.
glitch = np.array([od is not None and abs(od - 500) > 25 for _, _, od in pairs]); held = int(glitch.sum())
rc = r[~glitch] if (~glitch).sum() >= 2 else r
rng = rc.max() - rc.min(); mid = (rc.max() + rc.min()) / 2
lr = 20 * np.log10(np.sqrt(np.mean(right ** 2)) / max(np.sqrt(np.mean(left ** 2)), 1e-12))
print(f"{tag}\t{meta.get('version', '')}\t{meta.get('clip', '')}\t{str(meta.get('bundle', ''))[-20:]}\trig pairs={len(r)}(beeps={len(beeps)},flashes={len(flashes)})"
      f"\toffset_ms mean={r.mean():.1f} sd={r.std(ddof=1) if len(r) > 1 else 0:.1f} min={r.min():.0f} max={r.max():.0f}"
      f"\tcentre={mid:.1f}+-{max(0, (T - rng) / 2):.1f}{' RANGE>T' if rng > T else ''}\tframe_events={held}\tright_vs_left_dB={lr:.1f}\tfeed_shift={(meta.get('feed') or {}).get('shiftMs')}")
