# Results

Run on 2026-12-16 against [thomasdeppisch/hoast360](https://github.com/thomasdeppisch/hoast360) master (03b97db); the filters in [mormegil6/hoast360](https://github.com/mormegil6/hoast360) are the same files.

## 1. The filters against the KU100 head

Each row compares HOAST360's left-ear filters with the KU100's N3D coefficients at one frequency: the level ratio for each order, relative to order 0, and how well the filters' complex values match the N3D coefficients and the SN3D ones (1.000 is a perfect match up to one common factor). Filters made for N3D read 0 dB for every order; filters made for SN3D would read 4.8, 7.0 and 8.5 dB for orders 1 to 3. Third-order set:

| f (Hz) | order 1 (dB) | order 2 (dB) | order 3 (dB) | match, N3D | match, SN3D |
|---|---|---|---|---|---|
| 150 | 0.2 | 0.9 | 3.2 | 1.000 | 0.986 |
| 250 | 0.2 | 0.4 | -3.0 | 1.000 | 0.971 |
| 400 | -0.1 | 0.0 | -0.8 | 1.000 | 0.960 |
| 600 | 0.0 | -0.2 | -0.1 | 1.000 | 0.964 |
| 800 | 0.1 | 0.2 | 0.2 | 1.000 | 0.966 |
| 1000 | -0.2 | -0.2 | -0.2 | 1.000 | 0.960 |
| 1300 | 0.1 | 0.1 | 0.2 | 1.000 | 0.969 |
| 1600 | 0.2 | 0.0 | 0.2 | 1.000 | 0.966 |
| 2000 | 1.1 | 0.1 | 0.4 | 0.989 | 0.958 |
| 3000 | -2.2 | -5.2 | -8.0 | 0.831 | 0.753 |
| 5000 | -3.4 | -9.1 | -17.7 | 0.479 | 0.459 |

From 400 Hz to 1.6 kHz every order sits within 0.8 dB of the N3D coefficients and the 16 values match them at 1.000. Below 400 Hz the third-order coefficients of a head are tiny, so their ratio wanders (±3 dB) while the overall match stays at 1.000. Above 2 kHz neither normalisation fits, as expected: there a MagLS decoder departs from the plain expansion and matches magnitude instead of phase. The other filter sets agree: orders 1, 2 and 4 each sit within 0.4 to 0.8 dB of N3D from 400 Hz to 1.6 kHz, with a match of 0.998 or better. Full tables: [order 1](results/filters-vs-ku100-o1.tsv), [2](results/filters-vs-ku100-o2.tsv), [3](results/filters-vs-ku100-o3.tsv), [4](results/filters-vs-ku100-o4.tsv).

Against the SN3D coefficients the same filters sit 4.8, 7.0 and 8.5 dB too low for orders 1 to 3, and the match drops to 0.96 to 0.99.

## 2. The content

Mean energy per channel by order, relative to order 0, over the first 60 s:

| file | order 1 | order 2 | order 3 | order 4 |
|---|---|---|---|---|
| HOAST360's own demo, `media/hoast_demo_o4/hoast_demo_o4.webm` | -6.9 | -8.4 | -10.9 | -11.0 |
| a third-order concert recording (this project's demo loop) | -4.8 | -7.0 | -8.5 | |
| expected for SN3D | -4.8 | -7.0 | -8.5 | -9.5 |
| expected for N3D | 0 | 0 | 0 | 0 |

The concert matches SN3D to a tenth of a dB. HOAST360's demo falls a little faster than SN3D at every order, as a scene that is not fully diffuse does, and is far from the flat N3D line. Both are SN3D.

## 3. The player's other parts

- The zoom matrix (`dependencies/HoastZoom.js`) is N3D. Its W and X entries are near-symmetric, 0.209 (row W, column X) against 0.198 (row X, column W). A weighting operator written in an orthonormal basis (N3D) is symmetric; written for SN3D, the same two entries would differ by a factor of 3.
- The decoder's fallback filters (`dependencies/HoastBinauralDecoder.js:93`, used until the real filters load) put 0.5/sqrt(3) on the first-order channel, the N3D value of a cardioid.
- Nothing in the player scales the input by order.

## Conclusion

The decoding filters, the zoom matrix and the fallback filters are all N3D; the content is SN3D; nothing converts. Orders 1 to 4 therefore reach the decoder 4.8, 7.0, 8.5 and 9.5 dB too weak against order 0, the omnidirectional part. The fix is a constant gain of sqrt(2n + 1) on each channel of order n before the zoom and the decoder; since the rotator mixes only channels of the same order, it can sit before or after it.
