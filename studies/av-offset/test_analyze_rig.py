#!/usr/bin/env python3
"""Does analyze-rig.py recover a known offset? Synthetic rig recordings with flashes and beeps at exact sample
positions go through the real analyser, and its offsets are compared with the ones written in.

The light channel is a 0.5 s light step every 4 s through what the rig puts in its way: a first-order rise of 0.5 ms
(the photodiode module; 10-90 % in about 1.1 ms, as measured on the soldered rig) and the sound card's AC coupling
(a first-order high-pass at 5 Hz), so it arrives as the spike the analyser expects. The flash's true time is where
the light reaches half its final level. The beep is a 1 kHz tone switched on at an exact sample, at two phases.
Each case must come back within 0.15 ms (measured on 2026-12-12: +0.06 to +0.08 ms, three samples or less; the
analyser before that day read every beep 2.5 ms early and fails here).

Run:  python3 test_analyze_rig.py      (needs numpy; writes and removes runs/_synth-*.rig.wav)"""
import os, subprocess, sys, wave
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__)); SR = 48000

def synth(path, offset_ms, phase, seconds=42.0):
    n = int(seconds * SR); t = np.arange(n) / SR
    light = np.zeros(n); left = np.zeros(n)
    true_flash = []
    for k in range(10):
        f0 = 2.7 + 4 * k                                     # light switches on here
        on = (t >= f0) & (t < f0 + 0.5); light[on] = 1.0
        b0 = f0 + offset_ms / 1000 + 0.5e-3 * np.log(2)      # beep onset relative to the light's half-rise time
        i = int(round(b0 * SR)); m = int(0.5 * SR)
        left[i:i + m] = 0.5 * np.sin(2 * np.pi * 1000 * np.arange(m) / SR + phase)
        true_flash.append(f0 + 0.5e-3 * np.log(2))           # first-order rise (tau 0.5 ms) is at half height here
    # photodiode rise: one-pole low-pass, tau 0.5 ms
    a = np.exp(-1 / (SR * 0.5e-3)); y = np.zeros(n); acc = 0.0
    for j in range(n):
        acc = a * acc + (1 - a) * light[j]; y[j] = acc
    # AC coupling: one-pole high-pass at 5 Hz
    rc = 1 / (2 * np.pi * 5); al = rc / (rc + 1 / SR); hp = np.zeros(n); prev_x = 0.0; prev_y = 0.0
    for j in range(n):
        prev_y = al * (prev_y + y[j] - prev_x); prev_x = y[j]; hp[j] = prev_y
    x = np.stack([left, left, 0.6 * hp, np.zeros(n)], axis=1)
    x += np.random.default_rng(1).normal(0, 3e-4, x.shape)   # a little noise, as in a real recording
    pcm = np.clip(x * 32767, -32768, 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(4); w.setsampwidth(2); w.setframerate(SR); w.writeframes(pcm.tobytes())

def main():
    fails = 0
    os.makedirs(os.path.join(HERE, 'runs'), exist_ok=True)
    for off in (-60.0, 0.0, 40.0):
        for ph, phn in ((0.0, '0'), (np.pi / 2, '90')):
            tag = f'_synth-{int(off)}-{phn}'
            path = os.path.join(HERE, 'runs', tag + '.rig.wav')
            synth(path, off, ph)
            try:
                subprocess.run([sys.executable, 'analyze-rig.py', tag], cwd=HERE, check=True, capture_output=True, text=True)
                got = np.loadtxt(os.path.join(HERE, 'runs', tag + '.pairs.tsv'), skiprows=1, usecols=5, delimiter='\t')
            finally:
                for ext in ('.rig.wav', '.pairs.tsv'):
                    p = os.path.join(HERE, 'runs', tag + ext)
                    if os.path.exists(p): os.remove(p)
            err = got - off
            ok = len(got) == 10 and np.max(np.abs(err)) <= 0.15
            fails += not ok
            print(f'{"ok  " if ok else "FAIL"} offset {off:+6.1f} ms phase {phn:>2}: pairs {len(got)}, '
                  f'error mean {err.mean():+.3f} ms, worst {np.max(np.abs(err)):.3f} ms')
    print('PASS' if not fails else f'{fails} case(s) FAILED'); sys.exit(1 if fails else 0)

main()
