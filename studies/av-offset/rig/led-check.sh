#!/bin/bash
# The rig's own delay: how long after the electrical edge the photodiode sees the light.
# Blinks the LED on the Pi's GPIO17 (header pin 11) 20 times and records inputs 3 (photodiode)
# and 4 (the same pin, as the electrical reference) on the Maya44, then times each edge at half
# its height. Run it before and after a phone run, with the photodiode on the LED, under its cloth.
# usage: rig/led-check.sh <tag> [pi-host]      (appends one row to rig-results.tsv; the LED blinks for 20 s)
set -e
TAG=${1:?usage: led-check.sh <tag> [pi-host]}; PI=${2:-pi-hole}
OUT=$(ssh "$PI" 'cd /tmp; pinctrl set 17 op dh; sleep 1
(sleep 1; for i in $(seq 20); do pinctrl set 17 op dl; sleep 0.4; pinctrl set 17 op dh; sleep 0.4; done) &
arecord -q -D hw:3,0 -f S16_LE -r 48000 -c 4 -d 19 led.wav; wait
python3 - <<PY
import wave, numpy as np
w = wave.open("led.wav"); a = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").reshape(-1, 4) / 32768
def edges(x):
    d = np.where(abs(x) > 0.3 * abs(x).max())[0]
    return np.array([s[0] for s in np.split(d, np.where(np.diff(d) > 12000)[0] + 1)])
def half(x, o):
    s = abs(x[o - 96:o + 480]); return o - 96 + np.argmax(s >= 0.5 * s.max())
o3, o4 = edges(a[:, 2]), edges(a[:, 3])
if len(o3) != len(o4) or len(o3) != 40:
    print("FAIL edges photodiode=%d reference=%d (want 40); is the photodiode on the LED, under its cloth?" % (len(o3), len(o4)))
else:
    d = np.array([(half(a[:, 2], p) - half(a[:, 3], q)) / 48 for p, q in zip(o3, o4)])
    print("edges=40\tlight_after_electrical_ms mean=%.2f sd=%.2f min=%.2f max=%.2f photodiode_peak=%.2f" % (d.mean(), d.std(), d.min(), d.max(), abs(a[:, 2]).max()))
PY')
echo "$OUT"
case "$OUT" in FAIL*) exit 1;; esac
printf '%s\t-\tLED check\t-\t%s\t-\t-\n' "$TAG" "$OUT" >> "$(dirname "$0")/../rig-results.tsv"
