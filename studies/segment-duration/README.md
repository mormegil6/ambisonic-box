# Segment duration

How long should a live DASH segment be, and does the length change how well the sound lines up with the picture? The study compared 0.5, 1, 2 and 4 s segments cut from the same master and chose 2 s. What was found, and why 2 s, is in [RESULTS.md](RESULTS.md).

## What you need

- Four VP9 and 16-channel Opus WebM excerpts in `content/`, one per segment duration, each encoded with the GOP that fits its segments (`-g 15`, `30`, `60` and `120` for 0.5, 1, 2 and 4 s at 29.97 fps). The study cut them as 90 s excerpts from `content/demo_4k.webm`, a 95-minute 3840x1920 recording, and kept them as `content/lipsync_g15.webm` to `content/lipsync_g120.webm`. None of these files is in the repository. [RESULTS.md](RESULTS.md) gives the encoder settings.
- The excerpts must be limited range (`-color_range tv`). The recording itself is full range, so cutting the excerpts includes a range conversion, and `package-dash-variants.sh` refuses a full-range file, because full-range VP9 fails to decode in the player on real GPU browsers.
- Docker. Packaging runs in the stack's `shaka` service, which is on the `tools` compose profile.
- Node.js and `npm ci` in the repository root, for the headless Chromium measurement.
- `python3` with matplotlib, for the figure.

## Run

From the repository root:

```bash
scripts/package-dash-variants.sh content/lipsync_g15.webm 0.5    # writes dash_0.5s/ in this folder
scripts/package-dash-variants.sh content/lipsync_g30.webm 1
scripts/package-dash-variants.sh content/lipsync_g60.webm 2
scripts/package-dash-variants.sh content/lipsync_g120.webm 4
node scripts/measure-lipsync.js                                  # plays each variant headless, prints the numbers
python3 scripts/plot-segment-tradeoff.py 2026-06                 # redraws the figure
```

To judge sync by eye and ear, serve this folder and open the comparison page:

```bash
cd studies/segment-duration && python3 -m http.server 9000   # then open http://localhost:9000/
```

[`scripts/make-lipsync-scene.sh`](../../scripts/make-lipsync-scene.sh) builds the page's fifth tab, `1h06`: a 90 s excerpt from 1:06:20 of the recording, where a sharp sound makes sync easy to judge.

## Files

| File | What it is |
|---|---|
| [RESULTS.md](RESULTS.md) | the method, the results and the decision |
| [index.html](index.html) | the comparison page: one tab per variant, all driving one player |
| [segment-tradeoff-2026-06.png](segment-tradeoff-2026-06.png), [.svg](segment-tradeoff-2026-06.svg) | the figure in RESULTS.md |
| `dash_*/`, `dist/`, `irs/` | the packaged variants and a copy of the player for the page (not in the repository; `package-dash-variants.sh` writes them here) |
