# AAC contribution bitrate

Contribution audio is sent to the stack as 16-channel AAC at 96 kbit/s per channel, a figure borrowed from conventions for other formats. Where does AAC start to lose quality on real third-order ambisonic recordings, and where does 96 sit on that curve? The study measured six rates from 32 to 160 kbit/s per channel, both for the AAC leg alone and for what the viewer receives after the stack re-encodes to Opus. The findings are in [RESULTS.md](RESULTS.md).

## What you need

- The [HOA seven-year corpus](https://doi.org/10.34808/w8bx-2094), which is public. Point `CORPUS_DIR` at the folder that holds `sessions/`.
- The stack's `earshot` image, built locally as `ambi-box-earshot:local` (`docker compose build earshot`). All encoding runs inside it, because whether ffmpeg can write 16-channel AAC at all depends on its release, and a host ffmpeg 9.0 cannot.
- [AMBIQUAL](https://github.com/QxLabIreland/Ambiqual), patched as the [Opus study](../opus-compression/README.md) describes. Point `AMBIQUAL_DIR` at the clone.
- For the second opinion with BAM-Q only: MATLAB with the Signal Processing Toolbox, the BAM-Q code (`BAMQ_DIR`), and Node.js with `npm ci` run in the repository root, since the binaural renders go through the player's own decoder in headless Chromium.
- `python3` with matplotlib, for the figures.

## Run

From the repository root:

```bash
CORPUS_DIR=/path/to/corpus AMBIQUAL_DIR=/path/to/Ambiqual scripts/measure-aac-bitrate.sh
python3 scripts/plot-aac-bitrate.py 2026-08
scripts/measure-bamq.sh          # optional: BAM-Q, scores what the first command left in work/
```

The first command cuts the five excerpts, encodes each at the six rates, decodes them, re-encodes them to Opus as the stack does, and scores everything against the uncompressed excerpt. It writes `results.tsv`. `measure-bamq.sh` scores whatever the first command left in `work/`, so run that first.

FFmpeg's AAC encoder changed between releases. The results were measured with FFmpeg 7.1, which the `earshot` image carried up to v1.5.x; from v1.6.0 the image carries FFmpeg 9.1, so a run today measures 9.1's encoder.

## Files

| File | What it is |
|---|---|
| [RESULTS.md](RESULTS.md) | the question, the method, the results, the BAM-Q second opinion and the limits |
| [results.tsv](results.tsv) | AMBIQUAL scores, every excerpt, rate and chain |
| [bamq.tsv](bamq.tsv) | BAM-Q scores |
| [excerpts.tsv](excerpts.tsv) | which recording each excerpt comes from, its offset and its length |
| [bitrate-curve-2026-08.png](bitrate-curve-2026-08.png), [.svg](bitrate-curve-2026-08.svg) | quality against bitrate, the main figure |
| [bamq-decoder-defect-2026-08.png](bamq-decoder-defect-2026-08.png), [.svg](bamq-decoder-defect-2026-08.svg) | the BAM-Q figure, with the player's decoder defect found along the way |
| `work/`, `binaural/` | the encodes and binaural renders of the last run (not in the repository) |
| `*-offset0-BAD*/` | a run of 15 August whose excerpts all started at 0 s and partly caught near-silence, kept locally as a record (not in the repository) |

The same five excerpts are measured in the [opus-compression](../opus-compression/) study.
