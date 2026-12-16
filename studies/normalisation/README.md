# Normalisation: HOAST360's decoding filters expect N3D, the content is SN3D

[HOAST360](https://github.com/thomasdeppisch/hoast360) is fed ambisonic content in AmbiX format, which uses SN3D normalisation: the project's website ([hoast.iem.at](https://hoast.iem.at)) asks for submissions in ACN/SN3D, and its own demo clip is SN3D. Reading the code and measuring the filters shows that its binaural decoding filters (`irs/`) were made for N3D, and no code converts between the two. SN3D and N3D differ by a factor of sqrt(2n + 1) on every channel of order n, so orders 1 to 4 reach the decoder 4.8, 7.0, 8.5 and 9.5 dB too weak. The numbers are in [RESULTS.md](RESULTS.md).

This folder holds the scripts for these checks and their results. The fix is one constant gain per channel, sqrt(2n + 1), before the zoom and the decoder: [`dependencies/AmbisonicNormalisation.js`](https://github.com/mormegil6/hoast360/blob/master/dependencies/AmbisonicNormalisation.js) in [mormegil6/hoast360](https://github.com/mormegil6/hoast360).

## How it is checked

1. The filters against a real head. The left-ear HRTF of a head expands in spherical harmonics. A decoder made for N3D input has, as its filter for each channel, that channel's N3D coefficient of the expansion; one made for SN3D has the same coefficient times sqrt(2n + 1). Below the spatial aliasing limit (about 2 kHz at third order) a least-squares or MagLS decoder is exactly that truncated expansion, so there the filters' level per order shows which normalisation they were made for. [`filters_vs_ku100.py`](filters_vs_ku100.py) expands the [Neumann KU100 HRIRs measured at TH Koeln](https://sofacoustics.org/data/database/thk/HRIR_L2702.sofa) (B. Bernschütz, "A Spherical Far Field HRIR/HRTF Compilation of the Neumann KU 100", AIA-DAGA 2013; 2702-point Lebedev grid) in N3D up to order 20 and compares HOAST360's filters with them, order by order, for each filter set (orders 1 to 4).
2. The content. For sound from any mix of directions, the mean energy per channel is the same for every order in N3D and falls as 1/(2n + 1) in SN3D. [`content_levels.py`](content_levels.py) reads that off any ambisonic file, to show which normalisation the player is actually given.
3. The player's other parts: its zoom matrix and the decoder's fallback filters, read in the code.

## What you need

- Python 3 with numpy, scipy and h5py (`pip install numpy scipy h5py`), and ffmpeg and ffprobe on the PATH for [`content_levels.py`](content_levels.py).
- A clone of [thomasdeppisch/hoast360](https://github.com/thomasdeppisch/hoast360). Its `irs/` holds the filters; the checks here ran on master at commit 03b97db.
- The KU100 set, `HRIR_L2702.sofa`, from the SOFA database: <https://sofacoustics.org/data/database/thk/HRIR_L2702.sofa> (TH Koeln, Benjamin Bernschütz, CC BY-SA 3.0). It is not copied here.

## Run it

```sh
git clone https://github.com/thomasdeppisch/hoast360
git clone https://github.com/mormegil6/ambisonic-box
curl -LO https://sofacoustics.org/data/database/thk/HRIR_L2702.sofa
cd ambisonic-box/studies/normalisation
python3 filters_vs_ku100.py ../../../hoast360 ../../../HRIR_L2702.sofa
python3 content_levels.py ../../../hoast360/media/hoast_demo_o4/hoast_demo_o4.webm
```

[`filters_vs_ku100.py`](filters_vs_ku100.py) prints a table per order and writes it to `results/filters-vs-ku100-o<N>.tsv`, replacing the files there, so `git diff results/` shows whether a run elsewhere agrees. It takes about a minute. [`content_levels.py`](content_levels.py) takes any audio or video file and an optional length in seconds (default 60).

## Files

- [RESULTS.md](RESULTS.md): the results of all three checks.
- [`filters_vs_ku100.py`](filters_vs_ku100.py): check 1.
- [`content_levels.py`](content_levels.py): check 2.
- [`results/`](results/): check 1's tables, one per filter set.
