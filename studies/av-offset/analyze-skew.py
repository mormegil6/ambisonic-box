#!/usr/bin/env python3
"""Sound-card skew between two Maya inputs, from a click-ios.html recording: the same noise burst arrives on both
inputs, and the lag of input B behind input A is read per burst by cross-correlation (parabolic peak, sub-sample).
  analyze-skew.py <tag> [A B]     inputs counted from 1, default 2 3; positive lag: B recorded later than A"""
import sys, numpy as np
from wavread import open_wav
tag = sys.argv[1]; A, B = (int(sys.argv[2]), int(sys.argv[3])) if len(sys.argv) > 3 else (2, 3)
w = open_wav(f'runs/{tag}.rig.wav'); sr = w.getframerate()
x = np.frombuffer(w.readframes(w.getnframes()), '<i2').reshape(-1, w.getnchannels()).astype(float) / 32768
a, b = x[:, A - 1] - np.median(x[:, A - 1]), x[:, B - 1] - np.median(x[:, B - 1])
env = np.abs(a); thr = 0.3 * env.max(); hits = []; last = -10**9
for i in np.where(env > thr)[0]:
    if i - last > 0.5 * sr: hits.append(i)
    last = i
M = int(0.003 * sr); lags = []; gains = []
for i in hits:
    sa, sb = a[i - M:i + 2 * M], b[i - 2 * M:i + 3 * M]
    if len(sa) < 3 * M or len(sb) < 5 * M: continue
    c = np.correlate(sb, sa, 'valid')            # index k: b shifted by k - M samples against a
    k = int(np.argmax(c)); y0, y1, y2 = c[k - 1], c[k], c[k + 1]
    frac = 0.5 * (y0 - y2) / (y0 - 2 * y1 + y2) if 0 < k < len(c) - 1 else 0.0
    lags.append((k - M + frac) / sr * 1000); gains.append(20 * np.log10(np.abs(sb).max() / np.abs(sa).max()))
lags = np.array(lags)
print(f'{tag}: inputs {A}->{B}: bursts {len(lags)}, lag mean {lags.mean():+.4f} ms, sd {lags.std(ddof=1):.4f} ms, '
      f'range {lags.min():+.4f}..{lags.max():+.4f} ms, level B-A {np.mean(gains):+.1f} dB')
