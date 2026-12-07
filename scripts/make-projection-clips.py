#!/usr/bin/env python3
"""Test clips for the four picture projections a sender can declare.

One clip per value of the link's projection field (README, "A picture that is
not a flat 360°"), all from the same scene, plus the 16-channel sound that goes
with them:

  360-2d  4096x2048   one full sphere
  360-3d  4096x4096   a full sphere for each eye, left eye on top
  180-2d  2048x2048   the front half sphere, one picture
  180-3d  4096x2048   the front half sphere for each eye, left eye on the left

Every eye gets the same detail, about 11.4 pixels per degree, so the four can
be compared directly. Each clip is 24 s and loops cleanly: 30 fps, H.264 High,
a keyframe every 60 frames and no B-frames.

THE SCENE
A grid every 15 degrees and direction labels, drawn at infinity, so they sit
at the same place in both eyes. Three textured spheres at 1, 2 and 4 m in
front, and on a 360 picture three more behind, ray-traced separately for each
eye, so in 3D they stand at different depths. Each sphere's radius grows with
its distance, so to one eye all three look the same size and only stereo tells
which is nearer. A 3D picture writes LEFT EYE only into the left eye's image
and RIGHT EYE only into the right eye's, so closing one eye shows whether the
eyes arrived swapped; a flat screen shows one of the two. A 2D picture says
ONE PICTURE, NO DEPTH instead.

How each eye sees: a 180-degree 3D picture is what two fixed cameras 64 mm
apart record, so both eyes look out from the same two points whichever way the
viewer turns. A 360-degree 3D picture cannot work that way (looking sideways,
one eye would sit behind the other), so it is rendered omnidirectional stereo:
for every column of the picture the two eyes sit 64 mm apart across that
column's direction, the way stereo 360 renderers make it.

THE SOUND
16 channels, 3rd-order ACN/SN3D, quiet bursts of pink noise, two a second, in
two halves:
  0-12 s   the source sweeps 60 degrees left and right along the horizon,
           azimuth 60 sin(2 pi t / 12), under the yellow ring;
  12-24 s  the source stands still 60 degrees above the front, under the cyan
           ring. Facing front, tilt the head towards the left shoulder: the
           sound must move towards the raised right ear.
The rings are added to the picture by ffmpeg, at infinity like the grid.

FILES (in --out, default scratch/projection-clips)
  <value>_<WxH>_video-only.mp4      the picture, for an OBS Media Source
  push_<value>_<WxH>_4x4aac.ts      the picture with the sound as four 4-channel
                                    AAC tracks, the shape OBS sends, for a push
                                    without OBS
  projection-audio_16ch_follows-the-ring.wav   the sound, for REAPER

Needs numpy and Pillow, matplotlib only to find its bundled DejaVu font (the
same reason make-orientation-card.py uses it), and ffmpeg with libx264.

Usage: scripts/make-projection-clips.py [--out DIR] [--only VALUE ...]
                                        [--cards-only]
"""
import argparse
import math
import os
import shutil
import subprocess
import sys
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

PX_PER_DEG = 2048 / 180   # every eye, every projection
IPD = 0.064               # metres between the eyes
SR = 48000
LOOP_S = 24
FPS = 30
SWEEP_S = 12.0            # the yellow ring's sweep, the first half of the loop
SWEEP_DEG = 60.0
STILL_EL_DEG = 60.0       # the cyan ring, the second half
RING = 64                 # the rings' size in pixels, before the cyan one is stretched

# value: (degrees across one eye, 3D layout). 'tb' = left eye on top,
# 'lr' = left eye on the left, None = one picture.
PROJECTIONS = {
    '360-2d': (360, None),
    '360-3d': (360, 'tb'),
    '180-2d': (180, None),
    '180-3d': (180, 'lr'),
}


def font(size):
    from matplotlib import font_manager as fm
    path = fm.findfont(fm.FontProperties(family='DejaVu Sans', weight='bold'))
    return ImageFont.truetype(path, size)


# ---- geometry --------------------------------------------------------------
# Picture frame: -Z straight ahead, +X to the right, +Y up. Longitude is
# positive to the viewer's right and latitude positive up, so the left of the
# picture is the viewer's left, as the player maps it.

