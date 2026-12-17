# Results

Measured on 2026-12-17: Chrome 159 and Firefox 159 headless, Safari 27.2 through `safaridriver`, against scipy's `resample_poly` (160/147, Kaiser window, beta 14).

## Answer

No. Below 17 kHz the three browsers' 48 kHz filters differ from a careful resample by 0.2 dB at most. They differ only from 18 kHz up, where each browser rolls the top off in its own way and where the 44.1 kHz filters end anyway. Redesigning the filters at 48 kHz would gain the 18 to 22 kHz band and identical behaviour across browsers, nothing that most listeners would hear.

## Largest magnitude difference, dB

Over all filters and channels, counted only where a filter carries energy (within 40 dB of its own maximum):

| Browser | 0.1 to 17 kHz | 17 to 18 kHz | 18 to 19 kHz | 19 to 20 kHz | 20 to 21 kHz |
|---|---|---|---|---|---|
| Chrome 159 | 0.2 | 0.1 | 1.5 | 5.2 | 12.4 |
| Firefox 159 | 0.2 | 0.5 | 1.2 | 1.6 | 7.4 |
| Safari 27.2 | 0.1 | 0.2 | 1.5 | 5.1 | 12.2 |

## Limits

- Third-order filters only; the first-, second- and fourth-order sets go through the same resampler.
- Magnitude only. A resampler's delay is removed before comparing (each browser's output is aligned to the reference by its best integer lag), so a constant shift of a sample would not show.
- Safari on macOS; iOS was not measured.
