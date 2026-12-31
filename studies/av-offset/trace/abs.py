# Absolute timing of a clock-stamped traced rig run (tr.cjs WA=1 TREC=1): every photodiode flash and every beep the rig
# heard, put on the phone's trace clock (rig sample -> Pi CLOCK_MONOTONIC (trec.py) -> Pi REALTIME -> phone REALTIME
# (tsync.py before and after, interpolated) -> phone BOOTTIME (the trace's clock snapshots)), and compared with
# what Chrome said: for each flash-onset video frame, the page's rVFC expectedDisplayTime (E), Chrome's internal
# FrameExpectedDisplayTime, and the SurfaceFlinger present of the display frame its buffer went into (SF); for each
# beep, where getOutputTimestamp aimed it. usage: abs.py <tag>   (reads ../runs/<tag>.*; needs numpy and perfetto)
import sys, os, re, json, bisect, statistics as st
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
from wavread import open_wav
import numpy as np
from perfetto.trace_processor import TraceProcessor
# FLASH0: media time of the first flash frame, 2.7 s in native.mp4; native-frag.mp4 (the MSE clip) has it at 2.721354,
# since cutting the file into fragments held its first video frame 21.35 ms longer (the AAC priming it took the edit list of)
FLASH0 = float(os.environ.get('FLASH0', 2.7))
tag = sys.argv[1]; R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'runs', tag)
ck = json.load(open(R + '.clock.json')); s0 = json.load(open(R + '.sync0.json')); s1 = json.load(open(R + '.sync1.json'))
if os.path.exists(R + '.psync0.json'):   # driver on the Mac: phone-Mac and Pi-Mac, so phone-Pi = their difference
    p0 = json.load(open(R + '.psync0.json')); p1 = json.load(open(R + '.psync1.json'))
    s0 = dict(s0, offset_ms=s0['offset_ms'] - p0['offset_ms'], at_pi_realtime=s0['at_pi_realtime'] + p0['offset_ms'] / 1000)
    s1 = dict(s1, offset_ms=s1['offset_ms'] - p1['offset_ms'], at_pi_realtime=s1['at_pi_realtime'] + p1['offset_ms'] / 1000)
tp = TraceProcessor(trace=R + '.pftrace'); q = lambda s: list(tp.query(s))
snap = q("select a.clock_value r, b.clock_value bt from clock_snapshot a join clock_snapshot b using(snapshot_id) where a.clock_name='REALTIME' and b.clock_name='BOOTTIME'")
rt_minus_bt = st.median([(x.r - x.bt) / 1e6 for x in snap])          # phone REALTIME - BOOTTIME, ms
mono = q("select a.clock_value m, b.clock_value bt from clock_snapshot a join clock_snapshot b using(snapshot_id) where a.clock_name='MONOTONIC' and b.clock_name='BOOTTIME'")
mono_minus_bt = st.median([(x.m - x.bt) / 1e6 for x in mono]) if mono else 0.0   # Chrome's TimeTicks are CLOCK_MONOTONIC
def phone_off(pi_rt):   # phone REALTIME - Pi REALTIME (ms) at Pi realtime pi_rt (s), linear between the two syncs
    a, b = s0['at_pi_realtime'], s1['at_pi_realtime']; f = min(1, max(0, (pi_rt - a) / (b - a)))
    return s0['offset_ms'] + f * (s1['offset_ms'] - s0['offset_ms'])
def rig_to_bt(sec):     # seconds into the wav -> phone BOOTTIME ms
    pi_rt = ck['T0_realtime'] + sec * 48000 / ck['rate']
    return pi_rt * 1000 + phone_off(pi_rt) - rt_minus_bt
# rig events, as analyze-rig.py finds them
w = open_wav(R + '.rig.wav'); sr = w.getframerate(); ch = w.getnchannels()
x = np.frombuffer(w.readframes(w.getnframes()), dtype='<i2').reshape(-1, ch).astype(np.float64) / 32768
left, light = x[:, 1], x[:, 2] - np.median(x[:, 2])
a = np.abs(light); thr = 0.4 * a.max(); ev = []; last = -10**9
for i in np.where(a > thr)[0]:
    if i - last > 0.25 * sr: ev.append(i)
    last = i
def edge(i):
    lo = max(0, i - int(0.005 * sr)); seg = light[lo:i + int(0.02 * sr)]; k = int(np.argmax(np.abs(seg))); s = np.sign(seg[k])
    return (lo + int(np.argmax(s * seg >= 0.5 * abs(seg[k])))) / sr, s
edges = [edge(i) for i in ev]; on = None; flashes = []
for (t0, a0), (t1, a1) in zip(edges, edges[1:]):
    if 0.4 < t1 - t0 < 0.6 and a0 != a1:
        on = on or a0
        if a0 == on: flashes.append(t0)
W = int(0.005 * sr)
z = left * np.exp(-2j * np.pi * 1000 * np.arange(len(left)) / sr); c = np.cumsum(np.concatenate([[0], z])); e = np.abs((c[W:] - c[:-W]) / W) * 2
beeps = []
if e.max() > 0.01:
    thr = 0.5 * e.max(); last = -10**9
    for i in np.where(e > thr)[0]:
        if i - last > 2 * sr:
            seg = e[max(0, i - W):i + int(0.1 * sr)]; j = max(0, i - W) + int(np.argmax(seg > seg.max() * 0.5)); beeps.append((j + W / 2) / sr)
        last = i
