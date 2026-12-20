#!/usr/bin/env python3
"""Helpers for scripts/check-standards.sh. Run with python3 -I.

  dash-check.py segments <file.mpd>
      One line per Representation, tab separated:
        REP  period_id  rep_id  mimeType  codecs  init_path  seg1 seg2 ...
      Paths are relative to the manifest's folder. Handles SegmentTemplate on
      the AdaptationSet or the Representation, $RepresentationID$, $Number$
      (with %0Nd), $Time$, $Bandwidth$, a SegmentTimeline or a fixed
      @duration, and relative BaseURL chains. Absolute URLs are skipped.

  dash-check.py maxseg <file.mpd>
      Compares MPD@maxSegmentDuration with the longest S@d of every
      SegmentTimeline (ISO/IEC 23009-1 5.3.9.6.1: no @d may exceed it).
      Prints one summary.tsv verdict and message, tab separated.

  dash-check.py dashif <report.json> <exit code> <mpd> <stderr file>
      Turns a DASH-IF Conformance `app:analyze-manifest` JSON report into
      summary.tsv rows (verdict, file, message), one per check that did not
      pass, and a count of those that did.

Verdicts: PASS, FAIL, KNOWN (a departure this project already knows about,
with the upstream report that tracks it), WARN, SKIP, INFO.
"""
import json
import posixpath
import re
import sys
import xml.etree.ElementTree as ET

NS = '{urn:mpeg:dash:schema:mpd:2011}'

# Departures that are known and tracked upstream. A check whose text matches
# is reported as KNOWN with the reference, so a run fails only on news.
KNOWN = [
    (r'd attribute of a SegmentTimeline shall not exceed the value give by the MPD maxSegmentDuration',
     'ffmpeg writes the target segment duration, not the longest segment; FFmpeg pull request 26253'),
    (r'6\.2\.5\.2',
     'asked for because ffmpeg declares bitstreamSwitching="true"; FFmpeg issue 27019, fix in pull request 27036'),
]


def known(text):
    for pat, ref in KNOWN:
        if re.search(pat, text):
            return ref
    return None


def base(el, cur):
    b = el.find(NS + 'BaseURL')
    if b is None or not (b.text or '').strip():
        return cur
    t = b.text.strip()
    if re.match(r'^[a-z]+://', t):
        return None
    return posixpath.join(cur, t) if cur else t


def fill(tpl, rep_id, bw, number=None, time=None):
    def sub(m):
        name, fmt = m.group(1), m.group(2)
        val = {'RepresentationID': rep_id, 'Bandwidth': bw, 'Number': number, 'Time': time}.get(name)
        if val is None:
            return m.group(0)
        if fmt:
            return ('%' + fmt[1:]) % int(val)
        return str(val)
    return re.sub(r'\$(RepresentationID|Number|Time|Bandwidth)(%0\d+d)?\$', sub, tpl).replace('$$', '$')


def iso_dur(s):
    m = re.match(r'^-?P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:([\d.]+)S)?)?$', s or '')
    if not m:
        return None
    d, h, mi, se = m.groups()
    return int(d or 0) * 86400 + int(h or 0) * 3600 + int(mi or 0) * 60 + float(se or 0)


def templates(root):
    """Yield (period, aset, rep, template, timeline) for every Representation."""
    for period in root.findall(NS + 'Period'):
        for aset in period.findall(NS + 'AdaptationSet'):
            atpl = aset.find(NS + 'SegmentTemplate')
            for rep in aset.findall(NS + 'Representation'):
                tpl = rep.find(NS + 'SegmentTemplate')
                if tpl is None:
                    tpl = atpl
                if tpl is None:
                    continue
                tl = tpl.find(NS + 'SegmentTimeline')
                if tl is None and atpl is not None and tpl is not atpl:
                    tl = atpl.find(NS + 'SegmentTimeline')
                yield period, aset, rep, tpl, tl


