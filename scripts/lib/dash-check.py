#!/usr/bin/env python3
"""Helpers for scripts/check-standards.sh. Run with python3 -I.

  dash-check.py segments <file.mpd>
      One line per Representation, tab separated:
        REP  period_id  rep_id  mimeType  codecs  init_path  seg1 seg2 ...
      A missing period_id or rep_id is written as -.
      Paths are relative to the manifest's folder. Handles SegmentTemplate on
      the AdaptationSet or the Representation, $RepresentationID$, $Number$
      (with %0Nd), $Time$, $Bandwidth$, a SegmentTimeline or a fixed
      @duration, and relative BaseURL chains. Absolute URLs are skipped.

  dash-check.py maxseg <file.mpd>
      Compares MPD@maxSegmentDuration with the longest S@d of every
      SegmentTimeline (ISO/IEC 23009-1 5.3.9.6.1: no @d may exceed it).
      Prints one summary.tsv verdict and message, tab separated.

  dash-check.py lang <file.mpd>
      DASH-IF IOP 4.3 3.2.4: every audio Adaptation Set carries @lang. One
      summary.tsv verdict and message per Adaptation Set, tab separated.

  dash-check.py brands <label> <segment> ...
      ISO/IEC 23009-1:2019 6.3.4.4: a Media Segment that names 'msix' among
      the brands of its styp (or ftyp) is an Indexed Media Segment and must
      contain a 'sidx' box. Reads the top-level boxes of each segment and
      prints one verdict and message for the lot.

  dash-check.py dashif <report.json> <exit code> <mpd> <stderr file>
      Turns a DASH-IF Conformance `app:analyze-manifest` JSON report into
      summary.tsv rows (verdict, file, message), one per check that did not
      pass, and a count of those that did.

Verdicts: PASS, FAIL, KNOWN (a departure this project already knows about,
with the upstream report that tracks it), WARN, SKIP, INFO.
"""
import json
import math
import posixpath
import re
import sys
import xml.etree.ElementTree as ET

NS = '{urn:mpeg:dash:schema:mpd:2011}'