L = [rig_to_bt(f) for f in flashes]; B = [rig_to_bt(b) for b in beeps]
# trace side
marks = q("select ts,name from slice where name like 'rvfc|%' order by ts")
if marks: off = st.median([m.ts / 1e6 - float(m.name.split('|')[3]) for m in marks])   # trace ms - performance.now ms
else:   # Android 10 traces carry no blink.user_timing: tr.cjs saved the marks, placed by timeOrigin (agrees within 0.1 ms)
    trj = json.load(open(R + '.tr.json')); from types import SimpleNamespace as NS
    marks = [NS(name=n) for n in trj.get('marks', [])]; off = trj['timeOrigin'] - rt_minus_bt
E = {}
for m in marks: p = m.name.split('|'); E.setdefault(round(float(p[4]), 3), float(p[1]) + off)
def ar(i): return {r.key: (r.int_value if r.int_value is not None else r.string_value) for r in q(f"select key,int_value,string_value from args where arg_set_id={i}")}
sub = {}; ex_last = None
for ev_ in q("select ts,name,arg_set_id from slice where name in ('FrameExpectedDisplayTime','VideoFrameSubmitter::SubmitFrame') order by ts"):
    if ev_.name == 'FrameExpectedDisplayTime': ex_last = ar(ev_.arg_set_id).get('debug.frame_expected_display_time'); continue
    m = re.search(r'timestamp:(\d+)', ar(ev_.arg_set_id).get('debug.frame', '') or '')
    if m: sub.setdefault(int(m.group(1)), (ev_.ts / 1e6, ex_last / 1000 - mono_minus_bt if ex_last else None))
draws = [r.ts / 1e6 for r in q("select ts from slice where name='Display::DrawAndSwap' order by ts")]
dp = {r.t: r.p / 1e6 for r in q("select display_frame_token t, ts+dur p from actual_frame_timeline_slice where layer_name is null")}
# keyed by the END of SurfaceFlinger's work on Chrome's layer: the frame that takes the buffer is the first one still
# running when Chrome's draw lands. Keying by the start missed it whenever SF began its frame earlier than 4 ms before
# the draw, as the S25 does in its deeper (two refreshes later) mode, and picked the next frame, 33 ms late.
sfl = sorted(((r.ts + r.dur) / 1e6, dp.get(r.t)) for r in q("select ts, dur, display_frame_token t from actual_frame_timeline_slice where layer_name like '%com.android.chrome%'") if dp.get(r.t))
sft = [a for a, _ in sfl]
def nearest(lst, t, win=60): 
    if not lst: return None
    i = min(range(len(lst)), key=lambda k: abs(lst[k] - t)); return lst[i] if abs(lst[i] - t) < win * 1000 else None
print(f"{tag}: {len(flashes)} flashes, {len(beeps)} beeps; sync {s0['offset_ms']:.2f}->{s1['offset_ms']:.2f} ms, bound +-{(s0['bound_ms'][1]-s0['bound_ms'][0])/2:.1f}")
rows = []
for k in range(12):
    mt = FLASH0 + 4 * k; key = round(mt, 3); s = [(t, v) for t, v in sub.items() if abs(t / 1e6 - mt) < 0.002]
    if not s and not (not sub and E.get(key)): continue   # Android 10 traces have no SubmitFrame: the page's E alone
    ts_sub, ex = s[0][1] if s else (None, None); i = bisect.bisect_left(draws, ts_sub) if ts_sub else None
    d = draws[i] if i is not None and i < len(draws) else None
    j = bisect.bisect_left(sft, d) if d else None; sf = sfl[j][1] if j is not None and j < len(sfl) else None
    e_ = E.get(key); l = min(L, key=lambda t: abs(t - (sf or e_ or ex))) if L else None
    if l is None or abs(l - (sf or e_ or ex)) > 300: continue
    rows.append((mt, l - sf if sf else None, l - e_ if e_ else None, l - ex if ex else None))
    print(f"  flash {mt:5.1f}s  light-SFpresent {l - sf if sf else float('nan'):7.2f}  light-E {l - e_ if e_ else float('nan'):7.2f}  light-ChromeExpected {l - ex if ex else float('nan'):7.2f} ms")
def med(i): v = [r[i] for r in rows if r[i] is not None]; return f"{st.median(v):+.2f} (n={len(v)})" if v else 'n/a'
print(f"  MEDIAN light - SF present {med(1)}   light - rVFC E {med(2)}   light - Chrome internal {med(3)}")
bm = q("select name from slice where name like 'beep|%' order by ts")
if not bm and os.path.exists(R + '.tr.json'):   # Android 10: the page's own copy (tr.cjs)
    from types import SimpleNamespace as NS
    bm = [NS(name=n) for n in json.load(open(R + '.tr.json')).get('marks', []) if n.startswith('beep|')]
if bm and B:
    res = []
    for b in bm:
        p = b.name.split('|'); aim = float(p[1]) + off; got = min(B, key=lambda t: abs(t - aim))
        if abs(got - aim) < 300: res.append(got - aim); print(f"  beep for flash {float(p[6]):5.1f}s  heard - aimed {got - aim:7.2f} ms  (outputLatency {float(p[5]):.0f})")
    if res: print(f"  MEDIAN beep heard - aimed by getOutputTimestamp {st.median(res):+.2f} ms (n={len(res)})")
if not bm and B and L:   # native playback: the clip's own beep against the light of the same flash (negative = sound early)
    d = [b - min(L, key=lambda t: abs(t - b)) for b in B]; d = [v for v in d if abs(v) < 300]
    if d: print("  native per flash " + " ".join(f"{v:.0f}" for v in d)); print(f"  MEDIAN native beep - light {st.median(d):+.2f} ms (n={len(d)})")
