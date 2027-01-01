# Loudness normalisation

The player brings every programme to one level as heard on headphones, so a quiet concert and a loud test clip play at about the same loudness without the viewer reaching for the volume. The stream itself is never changed: each programme is measured, beforehand for an on-demand clip and while it plays for a live one, and the player applies a gain from that measurement.

The level is set once per deployment, as `LOUDNESS_TARGET` in `.env`, in LUFS. The default, −16 LUFS, is the figure [AES77-2023](https://aes.org/publications/standards-store/?id=139) recommends for streamed audio; AES77 suggests going lower for classical material, so a deployment that streams mostly concerts may prefer −18. The setting itself must lie between −40 and −5 LUFS, which catches a mistyped value such as `16`; anything outside falls back to −16 with a line in the telemetry log. The range limits only the setting: a programme of any loudness is handled, as [the rule](#the-rule) below describes.

The viewer can switch normalisation off in the player's settings menu (the cog in the control bar), where "Normalise loudness" is the first item, marked on or off. The browser remembers the choice.

<div align="center"> <img src="images/player-settings-menu-loudness.png" width="45%" alt="The player's settings menu open above the cog in the control bar: the first item reads normalise loudness, with on written at its right, and the picture qualities auto, 2048p, 1440p, 960p and 720p follow below a dividing line"> </div>

## What is measured

Loudness is measured under [ITU-R BS.1770-5](https://www.itu.int/dms_pubrec/itu-r/rec/bs/R-REC-BS.1770-5-202311-I!!PDF-E.pdf), on the player's own headphone render: the binaural signal measured as stereo, following the [IAMF](https://aomediacodec.github.io/iamf/) specification, which measures a binaural render that way (section 3.7.6). That is the signal the viewer hears. Loudspeaker layouts offer no common reference to use instead: decoded to the 4+5+0 and 9+10+3 layouts of [ITU-R BS.2051-3](https://www.itu.int/dms_pubrec/itu-r/rec/bs/R-REC-BS.2051-3-202205-I!!PDF-E.pdf), the same recordings came out 2.7 to 5.7 LU apart. The measurement behind this page, its scripts and the limiter runs are in [studies/loudness](../studies/loudness/).

### On-demand clips

Each clip carries a `loudness.json` beside its manifest, written by [`scripts/measure-vod-loudness.sh`](../scripts/measure-vod-loudness.sh), which [`scripts/package-vod-dash.sh`](../scripts/package-vod-dash.sh) runs on every package:

| field | what it is |
|---|---|
| `lufs` | the clip on headphones, facing front |
| `peak_dbtp` | the true peak on headphones, whichever way the viewer faces (see below); a clip measured before v1.7.4 has `peak_dbfs`, its loudest sample, which the player still reads |
| `w_lufs` | the W channel alone, for comparison with live |
| `order` | the ambisonic order |

The headphone render comes from [`scripts/binaural-peak.sh`](../scripts/binaural-peak.sh), which rebuilds the player's decoder from its own filters. On the six recordings described under live programmes it agrees with the player's chain, rendered offline in Chrome, to within 0.05 LU.

### Live programmes

Earshot measures a live programme while it plays. [`loudness-meter.sh`](https://github.com/mormegil6/Earshot/blob/master/nginx-transcoder/loudness-meter.sh) reads the programme audio back from the live DASH output, one segment behind the edge, and measures its W channel with ffmpeg's `ebur128` filter, integrated over the session so far. It runs beside the transcode, so a failure in it cannot stop the stream. It writes `loudness.json` next to the manifest about once a second, telemetry passes the figure on in `/api/live`, and `LOUDNESS_METER=0` turns the measurement off.

W is measured because it is the one channel every decoder reproduces the same way, and nothing has to be rendered on the server. The player adds the difference between W and its own headphone render at the order on air. That difference was measured on six recordings (five Zylia ZM-1 recordings and Earshot's test loop), each cut down to orders 1, 2 and 3:

| order | headphones minus W, LU | the player uses |
|---|---|---|
| 1 | 5.5 to 6.9 | 6.2 |
| 2 | 7.6 to 9.6 | 8.6 |
| 3 | 8.2 to 10.4 | 9.3 |

So a live reading is within about ±1 LU of what an exact headphone measurement would give. Fourth order has no recorded material to measure on and uses the third-order figure; it only occurs on demand, where the exact measurement is used anyway.

## The rule

The rule is the one [Spotify describes for its own normalisation](https://support.spotify.com/us/artists/article/loudness-normalization/):

- a programme louder than the target is turned down to it;
- a quieter one is raised only until its loudest known peak reaches −1 dBTP (−3 dBTP in Firefox, see below), so raising it never makes it clip.

The gain stays between −24 and +12 dB. At the default target a programme louder than +8 LUFS is turned down by 24 dB and stays louder than the rest; one quieter than −28 LUFS is raised by 12 dB at most, and stays quieter. A programme that cannot be measured yet, or is silent, plays at its own level.

On demand, the loudest known peak is measured beforehand. A clip's peak on headphones depends on which way the viewer faces, so the clip is rendered eight times, turned in 45° steps, and the loudest of the eight is kept. Tilting the view up or down moved the peak by only a few tenths of a dB on the directions clip. Live, it is the loudest peak the player has heard so far, read from the decoder's output four times a second, so a quiet live stream comes up gradually as its peaks become known.

A peak here is a true peak, in dBTP: the highest point of the waveform, which can lie between two samples. Player and scripts measure it by four times oversampling, as BS.1770-5 describes in Annex 2, the player with the filter printed there. On the projection clips it is 0.4 dB above the loudest sample; on the other two clips the two agree.

The first gain is in place before the sound starts. After that every change is slow, 3 seconds per dB, so the gain is not heard moving. The one exception is a newly heard peak that a raise would take over the ceiling: the gain then comes down within 50 ms, but only as far as that peak needs and never below 0 dB, and any larger cut follows at the usual pace.

With the default target, the current test clips get:

| clip | on headphones | loudest peak | gain |
|---|---|---|---|
| colortones | −18.1 LUFS | −12.3 dBTP | +2.1 dB |
| directions | −26.6 LUFS | −1.1 dBTP | +0.1 dB |
| the four projection clips | −24.5 LUFS | −5.7 dBTP | +4.7 dB (+2.7 in Firefox) |

The directions clip stays quiet: its spoken cues already peak near full scale, and raising it would clip them.

## The limiter

The last stage before the speakers is a safety limiter, so that neither a raised programme nor a sender far too hot can clip. It is the browser's own `DynamicsCompressorNode` set up as a limiter (threshold −2 dBFS, ratio 20, no knee, 3 ms attack, 100 ms release), with the node's automatic makeup gain, 1.14 dB at these settings, taken off again. Measured offline in Chrome 159, Firefox 159 and Safari 27.2:

- Chrome and Safari give identical results. A sine passes untouched up to −3 dBFS, pink-noise bursts peaking at −1 dBFS lose 0.14 dB, 12 dB of overload comes out at −0.8 dBFS, and a sudden jump from −20 to +6 dBFS puts no sample above 0 dBFS.
- Firefox's node reduces much more, and reduces signals below its threshold: at the same settings, bursts peaking at −1 dBFS lose 2.5 dB. The node's level detector works on a copy of the signal with the high frequencies raised, by 1.4 dB at 1 kHz and 11.9 dB at 10 kHz, so the brighter the sound, the further below the threshold it is turned down; the Web Audio specification has no such stage, and Chrome and Safari do not have it (reported as [Mozilla 2107035](https://bugzilla.mozilla.org/show_bug.cgi?id=2107035)). Firefox therefore gets the highest threshold the API allows, 0 dBFS, where those bursts lose 0.9 dB and no sample exceeds 0 dBFS, and the player raises programmes in Firefox only until their peaks reach −3 dBTP, where the limiter costs 0.07 dB.
- The node looks 6 ms ahead, so it delays the sound by 6 ms in all three browsers. The player's audio feed adds those 6 ms to the output latency it places the sound by, so the sound stays where it was against the picture.

Played through the player before the peaks were true peaks, the limiter's gain reduction on the projection clip stayed under 0.2 dB in Chrome, with the clip raised by 5.1 dB. In Firefox, raised by 3.1 dB, it was 0 most of the time and reached 1.45 dB at the onsets of the sharpest bursts.

`?nolimiter` on the player's address leaves the limiter out, for comparison; the player's other address options are listed in [ENDPOINTS.md](ENDPOINTS.md#player-url-flags).

## What the sender sees

The private dashboard shows the live programme's loudness on headphones against the target, for example `−24.6 LUFS` with `8.6 LU under −16` beneath it. The player turns a loud programme down by itself, but it raises a quiet one only as far as its peaks allow, so a sender who sees "under" should raise the source level.

## Limits

- The live figure is an estimate from W: about ±1 LU on the recordings measured, and more for a single source in one direction (4 to 8 LU across directions for a pink-noise point source), because the headphone render is direction-dependent.
- Where the player's audio feed is not used, the browser's own element plays the sound through the graph without the 6 ms correction (Firefox by default before v1.7.6, anywhere with `?legacyaudio`). The sound is then 6 ms later than before.
- Not yet tried on an iPhone.
- The limiter works on samples, at −2 dBFS, so it does not hold the true peak: a programme too hot for its gain can still pass −1 dBTP between samples. AES77-2023 asks for a true-peak limiter (Annex C.2), and for at most −1 dBTP at the codec input, which is the sender's side and is not checked here.
- No standard measures ambisonics directly. BS.1770-5 has no method for scene-based audio and will add one when it exists (further recommends 2); for object-based audio it renders to a BS.2051 layout first and names the layout and renderer (Annex 4), and measuring a named binaural render applies that rule here. Its direction weights also treat every loudspeaker at 30° elevation or higher alike (Table 4), and a listening test found other weights fit elevated loudspeakers better ([Pires et al., ITU Journal: ICT Discoveries 3(1), 2020](https://www.itu.int/dms_pub/itu-s/opb/journal/S-JOURNAL-ICTS.V3I1-2020-11-PDF-E.pdf)). Neither AES77 nor [EBU R 128](https://tech.ebu.ch/docs/r/r128.pdf) (−23 LUFS, ±1 LU live, −1 dBTP, the broadcast figure, which AES77 expects to come down 6 LU to meet) mentions immersive audio.

## Tests

[`tests/loudness/test_loudness.py`](../tests/loudness/test_loudness.py) runs the rule, checks that the player and the dashboard carry the same offsets, checks telemetry's target and meter reading, and feeds the live meter a simulated session made by ffmpeg's own DASH muxer. The audio engine's test suite has a scenario for the limiter's 6 ms (`node tests/player-audio/run.mjs graph-latency`).
