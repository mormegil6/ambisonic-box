# Results

Measured on 2026-12-16 (Chrome, Canary, Edge, Firefox, the listening test) and 2026-12-17 (Safari), and repeated on 2026-12-17 evening in Chrome, Edge, Firefox and Safari with clips rebuilt by `make-clips.sh`, with the same results.

## Answer

Family 2 decodes everywhere family 255 does, with every channel in place. Chrome, Edge and Firefox decode 16 and 4 channels under both families, through `decodeAudioData` and through MSE. Safari's own decoder refuses Opus above two channels in MP4 under either family, so in Safari the player uses its WASM decoder, which plays family 2 with every channel in order. Nothing measured here stands in the way of `-mapping_family 2` in the live stream; an iPhone is the one device not yet checked.

## Chrome, Edge, Firefox

| Browser | Family 2, 16 ch | Family 255, 16 ch | Family 2, 4 ch | Family 255, 4 ch |
|---|---|---|---|---|
| Chrome 159 | decodes, order right, MSE plays | same | same | same |
| Chrome Canary 161 (2026-12-16 only) | same | same | same | same |
| Edge 159 | same | same | same | same |
| Firefox 159 | same | same | same | same |

"Order right" means each decoded channel carried its own tone (channel c at 200 + 100 c Hz).

## Safari 27.2 (macOS)

| Clip | Safari's `decodeAudioData` | MSE, `audio/mp4; codecs="opus"` | The player's WASM decoder in Safari |
|---|---|---|---|
| Stereo control (family 0) | decodes, both tones right | not supported | decodes, order right |
| Family 2, 16 ch | EncodingError: Decoding failed | not supported | all 16 tones in order, 0 errors |
| Family 255, 16 ch | EncodingError | not supported | same |
| Family 2, 4 ch | EncodingError | not supported | all 4 in order, 0 errors |
| Family 255, 4 ch | EncodingError | not supported | same |

The WASM decoder takes the channel layout from the `dOps` box (stream count, coupled count, mapping table) and does not look at the family number, which is why the two families behave the same there.

## The player's listening test

The player's audio test ([tests/player-audio](../../tests/player-audio/)) with its fixture built as family 2 passed as it does with 255: 123 of 127, with the same 4 known expected failures (2026-12-16).

## Same packets under both families

Measured 2026-12-18 with the ffmpeg 9.1 and libopus of the v1.7.1 `earshot` image: the same 8 s of 16-channel pink noise, each channel filtered differently, encoded under family 255 and family 2 at 96 kb/s per channel, gives byte-identical Opus packets and byte-identical decoded audio. The same holds for 4 channels (384k), for 9 (second order), and for the layouts the two live routes hand the encoder (`hexadecagonal` from the SRT join, `4.0` from a first-order push). Only the header differs. libopus refuses family 2 for a channel count that is no full ambisonic order: 8 channels did not open the encoder. That is why the RTMP route keeps family 255 for such counts.

## The player's start-up probe

`OpusProbe.js` decodes an embedded 1 s, 25-channel Opus/WebM clip at page load to find out whether the browser decodes multichannel Opus itself. A family-2 copy was made by changing only the family byte of the clip's `OpusHead` (255 to 2; the stream count, coupled count and channel table are the same under both families for 25 uncoupled channels), and both were decoded with `decodeAudioData` on 2026-12-18 (`check-probe.mjs`):

| Browser | Family 255 clip | Family 2 clip | Largest sample difference |
|---|---|---|---|
| Chrome 159 | 25 ch | 25 ch | 0 |
| Edge 159 | 25 ch | 25 ch | 0 |
| Firefox 159 (Playwright) | 25 ch | 25 ch | 0 |
| Playwright WebKit 26.4 | EncodingError | EncodingError | - |

The probe's verdict does not change, and from v1.7.2 it tests the family the live stream sends.

## Limits

- No iPhone yet. It runs the same WebKit, so the same answer is expected, but it is a separate device.
- Synthetic tones, not programme material. They show the channel order and that decoding succeeds; they say nothing about quality, which the mapping family does not change.
- Playwright's WebKit decodes neither family (it has no Opus in MP4), so it says nothing about Safari; Safari was measured directly.
- The on-demand clips are still family 255. Their packets would be the same under family 2, so moving them needs only new init segments.
