# Ambisonic order: why 16 channels, and what it would take to go higher

Where the ceiling actually sits, what is already verified above it, and the two routes past it. Summarised in the [main README](../README.md#limits); this is the whole argument.

## Why 16 channels

In practice, on the FFmpeg 7.1 that `earshot` pins: 1st order (4 ch) and 3rd order (16 ch) work end to end with no special handling, because 4 channels travel as `4.0`, one of AAC's standard channel configurations, and `hexadecagonal` is a layout its AAC encoder has a PCE configuration for; 2nd order (9 ch) must be zero-padded to 16 by the sender, because 9 has no such configuration in 7.1 (FFmpeg 9.1 has one, but `earshot` stays on 7.1; see [What changed upstream, and what has not shipped](#what-changed-upstream-and-why-earshot-has-not-moved)). The ceiling sits on the contribution leg, not on delivery or rendering. ffmpeg's AAC encoder refuses a 25-channel (4th-order) input outright - 16 works only because `hexadecagonal` is a *named* layout it accepts - and that leg has to be AAC because RTMP/FLV cannot carry Opus. AAC's standard channel configurations stop at 7.1, so anything wider has to spell its layout out in a Program Config Element (PCE) instead of naming one - and ffmpeg writes a PCE only for the layouts in its own table, which is why `hexadecagonal` works and 25 channels does not. `earshot` pins ffmpeg 7.1, built from the checksum-verified release tarball, so the image does not inherit whatever the host has; that pin now also matters in the other direction, since FFmpeg 9.0 dropped `hexadecagonal` from that table and the ambisonic entries that replace it first shipped in 9.1, which names no `hexadecagonal` either. Everything downstream is already order-4 capable, verified component by component: 25-channel Opus at `mapping_family 255` round-trips intact, Shaka Packager carries `AudioChannelConfiguration value="25"` into the manifest, and the player image ships the complete order-4 impulse-response set.

## The on-demand path is already 4th order

So **the on-demand path is 4th-order capable, verified end to end** - it never touches AAC, and the player reads the ambisonic order from the manifest, so a 25-channel clip plays as 4th order with no configuration. A synthetic 25-channel clip packaged by the same DASH tooling has been played through the full chain: auto-detected as order 4, rendered through the complete order-4 impulse-response set, audio and video clocks in sync. A real recording would sound different but exercise the identical code path, so nothing here is waiting on content.

## Raising the live path

Raising the *live* path is a different matter. RTMP/AAC cannot carry it: ffmpeg's AAC encoder stops at 16 channels (`AAC_MAX_CHANNELS` in FFmpeg 7.1's `libavcodec/aacenctab.h`), and a 24-channel `22.2` stream, which would fit 4th order with one harmonic dropped, is refused with `Unsupported channel layout "22.2"` by the pinned 7.1, by Debian's 7.1.5 and by 9.1 alike (measured 2026-12-10). The route that remains moves contribution off RTMP to SRT carrying **Opus** in MPEG-TS, which would delete the AAC transcode and with it the ceiling. That half is done: with `SRT_DIRECT=1` the gateway hands the caller's mpegts straight to `earshot`, deleting the AAC re-encode and the RTMP hop. It does not lift the ceiling, and the reason has MOVED: the direct listeners are fixed-layout, joining 4x4 to hexadecagonal or passing a single 4-channel track through (one port per shape and video codec, :9100 to :9103), and the gateway's probe accepts only those two shapes, so a wider stream is refused before any codec question arises. `GUEST_SRT_DIRECT=1` is the default too, so both routes reach `earshot` directly. The 16-channel AAC-over-RTMP leg survives as the `GUEST_SRT_DIRECT=0` fallback, where it exists so the whole guest arbiter applies to the session unchanged. So SRT is here and the AAC hop is out of both defaults, and the ceiling that remains is the listener shape above, which is architectural rather than configuration.

The sender side has moved, though. Multitrack SRT already carries 16 channels from stock OBS as four 4-channel tracks, and OBS allows six tracks. Thus 4th order (25 ch) would fit as five tracks of 5.1, five usable channels each once the muted LFE slot is dropped. **Live 4th order is therefore theoretically reachable, but untested as of yet.** It needs two independent things - that wider sender layout, and a direct listener that accepts a wider shape than the two it has today (4x4 and 1x4). Neither route funnels through 16-channel AAC over RTMP by default any more, so that half is done; the fixed listener layouts are what remain.

## Beyond 3rd order (sender side)

