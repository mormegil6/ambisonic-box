#!/usr/bin/env python3
"""Draw current-offsets.png and current-offsets.svg from rig-results.tsv: the figure in RESULTS.md, one line per screen
with the newest player measured on it (360° picture and flat) and the browser's own playback of a plain MP4.
usage: python3 plot-current.py        (needs matplotlib)
Each dot is the mean of one run of ten flash/beep pairs. Positive means the sound is late. The runs of each row are
picked by their tags; the row's label names the player build they measured."""
import os, re
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.lines import Line2D

here = os.path.dirname(os.path.abspath(__file__))
# label, then a tag pattern per kind: '360' and 'flat' are this player, 'own' the browser's own playback
ROWS = [
    ('Zenfone 9, jack, 120 Hz, Chrome 158 (v1.6.3)', r'(zfv-V-r\d+|zfm-A-\d+)-v163-360$', r'(zfv-V-r\d+|zfm-A-\d+)-v163-flat$', r'zfm-A-\d+-native$'),
    ('Zenfone 9, jack, 60 Hz, Chrome 158 (v1.6.3)', r'zfm-B-\d+-v163-360$', r'zfm-B-\d+-v163-flat$', r'zfm-B-\d+-native$'),
    ('OnePlus 5T, jack, 60 Hz, Chrome 159 (test build)', r'opn-real-360-\d+$', r'opn-real-flat-\d+$', r'op5t-native-\d+$'),
    ('Galaxy S25, USB-C adapter, Chrome 159 (test build)', r's25[ce]-real-360-\d+$', r's25[ce]-real-flat-\d+$', r's25-native-\d+$'),
    ('iPhone XS, Safari 18.7 (v1.6.1)', r'(iosc|iosn2)-dep-360-\d+$', r'(iosc|iosn2)-dep-flat-\d+$', r'iosb-native-\d+$'),
    ('MacBook Pro, Chrome 159 (test build)', r'mac2-chrome-rea[l2]-360-\d+$', r'mac2-chrome-rea[l2]-flat-\d+$', r'mn\d-chrome$'),
    ('MacBook Pro, Safari 27.2 (test build)', r'mac2-safari-real-360-\d+$', r'mac2-safari-real-flat-\d+$', r'mn\d-safari$'),
    ('ASUS monitor, Chrome 157 (v1.3.14)', r'as-player-chrome2?$', None, r'as-native-chrome$'),
    ('ASUS monitor, Safari 27.2 (v1.3.14)', r'as-player-safari2$', None, r'as-native-safari$'),
]
KINDS = [('360', 'this player, 360° picture'), ('flat', 'this player, picture shown flat'), ('own', "browser's own playback of a plain MP4")]
YOFF = {'360': 0.2, 'flat': 0.0, 'own': -0.2}
XMIN, XMAX = -90, 60

def runs():
    out = {}
    for line in open(os.path.join(here, 'rig-results.tsv')):
        f = line.rstrip('\n').split('\t')
        m = re.search(r'offset_ms mean=([-+]?[\d.]+)', line)
        if f[0] != 'tag' and m and 'NO SOUND' not in line:
            out[f[0]] = float(m.group(1))
    return out

def main():
    r = runs()
    surface, ink, ink2, grid = '#fcfcfb', '#0b0b0b', '#52514e', '#e3e2de'
    style = {'360': ('#2a78d6', 'o'), 'flat': ('#2a78d6', 'D'), 'own': ('#52514e', 's')}
    fig, ax = plt.subplots(figsize=(7.6, 5.0), facecolor=surface)
    ax.set_facecolor(surface)
    n = len(ROWS); count = 0
    for i, row in enumerate(ROWS):
        y0 = n - 1 - i
        for (kind, _), pat in zip(KINDS, row[1:]):
            if not pat:
                continue
            c, mk = style[kind]; hollow = kind == 'flat'
            off = []
            for tag, v in sorted(r.items()):
                if not re.fullmatch(pat, tag):
                    continue
                count += 1
                if v > XMAX:   # off the scale to the right: one arrow at the edge, with the values
                    off.append(v)
                    continue
                ax.plot(v, y0 + YOFF[kind], marker=mk, ms=5.5 if hollow else 6, color=surface if hollow else c,
                        mec=c if hollow else surface, mew=1.3 if hollow else 0.9, ls='none', alpha=0.9, zorder=3)
            if off:
                ax.plot(XMAX - 1.5, y0 + YOFF[kind], marker='>', ms=6.5, color=c, ls='none', zorder=3)
                ax.text(XMAX - 4, y0 + YOFF[kind], ', '.join(f'{v:+.0f}' for v in sorted(off)), fontsize=6.5, color=ink2, ha='right', va='center')
    for y in (n - 2.5, n - 3.5, n - 4.5, n - 5.5, n - 7.5):   # between the screens
        ax.axhline(y, color=grid, lw=0.9, zorder=1)
    ax.set_xlim(XMIN, XMAX)
    ax.set_xticks(range(XMIN, XMAX + 1, 10))
    ax.axvline(0, color=ink2, lw=0.9, zorder=1)
    ax.axvline(-45, color=ink2, lw=0.8, ls=(0, (3, 3)), zorder=1)
    ax.text(-44, n - 0.45, 'BT.1359: detectable, sound first', fontsize=6.8, color=ink2, va='bottom', ha='left')
    ax.set_ylim(-0.6, n - 0.2)
    ax.set_yticks(range(n))
    ax.set_yticklabels([row[0] for row in reversed(ROWS)], fontsize=7.5, color=ink2)
    ax.grid(axis='x', color=grid, lw=0.7)
    ax.set_axisbelow(True)
    ax.tick_params(length=0, colors=ink2, labelsize=7.5)
    for sp in ax.spines.values():
        sp.set_visible(False)
    ax.set_xlabel('sound minus picture at the screen, ms (negative: the sound comes first)', fontsize=7.5, color=ink2)
    handles = [Line2D([], [], marker=style[k][1], ls='none', ms=6, color=surface if k == 'flat' else style[k][0],
                      mec=style[k][0] if k == 'flat' else surface, mew=1.3 if k == 'flat' else 0.9, label=l) for k, l in KINDS]
    fig.legend(handles=handles, ncol=3, loc='upper left', frameon=False, fontsize=7.5, labelcolor=ink, handlelength=1.0,
               handletextpad=0.3, columnspacing=1.2, borderaxespad=0, borderpad=0, bbox_to_anchor=(0.01, 0.925))
    fig.suptitle('Sound against picture at the screen, newest player measured on each', x=0.01, y=0.995, ha='left', va='top', fontsize=10, color=ink)
    fig.subplots_adjust(left=0.40, right=0.99, top=0.84, bottom=0.1)
    for ext in ('png', 'svg'):
        fig.savefig(os.path.join(here, 'current-offsets.' + ext), dpi=150, facecolor=surface)
    print('wrote current-offsets.png and current-offsets.svg,', count, 'runs')

main()