def unit(lon_deg, lat_deg):
    lo, la = math.radians(lon_deg), math.radians(lat_deg)
    return np.array([math.cos(la) * math.sin(lo), math.sin(la), -math.cos(la) * math.cos(lo)])


def right_of(lon_rad):
    """The horizontal direction to the viewer's right when facing lon."""
    return np.stack([np.cos(lon_rad), np.zeros_like(lon_rad), np.sin(lon_rad)], -1)


class Eye:
    """One eye's picture: span degrees across (360 or 180) and 180 degrees top
    to bottom, equirectangular. side is -1 for the left eye, +1 for the right
    eye and 0 for a 2D picture."""

    def __init__(self, span, side, ods):
        self.span, self.side, self.ods = span, side, ods
        self.h = int(round(180 * PX_PER_DEG))
        self.w = int(round(span * PX_PER_DEG))

    def directions(self):
        j, i = np.mgrid[0:self.h, 0:self.w].astype(np.float64)
        lon = ((i + 0.5) / self.w - 0.5) * math.radians(self.span)
        lat = math.pi / 2 - (j + 0.5) / self.h * math.pi
        d = np.stack([np.cos(lat) * np.sin(lon), np.sin(lat), -np.cos(lat) * np.cos(lon)], -1)
        return lon, lat, d

    def position(self, lon_rad):
        """Where this eye sits when it looks along lon: 64 mm apart across the
        look direction for omnidirectional stereo, across the front for two
        fixed cameras."""
        lon_rad = np.asarray(lon_rad, dtype=np.float64)
        if self.ods:
            return self.side * IPD / 2 * right_of(lon_rad)
        return np.broadcast_to(np.array([self.side * IPD / 2, 0.0, 0.0]), lon_rad.shape + (3,))

    def to_pixel(self, v):
        v = v / np.linalg.norm(v)
        lon = math.degrees(math.atan2(v[0], -v[2]))
        lat = math.degrees(math.asin(max(-1.0, min(1.0, float(v[1])))))
        return (lon + self.span / 2) * PX_PER_DEG, (90 - lat) * PX_PER_DEG, lat

    def seen_from(self, point):
        """Pixel of a point at a finite distance, from where this eye sits
        when it looks at it (for omnidirectional stereo that depends on the
        point's own direction, so it is found by iterating)."""
        e = self.position(0.0)
        for _ in range(3):
            v = point - e
            e = self.position(math.atan2(v[0], -v[2]))
        return self.to_pixel(point - e)


def background(lon, lat):
    lat_d, lon_d = np.degrees(lat), np.degrees(lon)
    sky = np.clip(lat_d / 90, 0, 1)[..., None]
    img = np.where(lat_d[..., None] >= 0,
                   (1 - sky) * np.array([92, 112, 150]) + sky * np.array([28, 42, 86]),
                   np.array([58, 54, 50]) * (1 + lat_d[..., None] / 180))
    # meridians converge at the poles, so stop them short of the poles
    coslat = np.maximum(np.cos(lat), 0.25)
    dlon = np.abs(((lon_d + 7.5) % 15) - 7.5) * coslat
    dlat = np.abs(((lat_d + 7.5) % 15) - 7.5)
    minor = ((dlon < 0.12) & (np.abs(lat_d) < 75)) | (dlat < 0.12)
    major_lon = (np.abs(((lon_d + 22.5) % 45) - 22.5) * coslat < 0.25) & (np.abs(lat_d) < 80)
    major = major_lon | (np.abs(lat_d) < 0.25)
    img = np.where(minor[..., None], img * 0.55 + np.array([200, 200, 200]) * 0.45, img)
    return np.where(major[..., None], np.array([235, 235, 220]), img)


# Below the horizon, so the rings, which sweep along it at infinity, never pass
# in front of a nearer sphere. lon, lat, distance m, radius m, colour, label
FRONT_SPHERES = [
    (-28.0, -13.0, 1.0, 0.11, (235, 120, 40), '1 m'),
    (0.0, -17.0, 2.0, 0.22, (60, 190, 90), '2 m'),
    (28.0, -13.0, 4.0, 0.44, (150, 90, 210), '4 m'),
]
BACK_SPHERES = [(lon + 180 if lon <= 0 else lon - 180, lat, dist, r, col, label)
                for lon, lat, dist, r, col, label in FRONT_SPHERES]


