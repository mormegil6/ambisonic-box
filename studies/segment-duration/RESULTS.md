# Lip-sync / segment-duration measurement results

**Date:** 2026-06-12 (color-range fix 2026-06-13) · **Host:** 32-core AMD64 workstation (WSL2) · **Master:** `content/demo_4k.webm` (VP9 3840x1920 @ 29.97 fps, 16-ch Opus, 95 min) · **Decision: 2 s segments.**

## Method

1. A 90 s excerpt (calm 0-17 s + high-bitrate section past 17 s) was re-encoded four times from the master with identical settings except GOP, per the GOP-per-segment rule at 29.97 fps: `-g 15 / 30 / 60 / 120` for 0.5 / 1 / 2 / 4 s segments. All four also carry a uniform full->limited range conversion (`-vf scale=in_range=pc:out_range=tv -color_range tv`) so the bitstream matches the live pipeline and survives hardware decode (see [Caveats / repro](#caveats--repro)). Audio was **stream-copied**, so audio timestamps are bit-identical across variants and video GOP is the only variable between them.
2. Each variant was packaged from its GOP-matched master with [`scripts/package-dash-variants.sh`](../../scripts/package-dash-variants.sh) `<master> <duration>` (Shaka Packager v3.7.2, discrete segments + static SegmentTemplate MPD - same structure as the live stack - 16 channels preserved).
3. Static analysis: ffprobe start/first-pts per variant of each packaged track (its init segment plus its first media segment: `video_init.webm` + `video_1.webm`, `audio_init.webm` + `audio_1.webm`), plus MPD inspection.
4. Dynamic analysis: [`scripts/measure-lipsync.js`](../../scripts/measure-lipsync.js) - headless Chromium, fresh page per variant, 20 s sampled playback: clocks, stalls, dropped frames, dash.js per-track buffer levels. Three runs.

## Results

### A/V offset (the actual lip-sync question)

| Variant | baked-in A-V start offset | audio PTO (Opus pre-skip) | A/V drift over 20 s |
|---|---|---|---|
| 0.5 s | 0.000 ms | 7 ms (uniform) | none |
| 1 s | 0.000 ms | 7 ms (uniform) | none |
| 2 s | 0.000 ms | 7 ms (uniform) | none |
| 4 s | 0.000 ms | 7 ms (uniform) | none |

**Segment duration does not measurably affect A/V sync** in the combined-MPD path: audio and video share one media element clock under MSE, Shaka preserved timestamps exactly (0.000 ms start offset everywhere), and the only nonzero timing term - `presentationTimeOffset="7000"` (7 ms, timescale 10^6) on audio - is the standard Opus codec-delay compensation, identical in all variants. Per-track buffer fill stayed bounded: the audio buffer ran up to about 2 s ahead of the video buffer, and that lead did not grow over the run. dash.js fills each track's SourceBuffer independently and in whole segments, so their leading edges sit at different points; presentation still comes off the single media element clock above, so a standing offset between buffer levels is not an A/V offset.

### Side effects of segment duration (what actually differs)

| Variant | 90 s package size | effective video bitrate | stalls (typ.) | mean video buffer |
|---|---|---|---|---|
| 0.5 s | 465 MB | ~43 Mbps | 2-4 | 0.4-0.6 s |
| 1 s | 125 MB | ~11 Mbps | 1 | 3-5 s |
| 2 s | 87 MB | ~7.5 Mbps | 1 | 9-12 s |
| 4 s | 69 MB | ~5.8 Mbps | 1 | 15-20 s |

![Segment-duration trade-off: bitrate and buffer depth vs segment duration](segment-tradeoff-2026-06.png)

*Bitrate and buffer depth vs segment duration ([`scripts/plot-segment-tradeoff.py`](../../scripts/plot-segment-tradeoff.py) `2026-06`; PNG + SVG). Buffer is a min-max band, not error bars; A/V offset is a structural 0 ms at every duration, so it is noted rather than plotted. The filename carries the measurement month: a re-measurement is written beside this one rather than over it, so the figure a caption refers to never changes under it.*

- **0.5 s is not viable at 4K**: a keyframe every 15 frames forces libvpx far past the 4 Mbps target (~11x the target, ~6x the 2 s variant's bitrate, at its quality floor), and the playback buffer hovers under 1 s - it was the only variant with repeated stalls.
- 1 s / 2 s / 4 s are equivalent on sync; they differ only in bitrate overhead and buffer depth. Startup latency was ~0.4-0.6 s for all variants.
- Playback-ratio numbers below 1.0 in some runs are **headless software-decode throttling** (57-60 % dropped frames in *every* variant on the measurement host), not a variant property.

## Decision: 2 s

- Sync is a wash, so the live-pipeline constraints decide.
- 2 s matches the VP9 configuration measured at the time (`-g 60 -keyint_min 60 -seg_duration 2` at 29.97/30 fps). Under the committed passthrough default `earshot` applies no `-g` of its own, and `-seg_duration 2` acts as a floor rather than a grid: the muxer can only close video on a keyframe the contribution encoder already placed, so the delivered duration is the master's GOP rounded up to 2 s. The shipped `content/demo.mp4` gives exactly 2.000 s; a master written without `-g` gave 8.342 s video against 2 s audio on 2026-08-12, which is what [`scripts/test-pipeline.sh`](../../scripts/test-pipeline.sh) now checks the master for.
- With `liveDelay = 30 s` the player sits 15 segments behind the edge - ample cushion; 1 s segments would double manifest/request churn for no sync gain, 4 s would halve the timeShiftBuffer granularity and slow startup-to-seek precision without benefit.
- 0.5 s ruled out (bitrate floor + buffer starvation, above).

## Caveats / repro

- Shaka's WebM parser rejects ffmpeg multi-track muxing ("block with a timecode before the previous block"); `package-dash-variants.sh` now splits the master into single-track inputs automatically.
- Do NOT package with the on-demand profile (`output=` single file): SegmentBase byte-range addressing needs a Range-capable server, and the documented `python3 -m http.server` ignores Range headers (200 + full file), crashing dash.js's WebM Cues parser with "required tag not found". The script now emits discrete segments (`segment_template=` + `--generate_static_live_mpd`), which any static file server can serve; `scripts/measure-lipsync.js` deliberately serves with python3 to keep this regression covered.
- **Full-range VP9 breaks the dash.js/MSE playback path.** The first excerpt masters inherited `color_range=pc` (full range) from `demo_4k.webm`. They played in the headless harness (0 errors) but a real GPU browser threw `PIPELINE_ERROR_DECODE` / `CODE:3 MEDIA_ERR_DECODE` on a loop - dash.js kept resetting the MediaSource and never advanced. The audio is byte-identical across the pc and tv packagings (stream-copied, OpusHead 48 kHz both), so the video range flag is the sole differentiator - the fix is proven by that controlled difference. The live `earshot` pipeline emits limited-range (tv) VP9, so the masters were wrong, not the player. Fixed by re-encoding with a range conversion (`-vf scale=in_range=pc:out_range=tv -color_range tv`); the MPD codec string changed `vp09....01.01` -> `vp09....01.00` (trailing `.00` = limited-range flag), and `package-dash-variants.sh` now hard-fails on a pc-range source.
  - Diagnosis caveat: this is specific to the MSE/dash.js path. `chrome://media-internals`
    showed `D3D11VideoDecoder` decoding the *same* full-range bitstream fine in
    plain single-file playback - so "just open the .webm directly" does NOT
    reproduce it (and a bare `<video>` of the 16-ch master can fail for an
    unrelated reason: an audio-renderer config-change at a video keyframe). The
    headless software path can't see it either. Trust the packaged-variant test
    in the real player, not shortcuts.
- Human verification (by ear/eye, clap transient) on a GPU browser is still worthwhile: serve this folder (`python3 -m http.server 9000`) and use the tabs + snap log. The headless harness cannot judge perceived sync, only clocks and packaging. Verified on a real GPU browser (D3D11VideoDecoder, hardware): good lip-sync from the start on the `1h06` scene.
- Scene tab (`1h06`): a 90 s excerpt from 1:06:20 of the recording, where a sharp transient makes sync judgeable. Reproduce with [`scripts/make-lipsync-scene.sh`](../../scripts/make-lipsync-scene.sh) (defaults to 1:06:20 / 90 s / label `1h06`); it bakes the tv-range conversion and `-g 60` and packages to `studies/segment-duration/dash_1h06/`, served by the matching [`index.html`](index.html) tab.
- Residual A/V offset (constant), as measured here and since cancelled on Chromium: the picture led the sound by roughly the Web Audio output latency. The player tapped the element (videoElement -> MediaElementAudioSourceNode -> HRIR convolver -> speakers), so the sound trailed the frame by about `AudioContext.outputLatency` (tens of ms, device-dependent) plus the convolver's small group delay. Audio-late is the forgiving direction: [ITU-R BT.1359-1](https://www.itu.int/dms_pubrec/itu-r/rec/bt/R-REC-BT.1359-1-199811-I!!PDF-E.pdf) puts the detectability thresholds at +45 ms for sound advanced against -125 ms for sound delayed (acceptability is wider still, +90 / -185 ms), so at these magnitudes the offset sat below the threshold of detection. Under an element tap it cannot be cancelled without delaying the video: a `<video>` element has no render-delay control, and a `DelayNode` would delay the audio further. That is still the path Firefox, Safari and `?legacyaudio` take. Chromium now runs the segment audio feed instead, which never taps the element, anchors each decoded segment `outputLatency` earlier, and holds drift inside a 20 ms deadband, removing this term. The snap button still logs `outputLatency` per device.
- Per-GOP excerpt masters kept in `content/lipsync_g{15,30,60,120}.webm` (limited range, gitignored) for re-runs; the original full-range encodes are preserved alongside as `content/lipsync_g*_pcrange.webm` for reference.