# Departures that are known and tracked upstream. A check whose text matches
# is reported as KNOWN with the reference, so a run fails only on news.
KNOWN = []          # (pattern, reference); none since v1.7.5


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
            ts = int(tpl.get('timescale', '1'))
            entries = tl.findall(NS + 'S')
            for i, s in enumerate(entries):
                if s.get('t') is not None:
                    t = int(s.get('t'))
                d = int(s.get('d'))
                count = int(s.get('r', '0')) + 1
                if count <= 0:
                    # a negative @r repeats until the next S@t or the end of
                    # the Period (ISO/IEC 23009-1 5.3.9.6); in an open Period
                    # the manifest alone does not say how many segments exist,
                    # so one is listed
                    nxt = entries[i + 1].get('t') if i + 1 < len(entries) else None
                    end = int(nxt) if nxt is not None else (
                        pdur * ts + int(tpl.get('presentationTimeOffset', '0')) if pdur else None)
                    count = max(1, math.ceil((end - t) / d - 1e-6)) if end is not None else 1
                for _ in range(count):
                    segs.append(fill(media, rid, bw, n, t))
                    n += 1
                    t += d
        elif tpl.get('duration') and pdur:
            ts = int(tpl.get('timescale', '1'))
            count = int(-(-pdur * ts // int(tpl.get('duration'))))
            segs = [fill(media, rid, bw, start + i) for i in range(count)]
        ip = posixpath.join(rb, fill(init, rid, bw)) if init else ''
        sp = [posixpath.join(rb, s) for s in segs]
        # '-' for a missing Period or Representation id: the shell reads these
        # lines with IFS=tab, and tab is whitespace to read, so an empty field
        # would vanish and shift every later one (GPAC writes a Period without @id)
        print('\t'.join(['REP', period.get('id') or '-', rid or '-', mime, codecs, ip, ' '.join(sp)]))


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
        print('FAIL\t' + msg)
    else:
        print('PASS\tmaxSegmentDuration %s covers the longest segment, %.6g s' % (root.get('maxSegmentDuration'), longest))


def lang(path):
    root = ET.parse(path).getroot()
    n = 0
    for pi, period in enumerate(root.findall(NS + 'Period')):
        for ai, aset in enumerate(period.findall(NS + 'AdaptationSet')):
            reps = aset.findall(NS + 'Representation')
            kinds = [aset.get('contentType') or '', aset.get('mimeType') or ''] + \
                [r.get('mimeType') or '' for r in reps]
            if not any(k == 'audio' or k.startswith('audio/') for k in kinds):
                continue
            n += 1
            where = 'Period %s, AdaptationSet %s' % (period.get('id', pi), aset.get('id', ai))
            if (aset.get('lang') or '').strip():
                print('PASS\t%s: lang="%s"' % (where, aset.get('lang')))
            else:
                print('FAIL\t%s: audio Adaptation Set without @lang (DASH-IF IOP 4.3 3.2.4; '
                      'zxx is the ISO 639-2 code for no linguistic content)' % where)
    if not n:
        print('SKIP\tno audio Adaptation Set')


def top_boxes(path):
    """[(type, payload_start, end)] of the top-level boxes of a file."""
    with open(path, 'rb') as fh:
        b = fh.read()
    out, i = [], 0
    while i + 8 <= len(b):
        size = int.from_bytes(b[i:i + 4], 'big')
        typ = b[i + 4:i + 8].decode('latin-1')
        head = 8
        if size == 1:
            size, head = int.from_bytes(b[i + 8:i + 16], 'big'), 16
        elif size == 0:
            size = len(b) - i
        if size < head:
            break
        out.append((typ, b[i + head:i + size]))
        i += size
    return out


def brands(label, *paths):
    claims, bad = 0, []
    for p in paths:
        boxes = top_boxes(p)
        names = set()
        for typ, body in boxes:
            if typ in ('styp', 'ftyp') and len(body) >= 8:
                names.add(body[0:4].decode('latin-1'))
                names.update(body[j:j + 4].decode('latin-1') for j in range(8, len(body) - 3, 4))
        if 'msix' not in names:
            continue
        claims += 1
        if not any(typ == 'sidx' for typ, _ in boxes):
            bad.append(posixpath.basename(p))
    if bad:
        print('FAIL\t%d of %d segments claim the msix brand without a sidx box (ISO/IEC 23009-1:2019 6.3.4.4): %s'
              % (len(bad), len(paths), ' '.join(bad[:4])))
    elif claims:
        print('PASS\t%d of %d segments claim msix, each with a sidx box' % (claims, len(paths)))
    else:
        print('PASS\tno segment claims msix (%d checked)' % len(paths))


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
    why = set()
    rows = []

    def walk(o, p):
        if not isinstance(o, dict):
            return
        if 'checks' in o:
            for check, v in o['checks'].items():
                st = v.get('state', '?')
                if st in counts:
                    counts[st] += 1
                    if st == 'SKIP':
                        # its message says why: "No on-demand profile signalled"
                        why.update(re.sub(r'^\W+', '', m) for m in v.get('messages', [])[:1])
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
    if not rows and counts['PASS']:
        text = '%d checks passed, none failed' % counts['PASS']
    else:
        text = '%d checks passed, %d did not' % (counts['PASS'], len(rows))
    if counts['SKIP']:
        text += '; %d do not apply, ' % counts['SKIP']
        if all(re.search('not signalled|not set|No on-demand profile', w) for w in why):
            text += 'being for profiles or attributes the manifest does not declare'
        else:
            text += 'the validator says: ' + '; '.join(why)
    print('%s\t%s\t%s' % ('PASS' if not rows and counts['PASS'] else 'INFO', mpd, clean(text)))


if __name__ == '__main__':
    cmd, args = sys.argv[1], sys.argv[2:]
    if cmd == 'segments':
        segments(*args)
    elif cmd == 'maxseg':
        maxseg(*args)
    elif cmd == 'lang':
        lang(*args)
    elif cmd == 'brands':
        brands(*args)
    elif cmd == 'dashif':
        dashif(*args)
    else:
        sys.exit('unknown command ' + cmd)
