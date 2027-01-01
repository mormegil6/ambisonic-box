#!/usr/bin/env python3
"""How much the photodiode rig has measured: recorded time and runs per device, from the recordings in runs/
(<tag>.rig.wav or .rig.flac; not committed, so the count covers the recordings on this machine).
usage: python3 rig-hours.py [folder ...]      (standard library only)
Folders given are counted too, for recordings that stayed on the Pi (<tag>.wav or .flac); a tag already in runs/ is
counted once, and the sweeps that find the sensor's place are left out.
A run's device is read from its tag's leading letters; a tag that matches none is counted as 'other' and listed,
so a new prefix shows up instead of disappearing into a device."""
import glob, os, re, sys, wave
from collections import defaultdict
from wavread import seconds

here = os.path.dirname(os.path.abspath(__file__))
DEVICES = [   # (tag prefix pattern, device), first match wins
    (r'absasus|a[sm]010\d|ffa0101|fa0101|p[lm]a$', 'ASUS VA24EQSB monitor'),
    (r'[tmnpsv]0101-(safari|chrome)|abs(1|2|60|usb)|f0101|ffbi|absff|p[lm](1|60)$', 'MacBook Pro'),
    (r'op|ptop', 'OnePlus 5T'),
    (r'zf|zabs|rf9[12]', 'Zenfone 9'),
    (r's25|s\d|a\d', 'Galaxy S25'),
    (r'io[sr]', 'iPhone'),
    (r'mac|m\d|mn\d|md\d', 'MacBook Pro'),
    (r'as-', 'ASUS VA24EQSB monitor'),
    (r'dg|led|skew|ec', 'rig checks'),
]
sec, runs, other = defaultdict(float), defaultdict(int), []
tags = {}
for folder, end in [(os.path.join(here, 'runs'), '.rig')] + [(f, '') for f in sys.argv[1:]]:
    for f in glob.glob(os.path.join(folder, '*' + end + '.*')):
        m = re.fullmatch(r'(.+?)(\.rig)?\.(wav|flac)', os.path.basename(f))
        if m and not re.search(r'-(rows|cols)2?$', m[1]): tags.setdefault(m[1], f)
for tag in sorted(tags):
    try:
        d = seconds(tags[tag])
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
