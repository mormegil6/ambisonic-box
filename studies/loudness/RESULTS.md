# Results

Measured on 2026-12-17, and repeated the same evening from this folder's scripts, with the same results to 0.01 LU.

## Answer

Measure what the listener hears: the player's binaural render, measured as stereo under BS.1770-5, with the decoder named. That is also IAMF's rule for a binaural render. The loudspeaker readings are no better reference, because two standard layouts disagree with each other by 2.7 to 5.7 LU on the same recordings. For live programmes, W alone plus a fixed offset per order predicts the binaural reading within about ±1 LU on recordings, which lets the server measure without rendering anything.

## Items

Fifteen third-order items (ACN/SN3D, 16 channels, 48 kHz):

- six recordings: the five 30 s excerpts of the codec studies (Zylia ZM-1 concerts and an outdoor VR shoot) and Earshot's 10 s test loop;
- nine probes: 12 s of pink noise at -26 dB as one plane wave from front, left, back, right-back, front 45° up, left 45° up, the zenith and front 30° down, and a diffuse field of 64 uncorrelated sources spread evenly.

## Method

Each item was measured four ways:

1. **Binaural, as the player plays it.** Rendered offline in headless Chrome through the player's own chain at third order: the SN3D-to-N3D gains, then `HoastBinauralDecoder` with HOAST360's filters, facing front. Measured as stereo under BS.1770-5 Annex 1.
2. **System D (4+5+0)** and 3. **System H (9+10+3)** of BS.2051-3, decoded with AllRAD (Zotter and Frank 2012: a 5200-point near-uniform virtual layout with max-rE weights, panned by VBAP onto the loudspeakers, an imaginary loudspeaker at the nadir whose signal is dropped), measured under BS.1770-5 Annex 3 with Table 5's channel weights (1.41 for M±060, M±090, M±110).
4. **W alone**, as one channel: what a server can measure without rendering.

The meter in `loud.py` (K-weighting with Annex 1's 48 kHz coefficients, 400 ms blocks at 75 % overlap, the -70 LUFS absolute and -10 LU relative gates) reads a -20 dBFS 997 Hz sine in both stereo channels as -20.0 LUFS and agrees with ffmpeg's `ebur128` on every binaural render to within 0.05 LU. True peak is ffmpeg's. The decoders pass a check of direction: the energy vector lies 0.2° to 10.7° from each source, with |rE| 0.81 to 0.91.

## The four readings against each other

The absolute differences only follow each decoder's overall gain; what matters is whether they stay the same from item to item.

| Difference, LU | Six recordings | Nine probes |
|---|---|---|
| binaural - System H | 15.2 to 17.1 (spread 1.9) | 9.6 to 13.6 (4.0) |
| binaural - System D | 9.8 to 13.5 (3.7) | 4.7 to 12.8 (8.1) |
| binaural - W | 8.3 to 10.4 (2.1) | 5.8 to 9.8 (4.0) |
| System D - System H | 2.7 to 5.7 (3.0) | 0.0 to 4.9 (4.8) |

- The binaural reading tracks System H within ±1 LU on recordings and System D within ±1.9 LU. For a single source the gap moves with its direction by 4 to 8 LU.
- System D and System H differ from each other by 2.7 to 5.7 LU on the same recordings, so there is no layout-independent loudspeaker figure. That dependence on layout is the reason BS.1770-5 Annex 4 asks for both to be reported.
- On recordings, binaural minus W stays within 8.3 to 10.4 LU.

## W by order

Headphones minus W, on the six recordings cut to orders 1, 2 and 3 (`order-offsets.txt`):

| Order | Headphones minus W, LU | Midpoint, used by the player |
|---|---|---|
| 1 | 5.5 to 6.9 | 6.2 |
| 2 | 7.6 to 9.6 | 8.6 |
| 3 | 8.2 to 10.4 | 9.3 |

## Peaks

The binaural render's peak-to-loudness ratio is 12.7 to 19.9 dB on the recordings. Brought to -16 LUFS (AES77), the outdoor shoot would peak at +3.9 dBTP and three of the concerts at -0.4 to -0.1 dBTP, while a browser clips at 0 dBFS. This is why the player raises a quiet programme only as far as its peak allows, and has a limiter on its output.

The SN3D-to-N3D gains (v1.7.0) made the player louder by 0.5 to 3.4 LU on the recordings and 1.3 to 3.6 LU on the probes, with peaks up by about as much (`n3d-vs-legacy.txt`).

## The limiter

`DynamicsCompressorNode` at threshold -2 dBFS, ratio 20, no knee, attack 3 ms, release 100 ms, measured offline on a 997 Hz sine and pink-noise bursts (`limiter/`). Chrome 159 and Safari 27.2 behave identically: unity gain up to -3 dBFS on a sine, bursts peaking at -1 dBFS lose 0.14 dB, a 12 dB overload comes out at -0.8 dBFS, and no sample exceeds 0 dBFS on a step from -20 to +6 dB. The delay is 6 ms. Firefox 159 reduces the gain below the threshold: bursts at -1 dBFS lose 2.5 dB at threshold -2 and 0.9 dB at threshold 0. The cause is a pre-emphasis stage that Firefox's node runs before its level detector, raising high frequencies by 1.4 dB at 1 kHz, 8.3 dB at 5 kHz and 11.9 dB at 10 kHz: a -10 dBFS sine at threshold -2 is untouched at 1 kHz and turned down 3.6 dB at 10 kHz, where the specification's curve leaves it alone and Chrome does too (`limiter/below-threshold.html`, `limiter/below-threshold.txt`; `limiter/firefox-emphasis.py` predicts every reading within 0.25 dB from Firefox's filter constants; reported as [Mozilla 2107035](https://bugzilla.mozilla.org/show_bug.cgi?id=2107035)). So in Firefox the player uses threshold 0 and raises a programme only to a -3 dBFS peak.

## Limits

- Six recordings, all from one microphone type (Zylia ZM-1) or one synthetic loop. The W offsets are measured on these and may differ for other material.
- Facing front only for the binaural reading; the loudness changes with the view on material with strong single sources.
- The player's decoder only. Another binaural decoder would give other absolute figures, which is why the decoder has to be named with the reading.
