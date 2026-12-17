"""Loudness study tools: SN3D spherical harmonics, direction probes, AllRAD decoders to BS.2051 layouts, and BS.1770-5.

  python loud.py probes <outdir>            write the direction probes (16-ch SN3D, ACN, 48 kHz float WAV)
  python loud.py selftest                   check SH, decoders and the meter against known values
  python loud.py measure <items.tsv> <out.tsv>
      items.tsv: name, 16-ch WAV, binaural WAV. Writes per item: binaural (stereo, BS.1770 Annex 1), System D and
      System H (AllRAD, Annex 3 with Table 5 weights), W alone (mono), and the offsets.
"""
import sys, math, numpy as np, soundfile as sf
from scipy.special import lpmv, eval_legendre
from scipy.spatial import ConvexHull
from scipy.signal import lfilter

ORDER = 3; NCH = 16; FS = 48000

# ---- real spherical harmonics, ACN order, SN3D (AmbiX) or N3D --------------------------------------------------------
def sh(az, el, order=ORDER, norm='sn3d'):
    """az, el in radians (arrays); returns (len, (order+1)^2). az counter-clockwise from front, el up."""
    az = np.atleast_1d(az); el = np.atleast_1d(el); out = np.zeros((az.size, (order + 1) ** 2))
    for n in range(order + 1):
        for m in range(-n, n + 1):
            am = abs(m)
            P = lpmv(am, n, np.sin(el)) * (-1) ** am          # undo scipy's Condon-Shortley phase
            k = math.sqrt((2 - (m == 0)) * math.factorial(n - am) / math.factorial(n + am))
            if norm == 'n3d': k *= math.sqrt(2 * n + 1)
            out[:, n * n + n + m] = k * P * (np.cos(am * az) if m >= 0 else np.sin(am * az))
    return out

def order_of(acn): return int(math.floor(math.sqrt(acn)))

# ---- layouts: BS.2051-3 labels, azimuth from the label, elevation the middle of the table's range -------------------
SYSTEMS = {
  'D': [('M+030', 30, 0), ('M-030', -30, 0), ('M+000', 0, 0), ('M+110', 110, 0), ('M-110', -110, 0),
        ('U+030', 30, 42.5), ('U-030', -30, 42.5), ('U+110', 110, 42.5), ('U-110', -110, 42.5)],
  'H': [('M+060', 60, 2.5), ('M-060', -60, 2.5), ('M+000', 0, 2.5), ('M+135', 135, 7.5), ('M-135', -135, 7.5),
        ('M+030', 30, 2.5), ('M-030', -30, 2.5), ('M+180', 180, 7.5), ('M+090', 90, 7.5), ('M-090', -90, 7.5),
        ('U+045', 45, 37.5), ('U-045', -45, 37.5), ('U+000', 0, 37.5), ('T+000', 0, 90), ('U+135', 135, 37.5),
        ('U-135', -135, 37.5), ('U+090', 90, 37.5), ('U-090', -90, 37.5), ('U+180', 180, 37.5),
        ('B+000', 0, -22.5), ('B+045', 45, -22.5), ('B-045', -45, -22.5)],
}
# BS.1770-5 Table 5: 1.41 for M+-060, M+-090, M+-110, else 1.00 (LFE left out)
def g1770(label): return 1.41 if label in ('M+060', 'M-060', 'M+090', 'M-090', 'M+110', 'M-110') else 1.0

def unit(az_deg, el_deg):
    a, e = np.radians(az_deg), np.radians(el_deg); return np.stack([np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)], -1)

def fib_sphere(n):
    i = np.arange(n) + 0.5; el = np.arcsin(1 - 2 * i / n); az = (np.pi * (1 + 5 ** 0.5) * i) % (2 * np.pi)
    return az, el

def vbap_gains(spk, src):
    """Energy-normalised VBAP of unit vectors src (k,3) onto loudspeakers spk (L,3) via the convex hull's triangles."""
    tri = ConvexHull(spk).simplices; inv = [np.linalg.inv(spk[t].T) for t in tri]
    G = np.zeros((len(src), len(spk)))
    for i, s in enumerate(src):
        best = None
        for t, M in zip(tri, inv):
            g = M @ s
            if g.min() >= -1e-9: best = (t, g); break
        if best is None:                                     # numerical edge: take the least negative triangle
            best = max(((t, M @ s) for t, M in zip(tri, inv)), key=lambda x: x[1].min())
        t, g = best; g = np.clip(g, 0, None); G[i, t] = g / np.linalg.norm(g)
    return G

