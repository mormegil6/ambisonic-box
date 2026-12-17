# Each browser's 48 kHz version of HOAST360's third-order decoding filters (written by run.mjs) against a careful
# resample (scipy resample_poly 160/147, Kaiser beta 14). For each band, the largest magnitude difference in dB over
# all filters and channels, counted only where the filter carries energy (within 40 dB of its own maximum).
#   python compare.py          (needs numpy, scipy, soundfile; reads ../../hoast360/irs and <browser>.json here)
import json, os, glob
import numpy as np, soundfile as sf
from scipy.signal import resample_poly
HERE = os.path.dirname(os.path.abspath(__file__))
IRS = os.path.join(HERE, '../../hoast360/irs')
BANDS = [(100, 17000), (17000, 18000), (18000, 19000), (19000, 20000), (20000, 21000)]
ref = {}
for f in sorted(glob.glob(f'{IRS}/hoast_o3_*.wav')):
    x, fs = sf.read(f, always_2d=True); assert fs == 44100
    ref[os.path.basename(f)] = [resample_poly(x[:, c], 160, 147, window=('kaiser', 14.0)) for c in range(x.shape[1])]
N = 8192; fr = np.fft.rfftfreq(N, 1 / 48000)
print('browser   ' + '  '.join(f'{lo / 1000:g}-{hi / 1000:g} kHz' for lo, hi in BANDS))
for br in ['chrome', 'firefox', 'safari']:
    d = json.load(open(os.path.join(HERE, f'{br}.json'))); worst = [0.0] * len(BANDS)
    for f, chans in ref.items():
        for c, r in enumerate(chans):
            b = np.array(d[f]['ch'][c]); n = max(len(b), len(r))
            bb = np.pad(b, (0, n - len(b))); rr = np.pad(r, (0, n - len(r)))
            lag = np.argmax(np.correlate(bb, rr, 'full')) - (n - 1); bb = np.roll(bb, -lag)   # a resampler may shift by a sample
            B = 20 * np.log10(np.abs(np.fft.rfft(bb, N)) + 1e-12); R = 20 * np.log10(np.abs(np.fft.rfft(rr, N)) + 1e-12)
            m = R > R.max() - 40
            for k, (lo, hi) in enumerate(BANDS):
                sel = m & (fr >= lo) & (fr < hi)
                if sel.any(): worst[k] = max(worst[k], float(np.max(np.abs(B - R)[sel])))
    print(f'{br:8s}  ' + '  '.join(f'{w:10.1f}' for w in worst))
