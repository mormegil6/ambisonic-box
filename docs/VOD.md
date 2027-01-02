# On-demand VOD clips

Opt-in. The stack's purpose is live streaming; this page is everything about the on-demand side. The published clips are linked from the README's [See it working](../README.md#see-it-working).

## Enabling it

**Off by default.** Set `VOD_ENABLED=1` to serve the on-demand page; disabled, the `/vod/` and `/vod-dash/` routes return 404, the player page loses the Live / VOD switch in its header, and `loop-source` skips the reference-master fetch. The master fetch needs BOTH flags on. `VOD_ENABLED` governs whether the on-demand route is served, and `VOD_ENABLED=0` suppresses the fetch even with `DEMO_CONTENT=1`; `DEMO_CONTENT` is the umbrella auto-provisioning switch, so `DEMO_CONTENT=0` suppresses it too, and you supply the masters yourself. They are not independent in that direction.

When enabled, the player serves on-demand reference clips at `/vod/` (`/vod/?clip=<name>`). Delivery location is a `brand.json` choice: `vodBase` empty or absent serves the clips from this host's `/vod-dash/` route; setting it to a URL serves them from an external host that mirrors the `vod-dash/` tree (see [Serving VOD from object storage](#optional-serving-vod-from-object-storage) below for the CORS requirements). The player reads the key at clip start, so switching needs no rebuild.

**Enabling it is not sufficient on a fresh clone.** `VOD_ENABLED=1` makes `loop-source` fetch the two masters from the pinned `vod-clips` release (about 185 MB, in the background, SHA-256 verified against pinned hashes, fetched again only when a pinned master changes, and fail-soft: network trouble costs only the on-demand masters, never the demo loop), but the release carries the masters, the 8K test card and the caption sidecars, not the packaged DASH tree, and `content/vod/dash/` is gitignored. Nothing serves a clip until that tree exists. Produce it with `scripts/encode-vod-ladder.sh` followed by `scripts/package-vod-dash.sh`, or set `vodBase` in `brand.json` to a host that already mirrors it. The fetch does not take the projection clips' sources; [The projection clips](#the-projection-clips) below says how to build those. Skip both and `/vod/` still loads, because the page and the player initialise fine; every segment request then 404s against an empty directory, which reads as a broken player rather than as missing input.

## Directions and colortones

Two are published as [release assets](https://github.com/mormegil6/ambisonic-box/releases/tag/vod-clips) - no media is committed here, only the generators and the player wiring: **`directions`**, a 360 orientation test, and **`colortones`**, a colour-and-tone A/V-sync pattern generated in full by [`scripts/make-colortones.sh`](../scripts/make-colortones.sh).

`directions` is the equirectangular test card from [`scripts/make-360-testcard.py`](../scripts/make-360-testcard.py), with spoken **front, back, left, right, top and bottom** reads panned to those directions in third-order Ambisonics, under an energy-visualisation overlay rendered from that same stem. The glow is baked into the picture, so it cannot drift: if a word is not heard from the wall its glow and label agree on, the delivery chain scrambled the channels. That is what makes the clip testable by ear. The overlay comes from [AmbisonicEnergyRenderer](https://github.com/mormegil6/AmbisonicEnergyRenderer), a standalone tool that turns any ACN/SN3D file into an energy video, and [`scripts/make-directions-clip.sh`](../scripts/make-directions-clip.sh) keys it over the card and tiles the result. The two spoken recordings are the only part not generated here.

Put the masters in `content/vod/masters/` (gitignored); [`scripts/encode-vod-ladder.sh`](../scripts/encode-vod-ladder.sh) builds the resolution ladder and [`scripts/package-vod-dash.sh`](../scripts/package-vod-dash.sh) packages it into combined-MPD DASH under `content/vod/dash/<clip>/`, served at `/vod-dash/`. The packager is GPAC from the `earshot` image (v1.7.0 or later), so there is nothing to build. When only a master's sound has changed, `AUDIO_ONLY=1 scripts/encode-vod-ladder.sh` rebuilds the audio rendition in seconds and leaves the picture rungs as they are; package the clip again afterwards.

## The projection clips

Four more clips show one scene in each of the four picture projections a sender can declare ([docs/PROJECTION.md](PROJECTION.md)): `projection-360-2d`, `projection-360-3d`, `projection-180-2d` and `projection-180-3d`. The scene is the one in the projection test clips ([docs/PROJECTION-TEST-CLIPS.md](PROJECTION-TEST-CLIPS.md)): a grid every 15°, spheres at 1, 2 and 4 m that only 3D tells apart in depth, and a 16-channel sound that follows a yellow ring and then a cyan one. Each clip declares its projection in the player's `CLIPS` table, so the page plays it as that picture with no `?projection=` in the address.

[`scripts/make-projection-vod.sh`](../scripts/make-projection-vod.sh) builds all four from the test clips, which are on the same release (the four `*_video-only.mp4` files and `projection-audio_16ch_follows-the-ring.wav`): it puts each picture and the sound in one master, loops it to 2 min, encodes both ladders and packages the clip under `content/vod/dash/projection-<value>/`. Download those five files into `content/vod/masters/` first, or point it at another folder with `--in`.

## Two codecs, one manifest

Each clip carries two video ladders: AV1 up to 7680x3840, and H.264 up to 3840x1920. The rungs keep the master's shape and are never larger than the master, so a square master (360° 3D, flat 180°) gets square rungs, H.264 stopping at 2880x2880, which has as many macroblocks as the 3840x2160 a phone decodes. Run the encoder twice, once with its default and once with `CODEC=h264`, then package the directory as a whole; the packager finds both and puts each in an AdaptationSet of its own.

The second ladder exists because no iPhone before the A17 Pro decodes AV1, and dash.js removes an AdaptationSet whose codec the device cannot handle. With AV1 alone those devices get a manifest with no video track at all: a player that loads, reports nothing wrong, and shows nothing. H.264 stops at 3840x1920 because phone decoders do.

The packaging step writes `selectionPriority="2"` on the AV1 set and `="1"` on the H.264 one. That attribute is not optional here. dash.js defaults `selectionModeForInitialTrack` to `highestSelectionPriority` and treats a missing attribute as 1, so with both sets equal it picks `avc1` over `av01` and every AV1-capable device silently drops from the 8K rungs to the 4K ones. GPAC has no option for the attribute, so the script adds it to the manifest and fails the run if it cannot mark both sets.

The script also replaces each `bandwidth`. GPAC writes the average rate of the file, and the standard asks for a rate at which playback never runs dry with the declared minimum buffer, whichever segment it starts from (ISO/IEC 23009-1:2019, 5.3.5.4). With the average, a player can pick a quality whose heavy passages the connection cannot carry. The script works the rate out from the sizes of the segments, and `scripts/check-standards.sh` checks it.

The sound is 16-channel Opus marked as ambisonic, the same as on the live path, and it goes into the packager as MP4. Opus starts with 312 samples (6.5 ms) that every decoder throws away. The MP4 says so in its edit list, and GPAC makes the first audio segment 6.5 ms shorter on the timeline, so the sound starts with the picture. A ladder made before v1.7.5 has the sound as WebM, which the GPAC in the `earshot` image does not read: `AUDIO_ONLY=1 scripts/encode-vod-ladder.sh` writes the MP4 in a few seconds.

Each packaging run puts its segments in a new folder named after the time it ran, such as `20270102T115621Z/`, with the manifest beside it. A segment name therefore never stands for two different files, and a browser that kept segments of an earlier package cannot mix them with the new ones. Up to v1.7.6 the names stayed the same.

Upload the segments first and the manifests last, and leave the old segments for a day, so that someone in the middle of a clip can finish it. Manifests need `Cache-Control: no-cache`; segments can be cached for good (`max-age=31536000, immutable`). Without a cache header a browser caches a manifest heuristically and never revalidates it, so a viewer who watched before a repackage keeps one naming files that no longer exist; every segment 404s and the player spins forever. Whatever serves the packaged tree has to set them; a static host that sends no cache headers at all will strand returning viewers on the manifest they saw last time.

## 360 test card

`scripts/make-360-testcard.py` renders six flat broadcast test screens and arranges them as the walls of a cube around the viewer, then inverse-projects that into equirectangular. Each wall spans exactly 90°, so a 360 viewer at a normal field of view sees a flat, undistorted card: circles stay round and straight lines stay straight, and any bend, softening or colour shift is the pipeline's doing rather than the projection's. Each face carries EBU 75 % colour bars, a grey staircase, PLUGE, a multiburst, a checkerboard, a band-limited detail patch and a Siemens star, plus its own name and centre bearing - so the picture reports resolution, gamma, range handling and compression damage in whichever direction you happen to be looking. The poles become ordinary ceiling and floor walls instead of smeared blobs. Drawing directly in equirectangular cannot do this: the pattern is pre-distorted, so nothing in it has a known shape by the time it reaches the eye.

<div align="center"> <img src="images/testcard-360-equirect.png" width="62%" alt="The 360 test card in equirectangular projection: six broadcast test screens arranged as the walls of a cube (FRONT, LEFT, RIGHT, BACK, UP, DOWN), each labelled with its centre bearing and carrying colour bars, a grey staircase, PLUGE, a multiburst, a checkerboard, a detail patch and a Siemens star. The cube geometry is what makes the faces bow outward in this projection and appear flat and undistorted inside a 360 viewer."> </div>

<p align="center"><em>The card as stored (equirectangular). The bowing is the projection: inside a 360 viewer each face reads flat, square and undistorted.</em></p>

<div align="center"> <img src="images/viewer-front-90deg.png" width="22%" alt="The FRONT wall of the 360 test card as a viewer sees it inside the sphere at a 90 degree field of view: the card is flat and undistorted, circles round and lines straight"> <img src="images/viewer-up-90deg.png" width="22%" alt="The UP wall of the same card seen by a viewer looking straight up: an ordinary ceiling card rather than the smeared blob equirectangular drawing produces at a pole"> </div>

<p align="center"><em>The same card from inside, at a 90&deg; field of view: front (left) and straight up (right). This is the point of the cube arrangement. The front wall is flat and undistorted despite the bowing seen in the equirectangular image above, and the pole is an ordinary ceiling card rather than the smear that drawing directly in equirectangular produces there.</em></p>

```
scripts/make-360-testcard.py -o content/vod/masters/testcard-360_8k.png
```

The mapping is the same one ffmpeg's `v360` filter implements, so `v360=c6x1:e` over a `right,left,up,down,front,back` strip is an independent cross-check (it agrees to 0.05/255). [`scripts/make-orientation-card.py`](../scripts/make-orientation-card.py) remains as the plain measurement graticule - degree ticks and cardinal labels, no imaging targets.

The rendered 8K card ships as a **release asset** alongside the clip masters and caption sidecars; only the generator is tracked here, so a fresh clone either downloads the card with the other assets or regenerates it from that script.

### Sphere tessellation: what the same card also caught

The card doubles as a check on the *player's* rendering, not just the delivery pipeline. HOAST360 textures the sphere with three.js's `SphereGeometry`: UV coordinates are exact at each mesh vertex but interpolated **linearly** across every quad, while the equirect-to-sphere mapping is trigonometric - so a straight line in the source bows slightly inside each quad. This is a rendering artefact only: the delivered bytes never change, only how densely the sphere is triangulated.

videojs-xr's own default is a 32x32 mesh (11.25° per quad). On photographic content the bowing hides in the noise; on this card's grids, colour-bar edges, concentric circles and Siemens star, it does not, which is exactly why a line-based test card is the right instrument for catching it. [`scripts/measure-sphere-distortion.py`](../scripts/measure-sphere-distortion.py) quantifies the error for a cone of viewing rays, comparing each ray's true direction against the direction its *sampled* texel actually belongs to, then expresses it in screen pixels at the player's 75° FOV over a 1920 px viewport (one pixel = 2.34 arcmin):

| mesh | equator | nadir |
|---|---|---|
| 32x32 (was) | 5.3 px | 7.1 px |
| 128x64 | 0.55 px | 0.88 px |
| **256x128 (shipped)** | **0.14 px** | **0.22 px** |
| 512x256 | 0.03 px | 0.05 px |

The error falls off roughly quadratically, so 256x128 is the knee of the curve rather than an arbitrary round number: it sits about 5x under the one-pixel threshold even at the nadir, where the mesh's quads degenerate into slivers and every meridian converges, so the same magnitude reads far louder there than the numbers alone suggest. Doubling again to 512x256 would spend four times the triangles shrinking an error that is already invisible.

<div align="center"> <img src="images/sphere-tessellation-before-after.png" width="85%" alt="Two renders of the same 360 test card's DOWN wall, viewed near the nadir at 60 degree FOV: the left panel rendered through a 32x32 sphere mesh, the right through the shipped 256x128 mesh. Both show a Siemens star; the geometric bowing the measurement quantifies is a fraction of a degree and reads most clearly at native resolution in the spokes nearest the crosshair, not in a downscaled comparison."> </div>

<p align="center"><em>The measured fix, rendered, not asserted: the same source bytes sampled through the old 32x32 mesh (left) and the shipped 256x128 mesh (right), reproducing the player's own faceted sampling on a still frame rather than a screenshot. Deliberately the worst case, not the typical one - the nadir is where the error is most visible, per the reasoning above - so a straight-on view shows even less. Reproduce with <a href="../scripts/render-sphere-distortion.py"><code>scripts/render-sphere-distortion.py</code></a>.</em></p>

This is a player-side fix, not specific to this stack: it landed in the vendored videojs-xr copy and improves every equirect stream the player renders, live HOA feed included, with no re-encode and no change to the delivered DASH package.

## Captions

Each clip carries WebVTT subtitles beside its segments as `captions_<lang>.vtt`, declared per clip in the `CLIPS` table in [`services/hoast-player/js/vod.js`](../services/hoast-player/js/vod.js):

```js
captions: [
  { src: '/vod-dash/directions/captions_en.vtt', lang: 'en', label: 'English' },
  { src: '/vod-dash/directions/captions_pl.vtt', lang: 'pl', label: 'Polski' }
]
```

The `.vtt` files are not tracked here - like the clip masters they ship as [release assets](https://github.com/mormegil6/ambisonic-box/releases/tag/vod-clips), so a fresh `git clone` has the caption *config* but not the caption *files*. [`scripts/make-colortones.sh`](../scripts/make-colortones.sh) emits the colortones pair as part of generating that clip; [`scripts/make-directions-captions.sh`](../scripts/make-directions-captions.sh) (a flagged clip-specific one-off, since `directions` is a recording rather than something this repo generates) emits the directions pair.

The player side-loads these as native `<track>` elements rather than reading a DASH `text` AdaptationSet, which renders unreliably through videojs-contrib-dash (measured during the VOD build-out; the packaging path that replaced it is the combined-MPD one described above). [`services/hoast-player/vod-locations.conf`](../services/hoast-player/vod-locations.conf) must therefore type `.vtt` as `text/vtt` in the `/vod-dash/` location. Current browsers key on the `WEBVTT` file signature rather than the header, so nothing observably depends on it; it is the registered, spec-correct type and there is no reason to serve it as anything else.

## A clip that is not a flat 360°

Directions and colortones are flat full spheres, which is what the player assumes. For a 3D clip or one made with a 180° camera, say so in the same `CLIPS` table, with one more field beside `captions`, as the four projection clips do:

```js
projection: '180-3d'   // or '180-2d' for a single square picture, '360-3d' for a 3D full sphere
```

The values are the ones a live sender uses ([docs/PROJECTION.md](PROJECTION.md)), and a viewer's `?projection=` in the page address outranks the clip's field the same way.

## Playing it on a standalone headset

The clips play in a Meta Quest 3's own browser, with no app to install and nothing to configure. The headset's browser decodes the multichannel Opus directly and the page renders the sound field binaurally, the same as on desktop. There are two ways to watch, and the difference matters:

- **In the flat page**, the video sits in a window and you drag to look around.
- **In VR**, press the player's **VR** button. That enters a WebXR immersive session: you are inside the sphere, the headset's own tracking drives the view, and the ambisonic field rotates with your head. There is no dragging - you just look. Verified on a Quest 3 (2026-07-27).

The head tracking comes from different places in the two modes: device orientation sensors in the flat page, WebXR itself in an immersive session. That is why the sensor-permission problems that affect phones cannot apply once you are in VR mode.

That same session is where the `?dbg` capability probe was captured: the headset's browser decoded 2-, 16- and 25-channel Opus, which is in [docs/AMBISONIC-ORDER.md](AMBISONIC-ORDER.md#independent-corroboration-a-quest-3-decodes-both-layouts) next to the order-4 claim it corroborates.

## Optional: serving VOD from object storage

By default the stack serves the on-demand clips itself (`/vod-dash/` out of `content/vod/dash`). If you front the player with a CDN, check its terms before leaving large video on that path: [Cloudflare's terms](https://blog.cloudflare.com/updated-tos), for example, restrict serving large non-Cloudflare-hosted video through their proxy, while content hosted by a Cloudflare service such as R2 is explicitly exempt - offloading VOD to an object-storage origin (Cloudflare R2, for example) avoids the restriction.

To do the same: upload `content/vod/dash/` to a bucket under a `vod-dash/` prefix, attach a custom domain, allow CORS from your player origin including the `range` request header (DASH SegmentBase addresses by byte range), and set `vodBase` in `brand.json` to that domain, then restart `hoast-player`, whose Content Security Policy is written from `brand.json` when it starts ([DEPLOYMENT.md](DEPLOYMENT.md#security-headers-on-the-player)). Removing the key falls back to box-served VOD at once, with no restart; the local copy and route stay in place either way.

## Licence

The clips and everything shipped beside them are released under **[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)**: the 8K 360 test card, the caption sidecars, `colortones` and the projection clips (fully generated, no external material), and the parts of `directions` that are the author's own work - the spoken direction reads (his own voice, recorded for this project) and the energy-visualisation overlay. Use them, alter them, redistribute them, commercially or not, as long as you credit the source. That is deliberately more permissive than the repository's own Apache 2.0 code licence, because a reference clip is only useful if people can actually put it in front of a decoder without reading a lawyer first.

One exception, which the CC BY 4.0 grant above does **not** cover: the music bed inside the `directions` clip derives, byte for byte at source, from Earshot's GPL-2.0 test asset [`tester/resources/16chambixloop.wav`](https://github.com/EnvelopSound/Earshot/blob/master/tester/resources/16chambixloop.wav). This project does not redistribute the raw bed: `scripts/make-directions-clip.sh SOURCE.mov fetch` pulls it from Earshot directly, pinned by commit and verified by sha256 - the same hash Earshot's own LFS pointer records for it. The finished clip embeds it in the mix, so that one component remains under Earshot's terms rather than ours.
