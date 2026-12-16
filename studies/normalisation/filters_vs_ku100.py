# Which normalisation do HOAST360's binaural decoding filters expect, N3D or SN3D?
#
# The left-ear HRTF of a head, H(direction), expands in real spherical harmonics as H = sum c_nm Y_nm(direction).
# A binaural decoder that takes N3D input needs, as its filter for channel (n, m), the coefficient c_nm of that
# expansion in N3D; one that takes SN3D input needs c_nm * sqrt(2n + 1). Below the order's spatial aliasing limit
# (about 2 kHz at third order) a least-squares or MagLS decoder is exactly that truncated expansion, so there the
# filters' level per order says which normalisation they were made for.
#
# This script expands the Neumann KU100 HRIRs of TH Koeln (2702-point Lebedev grid) in N3D up to order 20 by least
# squares, and compares HOAST360's left-ear filters for each order (1 to 4) with the N3D coefficients, per order.
#
#   python3 filters_vs_ku100.py <hoast360 clone> <HRIR_L2702.sofa> [results dir]
#
# Needs numpy, scipy and h5py. Writes results/filters-vs-ku100-o<N>.tsv for each order.
import os, sys
import numpy as np, scipy.special as sp, scipy.io.wavfile as wavfile, h5py

hoast, sofa = sys.argv[1], sys.argv[2]
out = sys.argv[3] if len(sys.argv) > 3 else os.path.join(os.path.dirname(os.path.abspath(__file__)), 'results')
os.makedirs(out, exist_ok=True)
irs = os.path.join(hoast, 'irs')

def Y(n, m, az, el, norm):
    """Real spherical harmonic, ACN (n, m), azimuth from the front towards the left, elevation up, no Condon-Shortley
    phase (AmbiX). SN3D, or N3D = SN3D * sqrt(2n + 1)."""
    a = abs(m)
    P = sp.lpmv(a, n, np.sin(el)) * (-1) ** a            # scipy includes the Condon-Shortley phase; take it out
    k = np.sqrt((2 - (m == 0)) * sp.factorial(n - a) / sp.factorial(n + a))
    if norm == 'N3D':
        k *= np.sqrt(2 * n + 1)
    return k * P * (np.cos(a * az) if m >= 0 else np.sin(a * az))

def dft(x, f, rate):                                     # one frequency bin, any f
    t = np.arange(x.shape[-1]) / rate
    return (x * np.exp(-2j * np.pi * f * t)).sum(-1)

# the KU100 set
with h5py.File(sofa, 'r') as s:
    ir = np.array(s['Data.IR'], dtype=float)            # (2702, 2 ears, taps)
    pos = np.array(s['SourcePosition'], dtype=float)   # (2702, 3): azimuth deg, elevation deg, radius m
    kfs = float(np.array(s['Data.SamplingRate']).ravel()[0])
az, el = np.radians(pos[:, 0]), np.radians(pos[:, 1])
NF = 20
allidx = [(n, m) for n in range(NF + 1) for m in range(-n, n + 1)]
pinv = np.linalg.pinv(np.array([Y(n, m, az, el, 'N3D') for n, m in allidx]).T)

print(f'KU100: {ir.shape[0]} directions, {ir.shape[2]} taps at {kfs:.0f} Hz, expanded to order {NF} in N3D')
corr = lambda a, b: abs(np.vdot(a, b)) / np.linalg.norm(a) / np.linalg.norm(b)
for order in (1, 2, 3, 4):
    parts = sorted(f for f in os.listdir(irs) if f.startswith(f'hoast_o{order}_') and f.endswith('.wav'))
    h, fs = [], None
    for f in parts:                                     # the files hold the channels in ACN order, split in groups
        fs, x = wavfile.read(os.path.join(irs, f))
        x = x.astype(float)
        h.append(x[:, None] if x.ndim == 1 else x)
    h = np.concatenate(h, axis=1).T                     # (channels, taps)
    idx = [(n, m) for n in range(order + 1) for m in range(-n, n + 1)]
    assert h.shape[0] == len(idx), (order, h.shape)
    w = np.array([np.sqrt(2 * n + 1) for n, m in idx])
    rows = []
    print(f'\norder {order} ({", ".join(parts)}, {fs} Hz)')
    print('   f Hz | filter / KU100 N3D coefficient, per order, dB re order 0 | |corr| with N3D, with SN3D')
    for f in (150, 250, 400, 600, 800, 1000, 1300, 1600, 2000, 3000, 5000):
        cn = (pinv @ dft(ir[:, 0, :], f, kfs))[:len(idx)]   # left ear, N3D
        hh = np.array([dft(r, f, fs) for r in h])
        lv = [10 * np.log10(np.mean(abs(hh[[i for i, (n, m) in enumerate(idx) if n == q]]) ** 2)
                            / np.mean(abs(cn[[i for i, (n, m) in enumerate(idx) if n == q]]) ** 2)) for q in range(order + 1)]
        rel = [x - lv[0] for x in lv]
        cN, cS = corr(hh, cn), corr(hh, cn * w)
        rows.append([f] + [round(x, 2) for x in rel] + [round(cN, 4), round(cS, 4)])
        print(f'  {f:5d} | ' + ' '.join(f'{x:6.1f}' for x in rel) + f'   | {cN:.3f}  {cS:.3f}')
    print('  N3D filters read 0 for every order below the aliasing limit; SN3D filters would read',
          ' '.join(f'{10 * np.log10(2 * q + 1):.1f}' for q in range(order + 1)))
    with open(os.path.join(out, f'filters-vs-ku100-o{order}.tsv'), 'w') as t:
        t.write('\t'.join(['f_hz'] + [f'order{q}_db' for q in range(order + 1)] + ['corr_n3d', 'corr_sn3d']) + '\n')
        for r in rows:
            t.write('\t'.join(str(x) for x in r) + '\n')
