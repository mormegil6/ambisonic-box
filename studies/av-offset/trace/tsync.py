#!/usr/bin/env python3
# Clock offset between the Pi and an Android phone over adb (2026-12-15): one persistent adb shell, N exchanges of
# 'echo $EPOCHREALTIME' (the phone's CLOCK_REALTIME, us); for each, the Pi's CLOCK_REALTIME just before the write (t0)
# and just after the answer (t1). The exchanges with the shortest round trips bound the offset most tightly:
# phone - pi lies within [phone - t1, phone - t0]. Prints JSON: offset_ms (phone minus Pi, midpoint over the fastest
# tenth), the bound from the single fastest exchange, rtt stats. usage: tsync.py <serial | ssh:HOST> [N=300]
# ssh:HOST times this machine against HOST's clock instead (bash's $EPOCHREALTIME), for a chain Mac-Pi-phone.
import subprocess, sys, time, json, statistics as st
ser = sys.argv[1]; N = int(sys.argv[2]) if len(sys.argv) > 2 else 300
p = subprocess.Popen(['ssh', ser[4:], 'bash'] if ser.startswith('ssh:') else ['adb', '-s', ser, 'shell'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
def ask():
    t0 = time.clock_gettime(time.CLOCK_REALTIME); p.stdin.write(b'echo $EPOCHREALTIME\n')
    line = p.stdout.readline(); t1 = time.clock_gettime(time.CLOCK_REALTIME)
    return t0, float(line.strip()), t1
for _ in range(5): ask()   # warm up
r = []
for _ in range(N): r.append(ask()); time.sleep(0.005)
p.stdin.write(b'exit\n'); p.wait(timeout=5)
r.sort(key=lambda x: x[2] - x[0]); k = max(3, N // 10); best = r[:k]
lo = max(ph - t1 for t0, ph, t1 in best) * 1000; hi = min(ph - t0 for t0, ph, t1 in best) * 1000
mid = st.median([(ph - (t0 + t1) / 2) * 1000 for t0, ph, t1 in best])
rtt = [(t1 - t0) * 1000 for t0, ph, t1 in r]
print(json.dumps({'serial': ser, 'at_pi_realtime': time.clock_gettime(time.CLOCK_REALTIME), 'offset_ms': round(mid, 3),
                  'bound_ms': [round(lo, 3), round(hi, 3)], 'rtt_min_ms': round(min(rtt), 2), 'rtt_med_ms': round(st.median(rtt), 2), 'n': N}))