def segments(path):
    root = ET.parse(path).getroot()
    mb = base(root, '')
    mpd_dur = iso_dur(root.get('mediaPresentationDuration'))
    for period, aset, rep, tpl, tl in templates(root):
        pb = base(period, mb) if mb is not None else None
        ab = base(aset, pb) if pb is not None else None
        rb = base(rep, ab) if ab is not None else None
        if rb is None:
            continue
        pdur = iso_dur(period.get('duration')) or mpd_dur
        rid, bw = rep.get('id'), rep.get('bandwidth')
        mime = rep.get('mimeType') or aset.get('mimeType') or ''
        codecs = rep.get('codecs') or aset.get('codecs') or ''
        init, media = tpl.get('initialization'), tpl.get('media')
        start = int(tpl.get('startNumber', '1'))
        segs = []
        if tl is not None:
            n, t = start, 0
            for s in tl.findall(NS + 'S'):
                if s.get('t') is not None:
                    t = int(s.get('t'))
                d = int(s.get('d'))
                for _ in range(int(s.get('r', '0')) + 1):
                    segs.append(fill(media, rid, bw, n, t))
                    n += 1
                    t += d
        elif tpl.get('duration') and pdur:
            ts = int(tpl.get('timescale', '1'))
            count = int(-(-pdur * ts // int(tpl.get('duration'))))
            segs = [fill(media, rid, bw, start + i) for i in range(count)]
        ip = posixpath.join(rb, fill(init, rid, bw)) if init else ''
        sp = [posixpath.join(rb, s) for s in segs]
        print('\t'.join(['REP', period.get('id', ''), rid or '', mime, codecs, ip, ' '.join(sp)]))


def maxseg(path):
    root = ET.parse(path).getroot()
    declared = iso_dur(root.get('maxSegmentDuration'))
    longest, where = 0.0, ''
    for period, aset, rep, tpl, tl in templates(root):
        if tl is None:
            continue
        ts = int(tpl.get('timescale', '1'))
        for s in tl.findall(NS + 'S'):
            d = int(s.get('d')) / ts
            if d > longest:
                longest = d
                where = 'Representation %s, S@d %s/%d' % (rep.get('id'), s.get('d'), ts)
    if declared is None:
        print('SKIP\tno MPD@maxSegmentDuration')
    elif not longest:
        print('SKIP\tno SegmentTimeline to compare with')
    elif longest > declared + 1e-9:
        msg = 'maxSegmentDuration %s (%.6g s) is shorter than the longest segment, %.6g s (%s)' % (
            root.get('maxSegmentDuration'), declared, longest, where)
        print('KNOWN\t%s; %s' % (msg, KNOWN[0][1]))
    else:
        print('PASS\tmaxSegmentDuration %s covers the longest segment, %.6g s' % (root.get('maxSegmentDuration'), longest))


def dashif(path, rc, mpd, errf):
    def clean(s):
        return re.sub(r'\s+', ' ', s.replace('\t', ' ')).strip()[:600]

    try:
        with open(path) as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        err = ''
        for f in (path, errf):
            try:
                err += open(f, errors='replace').read()
            except OSError:
                pass
        lines = [l.strip() for l in err.splitlines() if l.strip()]
        print('FAIL\t%s\t%s' % (mpd, clean('the validator wrote no report (exit %s): ' % rc + ' | '.join(lines[:6]))))
        return
    counts = {'PASS': 0, 'SKIP': 0}
    rows = []

    def walk(o, p):
        if not isinstance(o, dict):
            return
        if 'checks' in o:
            for check, v in o['checks'].items():
                st = v.get('state', '?')
                if st in counts:
                    counts[st] += 1
                    continue
                msgs = [m for m in v.get('messages', []) if not m.startswith('✓')]
                text = '%s: %s -> %s' % (' / '.join(p), check.strip(), ' ; '.join(msgs))
                ref = known(text)
                rows.append(('KNOWN' if ref else st, text + ('; ' + ref if ref else '')))
            return
        for k, v in o.items():
            walk(v, p + [k])

    walk(data, [])
    for verdict, text in rows:
        print('%s\t%s\t%s' % (verdict, mpd, clean(text)))
    print('INFO\t%s\t%d checks passed, %d skipped, %d did not pass' % (mpd, counts['PASS'], counts['SKIP'], len(rows)))


if __name__ == '__main__':
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == 'segments':
        segments(*args)
    elif cmd == 'maxseg':
        maxseg(*args)
    elif cmd == 'dashif':
        dashif(*args)
    else:
        sys.exit('unknown command ' + cmd)