def light(lon_deg):
    """Light from above, to the left and from behind the viewer facing the
    sphere, so the spheres behind are lit the way the ones in front are."""
    lo = math.radians(lon_deg)
    right, ahead = np.array([math.cos(lo), 0, math.sin(lo)]), np.array([math.sin(lo), 0, -math.cos(lo)])
    v = -0.45 * right + np.array([0, 0.75, 0]) - 0.48 * ahead
    return v / np.linalg.norm(v)


def spheres(span):
    return FRONT_SPHERES + (BACK_SPHERES if span == 360 else [])


def render(eye):
    lon, lat, d = eye.directions()
    img = background(lon, lat)
    best = np.full(lon.shape, np.inf)
    e = eye.position(lon)
    for slon, slat, dist, r, col, _ in spheres(eye.span):
        c = unit(slon, slat) * dist
        oc = e - c
        b = np.einsum('...k,...k', d, oc)
        cc = np.einsum('...k,...k', oc, oc) - r * r
        disc = b * b - cc
        hit = disc > 0
        t = np.where(hit, -b - np.sqrt(np.where(hit, disc, 0)), np.inf)
        hit &= (t > 0) & (t < best)
        if not hit.any():
            continue
        p = e + d * np.where(hit, t, 0)[..., None]
        n = (p - c) / r
        diffuse = np.clip(n @ light(slon), 0, 1) * 0.75 + 0.25
        u = np.arctan2(n[..., 0], -n[..., 2])
        v = np.arcsin(np.clip(n[..., 1], -1, 1))
        checker = ((np.floor(u / (math.pi / 8)) + np.floor(v / (math.pi / 8))) % 2) * 0.28 + 0.72
        img = np.where(hit[..., None], (diffuse * checker)[..., None] * np.array(col), img)
        best = np.where(hit, t, best)
    return Image.fromarray(np.clip(img, 0, 255).astype(np.uint8), 'RGB').convert('RGBA')


def label(img, text, x, y, lat_deg, size, fill, wrap=False):
    """Text centred on (x, y), pre-stretched by 1/cos(lat) so it reads
    undistorted on the sphere. wrap (a 360 picture): a label across the left
    or right edge is drawn on both sides, so it is whole behind the viewer."""
    f = font(size)
    pad, stroke = size // 3, max(2, size // 18)
    bbox = ImageDraw.Draw(Image.new('RGBA', (1, 1))).textbbox((0, 0), text, font=f, stroke_width=stroke)
    w, h = bbox[2] - bbox[0] + 2 * pad, bbox[3] - bbox[1] + 2 * pad
    layer = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    ImageDraw.Draw(layer).text((pad - bbox[0], pad - bbox[1]), text, font=f, fill=fill,
                               stroke_width=stroke, stroke_fill=(0, 0, 0))
    stretch = min(4.0, 1 / max(0.25, math.cos(math.radians(lat_deg))))
    if stretch > 1.01:
        layer = layer.resize((int(w * stretch), h), Image.LANCZOS)
    x0, y0 = int(x - layer.width / 2), int(y - layer.height / 2)
    for x in (x0, x0 - img.width, x0 + img.width) if wrap else (x0,):
        left, right = max(0, -x), min(layer.width, img.width - x)
        if right > left:
            img.alpha_composite(layer.crop((left, 0, right, layer.height)), (x + left, y0))


def title(value):
    span, layout = PROJECTIONS[value]
    return f"{span} {'3D' if layout else '2D'} TEST  (projection={value})"