Noted, not built. The same per-track pattern extends past 3rd order. Six tracks of 5.1 (six channels each, five usable, so 30) comfortably covers 4th order (25 ch, with headroom); six tracks of 7.1 (eight each, seven usable, so 42) would cover 5th order (36 ch, `(5+1)^2`, with headroom - HOAST360's renderer is reportedly capable of it, though no impulse-response set for it ships in the publicly available version). The `.1`/LFE slot is never usable, which is why the counts above discount it: OBS mutes it outright, measured digital-silent on 7.1 (2026-07-31) and on 5.1 (2026-08-08, -90 dBFS on a real capture). There is no LFE-free surround layout to escape to either, stock OBS offering only Mono, Stereo, 2.1, 4.0, 4.1, 5.1 and 7.1 - and ambisonics has no channel that maps onto "LFE" anyway. Note this is the *sender* side only. Both routes now hand MPEG-TS to `earshot` directly, but the listeners are fixed at 4x4 and 1x4, so raising the live order still needs a listener that accepts the wider shape. 4.0 stays the actual recipe for now. [docs/obs-macos.md](obs-macos.md) and [docs/obs-windows.md](obs-windows.md) cover how the per-track joining works today.

## Channel counts

The pipeline is order-flexible where the tools allow it. `earshot`'s transcode carries any channel count into `mapping_family 255` Opus, and the player reads the ambisonic order from the `AudioChannelConfiguration` of the manifest's Opus AdaptationSet (4 ch = 1st order, 16 ch = 3rd order; verified end to end for both), and never from whichever audio set the muxer emitted first, because the live manifest also carries the silent stereo keep-alive set at `value="2"`. The hard limit sits in the RTMP contribution leg: past AAC's standard channel configurations, ffmpeg's AAC encoder writes a PCE only for the layouts in its own static table, so on the pinned 7.1 the ambisonic counts it takes are 4 (as `4.0`, a standard configuration that needs no PCE), 9 (only as the unnamed layout `FL+FR+FC+BL+BR+BC+SL+SR+TC`, which that table carries with the comment "Meant for order 2/mixed ambisonics") and 16 (`hexadecagonal`); 25 (4th order) is refused. No sender script offers the 9-channel layout and no 9-channel stream has been through the rest of the RTMP chain, so a 2nd-order source is zero-padded to 16 channels by the sender (a valid 3rd-order signal with silent upper orders). FFmpeg 9.1 has since gained a 9-channel entry for input tagged as ambisonic, and 25 was not added at all: [What changed upstream, and what has not shipped](#what-changed-upstream-and-why-earshot-has-not-moved). The sender scripts `scripts/merge-obs-tracks.sh` and `scripts/live-send-mac.sh` tag first order `4.0` (FL+FR+FC+BC), the layout OBS gives its tracks, rather than `quad` (FL+FR+BL+BR), which is in the PCE table too. A `quad` stream needs that PCE, and in MPEG-TS FFmpeg writes it only in the first frame, so a receiver that joins mid-stream cannot decode the audio; a `4.0` stream states its channel count in every frame. Retagging OBS's `4.0` tracks as `quad` with FFmpeg's `pan` filter also mixed the third channel into the first two (measured on FFmpeg 9.1), so the scripts copy channels with `channelmap` instead. AAC itself carries either layout in order.

### Why 2nd order pads to 16 rather than to 10

A reasonable idea, once you know modern ffmpeg: send 2nd order as a 10-channel named layout such as `5.1.4` and waste one channel instead of seven. It does not work here, and the reason is the **vendored ffmpeg's age**, not the format.

`earshot` builds ffmpeg 7.1.6, the newest 7.1 point release, from the checksum-verified release tarball (`FFMPEG_VERSION=7.1.6`). Two lists matter here and they are not the same one: the layouts ffmpeg can *name*, and the shorter set its AAC encoder can *encode*. Measured in the shipped image, from 6 channels up:

| Channels | Named in the image | Accepted by the AAC encoder |
|---|---|---|
| 6 to 8 | `5.1`, `6.0`, `hexagonal`, `6.1`, `7.0`, `7.1`, `5.1.2`, `octagonal`, `cube` | yes |
| 9 | none | only the unnamed `FL+FR+FC+BL+BR+BC+SL+SR+TC` |
| 10 to 14 | `5.1.4`, `7.1.2`, `7.1.4`, `7.2.3`, `9.1.4` | **no**: `Unsupported channel layout` |
| 16 | `hexadecagonal` | yes |
| 24 | `22.2` | **no**: `Unsupported channel layout`; the encoder stops at 16 channels |

So a named 2nd-order layout has nowhere to land, but not for the reason it is easy to assume. The height layouts exist in this build; the AAC encoder simply has no PCE configuration for them and refuses them. The one 9-channel layout it does take has no name, so a sender has to spell its channel mask out; tagged that way, nine tone channels encoded to AAC in FLV and decoded back in their original positions on the shipped image (2026-12-10). Nothing past the encoder has been tried with it, which is why the sender scripts still zero-pad 2nd order to 16. FFmpeg 9.1 adds PCE configurations for the height layouts and for ambisonic-tagged input, which is the next subsection.

Check the encoder, not the layout list, before designing around a channel count:

```bash
docker run --rm --entrypoint ffmpeg ambi-box-earshot:local -hide_banner -layouts
```

A layout in that list is not a layout the encoder takes: 7.1 names the height layouts and still refuses to encode them.

#### What changed upstream, and why earshot has not moved

FFmpeg added AAC PCE configurations for the height layouts (`ed923a7a89`) and for ambisonic layouts at 4, 9 and 16 channels (`f35acb72ac`) on master on 2026-08-23, closing [FFmpeg#24218](https://code.ffmpeg.org/FFmpeg/FFmpeg/issues/24218). The first release to carry them is 9.1 of 2026-11-20 (9.0.1 of 2026-08-12 predates the fix). `earshot` pins 7.1, so on the image this stack ships the height layouts and ambisonic-tagged input stay refused (the unnamed 9-channel layout above is 7.1's own), and 25 was not added at all.

Measured on a stock 9.1 build, 2026-11-25 (encode to AAC in FLV and in MP4, decode back, per-channel tone check): input tagged ambisonic order 1, 2 or 3 (4, 9 or 16 channels) encodes and every channel comes back in its original position; the decoder labels the 9- and 16-channel results `9 channels (FL+FR+FC+BL+BR+FLC+FRC+SL+SR)` and `9.1.6`, which is a label only, since this stack maps by channel count. `hexadecagonal` is still refused (`Unsupported channel layout`), as is ambisonic order 4. So 9.1 takes a sender that tags its stream as ambisonic, which a 16-channel PCE from OBS Music Edition does not do. The stack's FFmpeg 7.1 reads such a stream with every channel in place (measured 2026-12-11: third order tagged `ambisonic 3`, encoded by 9.1, pushed over RTMP, checked in the DASH Opus output). The two sender scripts, `scripts/merge-obs-tracks.sh --push` and `scripts/live-send-mac.sh`, therefore ask the installed ffmpeg which of the two tags its AAC encoder takes, and say so plainly on 9.0, which takes neither.

Why `earshot` stays on 7.1: nothing on the default route needs more. SRT carries four 4-channel AAC tracks that earshot decodes once and encodes to Opus, so there is no 16-channel AAC encode on it. What the pin protects is the legacy and fallback side: `services/loop-source/demo-graph.sh` synthesises the demo with the image's ffmpeg, and the measurement scripts that run inside the image and the example in [DEMO-CONTENT.md](DEMO-CONTENT.md) write `channelmap=channel_layout=hexadecagonal`, which 9.1 refuses. The Dockerfile's DASH patch would also stop the build on 9.1, whose `dashenc.c` has two `suggestedPresentationDelay=` lines and a native `-suggested_presentation_delay` option. `srt-gateway` has its own ffmpeg 7.1 from Debian.

The 9-channel entry carries this project's own contribution: the reorder map `{2,5,6,0,1,7,8,3,4}` was measured here and adopted verbatim ([docs/UPSTREAM.md](UPSTREAM.md)). On a build that carries it (9.1 and later), a sender can tag 2nd order as ambisonic instead of spelling out 7.1's unnamed mask. Nothing in that work reaches 4th order.

**Over SRT, 1st and 3rd order both work, and the gateway picks between them for you.** `srt-gateway` buffers the start of the stream, asks ffprobe what is in it, and chooses: four 4-channel tracks are joined into one `hexadecagonal` stream (3rd order), while a single 4-channel track (OBS tags it `4.0`) passes straight through (1st order). Nothing is configured at either end. Anything else is refused within a few seconds with the reason, rather than being accepted and then producing no output. So a 1st-order microphone, which is what most ambisonic rigs are, works on the recommended route as one 4-channel track. A plain stereo or mono push produces no output at all and is auto-ended on the guest endpoint with that reason.

## Independent corroboration: a Quest 3 decodes both layouts

The `?dbg` capability probe on the VOD page (see the URL-flags note in [docs/ENDPOINTS.md](ENDPOINTS.md)) reports what a browser actually managed. On a Meta Quest 3 (2026-07-27):

<div align="center"> <img src="images/quest3-browser-capability.jpg" width="85%" alt="The VOD page open in a Meta Quest 3 browser at stream.bmroz.eu/vod/?dbg, showing the 360 test card rendered with the ambisonic energy overlay, and a diagnostic panel reporting that 2-, 16- and 25-channel Opus all decoded"> </div>

<p align="center"><em>The <code>?dbg</code> probe on a Meta Quest 3 (2026-07-27). The line that matters for order is <strong>25-channel Opus decoding on the headset itself</strong>: the delivery and playback end of a 4th-order chain is not the part that is missing. The same photograph appears in the <a href="../README.md#what-it-looks-like-running">main README</a>, where it stands for something simpler, that the stack runs on the device it is built for.</em></p>

```
Stereo Opus control (WebM):    DECODED (2 ch, 48000 Hz, 1 s)
16-channel (3OA) Opus (WebM):  DECODED (16 ch, 48000 Hz, 1 s)
25-channel (4OA) Opus (WebM):  DECODED (25 ch, 48000 Hz, 1 s)
```

Both the 3rd-order and the 4th-order layouts decode there, which is independent corroboration of the order-4 claim above from consumer hardware and a different browser engine (OculusBrowser 149) than the headless harness used for the end-to-end test. `AudioContext maxChannelCount: 2` in the same panel is the headset's *output* device being stereo, which is exactly right for binaural rendering; it is not a limit on what can be decoded.
