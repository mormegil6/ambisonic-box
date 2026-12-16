#!/usr/bin/env python3
# Rig recording with the Pi's clock on it (2026-12-15): runs arecord on the Maya (PI_CARD, 4 ch, 48 kHz) and, while it
# records, reads the capture's hw_ptr from /proc/asound every ~2 ms with the Pi's CLOCK_MONOTONIC. Frame n of the file
# was captured by the time t at which hw_ptr first exceeded n, so the tightest line under all (t, hw_ptr) points,
# t = T0 + n / rate, gives the file's sample clock on the Pi's clock (T0 = the time of frame 0, plus the Maya's own
# input delay, a constant of about a millisecond). Writes <out>.wav and <out>.clock.json (T0 and rate in MONOTONIC
# and REALTIME, trigger_time, the fit's spread). usage: [PI_CARD=hw:3,0] trec.py <out-without-.wav> <seconds>
import subprocess, sys, time, json, re, os
out, dur = sys.argv[1], float(sys.argv[2]); CARD = os.environ.get('PI_CARD', 'hw:3,0')
ST = '/proc/asound/card%s/pcm0c/sub0/status' % re.match(r'hw:(\d+)', CARD).group(1)
rt0 = time.clock_gettime(time.CLOCK_REALTIME); mo0 = time.clock_gettime(time.CLOCK_MONOTONIC)
p = subprocess.Popen(['arecord', '-q', '-D', CARD, '-c', '4', '-r', '48000', '-f', 'S16_LE', '-d', str(int(dur)), out + '.wav'])
pts = []; trig = None
while p.poll() is None:
    try: s = open(ST).read()
    except OSError: s = ''
    t = time.clock_gettime(time.CLOCK_MONOTONIC)
    m = re.search(r'hw_ptr\s*:\s*(\d+)', s)
    if m:
        pts.append((t, int(m.group(1))))
        if trig is None:
            tm = re.search(r'trigger_time:\s*([\d.]+)', s); trig = float(tm.group(1)) if tm else None
    time.sleep(0.002)
rt1 = time.clock_gettime(time.CLOCK_REALTIME); mo1 = time.clock_gettime(time.CLOCK_MONOTONIC)
# first time each hw_ptr value was seen, then the lower envelope of t - n/rate over a fitted rate
first = {}
for t, n in pts:
    if n > 0 and n not in first: first[n] = t
xs = sorted(first.items())
def env(rate): return min(t - n / rate for n, t in xs)
# rate: the Maya's clock against the Pi's, from the envelope at both ends of the recording
a = [(n, t) for n, t in xs[:len(xs) // 5]]; b = [(n, t) for n, t in xs[-len(xs) // 5:]]
n1, t1 = min(a, key=lambda x: x[1] - x[0] / 48000); n2, t2 = min(b, key=lambda x: x[1] - x[0] / 48000)
rate = (n2 - n1) / (t2 - t1) if t2 > t1 else 48000.0
T0 = env(rate); spread = sorted(t - n / rate - T0 for n, t in xs)
off_rt = ((rt0 - mo0) + (rt1 - mo1)) / 2
json.dump({'wav': out + '.wav', 'rate': rate, 'T0_mono': T0, 'T0_realtime': T0 + off_rt, 'trigger_mono': trig,
           'realtime_minus_mono': off_rt, 'rt_mono_drift_ms': ((rt1 - mo1) - (rt0 - mo0)) * 1000,
           'polls': len(pts), 'updates': len(xs), 'lag_p50_ms': spread[len(spread) // 2] * 1000,
           'lag_p10_ms': spread[len(spread) // 10] * 1000}, open(out + '.clock.json', 'w'), indent=1)
print(open(out + '.clock.json').read())
