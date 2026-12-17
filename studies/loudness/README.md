# Loudness of the programme as heard

How should the loudness of a third-order ambisonic programme be measured, so that the player can bring every programme to one level? There is no single loudspeaker signal to measure: the reading depends on how the sound field is rendered. This study measures the same items four ways and asks whether the ways agree up to a constant, and whether a reading the server can take cheaply (W alone) predicts what the viewer hears. It is the measurement behind [docs/LOUDNESS.md](../../docs/LOUDNESS.md). The answer is in [RESULTS.md](RESULTS.md).

## What you need

- ffmpeg 7.0 or later, Node.js with the repository's own `npm install` (Playwright and Chrome for the binaural render).
- Python with numpy, scipy and soundfile.
- The opus-compression study's reference excerpts in `studies/opus-compression/work/` (made by that study's own preparation).

## Running it

```
./prepare.sh                                # the fifteen items into in/, and items.tsv
node render.mjs                             # each item through the player's chain, into bin/
python loud.py selftest                     # checks the harmonics, the decoders and the meter
python loud.py measure items.tsv results.tsv
./order-offsets.sh                          # headphones minus W by order, into order-offsets.txt
node limiter/run.mjs chrome                 # also firefox (FX=<path>), safari
```

`LEGACY=1 node render.mjs` renders without the SN3D-to-N3D gains (the player up to v1.6.x) into `bin-legacy/`.

## Files

| File | What it is |
|---|---|
| `prepare.sh` | the items: the five recordings of the codec studies, Earshot's test loop resampled to 48 kHz, and nine pink-noise probes |
| `render.html`, `render.mjs` | the binaural render through the player's own modules (`AmbisonicNormalisation`, `HoastBinauralDecoder` with HOAST360's filters), offline in headless Chrome |
| `loud.py` | SN3D spherical harmonics, the probes, AllRAD decoders to two BS.2051-3 layouts, and a BS.1770-5 meter |
| `results.tsv` | per item: binaural, ffmpeg's binaural reading and true peak, System D, System H, W, and the differences |
| `n3d-vs-legacy.txt` | binaural loudness and true peak with and without the SN3D-to-N3D gains |
| `order-offsets.sh`, `order-offsets.txt` | headphones minus W at orders 1, 2 and 3, on the six recordings |
| `limiter/` | the output limiter (`DynamicsCompressorNode`) measured offline per browser: `run.mjs`, `page.js`, and the run of 2026-12-17; `below-threshold.html` (open it in a browser) measures the node on sines below its threshold across frequency, and `firefox-emphasis.py` predicts Firefox's readings from its pre-emphasis filters |
