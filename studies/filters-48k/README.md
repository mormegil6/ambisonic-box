# Decoding filters at 48 kHz

HOAST360's binaural decoding filters are 44.1 kHz files, and the player's audio runs at 48 kHz, so each browser resamples them when the player loads them (`decodeAudioData` in a 48 kHz context, as `HoastLoader` does). Does the browsers' resampling change the filters enough to matter, which would be a reason to redesign them at 48 kHz? The answer is in [RESULTS.md](RESULTS.md).

## What you need

- Node.js and the repository's own `npm install` (Playwright drives the browsers); Chrome, Playwright's Firefox build, and for Safari macOS with Safari's "Allow Remote Automation" switched on.
- Python with numpy, scipy and soundfile, for the comparison.

## Running it

```
node run.mjs chrome              # also: firefox (FX=<path to Playwright's Firefox>), safari
python compare.py
```

## Files

| File | What it is |
|---|---|
| `run.mjs` | loads the third-order filters (`hoast360/irs/hoast_o3_*.wav`) in one browser through `decodeAudioData` into a 48 kHz `OfflineAudioContext` and writes every channel to `<browser>.json` |
| `chrome.json`, `firefox.json`, `safari.json` | the browsers' 48 kHz filters, as measured on 2026-12-17 (Chrome 159, Firefox 159 headless, Safari 27.2) |
| `compare.py` | compares each against a careful resample and prints the largest difference per band |
