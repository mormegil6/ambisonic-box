# Opus compression level

The stack never sets libopus `-compression_level`, so every Opus encode runs at 10, the slowest and most thorough setting. Would 5 save CPU worth having, and what would it cost in quality on real 16-channel ambisonic recordings? The answer was no: leave it unset. The numbers are in [RESULTS.md](RESULTS.md).

## What you need

- The [HOA seven-year corpus](https://doi.org/10.34808/w8bx-2094), which is public. The script cuts its five 30 s excerpts from it itself. Point `CORPUS_DIR` at the folder that holds `sessions/`.
- [AMBIQUAL](https://github.com/QxLabIreland/Ambiqual), the quality metric, cloned with a Python virtual environment in `.venv` inside the clone. As published it stops with a `NameError` on the first channel; [RESULTS.md](RESULTS.md#limits-stated-plainly) describes the fix. Point `AMBIQUAL_DIR` at the clone.
- `ffmpeg` with libopus on the host.
- `python3` with matplotlib, for the figure.

## Run

From the repository root:

```bash
CORPUS_DIR=/path/to/corpus AMBIQUAL_DIR=/path/to/Ambiqual scripts/measure-opus-compression.sh
python3 scripts/plot-opus-compression.py 2026-08
```

The first command encodes each excerpt at levels 10, 5 and 0, scores each against the uncompressed excerpt, and writes `results.tsv`. The second redraws the figure from it.

## Files

| File | What it is |
|---|---|
| [RESULTS.md](RESULTS.md) | the answer, the method, the encoder cost, the quality scores and the limits |
| [results.tsv](results.tsv) | the scores of the current run |
| [results-2026-08-10.tsv](results-2026-08-10.tsv) | the first run, of 10 August, kept for comparison |
| [excerpts.tsv](excerpts.tsv) | which recording each excerpt comes from, its offset and its length |
| [compression-level-2026-08.png](compression-level-2026-08.png), [.svg](compression-level-2026-08.svg) | the figure in RESULTS.md |
| `work/` | the excerpts and encodes of the last run (not in the repository) |

The same five excerpts are measured in the [aac-bitrate](../aac-bitrate/) study; both scripts take them from one shared list, [`scripts/lib/corpus-excerpts.sh`](../../scripts/lib/corpus-excerpts.sh).
