# Gain of Firefox's four pre-emphasis stages (dom/media/webaudio/blink/DynamicsCompressor.cpp:
# 4.4 dB per stage, anchors 15000, 7500, 3750, 1875 Hz, ZeroPole with 0 dB at DC) at 48 kHz,
# and the static reduction it implies for a sine at threshold -2 dB, ratio 20, knee 0.
import cmath, math
fs = 48000
def emphasis_db(f):
    z = cmath.exp(1j * 2 * math.pi * f / fs); t = 1
    for k in range(4):
        fn = 15000 / (fs / 2) / 2**k; gk = 1 - 4.4 / 20
        zero = math.exp(-fn * gk * math.pi); pole = math.exp(-fn / gk * math.pi)
        t *= (1 / (1 - zero)) * (1 - pole) * (1 - zero / z) / (1 - pole / z)
    return 20 * math.log10(abs(t))
print('freq (Hz)  emphasis   -10 dBFS   -6 dBFS   -3 dBFS')
for f in (100, 500, 1000, 2000, 5000, 10000, 15000):
    e = emphasis_db(f)
    cells = [-(l + e + 2) * (1 - 1 / 20) if l + e > -2 else 0.0 for l in (-10, -6, -3)]
    print(f'{f:9d} {e:9.2f} ' + ' '.join(f'{c:9.2f}' for c in cells))