def draw_labels(img, eye, value):
    span, layout = PROJECTIONS[value]
    items = [
        ('FRONT  0°', 0, 6, 70, (255, 255, 255)),
        ('45° LEFT', -45, 6, 54, (255, 255, 210)),
        ('45° RIGHT', 45, 6, 54, (255, 255, 210)),
        ('UP', 0, 72, 60, (255, 255, 255)),
        ('DOWN', 0, -72, 60, (255, 255, 255)),
        (title(value), 0, 47, 60, (255, 230, 120)),
        ('ambisonic-box', 0, 41, 40, (220, 220, 220)),
        ('the sound comes from the ring', 0, -38, 40, (230, 230, 230)),
    ]
    if span == 180:   # pulled in from the edge of the picture, so they fit whole
        items += [('90° LEFT', -76, 6, 46, (255, 255, 210)), ('90° RIGHT', 76, 6, 46, (255, 255, 210))]
    else:
        items += [('90° LEFT', -90, 6, 54, (255, 255, 210)), ('90° RIGHT', 90, 6, 54, (255, 255, 210)),
                  ('135° LEFT', -135, 6, 54, (255, 255, 210)), ('135° RIGHT', 135, 6, 54, (255, 255, 210)),
                  ('BACK  180°', 180, 6, 70, (255, 255, 255)),
                  (title(value), 180, 47, 60, (255, 230, 120))]
    if eye.side:
        mark, colour = (('LEFT EYE', (255, 80, 80)) if eye.side < 0 else ('RIGHT EYE', (80, 200, 255)))
        mark_lon = 32 * eye.side
        items.append((mark, mark_lon, -52, 64, colour))
        if span == 360:
            items.append((mark, 180 + mark_lon if mark_lon < 0 else mark_lon - 180, -52, 64, colour))
    else:
        items.append(('ONE PICTURE, NO DEPTH', 0, -52, 56, (255, 200, 80)))
        if span == 360:
            items.append(('ONE PICTURE, NO DEPTH', 180, -52, 56, (255, 200, 80)))
    for text, lo, la, size, fill in items:
        x, y, lat = eye.to_pixel(unit(lo, la))
        label(img, text, x, y, lat, size, fill, wrap=span == 360)
    if eye.side:   # the distance labels, at each sphere's own depth
        for slon, slat, dist, r, _, text in spheres(span):
            anchor = unit(slon, slat) * dist - np.array([0.0, r * 1.45, 0.0])
            x, y, lat = eye.seen_from(anchor)
            label(img, text, x, y, lat, 46, (255, 255, 255), wrap=span == 360)


def card(value):
    """The still frame for one projection, without the rings."""
    span, layout = PROJECTIONS[value]
    sides = (-1, 1) if layout else (0,)
    eyes = []
    for side in sides:
        eye = Eye(span, side, ods=(span == 360))
        im = render(eye)
        draw_labels(im, eye, value)
        eyes.append(im.convert('RGB'))
    if not layout:
        return eyes[0]
    w, h = eyes[0].size
    frame = Image.new('RGB', (2 * w, h) if layout == 'lr' else (w, 2 * h))
    frame.paste(eyes[0], (0, 0))
    frame.paste(eyes[1], (w, 0) if layout == 'lr' else (0, h))
    return frame


