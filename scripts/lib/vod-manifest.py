#!/usr/bin/env python3
"""Finish the manifest GPAC writes for an on-demand clip.

  vod-manifest.py <file.mpd>      run by scripts/package-vod-dash.sh

Two attributes GPAC has no option for, or gets wrong for this use:

Representation@bandwidth. GPAC writes the average rate of the input. The
standard asks for more (ISO/IEC 23009-1:2019 5.3.5.4): delivered at
@bandwidth, starting at any segment, every frame has to arrive within
@minBufferTime of its time. With the average, a clip whose first seconds are
the heaviest needs many times that buffer, and the player picks a quality the
connection cannot carry. Here it is worked out from the segments themselves:
the lowest rate at which each segment is complete @minBufferTime after its
start, whichever segment the delivery began at.

AdaptationSet@selectionPriority, when the clip has both an AV1 and another
video set. dash.js starts on the set with the highest value and counts a
missing one as 1; with both at 1 it picked H.264 over AV1, and every device
that plays AV1 lost the 8K rungs. AV1 gets 2 and the others 1. A device that
cannot decode AV1 drops that set before the priority is looked at.

Exits with an error, leaving the file as it was, when a segment is missing or
an attribute could not be written everywhere it belongs.
"""
import importlib
import math
import os
import re
import sys
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
dash = importlib.import_module('dash-check')


def main(path):
    with open(path, encoding='utf-8') as fh:
        text = fh.read()
    root = ET.fromstring(text)
    mbt = dash.iso_dur(root.get('minBufferTime'))
    if not mbt:
        sys.exit('ERROR: %s has no minBufferTime' % path)

    rates = {}
    reps = list(root.iter(dash.NS + 'Representation'))
    for _period, _aset, rep, _base, _tpl, segs in dash.timed_segments(root):
        rid = rep.get('id')
        if rid in rates:
            sys.exit('ERROR: two Representations with the id %s' % rid)
        sizes = []
        for start, _dur, name in segs:
            f = os.path.join(os.path.dirname(path), name)
            if not os.path.isfile(f):
                sys.exit('ERROR: the manifest names %s, which is not there' % name)
            sizes.append((start, os.path.getsize(f) * 8))
        if sizes:
            rates[rid] = math.ceil(dash.needed_rate(sizes, mbt))
    if not rates or len(rates) != len(reps):
        sys.exit('ERROR: worked out @bandwidth for %d of %d Representations' % (len(rates), len(reps)))

    written = 0
    for rid, rate in rates.items():
        pat = r'(<Representation\b(?=[^>]*\sid="%s")[^>]*\sbandwidth=")\d+(")' % re.escape(rid)
        text, n = re.subn(pat, r'\g<1>%d\g<2>' % rate, text)
        written += n
    if written != len(reps):
        sys.exit('ERROR: wrote @bandwidth on %d of %d Representations' % (written, len(reps)))

    # The codecs are on the Representation, so each set is judged by its own.
    video = []
    for aset in root.iter(dash.NS + 'AdaptationSet'):
        rs = aset.findall(dash.NS + 'Representation')
        mimes = [aset.get('mimeType') or ''] + [r.get('mimeType') or '' for r in rs]
        if aset.get('contentType') == 'video' or any(m.startswith('video/') for m in mimes):
            codecs = [aset.get('codecs') or ''] + [r.get('codecs') or '' for r in rs]
            video.append((aset.get('id'), any(c.startswith('av01') for c in codecs)))
    if len(video) > 1:
        for aid, av1 in video:
            pat = r'<AdaptationSet\b(?=[^>]*\sid="%s")(?![^>]*selectionPriority)' % re.escape(aid or '')
            text, n = re.subn(pat, '<AdaptationSet selectionPriority="%d"' % (2 if av1 else 1), text)
            if n != 1:
                sys.exit('ERROR: could not write selectionPriority on AdaptationSet %s' % aid)

    with open(path + '.new', 'w', encoding='utf-8') as fh:
        fh.write(text)
    os.replace(path + '.new', path)
    print('  @bandwidth written on %d Representations, selectionPriority on %d video sets'
          % (written, len(video) if len(video) > 1 else 0))


if __name__ == '__main__':
    main(sys.argv[1])
