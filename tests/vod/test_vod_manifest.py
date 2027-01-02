#!/usr/bin/env python3
"""The manifest step of scripts/package-vod-dash.sh and the @bandwidth check.

Builds small packages out of plain files of known sizes, so it needs no GPAC.
"""
import os
import re
import subprocess
import sys
import tempfile
import unittest

REPO = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
STEP = os.path.join(REPO, 'scripts', 'lib', 'vod-manifest.py')
CHECK = os.path.join(REPO, 'scripts', 'lib', 'dash-check.py')

MPD = '''<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="{type}" minBufferTime="{mbt}" mediaPresentationDuration="PT8S">
 <Period>
{sets} </Period>
</MPD>
'''
SET = '''  <AdaptationSet id="{id}" mimeType="{mime}">
   <SegmentTemplate timescale="10"><SegmentTimeline><S t="0" d="20" r="3"/></SegmentTimeline></SegmentTemplate>
   <Representation id="{id}" codecs="{codecs}" bandwidth="{bw}">
    <SegmentTemplate media="run/{id}_$Number$.m4s" initialization="run/{id}_init.m4s" timescale="10"/>
   </Representation>
  </AdaptationSet>
'''
VIDEO = [('1', 'video/mp4', 'av01.0.04M.08'), ('2', 'video/mp4', 'avc1.64001F')]
AUDIO = [('3', 'audio/mp4', 'Opus')]


class Package(unittest.TestCase):
    def package(self, sizes, tracks=tuple(VIDEO + AUDIO), mbt='PT2S', bw=1000, kind='static'):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = tmp.name
        os.mkdir(os.path.join(self.dir, 'run'))
        for tid, _, _ in tracks:
            for n, size in enumerate(sizes, 1):
                with open(os.path.join(self.dir, 'run', '%s_%d.m4s' % (tid, n)), 'wb') as fh:
                    fh.write(b'x' * size)
        self.mpd = os.path.join(self.dir, 'clip.mpd')
        sets = ''.join(SET.format(id=i, mime=m, codecs=c, bw=bw) for i, m, c in tracks)
        with open(self.mpd, 'w') as fh:
            fh.write(MPD.format(type=kind, mbt=mbt, sets=sets))

    def step(self):
        return subprocess.run([sys.executable, '-I', STEP, self.mpd], capture_output=True, text=True)

    def check(self):
        r = subprocess.run([sys.executable, '-I', CHECK, 'bandwidth', self.mpd, self.dir], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout.split('\t')[0]

    def text(self):
        with open(self.mpd) as fh:
            return fh.read()

    def rates(self):
        return [int(x) for x in re.findall(r'bandwidth="(\d+)"', self.text())]

    def test_rate_is_the_heaviest_segment_when_the_buffer_is_one_segment(self):
        self.package([1000, 5000, 1000, 1000])
        self.assertEqual(self.step().returncode, 0)
        self.assertEqual(self.rates(), [20000] * 3)     # 5000 bytes in 2 s

    def test_a_longer_buffer_needs_less(self):
        self.package([1000, 5000, 1000, 1000], mbt='PT4S')
        self.assertEqual(self.step().returncode, 0)
        self.assertEqual(self.rates(), [10000] * 3)     # the same segment in 4 s

    def test_two_heavy_segments_in_a_row_count_together(self):
        self.package([1000, 5000, 5000, 1000], mbt='PT4S')
        self.assertEqual(self.step().returncode, 0)
        self.assertEqual(self.rates(), [13334] * 3)     # 10000 bytes in 2 + 4 s, rounded up

    def test_priority(self):
        self.package([1000] * 4)
        self.assertEqual(self.step().returncode, 0)
        t = self.text()
        self.assertRegex(t, r'<AdaptationSet selectionPriority="2" id="1"')
        self.assertRegex(t, r'<AdaptationSet selectionPriority="1" id="2"')
        self.assertEqual(t.count('selectionPriority'), 2, 'none on the sound')

    def test_no_priority_with_one_video_set(self):
        self.package([1000] * 4, tracks=VIDEO[:1] + AUDIO)
        self.assertEqual(self.step().returncode, 0)
        self.assertNotIn('selectionPriority', self.text())

    def test_missing_segment_leaves_the_manifest_alone(self):
        self.package([1000] * 4)
        os.remove(os.path.join(self.dir, 'run', '2_3.m4s'))
        before, r = self.text(), self.step()
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('2_3.m4s', r.stderr)
        self.assertEqual(self.text(), before)

    def test_check_passes_what_the_step_wrote(self):
        self.package([1000, 5000, 4000, 1000])
        self.assertEqual(self.check(), 'FAIL')          # bandwidth 1000
        self.step()
        self.assertEqual(self.check(), 'PASS')

    def test_check_warns_between_the_two_readings(self):
        # 12000 bit/s: complete by the segment's end plus the buffer, not by its start
        self.package([1000, 5000, 1000, 1000], bw=12000)
        self.assertEqual(self.check(), 'WARN')

    def test_check_only_warns_on_a_live_manifest(self):
        self.package([1000, 5000, 1000, 1000], kind='dynamic')
        self.assertEqual(self.check(), 'WARN')


if __name__ == '__main__':
    unittest.main()