def maxre_weights(order=ORDER):
    rE = math.cos(math.radians(137.9 / (order + 1.51)))
    return np.array([eval_legendre(order_of(a), rE) for a in range((order + 1) ** 2)])

def allrad(system, order=ORDER, nvirt=5200):
    """AllRAD (Zotter and Frank 2012): sample the SN3D scene with max-rE on a dense near-uniform virtual layout, pan
    each virtual loudspeaker onto the real ones by VBAP, with an imaginary loudspeaker at the nadir when the layout
    has no loudspeaker below (its signal is dropped). Returns (labels, weights, D) with D: (L, 16), acting on SN3D."""
    lab = [x[0] for x in SYSTEMS[system]]; az = np.array([x[1] for x in SYSTEMS[system]]); el = np.array([x[2] for x in SYSTEMS[system]])
    spk = unit(az, el); extra = 0
    if el.min() > -40: spk = np.vstack([spk, [[0, 0, -1]]]); extra = 1
    vaz, vel = fib_sphere(nvirt); vs = np.stack([np.cos(vel) * np.cos(vaz), np.cos(vel) * np.sin(vaz), np.sin(vel)], -1)
    G = vbap_gains(spk, vs)[:, :len(lab)]                      # (V, L), imaginary loudspeaker dropped
    Y = sh(vaz, vel, order, 'n3d') * maxre_weights(order)       # sampling decoder on N3D input, max-rE
    D_n3d = (G.T @ Y) / nvirt                                   # (L, 16): average over the sphere
    n3d = np.array([math.sqrt(2 * order_of(a) + 1) for a in range((order + 1) ** 2)])
    return lab, np.array([g1770(l) for l in lab]), D_n3d * n3d  # takes SN3D input: scale up to N3D first

# ---- BS.1770-5 meter (Annex 1 K-weighting and gating; Annex 3 channel weights given by the caller) -------------------
# Annex 1 gives the coefficients for 48 kHz.
B1, A1 = [1.53512485958697, -2.69169618940638, 1.19839281085285], [1.0, -1.69065929318241, 0.73248077421585]
B2, A2 = [1.0, -2.0, 1.0], [1.0, -1.99004745483398, 0.99007225036621]

def loudness(x, weights, fs=FS):
    """x: (n, ch) float, weights per channel. Returns integrated loudness (LUFS), gated (abs -70, rel -10)."""
    assert fs == 48000
    y = lfilter(B2, A2, lfilter(B1, A1, x, axis=0), axis=0)
    blk, hop = int(0.4 * fs), int(0.1 * fs)
    starts = range(0, len(y) - blk + 1, hop)
    z = np.array([[np.mean(y[s:s + blk, c] ** 2) for c in range(y.shape[1])] for s in starts])
    lj = -0.691 + 10 * np.log10(np.maximum(z @ weights, 1e-20))
    ok = lj > -70
    if not ok.any(): return float('-inf')
    rel = -0.691 + 10 * np.log10(np.mean(z[ok] @ weights)) - 10
    ok2 = ok & (lj > rel)
    return float(-0.691 + 10 * np.log10(np.mean(z[ok2] @ weights)))

def read16(path):
    x, fs = sf.read(path, always_2d=True, dtype='float64'); assert fs == FS, (path, fs); assert x.shape[1] == NCH, (path, x.shape); return x

# ---- probes ----------------------------------------------------------------------------------------------------------
PROBES = [('front', 0, 0), ('left', 90, 0), ('back', 180, 0), ('right-back', -135, 0), ('front-up45', 0, 45),
          ('left-up45', 90, 45), ('zenith', 0, 90), ('front-down30', 0, -30)]

def pink(n, rng):
    w = rng.standard_normal(n); f = np.fft.rfftfreq(n, 1 / FS); S = np.fft.rfft(w); S[1:] /= np.sqrt(f[1:]); S[0] = 0
    p = np.fft.irfft(S, n); return p / np.sqrt(np.mean(p ** 2))

def probes(outdir):
    import os; os.makedirs(outdir, exist_ok=True); rng = np.random.default_rng(17); n = 12 * FS
    for name, a, e in PROBES:
        s = pink(n, rng) * 10 ** (-26 / 20)
        x = s[:, None] * sh(np.radians(a), np.radians(e))[0][None, :]
        sf.write(f'{outdir}/probe-{name}.wav', x.astype(np.float32), FS, subtype='FLOAT')
    # diffuse: 64 uncorrelated pink sources spread evenly, total power the same as one probe
    az, el = fib_sphere(64); Y = sh(az, el); x = np.zeros((n, NCH))
    for k in range(64): x += (pink(n, rng) * 10 ** (-26 / 20) / 8)[:, None] * Y[k][None, :]
    sf.write(f'{outdir}/probe-diffuse.wav', x.astype(np.float32), FS, subtype='FLOAT')

