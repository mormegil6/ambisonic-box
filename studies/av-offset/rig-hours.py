#!/usr/bin/env python3
"""How much the photodiode rig has measured: recorded time and runs per device, from the recordings in runs/
(<tag>.rig.wav; not committed, so the count covers the recordings on this machine).
usage: python3 rig-hours.py      (standard library only)
A run's device is read from its tag's leading letters; a tag that matches none is counted as 'other' and listed,
so a new prefix shows up instead of disappearing into a device."""
import glob, os, re, wave
from collections import defaultdict

here = os.path.dirname(os.path.abspath(__file__))
DEVICES = [   # (tag prefix pattern, device), first match wins
    (r'op', 'OnePlus 5T'),
    (r'zf', 'Zenfone 9'),
    (r's25|s\d|a\d', 'Galaxy S25'),
    (r'ios', 'iPhone'),
    (r'mac|m\d|mn\d|md\d', 'MacBook Pro'),
    (r'as-', 'ASUS VA24EQSB monitor'),
    (r'dg|led|skew|ec', 'rig checks'),
]
sec, runs, other = defaultdict(float), defaultdict(int), []
for f in glob.glob(os.path.join(here, 'runs', '*.rig.wav')):
    tag = os.path.basename(f)[:-len('.rig.wav')]
    try:
        with wave.open(f) as w: d = w.getnframes() / w.getframerate()
    except (wave.Error, EOFError):
        continue
    dev = next((name for p, name in DEVICES if re.match(p, tag)), None)
    if dev is None: dev = 'other'; other.append(tag)
    sec[dev] += d; runs[dev] += 1
fmt = lambda s: f'{s / 3600:.1f} h' if s >= 3600 else f'{s / 60:.0f} min'
print('| device | recorded | runs |\n|---|---|---|')
for dev in sorted(sec, key=lambda k: -sec[k]): print(f'| {dev} | {fmt(sec[dev])} | {runs[dev]} |')
print(f'| all | {fmt(sum(sec.values()))} | {sum(runs.values())} |')
if other: print('other:', ' '.join(sorted(other)))