def ring(path, colour, stretch=1.0):
    im = Image.new('RGBA', (RING, RING), (0, 0, 0, 0))
    dr = ImageDraw.Draw(im)
    dr.ellipse((3, 3, RING - 4, RING - 4), outline=colour, width=7)
    dr.ellipse((RING // 2 - 6, RING // 2 - 6, RING // 2 + 6, RING // 2 + 6), fill=colour)
    if stretch != 1.0:   # pre-stretched so it looks round at its latitude
        im = im.resize((int(round(RING * stretch)), RING), Image.LANCZOS)
    im.save(path)


# ---- sound -----------------------------------------------------------------

def sn3d_acn3(az, el):
    """Real SN3D spherical harmonics, ACN order, up to 3rd order (16)."""
    x, y, z = np.cos(el) * np.cos(az), np.cos(el) * np.sin(az), np.sin(el)
    s3, s15 = math.sqrt(3), math.sqrt(15)
    return np.stack([
        np.ones_like(x),
        y, z, x,
        s3 * x * y, s3 * y * z, 0.5 * (3 * z * z - 1), s3 * x * z, 0.5 * s3 * (x * x - y * y),
        math.sqrt(5 / 8) * y * (3 * x * x - y * y), s15 * x * y * z,
        math.sqrt(3 / 8) * y * (5 * z * z - 1), 0.5 * z * (5 * z * z - 3),
        math.sqrt(3 / 8) * x * (5 * z * z - 1), 0.5 * s15 * z * (x * x - y * y),
        math.sqrt(5 / 8) * x * (x * x - 3 * y * y),
    ])


NOISE_SEED = 180          # fixed, so every run writes the same noise
PINK_FROM_HZ = 20.0       # nothing below: inaudible, and 1/f carried down to the
                          # loop's 1/24 Hz would put nearly half the power there
BURST_PERIOD_S = 0.5      # two bursts a second
BURST_RAMP_S = 0.0275     # raised-cosine rise, and the same fall
BURST_HOLD_S = 0.110      # full level between them: 165 ms per burst in all
# RMS of the W channel at full level, set by measuring the player's binaural
# render facing front: about -27 LUFS over the loop, true peak about -10 dBTP.
BURST_RMS = 0.0413


def pink_noise(n, rng):
    spec = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1.0 / SR)
    spec *= np.where(f >= PINK_FROM_HZ, 1.0 / np.sqrt(np.maximum(f, PINK_FROM_HZ)), 0.0)
    x = np.fft.irfft(spec, n)
    return x / np.sqrt(np.mean(x * x))


def burst_envelope(n):
    tau = (np.arange(n) % int(round(SR * BURST_PERIOD_S))) / SR
    r, h = BURST_RAMP_S, BURST_HOLD_S
    return np.where(tau < r, 0.5 - 0.5 * np.cos(math.pi * tau / r),
           np.where(tau < r + h, 1.0,
           np.where(tau < 2 * r + h, 0.5 + 0.5 * np.cos(math.pi * (tau - r - h) / r), 0.0)))


def audio(path):
    """One source, the same noise in every channel, each channel weighted by
    its spherical harmonic for the source's direction."""
    n = SR * LOOP_S
    t = np.arange(n) / SR
    s = pink_noise(n, np.random.default_rng(NOISE_SEED)) * burst_envelope(n) * BURST_RMS
    sweep = t < SWEEP_S
    picture_az = np.where(sweep, SWEEP_DEG * np.sin(2 * math.pi * t / SWEEP_S), 0.0)   # + right
    el = np.where(sweep, 0.0, math.radians(STILL_EL_DEG))
    amb = sn3d_acn3(np.radians(-picture_az), el) * s     # ambisonic azimuth is + left
    pcm = np.clip(np.rint(amb.T * 32767), -32768, 32767).astype('<i2')
    with wave.open(path, 'wb') as w:
        w.setnchannels(16)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


# ---- video -----------------------------------------------------------------

def ring_filters(value, w, h):
    """ffmpeg overlays putting the two rings into every eye of the frame, at
    the same place in each (they are at infinity). Eye k takes its yellow ring
    from input 1 + 2k and its cyan ring from input 2 + 2k."""
    span, layout = PROJECTIONS[value]
    ew, eh = (w // 2, h) if layout == 'lr' else (w, h // 2) if layout == 'tb' else (w, h)
    offsets = [(0, 0), (ew, 0)] if layout == 'lr' else [(0, 0), (0, eh)] if layout == 'tb' else [(0, 0)]
    cyan_w = int(round(RING * 2.0))
    cyan_x = ew / 2 - cyan_w / 2
    cyan_y = (90 - STILL_EL_DEG) * PX_PER_DEG - RING / 2
    chain, prev, k = [], '0:v', 0
    for n, (ox, oy) in enumerate(offsets):
        x = f"({SWEEP_DEG}*sin(2*PI*t/{SWEEP_S})+{span / 2})*{PX_PER_DEG:.6f}-{RING / 2}+{ox}"
        y = f"{eh / 2 - RING / 2 + oy:.0f}"
        chain.append(f"[{prev}][{1 + 2 * n}:v]overlay=x='{x}':y={y}:enable='lt(t,{SWEEP_S})'[r{k}]")
        prev, k = f"r{k}", k + 1
        chain.append(f"[{prev}][{2 + 2 * n}:v]overlay=x={cyan_x + ox:.0f}:y={cyan_y + oy:.0f}"
                     f":enable='gte(t,{SWEEP_S})'[r{k}]")
        prev, k = f"r{k}", k + 1
    chain.append(f"[{prev}]format=yuv420p[v]")
    return ';'.join(chain), len(offsets)


def run(cmd):
    print('+', ' '.join(cmd[:6]), '...', flush=True)
    subprocess.run(cmd, check=True)


def video(value, png, rings, out):
    w, h = Image.open(png).size
    graph, n_eyes = ring_filters(value, w, h)
    inputs = ['-loop', '1', '-framerate', str(FPS), '-i', png]
    for _ in range(n_eyes):   # an input is read by one overlay only
        inputs += ['-loop', '1', '-i', rings[0], '-loop', '1', '-i', rings[1]]
    path = os.path.join(out, f"{value}_{w}x{h}_video-only.mp4")
    run(['ffmpeg', '-hide_banner', '-nostdin', '-v', 'warning', '-y', *inputs,
         '-filter_complex', graph, '-map', '[v]', '-t', str(LOOP_S), '-r', str(FPS),
         '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'medium', '-crf', '18',
         '-x264-params', f'keyint={2 * FPS}:min-keyint={2 * FPS}:scenecut=0:bframes=0',
         '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
         '-movflags', '+faststart', path])
    return path, w, h


def push_file(value, mp4, wav, w, h, out):
    """The video with the sound as four 4-channel AAC tracks (channels 1-4,
    5-8, 9-12, 13-16), the shape OBS sends. Plain aac, never aac_at, which
    scrambles 4.0 (docs/obs-macos.md)."""
    pan = ('[1:a]asplit=4[a0][a1][a2][a3];'
           '[a0]pan=4.0|c0=c0|c1=c1|c2=c2|c3=c3[t0];'
           '[a1]pan=4.0|c0=c4|c1=c5|c2=c6|c3=c7[t1];'
           '[a2]pan=4.0|c0=c8|c1=c9|c2=c10|c3=c11[t2];'
           '[a3]pan=4.0|c0=c12|c1=c13|c2=c14|c3=c15[t3]')
    path = os.path.join(out, f"push_{value}_{w}x{h}_4x4aac.ts")
    run(['ffmpeg', '-hide_banner', '-nostdin', '-v', 'warning', '-y', '-i', mp4,
         '-guess_layout_max', '0', '-i', wav, '-filter_complex', pan,
         '-map', '0:v:0', '-map', '[t0]', '-map', '[t1]', '-map', '[t2]', '-map', '[t3]',
         '-c:v', 'copy', '-c:a', 'aac', '-b:a', '384k', '-t', str(LOOP_S), '-f', 'mpegts', path])
    return path


def main():
    ap = argparse.ArgumentParser(description='Test clips for the four picture projections.')
    ap.add_argument('--out', default=os.path.join(REPO, 'scratch', 'projection-clips'))
    ap.add_argument('--only', nargs='+', choices=list(PROJECTIONS), help='make only these values')
    ap.add_argument('--cards-only', action='store_true', help='write the still cards, no video')
    args = ap.parse_args()
    if not args.cards_only and not shutil.which('ffmpeg'):
        sys.exit('ffmpeg is not on PATH')
    out = args.out
    work = os.path.join(out, 'cards')
    os.makedirs(work, exist_ok=True)
    rings = (os.path.join(work, 'ring_yellow.png'), os.path.join(work, 'ring_cyan.png'))
    ring(rings[0], (255, 230, 0, 255))
    ring(rings[1], (0, 230, 255, 255), stretch=1 / math.cos(math.radians(STILL_EL_DEG)))
    wav = os.path.join(out, 'projection-audio_16ch_follows-the-ring.wav')
    if not args.cards_only:
        audio(wav)
        print('wrote', wav)
    for value in args.only or list(PROJECTIONS):
        png = os.path.join(work, f"{value}.png")
        card(value).save(png)
        print('wrote', png)
        if args.cards_only:
            continue
        mp4, w, h = video(value, png, rings, out)
        print('wrote', mp4)
        print('wrote', push_file(value, mp4, wav, w, h, out))


if __name__ == '__main__':
    main()