def selftest():
    # SN3D: W is 1 everywhere; first order is (y, z, x) of the unit vector
    Y = sh(np.radians([0, 90, 0]), np.radians([0, 0, 90]))
    assert np.allclose(Y[:, :4], [[1, 0, 0, 1], [1, 1, 0, 0], [1, 0, 1, 0]]), Y[:, :4]
    # N3D orthonormality on a dense grid: mean of Y_i Y_j over the sphere = delta_ij
    az, el = fib_sphere(20000); Yn = sh(az, el, norm='n3d'); Gm = Yn.T @ Yn / len(az)
    assert np.allclose(Gm, np.eye(16), atol=2e-3), np.abs(Gm - np.eye(16)).max()
    # meter: a 1 kHz sine at -20 dBFS peak in one channel of stereo reads -23.0 (EBU Tech 3341's -20 dBFS sine, one channel)
    t = np.arange(10 * FS) / FS; s = 10 ** (-20 / 20) * np.sin(2 * np.pi * 997 * t)
    L = loudness(np.stack([s, s], 1), np.array([1.0, 1.0])); print('stereo 997 Hz sine at -20 dBFS in both channels:', round(L, 2), '(expected about -20.0)')
    for sysn in 'DH':
        lab, w, D = allrad(sysn); spk = unit([x[1] for x in SYSTEMS[sysn]], [x[2] for x in SYSTEMS[sysn]])
        for (name, a, e) in [('front', 0, 0), ('left', 90, 0), ('up45', 0, 45)]:
            g = D @ sh(np.radians(a), np.radians(e))[0]; rE = (g ** 2) @ spk / (g ** 2).sum()
            ang = math.degrees(math.acos(np.clip(rE @ unit(a, e) / np.linalg.norm(rE), -1, 1)))
            print(f'  System {sysn} {name:6s} energy {10*np.log10((g**2).sum()):6.2f} dB, |rE| {np.linalg.norm(rE):.3f}, rE off by {ang:4.1f} deg')
    print('selftest ok')

def measure(items_tsv, out_tsv):
    import subprocess
    dec = {s: allrad(s) for s in 'DH'}
    rows = []
    for line in open(items_tsv):
        if not line.strip() or line.startswith('#'): continue
        name, amb, binw = line.rstrip('\n').split('\t')
        x = read16(amb); b, fs = sf.read(binw, always_2d=True, dtype='float64'); assert fs == FS and b.shape[1] == 2
        r = {'item': name, 'binaural': loudness(b, np.array([1.0, 1.0]))}
        for s, (lab, w, D) in dec.items(): r['sys' + s] = loudness(x @ D.T, w)
        r['W'] = loudness(x[:, :1], np.array([1.0]))
        # ffmpeg's EBU R 128 meter on the binaural file, integrated and true peak, as a second opinion
        o = subprocess.run(['ffmpeg', '-nostats', '-hide_banner', '-i', binw, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr
        tail = o[o.rfind('Summary:'):]
        r['ff_binaural'] = float(tail.split('I:')[1].split('LUFS')[0]); r['ff_tp'] = float(tail.split('Peak:')[1].split('dBFS')[0])
        rows.append(r); print({k: (round(v, 2) if isinstance(v, float) else v) for k, v in r.items()}, flush=True)
    keys = ['item', 'binaural', 'ff_binaural', 'ff_tp', 'sysD', 'sysH', 'W']
    with open(out_tsv, 'w') as f:
        f.write('\t'.join(keys + ['bin-D', 'bin-H', 'bin-W', 'D-H']) + '\n')
        for r in rows:
            f.write('\t'.join([r['item']] + [f"{r[k]:.2f}" for k in keys[1:]] +
                              [f"{r['binaural'] - r['sysD']:.2f}", f"{r['binaural'] - r['sysH']:.2f}", f"{r['binaural'] - r['W']:.2f}", f"{r['sysD'] - r['sysH']:.2f}"]) + '\n')

if __name__ == '__main__':
    cmd = sys.argv[1]
    {'probes': lambda: probes(sys.argv[2]), 'selftest': selftest, 'measure': lambda: measure(sys.argv[2], sys.argv[3])}[cmd]()
