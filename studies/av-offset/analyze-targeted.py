#!/usr/bin/env python3
"""Fallback for rig recordings whose light edges are too weak for analyze-rig.py (a dim or off-centre sensor lets the
flicker of the white plateau pass for extra edges). The beeps are found as in analyze-rig.py (envelope over a centred
5 ms window, half-height onset); for each beep the flash's on edge is the steepest 1 ms change of the light channel
between 50 ms before and 150 ms after the beep, timed at half its height as in analyze-rig.py. The on edge's polarity
is taken from the whole run (the sign most edges share). Each pair is kept only if its edge stands at least 1.5 times
above the largest light excursion in the dark second after the flash.
  analyze-targeted.py <tag>    writes runs/<tag>.targeted.tsv (beep_min, offset_ms, edge, dark); negative: sound first"""
import sys, numpy as np
from wavread import open_wav
tag = sys.argv[1]; sr = 48000
w = open_wav(f'runs/{tag}.rig.wav'); x = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, 4).astype(float) / 32768
l = x[:, 2] - np.median(x[:, 2]); left = x[:, 1]
W = 240; e = np.convolve(np.abs(left), np.ones(W) / W, 'same'); thr = 0.5 * e.max(); beeps = []; last = -10**9
for i in np.where(e > thr)[0]:
    if i - last > 0.25 * sr:
        seg = e[max(0, i - W):i + 4800]; beeps.append((max(0, i - W) + int(np.argmax(seg > seg.max() * 0.5))) / sr)
    last = i
L = 48; d = np.zeros_like(l); d[L:] = l[L:] - l[:-L]
def steepest(b, sgn):
    lo, hi = int((b - 0.05) * sr), int((b + 0.15) * sr); return lo + int(np.argmax(sgn * d[lo:hi]))
sgn = np.sign(sum(np.sign(d[steepest(b, 1)]) if abs(d[steepest(b, 1)]) > abs(d[steepest(b, -1)]) else -1 for b in beeps)) or -1
rows = []
for b in beeps:
    k = steepest(b, sgn); seg = sgn * l[k - 240:k + 960]; m = int(np.argmax(seg)); pk = seg[m]
    t = (k - 240 + int(np.argmax(seg >= 0.5 * pk))) / sr
    dark = np.abs(l[int((b + 1.0) * sr):int((b + 3.0) * sr)]).max()
    rows.append((b / 60, (b - t) * 1000, pk, dark))
r = np.array(rows); ok = r[:, 2] > 1.5 * r[:, 3]; o = r[ok, 1]
print(f'{tag}\tpairs={ok.sum()}/{len(r)}\toffset_ms median={np.median(o):+.1f} mean={o.mean():+.1f} sd={o.std(ddof=1):.1f} '
      f'min={o.min():+.0f} max={o.max():+.0f}\tcentre={(o.min() + o.max()) / 2:+.1f}\tedge={np.median(r[:, 2]):.3f} dark={np.median(r[:, 3]):.3f}')
np.savetxt(f'runs/{tag}.targeted.tsv', r, delimiter='\t', header='beep_min\toffset_ms\tedge\tdark', comments='', fmt='%.5f')
