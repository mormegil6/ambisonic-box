# Test clips for the picture projections

One test clip for each value of the `projection` field ([docs/PROJECTION.md](PROJECTION.md)), all showing the same scene, and a 16-channel sound that comes from a ring moving through it. They are on the [vod-clips release](https://github.com/mormegil6/ambisonic-box/releases/tag/vod-clips), and [`scripts/make-projection-clips.py`](../scripts/make-projection-clips.py) makes them again (it needs numpy, Pillow, matplotlib and ffmpeg). The on-demand page plays each picture with this sound, as the four projection clips in [docs/VOD.md](VOD.md#the-projection-clips).

| File | What it is | Use |
|---|---|---|
| `360-2d_4096x2048_video-only.mp4` | A full sphere | OBS Media Source |
| `360-3d_4096x4096_video-only.mp4` | A full sphere for each eye, left eye on top | OBS Media Source |
| `180-2d_2048x2048_video-only.mp4` | The front half sphere, one square picture | OBS Media Source |
| `180-3d_4096x2048_video-only.mp4` | The front half sphere for each eye, left eye on the left | OBS Media Source |
| `projection-audio_16ch_follows-the-ring.wav` | 16 channels, ACN/SN3D: quiet noise bursts that come from where the ring is | REAPER, into BlackHole |
| `push_<value>_<size>_4x4aac.ts` | Each clip with that sound as four 4-channel AAC tracks, the shape OBS sends | A push without OBS |

Every clip is 24 s long and loops cleanly: 30 fps, H.264, a keyframe every 2 s. Every eye gets the same detail, about 11 pixels per degree, so the four can be compared directly.

## The scene

A grid every 15°, with direction labels, is drawn at infinity, so it sits at the same place in both eyes. In front stand three spheres at 1, 2 and 4 m, and a 360 picture has three more behind. Each sphere is drawn separately for each eye, so in 3D they stand at different depths. A sphere twice as far away is twice as big, so to one eye all three look the same size, and only stereo shows which is nearest.

A 3D picture writes LEFT EYE into the left eye's image only and RIGHT EYE into the right eye's only. A 2D picture says ONE PICTURE, NO DEPTH instead.

A 180° 3D picture is what two fixed cameras 64 mm apart record. A 360° 3D picture cannot be made that way, because looking sideways one eye would sit behind the other, so it is drawn as omnidirectional stereo, the way stereo 360 renderers make it: for every direction, the two eyes sit 64 mm apart across that direction.

The sound comes in two halves. From 0 to 12 s, a source sweeps 60° left and right along the horizon under a yellow ring. From 12 to 24 s, it stands still 60° above the front under a cyan ring.

## With OBS

1. In Settings > Video, set Base (Canvas) Resolution and Output (Scaled) Resolution to the clip's size, at 30 fps. OBS scales anything else, and a scaled picture changes shape.
2. Add a Media Source with the video-only file and tick Loop. The file carries no audio.
3. Take the audio from REAPER through BlackHole, set up as in [obs-macos.md](obs-macos.md): put `projection-audio_16ch_follows-the-ring.wav` on a 16-channel track routed to outputs 1 to 16 and loop it.
4. Put the clip's value at the end of the `streamid`: `srt://<box>:8891?streamid=owner,projection=360-3d&passphrase=…&latency=2000000&pkt_size=1128`.

The 360-3d clip is 4096x4096, which needs H.264 level 6. Apple's hardware H.264 encoder takes that size.

Each eye of a `360-3d` picture is a 2:1 sphere of half the frame's height, so a 3840x3840 frame carries two 3840x1920 spheres. Measured on an Apple M3 Max on 2026-12-07 with 10-second video-only clips at 30 fps, packaged as DASH in 2 s segments and played on a plain test page with dash.js 4.7.4, the version the player uses, but without the player's 360 rendering (Chrome, Edge and Firefox headless, Safari in a normal window), counting the frames each browser reports as dropped: H.264 frames up to 4096x4096 played in all four with at most 4 of about 290 frames dropped, and 5760x5760 dropped frames in all four (from 28 of 297 in Chrome to 274 of 287 in Firefox).

The picture and the sound come from two programs, so they line up only as well as you start them together. Half a second off puts the sound about 15° from the yellow ring in the middle of its sweep. For a strict check, push one of the `push_` files, which carry both.

## Without OBS

Over RTMP, the first of a push file's four tracks is a complete first-order stream:

```
ffmpeg -re -stream_loop -1 -i push_360-3d_4096x4096_4x4aac.ts -map 0:v:0 -map 0:a:0 -c copy -bsf:a aac_adtstoasc -f flv "rtmp://<box>:1935/owner/projection-test?token=<RTMP_OWNER_KEY>,projection=360-3d"
```

Over SRT, a push file goes out as it is, all four tracks, with an ffmpeg built with SRT support:

```
ffmpeg -re -stream_loop -1 -i push_360-3d_4096x4096_4x4aac.ts -map 0 -c copy -f mpegts "srt://<box>:8891?streamid=owner,projection=360-3d&passphrase=<SRT_OWNER_PASSPHRASE>&latency=2000000&pkt_size=1128"
```

## What the player page should show

- The line on the page that names the picture, for example "equirectangular, left eye on top and right eye below, as declared by the sender" for 360-3d.
- FRONT 0° straight ahead, 45° LEFT and 45° RIGHT where they say, UP and DOWN above and below, and the grid lines straight. On a 360 picture BACK 180° is behind you; on a 180 picture there is no picture past 90° to either side.
- In 3D on a flat screen: LEFT EYE and never RIGHT EYE, since a flat screen shows the left eye's picture. In a headset each eye sees its own mark, and the 1 m sphere is the nearest.
- From 0 to 12 s the bursts follow the yellow ring. From 12 to 24 s they come from the cyan ring above the front: facing front, tilt your head towards your left shoulder, and the sound moves towards your raised right ear.
- A wrong value on purpose: on SRT, the 360-3d clip declared `360-2d` is refused because its picture is square, and the 360-2d clip declared `360-3d` is refused because its picture is twice as wide as it is high. The reason appears on the player page for ten minutes. RTMP does not look at the picture, so there such a stream is admitted and the player page points out the mismatch.
